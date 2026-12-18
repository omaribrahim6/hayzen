import { useMemo, useRef, useState } from "react";
import {
  GraduationPlanSchema,
  PlannerCourseCodeSchema,
  type DegreeAuditSummary,
  type DegreeRuleGraph,
  type GraduationPlan,
  type TranscriptCourse,
} from "@hayzen/contracts";
import {
  auditCreditGaps,
  checkGraduationPlan,
  degreeFacts,
  plannerCourseCode,
  plannerTerm,
  type DegreeRuleResult,
} from "@hayzen/core";
import { CalendarRange, ChevronDown, ListChecks, Plus, X } from "lucide-react";
import { Button } from "~/components/ui/button";

type DraftCourse = {
  id: number;
  code: string;
  credits: string;
  rule: "unknown" | "none" | "all" | "choose";
  needs: string;
  count: string;
};
type DraftTerm = { id: number; label: string; courses: DraftCourse[] };

const seasons = ["Winter", "Spring", "Summer", "Fall"];
function nextLabel(label: string): string {
  const known = plannerTerm(label);
  if (known) {
    const order = known.order + 1;
    return `${seasons[order % 4]} ${Math.floor(order / 4)}`;
  }
  const current = new Date();
  const season = Math.floor(current.getMonth() / 3);
  return `${seasons[(season + 1) % 4]} ${current.getFullYear() + (season === 3 ? 1 : 0)}`;
}

function draftToPlan(terms: DraftTerm[]): { plan?: GraduationPlan; issues: string[] } {
  const issues: string[] = [];
  const prerequisites: GraduationPlan["prerequisites"] = [];
  const planTerms = terms.map((t) => ({
    label: t.label,
    courses: t.courses.flatMap((c) => {
      if (!c.code.trim()) {
        if (c.needs || c.credits || c.rule !== "unknown")
          issues.push(`Enter the course code in ${t.label || "the undated term"}.`);
        return [];
      }
      const course = PlannerCourseCodeSchema.safeParse(c.code);
      if (!course.success) {
        issues.push(`“${c.code}” is not one exact course code.`);
        return [];
      }
      const credits = c.credits.trim() ? Number(c.credits) : undefined;
      if (credits !== undefined && (!Number.isFinite(credits) || credits <= 0 || credits > 20))
        issues.push(`Enter credits between 0 and 20 for ${course.data}, or leave blank.`);
      if (c.rule === "none") prerequisites.push({ code: course.data, rule: null });
      if (c.rule === "all" || c.rule === "choose") {
        const children = c.needs
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean);
        const count = c.rule === "choose" ? Number(c.count) : children.length;
        if (
          !children.length ||
          children.length > 40 ||
          children.some((x) => !PlannerCourseCodeSchema.safeParse(x).success)
        )
          issues.push(
            `Enter exact prerequisite course codes for ${course.data}, separated by commas.`,
          );
        else if (!Number.isInteger(count) || count < 1 || count > children.length)
          issues.push(`Choose a valid prerequisite count for ${course.data}.`);
        else {
          const ids = children.map((_s, i) => `r${i}`);
          const rule: DegreeRuleGraph = {
            root: "root",
            rules: [
              c.rule === "all"
                ? { id: "root", kind: "all_of", children: ids }
                : { id: "root", kind: "n_of", children: ids, count },
              ...children.map((code, i) => ({ id: ids[i]!, kind: "course" as const, code })),
            ],
          };
          prerequisites.push({ code: course.data, rule });
        }
      }
      return [{ code: course.data, ...(credits !== undefined ? { credits } : {}) }];
    }),
  }));
  if (issues.length) return { issues };
  const parsed = GraduationPlanSchema.safeParse({ terms: planTerms, prerequisites });
  return parsed.success
    ? { plan: parsed.data, issues: [] }
    : {
        issues: [
          "Use a dated term label and keep the draft to at most twelve terms, twelve courses per term, and sixty explicit rules.",
        ],
      };
}

const statusText = {
  met: "Matches entered rule",
  planned: "Depends on earlier draft",
  unmet: "Prerequisite not evidenced",
  unknown: "Needs verification",
  cycle: "Circular rule",
  already_earned: "Already earned",
} as const;

const field = "field w-full text-xs";

function RuleEvidence({ evidence }: { readonly evidence: DegreeRuleResult }) {
  return (
    <li className="my-1">
      <strong>{evidence.label}:</strong> {evidence.detail}
      {evidence.children && (
        <ul className="ml-3 border-l border-line pl-2">
          {evidence.children.map((child, i) => (
            <RuleEvidence key={i} evidence={child} />
          ))}
        </ul>
      )}
    </li>
  );
}

export function GraduationPlanner({
  audit,
  transcript,
  currentTerm,
}: {
  audit: DegreeAuditSummary | undefined;
  transcript: readonly TranscriptCourse[];
  currentTerm: string;
}) {
  const serial = useRef(2);
  const [expanded, setExpanded] = useState(false);
  const [terms, setTerms] = useState<DraftTerm[]>(() => [
    { id: 1, label: nextLabel(currentTerm), courses: [] },
  ]);
  const [selectedTerm, setSelectedTerm] = useState(1);
  const gaps = useMemo(() => auditCreditGaps(audit), [audit]);
  const preview = useMemo(() => {
    const { plan, issues } = draftToPlan(terms);
    if (!plan) return { issues, terms: [] };
    return checkGraduationPlan(plan, degreeFacts(transcript, audit), currentTerm);
  }, [terms, transcript, audit, currentTerm]);
  const resultByTerm = new Map(
    preview.terms.map((t) => [
      t.label,
      new Map(t.courses.map((c) => [plannerCourseCode(c.code), c])),
    ]),
  );
  const selectedDraft = terms.find((t) => t.id === selectedTerm) ?? terms[0];
  function update(id: number, patch: Partial<DraftTerm>) {
    setTerms((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  }
  function patchCourse(termId: number, id: number, patch: Partial<DraftCourse>) {
    setTerms((prev) =>
      prev.map((t) =>
        t.id === termId
          ? { ...t, courses: t.courses.map((c) => (c.id === id ? { ...c, ...patch } : c)) }
          : t,
      ),
    );
  }
  function addCourse(termId: number, code = "") {
    const id = serial.current++;
    setTerms((prev) =>
      prev.map((t) =>
        t.id === termId && t.courses.length < 12
          ? {
              ...t,
              courses: [
                ...t.courses,
                { id, code, credits: "", rule: "unknown", needs: "", count: "1" },
              ],
            }
          : t,
      ),
    );
  }
  return (
    <section
      id="graduation-plan"
      aria-labelledby="graduation-title"
      className="card mb-6 overflow-hidden"
    >
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls="graduation-planner-panel"
        onClick={() => setExpanded(!expanded)}
        className="flex w-full items-start gap-3 px-4 py-4 text-left hover:bg-hover"
      >
        <span className="mt-0.5 rounded-lg bg-brand-soft p-2 text-brand-ink">
          <CalendarRange size={17} />
        </span>
        <span className="grow">
          <span id="graduation-title" className="block text-sm font-semibold text-fg">
            Graduation planner
          </span>
          <span className="mt-0.5 block text-xs text-fg-muted">
            Map future terms, test prerequisites, and see gaps in your audit.
          </span>
        </span>
        <ChevronDown className={expanded ? "mt-1 rotate-180" : "mt-1"} size={15} aria-hidden />
      </button>
      {expanded && (
        <div id="graduation-planner-panel" className="space-y-4 border-t border-line px-4 py-4">
          <p className="text-xs text-fg-muted">
            This is a what-if draft, not registration or graduation clearance. Enter rules from your
            academic calendar. Unknown rules never count as satisfied. This draft resets when you
            leave Degree.
          </p>
          <details className="rounded-lg border border-line p-3">
            <summary className="flex cursor-pointer items-center gap-2 text-sm font-medium">
              <ListChecks size={15} /> Open requirements &amp; credit gaps
            </summary>
            {gaps.length ? (
              <>
                <p className="mb-2 mt-2 text-xs text-fg-muted">
                  From your last synced audit. Course codes here are possibilities, not confirmed
                  electives or prerequisites.
                </p>
                <label className="mb-2 flex items-center gap-2 text-xs text-fg-muted">
                  Add suggestions to
                  <select
                    value={selectedDraft?.id ?? ""}
                    onChange={(e) => setSelectedTerm(Number(e.target.value))}
                    className="field w-36 text-xs"
                  >
                    {terms.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label || "Undated term"}
                      </option>
                    ))}
                  </select>
                </label>
                <ul className="divided">
                  {gaps.map((r, i) => (
                    <li key={i} className="py-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="font-medium">{r.title}</span>
                        <span className="text-fg-muted">
                          {r.remainingCredits === null
                            ? "Credit gap not published"
                            : r.remainingCredits === 0
                              ? "No numeric gap shown"
                              : `${r.remainingCredits} credits left`}
                        </span>
                      </div>
                      {r.portalSummary && <p className="mt-1 text-fg-muted">{r.portalSummary}</p>}
                      {r.possibleCourses.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1">
                          {r.possibleCourses.map((code) =>
                            PlannerCourseCodeSchema.safeParse(code).success ? (
                              <Button
                                key={code}
                                size="compact"
                                variant="outline"
                                disabled={
                                  !selectedDraft ||
                                  selectedDraft.courses.length >= 12 ||
                                  terms.some((t) =>
                                    t.courses.some(
                                      (c) => plannerCourseCode(c.code) === plannerCourseCode(code),
                                    ),
                                  )
                                }
                                onClick={() => selectedDraft && addCourse(selectedDraft.id, code)}
                                aria-label={`Draft ${code} in ${selectedDraft?.label ?? "term"}`}
                              >
                                <Plus size={12} /> {code}
                              </Button>
                            ) : (
                              <span key={code} className="chip">
                                {code}
                              </span>
                            ),
                          )}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="mt-2 text-xs text-fg-muted">
                {audit
                  ? "No open requirements were published in the synced audit."
                  : "Sync a degree audit to see official credit gaps. You can still build a draft."}
              </p>
            )}
          </details>
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Future terms</h2>
            <Button
              size="compact"
              variant="outline"
              disabled={terms.length >= 12}
              onClick={() => {
                const id = serial.current++;
                const last = [...terms]
                  .sort(
                    (a, b) =>
                      (plannerTerm(a.label)?.order ?? 0) - (plannerTerm(b.label)?.order ?? 0),
                  )
                  .at(-1);
                setTerms([
                  ...terms,
                  { id, label: nextLabel(last?.label ?? currentTerm), courses: [] },
                ]);
                setSelectedTerm(id);
              }}
            >
              <Plus size={13} /> Add term
            </Button>
          </div>
          {preview.issues.length > 0 && (
            <ul
              aria-live="polite"
              className="rounded-md border border-warn/40 bg-warn-soft p-2 text-xs text-warn"
            >
              {preview.issues.map((text, i) => (
                <li key={i}>{text}</li>
              ))}
            </ul>
          )}
          <div className="space-y-3">
            {terms.map((t) => {
              const canonical = plannerTerm(t.label)?.label;
              return (
                <fieldset
                  key={t.id}
                  className="min-w-0 space-y-2 rounded-lg border border-line p-3"
                >
                  <legend className="px-1 text-xs font-semibold">
                    {canonical ?? "Draft term"}
                  </legend>
                  <div className="flex flex-wrap items-end gap-2">
                    <label className="min-w-24 grow text-xs text-fg-muted">
                      Semester
                      <input
                        className={field}
                        value={t.label}
                        maxLength={40}
                        onChange={(e) => update(t.id, { label: e.target.value })}
                        placeholder="Fall 2027"
                      />
                    </label>
                    <Button
                      size="compact"
                      variant="outline"
                      type="button"
                      disabled={t.courses.length >= 12}
                      onClick={() => addCourse(t.id)}
                    >
                      <Plus size={13} /> Add course
                    </Button>
                    {terms.length > 1 && (
                      <Button
                        size="compact"
                        variant="ghost"
                        type="button"
                        aria-label={`Remove ${t.label || "undated term"}`}
                        onClick={() => setTerms(terms.filter((x) => x.id !== t.id))}
                      >
                        <X size={14} />
                      </Button>
                    )}
                  </div>
                  {!t.courses.length && (
                    <p className="py-1 text-xs text-fg-muted">No courses drafted yet.</p>
                  )}
                  {t.courses.map((c, i) => {
                    const result =
                      canonical && resultByTerm.get(canonical)?.get(plannerCourseCode(c.code));
                    return (
                      <div key={c.id} className="rounded-md bg-surface-2 px-2 py-2">
                        <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] items-end gap-2">
                          <label className="text-xs text-fg-muted">
                            Course code
                            <input
                              className={field}
                              value={c.code}
                              maxLength={32}
                              placeholder="EXAM 101"
                              onChange={(e) => patchCourse(t.id, c.id, { code: e.target.value })}
                            />
                          </label>
                          <label className="text-xs text-fg-muted">
                            Credits (optional)
                            <input
                              className={field}
                              type="number"
                              value={c.credits}
                              min="0.001"
                              max="20"
                              step="any"
                              onChange={(e) => patchCourse(t.id, c.id, { credits: e.target.value })}
                            />
                          </label>
                          <Button
                            variant="ghost"
                            size="compact"
                            type="button"
                            aria-label={`Remove ${c.code || `course ${i + 1}`}`}
                            onClick={() =>
                              update(t.id, { courses: t.courses.filter((x) => x.id !== c.id) })
                            }
                          >
                            <X size={14} />
                          </Button>
                        </div>
                        <details className="mt-2 text-xs">
                          <summary className="cursor-pointer text-fg-muted">
                            Prerequisite rule ·{" "}
                            {c.rule === "unknown" ? "not entered" : "entered by you"}
                          </summary>
                          <div className="mt-2 space-y-2">
                            <label className="block text-fg-muted">
                              Rule
                              <select
                                className={field}
                                value={c.rule}
                                onChange={(e) =>
                                  patchCourse(t.id, c.id, {
                                    rule: e.target.value as DraftCourse["rule"],
                                  })
                                }
                              >
                                <option value="unknown">Not known</option>
                                <option value="none">Calendar lists none</option>
                                <option value="all">All listed courses</option>
                                <option value="choose">Choose N of listed courses</option>
                              </select>
                            </label>
                            {(c.rule === "all" || c.rule === "choose") && (
                              <label className="block text-fg-muted">
                                Prerequisite course codes (comma separated)
                                <input
                                  className={field}
                                  placeholder="EXAM 101, EXAM 120"
                                  value={c.needs}
                                  maxLength={1000}
                                  onChange={(e) =>
                                    patchCourse(t.id, c.id, { needs: e.target.value })
                                  }
                                />
                              </label>
                            )}
                            {c.rule === "choose" && (
                              <label className="block text-fg-muted">
                                Number required
                                <input
                                  className={field}
                                  type="number"
                                  min="1"
                                  max="40"
                                  step="1"
                                  value={c.count}
                                  onChange={(e) =>
                                    patchCourse(t.id, c.id, { count: e.target.value })
                                  }
                                />
                              </label>
                            )}
                          </div>
                        </details>
                        {result && (
                          <p aria-live="polite" className="mt-2 text-xs text-fg-muted">
                            <strong className={result.state === "met" ? "text-ok" : "text-fg"}>
                              {statusText[result.state]}:
                            </strong>{" "}
                            {result.detail}
                          </p>
                        )}
                        {result && result.evidence?.children?.length ? (
                          <details className="mt-1 text-xs text-fg-muted">
                            <summary className="cursor-pointer">See the rule check</summary>
                            <ul>
                              <RuleEvidence evidence={result.evidence} />
                            </ul>
                          </details>
                        ) : null}
                      </div>
                    );
                  })}
                </fieldset>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
