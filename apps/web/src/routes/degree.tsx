import type {
  Course,
  DegreeAuditRequirement,
  SemesterView,
  StudentHold,
  TranscriptCourse,
} from "@hayzen/contracts";
import {
  auditEntryUrl,
  computeCgpaSummary,
  countsInAverage,
  evaluateCourseGrades,
  finalGradePoints,
  getUniversity,
  simulateCgpa,
  currentLetterGrade,
  universityCapabilities,
  universityLetterGrade,
  type UniversityProfile,
} from "@hayzen/core";
import { Link } from "@tanstack/react-router";
import {
  AlertOctagon,
  BadgeCheck,
  ChevronRight,
  CircleDashed,
  CircleDot,
  ExternalLink,
  FlaskConical,
  GraduationCap,
  ListChecks,
  Plus,
  RotateCcw,
  ScrollText,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { AuditNoticeControl } from "~/components/AuditNotice";
import { EmptyNote, PageHeader, Progress, Section, SourceChip, Stat } from "~/components/bits";
import { GraduationPlanner } from "~/components/GraduationPlanner";
import { Select } from "~/components/controls";
import { Button, buttonVariants } from "~/components/ui/button";
import { awaitsNotice, connectionOf } from "~/lib/connections";
import { openExternal } from "~/lib/external";
import { cx, formatDay } from "~/lib/format";
import { cgpaOf } from "~/lib/schedule";
import { useHayzen, useSemester, useUi } from "~/state/store";

function fmtGpa(v: number | null | undefined): string {
  return v === null || v === undefined ? "—" : v.toFixed(2);
}

function fmtCredits(v: number | null | undefined): string {
  if (v === null || v === undefined) return "—";
  return Number.isInteger(v) ? v.toFixed(1) : String(Math.round(v * 100) / 100);
}

/** Synced dates arrive as each school writes them; plain ISO ones are shown like the rest of the app. */
export function recordDate(text: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(text)
    ? formatDay(text, { month: "short", day: "numeric", year: "numeric" })
    : text;
}

// ── Holds ────────────────────────────────────────────────────────────────────
function HoldsBanner({ holds }: { readonly holds: ReadonlyArray<StudentHold> }) {
  if (holds.length === 0) return null;
  const blocking = holds.some((h) => h.blocksRegistration);
  return (
    <div
      role="alert"
      className="mb-6 overflow-hidden rounded-[10px] border border-bad/30 bg-bad-soft"
    >
      <div className="flex items-center gap-2 px-4 py-2.5 text-[0.8125rem] font-semibold text-bad">
        <AlertOctagon size={15} />
        {holds.length} hold{holds.length === 1 ? "" : "s"} on your account
        {blocking && <span className="chip ml-auto bg-bad text-bg">Blocks registration</span>}
      </div>
      <ul className="divided border-t border-bad/20 bg-surface/60">
        {holds.map((h) => (
          <li key={h.id} className="px-4 py-2.5 text-[0.78rem]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-fg">{h.holdType}</span>
              {h.blocksRegistration && (
                <span className="chip bg-bad-soft text-bad">Registration</span>
              )}
              {(h.fromDate || h.toDate) && (
                <span className="nums ml-auto text-[0.7rem] text-fg-subtle">
                  {h.fromDate ? recordDate(h.fromDate) : "—"} →{" "}
                  {h.toDate ? recordDate(h.toDate) : "open"}
                </span>
              )}
            </div>
            {h.reason && <p className="mt-0.5 text-fg-muted">{h.reason}</p>}
            {h.originator && (
              <p className="mt-0.5 text-[0.7rem] text-fg-subtle">Contact: {h.originator}</p>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ── Profile ──────────────────────────────────────────────────────────────────
/** Credits the school reports, else added up from the transcript. */
export function earnedCredits(semester: SemesterView): number | undefined {
  const reported = semester.profile?.totalEarnedCredits ?? semester.degreeAudit?.earnedCredits;
  if (reported !== undefined || semester.transcript.length === 0) return reported;
  return computeCgpaSummary(semester.transcript, semester.universityId).totalEarnedCredits;
}

function ProfileCard() {
  const semester = useSemester();
  const profile = semester.profile;
  const cgpa = cgpaOf(semester);
  const uni = getUniversity(semester.universityId);
  const earned = earnedCredits(semester);
  const required = semester.degreeAudit?.requiredCredits;
  // Without a student system to read, this card can hold only what the audit names; the rest is in the audit below.
  if (
    !uni.sis &&
    !profile &&
    !semester.degreeAudit?.program &&
    cgpa.value === null &&
    earned === undefined
  )
    return null;
  const rows: ReadonlyArray<readonly [string, string | undefined]> = [
    ["Major", profile?.major],
    ["Concentration", profile?.concentration],
    ["Faculty", profile?.college],
    ["Level", profile?.level],
    ["Campus", profile?.campus],
    ["Admitted", profile?.admitTerm],
    ["Catalog", profile?.catalogTerm ?? semester.degreeAudit?.catalogYear],
    ["Progression session", profile?.progression?.termLabel],
    ["Progression effective date", profile?.progression?.effectiveDate],
    [
      "Reported session average",
      profile?.progression?.termAverage === undefined
        ? undefined
        : `${profile.progression.termAverage}%`,
    ],
    [
      "Reported cumulative average",
      profile?.progression?.cumulativeAverage === undefined
        ? undefined
        : `${profile.progression.cumulativeAverage}%`,
    ],
    ["Grade review code", profile?.progression?.reviewCode],
  ];
  const shown = rows.filter(([, v]) => v);

  return (
    <div className="card mb-7 overflow-hidden">
      <div className="flex flex-wrap items-start gap-x-6 gap-y-4 px-4 py-4">
        <div className="flex min-w-0 flex-1 basis-64 items-start gap-3">
          <span className="grid size-10 flex-none place-items-center rounded-lg bg-brand-soft text-brand-ink">
            <GraduationCap size={18} />
          </span>
          <div className="min-w-0">
            <p className="text-[0.95rem] font-semibold leading-snug">
              {profile?.program ?? semester.degreeAudit?.program ?? "Program not synced yet"}
            </p>
            <p className="mt-0.5 text-[0.75rem] text-fg-muted">{uni.name}</p>
            {profile?.academicStanding && (
              <span
                className={cx(
                  "chip mt-2",
                  /good|clear|satisfactory/i.test(profile.academicStanding)
                    ? "bg-ok-soft text-ok"
                    : "bg-warn-soft text-warn",
                )}
              >
                <BadgeCheck size={11} /> {profile.academicStanding}
              </span>
            )}
          </div>
        </div>
        <div className="grid flex-none grid-cols-2 gap-x-8 gap-y-3 @lg/page:grid-cols-3">
          <Stat
            label={uni.percentGrades ? "Average from synced grades" : "CGPA"}
            value={cgpa.value === null ? "—" : `${cgpa.value.toFixed(2)}`}
            sub={`out of ${cgpa.scale}`}
            tone="accent"
          />
          <Stat
            label="Credits earned"
            value={fmtCredits(earned)}
            sub={required ? `of ${fmtCredits(required)} required` : "total"}
          />
          {semester.degreeAudit?.inProgressCredits !== undefined && (
            <Stat
              label="In progress"
              value={fmtCredits(semester.degreeAudit.inProgressCredits)}
              sub="this term"
            />
          )}
        </div>
      </div>
      {earned !== undefined && required !== undefined && required > 0 && (
        <div className="px-4 pb-3">
          <div className="relative h-1.5 overflow-hidden rounded-full bg-surface-3">
            <div
              className="absolute inset-y-0 left-0 rounded-full bg-brand"
              style={{ width: `${Math.min(100, (earned / required) * 100)}%` }}
            />
            {semester.degreeAudit?.inProgressCredits !== undefined && (
              <div
                className="absolute inset-y-0 rounded-full bg-brand/35"
                style={{
                  left: `${Math.min(100, (earned / required) * 100)}%`,
                  width: `${Math.max(0, Math.min(100 - (earned / required) * 100, (semester.degreeAudit.inProgressCredits / required) * 100))}%`,
                }}
              />
            )}
          </div>
          <p className="nums mt-1 text-[0.68rem] text-fg-subtle">
            {Math.round((earned / required) * 100)}% of degree credits complete
          </p>
        </div>
      )}
      {shown.length > 0 && (
        <dl className="grid grid-cols-2 border-t border-line @lg/page:grid-cols-4">
          {shown.map(([k, v]) => (
            <div key={k} className="-mb-px -mr-px border-b border-r border-line px-4 py-2">
              <dt className="text-[0.62rem] font-medium uppercase tracking-[0.06em] text-fg-subtle">
                {k}
              </dt>
              <dd className="truncate text-[0.78rem]" title={v}>
                {v}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {profile && profile.registrationWindows.length > 0 && (
        <div className="border-t border-line px-4 py-2.5 text-[0.75rem]">
          <span className="eyebrow mr-2 text-[0.6rem]">Registration opens</span>
          {profile.registrationWindows.map((w) => (
            <span key={`${w.from}-${w.beginTime}`} className="nums mr-3 text-fg-muted">
              {recordDate(w.from)} · {w.beginTime}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Transcript ───────────────────────────────────────────────────────────────
export function gradeTone(grade: string): string {
  const g = grade.trim().toUpperCase();
  if (/^A[+-]?$/.test(g)) return "text-ok";
  if (/^B[+-]?$/.test(g)) return "text-fg";
  if (/^C[+-]?$/.test(g)) return "text-warn";
  if (/^(?:D[+-]?|F[+-]?|E)$/.test(g)) return "text-bad";
  return "text-fg-muted";
}

const RECENT_TERMS_OPEN = 2;

function Transcript() {
  const semester = useSemester();
  const transcript = semester.transcript ?? [];
  const summary = useMemo(
    () => computeCgpaSummary(transcript, semester.universityId),
    [transcript, semester.universityId],
  );
  const byTerm = useMemo(() => {
    const m = new Map<string, TranscriptCourse[]>();
    for (const c of transcript) m.set(c.termCode, [...(m.get(c.termCode) ?? []), c]);
    return m;
  }, [transcript]);
  // Terms arrive newest first; the two most recent stay open unless the student says otherwise.
  const [openOverride, setOpenOverride] = useState<ReadonlyMap<string, boolean>>(new Map());
  const isOpen = (termCode: string, index: number) =>
    openOverride.get(termCode) ?? index < RECENT_TERMS_OPEN;
  const canBulk = summary.terms.length > RECENT_TERMS_OPEN;
  const allOpen = summary.terms.every((t, i) => isOpen(t.termCode, i));
  const toggleTerm = (termCode: string, index: number) =>
    setOpenOverride(new Map(openOverride).set(termCode, !isOpen(termCode, index)));
  const bulk = () =>
    setOpenOverride(
      allOpen ? new Map() : new Map(summary.terms.map((t) => [t.termCode, true] as const)),
    );

  const gradesHold = (semester.holds ?? []).find((h) =>
    /marks|transcript|grade/i.test(`${h.holdType} ${h.reason}`),
  );
  const sisConnected = connectionOf(semester.connections, "banner_sis")?.state === "connected";
  // Without a student system that shows them, no final grades can ever arrive.
  if (
    transcript.length === 0 &&
    !universityCapabilities(getUniversity(semester.universityId)).officialGrades
  )
    return null;

  return (
    <Section
      title="Official transcript"
      icon={<ScrollText size={13} />}
      aside={
        transcript.length > 0 ? (
          <span className="flex items-center gap-2">
            <span className="nums">
              {transcript.length} courses · {fmtCredits(summary.totalEarnedCredits)} credits
            </span>
            {canBulk && (
              <button
                type="button"
                onClick={bulk}
                className="cursor-pointer font-medium text-brand-ink hover:underline"
              >
                {allOpen ? "Collapse older" : "Expand all"}
              </button>
            )}
          </span>
        ) : undefined
      }
    >
      {transcript.length === 0 ? (
        <EmptyNote>
          {gradesHold
            ? `Your university is holding official grades (${gradesHold.holdType}). Final grades will sync here once that hold clears.`
            : sisConnected
              ? "No posted final grades were returned by your SIS yet."
              : "Final grades from your SIS appear here after you connect and sync."}
        </EmptyNote>
      ) : (
        <div className="space-y-3">
          {summary.terms.map((term, index) => {
            const open = isOpen(term.termCode, index);
            return (
              <div key={term.termCode} className="card overflow-hidden">
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => toggleTerm(term.termCode, index)}
                  className={cx(
                    "flex w-full cursor-pointer items-center gap-3 bg-surface-2/60 px-4 py-2 text-left transition-colors hover:bg-hover",
                    open && "border-b border-line",
                  )}
                >
                  <ChevronRight
                    size={13}
                    className={cx(
                      "-ml-1 flex-none text-fg-subtle transition-transform",
                      open && "rotate-90",
                    )}
                  />
                  <span className="text-[0.8125rem] font-semibold">{term.termLabel}</span>
                  <span className="nums text-[0.7rem] text-fg-subtle">
                    {term.courseCount} course{term.courseCount === 1 ? "" : "s"} ·{" "}
                    {fmtCredits(term.earnedCredits)} credits
                  </span>
                  <span className="nums ml-auto text-[0.72rem] text-fg-muted">
                    Term GPA <span className="font-semibold text-fg">{fmtGpa(term.termGpa)}</span>
                  </span>
                </button>
                {open && (
                  <table className="w-full border-collapse text-[0.78rem]">
                    <tbody>
                      {(byTerm.get(term.termCode) ?? []).map((c) => (
                        <tr
                          key={`${c.courseCode}-${c.section ?? ""}-${c.crn ?? ""}`}
                          className="border-b border-line last:border-b-0"
                        >
                          <td className="w-[7.5rem] py-1.5 pl-4 pr-2 font-mono text-[0.72rem] font-semibold">
                            {c.courseCode}
                          </td>
                          <td className="min-w-0 px-2 py-1.5 text-fg-muted">
                            <span className="line-clamp-1">{c.title}</span>
                          </td>
                          <td className="nums w-16 px-2 py-1.5 text-right text-fg-subtle">
                            {fmtCredits(c.earnedCredits)} cr
                          </td>
                          <td
                            className={cx(
                              "nums w-14 py-1.5 pl-2 pr-4 text-right font-mono font-semibold",
                              gradeTone(c.finalGrade),
                            )}
                          >
                            {c.finalGrade}
                            {c.repeatCode ? ` (${c.repeatCode})` : ""}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Section>
  );
}

// ── CGPA what-if ─────────────────────────────────────────────────────────────
interface PlannedRow {
  readonly key: string;
  readonly code: string;
  readonly credits: string;
  readonly grade: string;
}

function gradeOptionsOf(uni: UniversityProfile) {
  if (uni.percentGrades) return ["90", "80", "70", "60"].map((g) => ({ value: g, label: `${g}%` }));
  return Object.entries(uni.gradePoints)
    .sort((a, b) => b[1] - a[1])
    .map(([g, pts]) => ({ value: g, label: `${g} · ${pts}` }));
}

const defaultGradeOf = (uni: UniversityProfile): string =>
  uni.percentGrades ? "80" : (gradeOptionsOf(uni)[3]?.value ?? "B+");

/** The what-if grade a course starts with: its current standing on the school's own scale. */
export function plannedGrade(
  uni: UniversityProfile,
  course: Course,
  current: number | null,
): string {
  if (current === null) return defaultGradeOf(uni);
  if (uni.percentGrades) {
    const { passMark } = uni.percentGrades;
    const grade = Math.min(100, current);
    const rounded = Math.round(grade);
    // Rounding must not turn a fail into a pass, or a pass into a fail.
    return String(rounded >= passMark === grade >= passMark ? rounded : grade);
  }
  // A course can use its own letters ("Pass"), which the school's GPA scale does not have.
  const letters = [
    currentLetterGrade(course, current),
    universityLetterGrade(current, course.universityId),
  ];
  return letters.find((l) => l !== null && uni.gradePoints[l] !== undefined) ?? defaultGradeOf(uni);
}

function CgpaSimulator() {
  const semester = useSemester();
  const uni = getUniversity(semester.universityId);
  const gradeOptions = useMemo(() => gradeOptionsOf(uni), [uni]);
  const defaultCredits = useMemo(() => {
    const credits = (semester.transcript ?? []).map((c) => c.attemptedCredits).filter((n) => n > 0);
    if (credits.length === 0) return uni.gpaMaximum >= 12 ? "0.5" : "3";
    const counts = new Map<number, number>();
    for (const c of credits) counts.set(c, (counts.get(c) ?? 0) + 1);
    return String([...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0.5);
  }, [semester.transcript, uni.gpaMaximum]);

  const initialRows = useMemo<PlannedRow[]>(() => {
    const counted = semester.courses.filter((course) => countsInAverage(course.code, uni));
    return counted.map((course) => {
      const items = semester.assessments.filter((a) => a.courseId === course.id);
      const current = evaluateCourseGrades(course, items).summary.currentPercent;
      return {
        key: course.id,
        code: course.code,
        credits: defaultCredits,
        grade: plannedGrade(uni, course, current),
      };
    });
  }, [semester.courses, semester.assessments, defaultCredits, uni]);

  const [rows, setRows] = useState<PlannedRow[] | null>(null);
  const planned = rows ?? initialRows;
  const setPlanned = (next: PlannedRow[]) => setRows(next);

  const result = useMemo(
    () =>
      simulateCgpa(
        semester.transcript ?? [],
        planned.map((r) => ({
          courseCode: r.code,
          credits: Number(r.credits) || 0,
          expectedGrade: r.grade,
        })),
        semester.universityId,
      ),
    [semester.transcript, semester.universityId, planned],
  );

  const official = uni.id === "sheridan" ? semester.profile?.cumulativeGpa : undefined;
  const delta =
    official !== undefined && result.currentGpa !== null && result.projectedGpa !== null
      ? Math.round((result.projectedGpa - official) * 100) / 100
      : result.delta;
  const unknownGrades = result.unmappedGrades.filter((g) => g.trim());
  // Courses left out of the starting rows, and any typed in by hand.
  const uncounted = new Set([
    ...semester.courses.map((c) => c.code).filter((code) => !countsInAverage(code, uni)),
    ...result.uncountedCourses,
  ]);
  const hasTranscript = (semester.transcript ?? []).length > 0;

  return (
    <div className="card overflow-hidden">
      <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
        <FlaskConical size={13} className="text-fg-subtle" />
        <h2 className="text-[0.8125rem] font-semibold">CGPA what-if</h2>
        <span className="text-[0.68rem] text-fg-subtle">
          {uni.shortName}{" "}
          {uni.percentGrades ? "percentage average" : `${uni.gpaMaximum}-point scale`}
        </span>
        {rows !== null && (
          <Button size="xs" variant="ghost" className="ml-auto" onClick={() => setRows(null)}>
            <RotateCcw /> Reset
          </Button>
        )}
      </div>

      <div className="grid grid-cols-3 gap-px bg-line">
        <div className="bg-surface px-4 py-3">
          <Stat label="Current" value={fmtGpa(official ?? result.currentGpa)} />
        </div>
        <div className="bg-surface px-4 py-3">
          <Stat
            label={hasTranscript ? "Projected" : "Planned GPA"}
            value={fmtGpa(result.projectedGpa)}
            tone="accent"
          />
        </div>
        <div className="bg-surface px-4 py-3">
          <Stat
            label="Change"
            value={delta === null ? "—" : `${delta > 0 ? "+" : ""}${delta.toFixed(2)}`}
            tone={delta === null || delta === 0 ? "default" : delta > 0 ? "ok" : "bad"}
            sub={`${fmtCredits(result.projectedTotalCredits)} ${hasTranscript ? "credits after" : "planned credits"}`}
          />
        </div>
      </div>

      <div className="border-t border-line px-4 py-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="eyebrow text-[0.6rem]">Planned courses</span>
          <div className="flex gap-1">
            {gradeOptions.slice(0, 4).map((g) => (
              <button
                key={g.value}
                type="button"
                className="rounded px-1.5 py-0.5 font-mono text-[0.65rem] text-fg-subtle transition-colors hover:bg-hover hover:text-fg"
                title={`Set every planned course to ${g.value}`}
                onClick={() => setPlanned(planned.map((r) => ({ ...r, grade: g.value })))}
              >
                all {g.value}
              </button>
            ))}
          </div>
        </div>
        {planned.length === 0 && (
          <p className="py-2 text-[0.75rem] text-fg-subtle">
            Add the courses you're taking to project your CGPA.
          </p>
        )}
        <ul className="space-y-1.5">
          {planned.map((r, i) => (
            <li
              key={r.key}
              className="grid grid-cols-[minmax(0,1fr)_4.25rem_6.5rem_1.75rem] items-center gap-1.5"
            >
              <input
                className="field h-7 font-mono text-[0.72rem]"
                value={r.code}
                aria-label="Course code"
                placeholder="COURSE 1234"
                onChange={(e) =>
                  setPlanned(planned.map((x, j) => (j === i ? { ...x, code: e.target.value } : x)))
                }
              />
              <input
                className="field nums h-7 text-right text-[0.72rem]"
                value={r.credits}
                inputMode="decimal"
                aria-label={`Credits for ${r.code}`}
                aria-invalid={!(Number(r.credits) > 0)}
                onChange={(e) =>
                  setPlanned(
                    planned.map((x, j) => (j === i ? { ...x, credits: e.target.value } : x)),
                  )
                }
              />
              {uni.percentGrades ? (
                <input
                  className="field nums h-7 text-right text-[0.72rem]"
                  value={r.grade}
                  inputMode="decimal"
                  aria-label={`Expected percentage for ${r.code}`}
                  aria-invalid={finalGradePoints(r.grade, uni) === undefined}
                  onChange={(e) =>
                    setPlanned(
                      planned.map((x, j) => (j === i ? { ...x, grade: e.target.value } : x)),
                    )
                  }
                />
              ) : (
                <Select
                  label={`Expected grade for ${r.code}`}
                  value={r.grade}
                  options={gradeOptions}
                  className="h-7 font-mono text-[0.72rem]"
                  onChange={(v) =>
                    setPlanned(planned.map((x, j) => (j === i ? { ...x, grade: v } : x)))
                  }
                />
              )}
              <button
                type="button"
                className="btn btn-ghost btn-icon size-7 hover:!text-bad"
                aria-label={`Remove ${r.code}`}
                onClick={() => setPlanned(planned.filter((_, j) => j !== i))}
              >
                <Trash2 size={12} />
              </button>
            </li>
          ))}
        </ul>
        <Button
          size="xs"
          variant="ghost"
          className="mt-2"
          onClick={() =>
            setPlanned([
              ...planned,
              {
                key: `row_${Date.now()}`,
                code: "",
                credits: defaultCredits,
                grade: defaultGradeOf(uni),
              },
            ])
          }
        >
          <Plus /> Add course
        </Button>
        {unknownGrades.length > 0 && (
          <p className="mt-2 text-[0.72rem] text-warn">
            Ignored unknown grades: {unknownGrades.join(", ")}
          </p>
        )}
        {uncounted.size > 0 && (
          <p className="mt-2 text-[0.72rem] text-fg-subtle">
            Not counted in your average: {[...uncounted].join(", ")}
          </p>
        )}
        {official !== undefined && hasTranscript && result.currentGpa !== official && (
          <p className="mt-2 text-[0.72rem] text-warn">
            The official program GPA differs from the synced course history. Projections use the
            synced courses.
          </p>
        )}
        {!hasTranscript && (
          <p className="mt-2 text-[0.72rem] text-fg-subtle">
            No transcript yet — the projection covers only the courses above.
          </p>
        )}
      </div>
      <p className="border-t border-line px-4 py-2 text-[0.68rem] text-fg-subtle">
        Calculated on this computer with {uni.shortName}'s{" "}
        {uni.percentGrades ? "percentage grades" : "grade-point table"}. Nothing here is saved.
      </p>
    </div>
  );
}

// ── Degree audit ─────────────────────────────────────────────────────────────
const REQ_STATUS: Readonly<
  Record<
    DegreeAuditRequirement["status"],
    {
      readonly label: string;
      readonly cls: string;
      readonly icon: ReactNode;
      readonly tone: "ok" | "accent" | "warn";
    }
  >
> = {
  complete: {
    label: "Complete",
    cls: "bg-ok-soft text-ok",
    icon: <BadgeCheck size={14} className="text-ok" />,
    tone: "ok",
  },
  in_progress: {
    label: "In progress",
    cls: "bg-brand-soft text-brand-ink",
    icon: <CircleDot size={14} className="text-brand-ink" />,
    tone: "accent",
  },
  incomplete: {
    label: "Incomplete",
    cls: "bg-warn-soft text-warn",
    icon: <CircleDashed size={14} className="text-warn" />,
    tone: "warn",
  },
};

/** Published progress of a requirement. With both counts, the bar follows the one further behind. */
export function requirementProgress(
  r: DegreeAuditRequirement,
): { readonly label: string; readonly ratio: number } | null {
  const labels: string[] = [];
  const ratios: number[] = [];
  const add = (earned: number, required: number, label: string) => {
    labels.push(label);
    ratios.push(required > 0 ? earned / required : r.status === "complete" ? 1 : 0);
  };
  if (r.requiredCredits !== undefined) {
    const earned = r.earnedCredits ?? 0;
    add(earned, r.requiredCredits, `${fmtCredits(earned)} / ${fmtCredits(r.requiredCredits)} cr`);
  }
  if (r.requiredCourses !== undefined) {
    const earned = r.earnedCourses ?? 0;
    add(
      earned,
      r.requiredCourses,
      `${earned} / ${r.requiredCourses} course${r.requiredCourses === 1 ? "" : "s"}`,
    );
  }
  return labels.length > 0 ? { label: labels.join(" · "), ratio: Math.min(...ratios) } : null;
}

function RequirementRow({ r }: { readonly r: DegreeAuditRequirement }) {
  const st = REQ_STATUS[r.status];
  const progress = requirementProgress(r);
  return (
    <li className="px-4 py-3">
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 flex-none">{st.icon}</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[0.8125rem] font-medium">{r.title}</span>
            <span className={cx("chip", st.cls)}>{st.label}</span>
            {progress && (
              <span className="nums ml-auto text-[0.72rem] text-fg-muted">{progress.label}</span>
            )}
          </div>
          {progress && <Progress value={progress.ratio} tone={st.tone} className="mt-2 h-1" />}
          {r.summary && (
            <p className="mt-1.5 font-mono text-[0.68rem] text-fg-subtle">{r.summary}</p>
          )}
          {r.remainingCourses.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-1">
              <span className="mr-1 text-[0.65rem] text-fg-subtle">Still needed</span>
              {r.remainingCourses.map((c) => (
                <span key={c} className="chip bg-surface-2 font-mono text-fg-muted">
                  {c}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </li>
  );
}

const REQ_FILTER_MIN = 6;

/** Case- and space-insensitive, so "sysc2310" finds "SYSC 2310". */
function requirementMatches(r: DegreeAuditRequirement, query: string): boolean {
  const q = query.toLowerCase();
  const qTight = q.replace(/\s+/g, "");
  return [r.title, r.summary ?? "", ...r.remainingCourses].some((text) => {
    const t = text.toLowerCase();
    return t.includes(q) || (qTight.length > 0 && t.replace(/\s+/g, "").includes(qTight));
  });
}

/** Why the audit section is empty. Never promises an audit Hayzen has no way to sync. */
export function emptyAuditMessage(uni: UniversityProfile, connected: boolean): string {
  if (!uni.audit)
    return `Hayzen can't sync a degree audit from ${uni.shortName}. Use the graduation planner below to draft future courses, and check requirements with your academic advisor.`;
  return connected
    ? "Connected, but no completed audit was found on your account yet. Open your degree audit portal, run a declared-program audit, then sync again."
    : "Your degree audit appears here once the audit platform is connected and synced.";
}

/** What will fill the page before anything has synced, naming only what this school supports. */
export function emptyDegreeMessage(uni: UniversityProfile): string {
  if (universityCapabilities(uni).officialGrades) {
    if (uni.audit)
      return "Your program, transcript and degree audit appear here after your SIS and audit are connected.";
    return uni.sis?.driver === "peoplesoft_cs" && !uni.sis.academicProgram
      ? "Your transcript appears here once your SIS is connected and has posted grades."
      : "Your program and transcript appear here after your SIS is connected.";
  }
  return uni.audit
    ? "Your degree audit appears here once it is connected and synced."
    : `Hayzen can't sync your program or transcript from ${uni.shortName} yet.`;
}

/** Schools with a student system whose audit does not report GPA or credit totals. */
const NO_AUDIT_TOTALS: ReadonlySet<string> = new Set(["concordia", "sheridan", "tmu", "ucalgary"]);

/** Keep existing audit placeholders except where the school's audit does not report these totals. */
export function showAuditStatistic(uni: UniversityProfile, value: number | undefined): boolean {
  return value !== undefined || (!NO_AUDIT_TOTALS.has(uni.id) && Boolean(uni.sis));
}

function DegreeAudit() {
  const semester = useSemester();
  const { settings, mode } = useHayzen();
  const audit = semester.degreeAudit;
  const [filter, setFilter] = useState<"all" | DegreeAuditRequirement["status"]>("all");
  const [query, setQuery] = useState("");
  const [completedPref, setCompletedPref] = useState<boolean | null>(null);
  if (!audit) {
    const auditConn = connectionOf(semester.connections, "uachieve_audit");
    const uni = getUniversity(semester.universityId);
    const auditUrl = auditEntryUrl(uni);
    const needsNotice = mode === "live" && awaitsNotice("uachieve_audit", uni, settings);
    return (
      <Section title="Degree audit" icon={<ListChecks size={13} />}>
        <EmptyNote
          action={
            needsNotice ? (
              <AuditNoticeControl universityId={uni.id} />
            ) : auditConn?.state === "connected" && auditUrl ? (
              <Button size="sm" variant="outline" onClick={() => openExternal(auditUrl)}>
                <ExternalLink size={12} /> Open degree audit
              </Button>
            ) : undefined
          }
        >
          {needsNotice
            ? `${uni.shortName} shows a notice before it opens your degree audit. Hayzen needs your OK before it syncs it.`
            : emptyAuditMessage(uni, auditConn?.state === "connected")}
        </EmptyNote>
      </Section>
    );
  }
  // Concordia, Sheridan, TMU and UIUC do not reliably publish the aggregate figures in their audit reports.
  const uni = getUniversity(semester.universityId);
  const expects = (value: number | undefined) => showAuditStatistic(uni, value);
  const counts = {
    complete: audit.requirements.filter((r) => r.status === "complete").length,
    in_progress: audit.requirements.filter((r) => r.status === "in_progress").length,
    incomplete: audit.requirements.filter((r) => r.status === "incomplete").length,
  };
  const showSearch = audit.requirements.length > REQ_FILTER_MIN;
  const q = showSearch ? query.trim() : "";
  const searching = q.length > 0;
  const byStatus =
    filter === "all" ? audit.requirements : audit.requirements.filter((r) => r.status === filter);
  const reqs = searching ? byStatus.filter((r) => requirementMatches(r, q)) : byStatus;
  // On "All", what's left to graduate leads; finished requirements fold away underneath.
  const remaining = reqs.filter((r) => r.status !== "complete");
  const done = reqs.filter((r) => r.status === "complete");
  const grouped = filter === "all" && remaining.length > 0 && done.length > 0;
  const completedOpen = searching || (completedPref ?? !(counts.complete > 3));

  return (
    <Section
      title="Degree audit"
      icon={<ListChecks size={13} />}
      aside={
        <span className="flex items-center gap-2">
          {audit.sourceId && <SourceChip sourceId={audit.sourceId} label="Audit report" />}
          {audit.runDate && <span className="nums">Run {recordDate(audit.runDate)}</span>}
        </span>
      }
    >
      <div className="card overflow-hidden">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-line px-4 py-3">
          <div className="min-w-0 flex-1 basis-56">
            <p className="truncate text-[0.8125rem] font-semibold">
              {audit.program ?? "Degree requirements"}
            </p>
            {audit.catalogYear && (
              <p className="text-[0.7rem] text-fg-subtle">Catalog {audit.catalogYear}</p>
            )}
          </div>
          {uni.id === "sheridan" && semester.profile?.professionalGpa !== undefined && (
            <Stat label="Professional GPA" value={fmtGpa(semester.profile.professionalGpa)} />
          )}
          {uni.id === "sheridan" && semester.profile?.breadthGpa !== undefined && (
            <Stat label="Breadth GPA" value={fmtGpa(semester.profile.breadthGpa)} />
          )}
          {audit.unitsCompletedPercent !== undefined && (
            <Stat label="Units completed" value={`${audit.unitsCompletedPercent}%`} tone="accent" />
          )}
          {audit.coursesCompletedPercent !== undefined && (
            <Stat label="Courses completed" value={`${audit.coursesCompletedPercent}%`} />
          )}
          {expects(audit.overallGpa) && (
            <Stat label="Overall GPA" value={fmtGpa(audit.overallGpa)} />
          )}
          {expects(audit.majorGpa) && <Stat label="Major GPA" value={fmtGpa(audit.majorGpa)} />}
          {expects(audit.earnedCredits ?? audit.requiredCredits) && (
            <Stat
              label="Credits"
              value={`${fmtCredits(audit.earnedCredits)} / ${fmtCredits(audit.requiredCredits)}`}
              sub={
                audit.inProgressCredits
                  ? `+${fmtCredits(audit.inProgressCredits)} in progress`
                  : undefined
              }
            />
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-1 gap-y-1.5 border-b border-line px-3 py-1.5">
          <div role="group" aria-label="Filter requirements" className="flex gap-1">
            {(
              [
                ["all", `All ${audit.requirements.length}`],
                ["incomplete", `Incomplete ${counts.incomplete}`],
                ["in_progress", `In progress ${counts.in_progress}`],
                ["complete", `Complete ${counts.complete}`],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                aria-pressed={filter === k}
                onClick={() => setFilter(k)}
                className={cx(
                  "nums rounded px-2 py-1 text-[0.72rem] font-medium transition-colors",
                  filter === k ? "bg-surface-3 text-fg" : "text-fg-subtle hover:text-fg",
                )}
              >
                {label}
              </button>
            ))}
          </div>
          {showSearch && (
            <div className="relative w-full sm:ml-auto sm:w-60">
              <Search
                size={12}
                aria-hidden
                className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-fg-subtle"
              />
              <input
                type="search"
                value={query}
                maxLength={120}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setQuery("");
                }}
                placeholder="Filter requirements or course code…"
                aria-label="Filter requirements or course code"
                className="field h-7 pl-6.5 text-[0.72rem] [&::-webkit-search-cancel-button]:hidden"
              />
            </div>
          )}
        </div>
        <ul className="divided">
          {(grouped ? remaining : reqs).map((r, i) => (
            <RequirementRow key={`${r.title}:${i}`} r={r} />
          ))}
          {grouped && (
            <>
              <li>
                <button
                  type="button"
                  aria-expanded={completedOpen}
                  onClick={() => setCompletedPref(!completedOpen)}
                  className="flex w-full cursor-pointer items-center gap-1.5 bg-surface-2/60 px-4 py-1.5 text-left text-[0.72rem] font-medium text-fg-muted transition-colors hover:bg-hover hover:text-fg"
                >
                  <ChevronRight
                    size={12}
                    className={cx("flex-none transition-transform", completedOpen && "rotate-90")}
                  />
                  Completed requirements{" "}
                  <span className="nums text-fg-subtle">({done.length})</span>
                </button>
              </li>
              {completedOpen &&
                done.map((r, i) => <RequirementRow key={`${r.title}:${i}`} r={r} />)}
            </>
          )}
          {reqs.length === 0 && (
            <li className="px-4 py-4 text-[0.75rem] text-fg-subtle">
              {searching ? `No requirements match “${q}”.` : "Nothing in this filter."}
            </li>
          )}
        </ul>
      </div>
    </Section>
  );
}

export default function DegreePage() {
  const semester = useSemester();
  const { mode } = useHayzen();
  const { setConnectOpen } = useUi();
  const nothing =
    !semester.profile && !semester.degreeAudit && (semester.transcript ?? []).length === 0;

  return (
    <div className="enter">
      <PageHeader
        title="Degree & Transcript"
        actions={
          <Link
            to="/ask"
            search={{
              q: "Using my degree audit and transcript, what should I take next term to stay on track?",
              send: true,
            }}
            className={buttonVariants({ size: "sm", variant: "outline" })}
          >
            <Sparkles size={13} /> Plan next term
          </Link>
        }
      />
      <HoldsBanner holds={semester.holds ?? []} />
      {nothing ? (
        <EmptyNote
          className="mb-7"
          action={
            mode === "live" ? (
              <Button size="sm" onClick={() => setConnectOpen(true)}>
                Connect your university
              </Button>
            ) : undefined
          }
        >
          {emptyDegreeMessage(getUniversity(semester.universityId))}
        </EmptyNote>
      ) : (
        <ProfileCard />
      )}
      <div className="grid grid-cols-1 gap-x-6 @min-[58rem]/page:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0">
          <DegreeAudit />
          <Transcript />
        </div>
        <div className="min-w-0">
          <div className="@min-[58rem]/page:sticky @min-[58rem]/page:top-0">
            <CgpaSimulator />
          </div>
        </div>
      </div>
      <GraduationPlanner
        key={`${semester.origin}:${semester.universityId}`}
        audit={semester.degreeAudit}
        transcript={semester.transcript}
        currentTerm={semester.termLabel}
        semesters={getUniversity(semester.universityId).semesters}
      />
    </div>
  );
}
