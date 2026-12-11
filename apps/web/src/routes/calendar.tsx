import type { Assessment, ClassMeeting, Course, ExamEvent, IsoDate } from "@hayzen/contracts";
import {
  addCalendarDays,
  classifyUrgency,
  clockToMinutes,
  computeWorkloadHeatmap,
  dueCalendarDate,
  dueSortKeyMs,
  getLocalParts,
  type WorkloadWeekBucket,
} from "@hayzen/core";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { CalendarDays, CalendarPlus, ChevronLeft, ChevronRight, Flame, MapPin, Timer } from "lucide-react";
import { useMemo, useState } from "react";
import { CourseTag, EmptyNote, HandInTag, PageHeader, Section, SourceChip, UrgencyTag } from "~/components/bits";
import { Button } from "~/components/ui/button";
import { COURSE_COLOR, countdownLabel, cx, daysBetween, durationLabel, formatDay, MEETING_KIND_SHORT, meetingOccursOn, WEEK_ORDER, weekdayOf, clockLabel, dueLabel, submittedLabel } from "~/lib/format";
import { useCalendarExport } from "~/lib/calendarExport";
import { monthStart, monthWeeks } from "~/lib/month";
import { examCourse } from "~/lib/schedule";
import { useHayzen, useNow, useSemester } from "~/state/store";
import { ExamConflictList, SubmitButton, useUpcomingExamConflicts } from "./today";

interface DayPlan {
  readonly date: IsoDate;
  readonly meetings: ReadonlyArray<ClassMeeting>;
  readonly due: ReadonlyArray<Assessment>;
  readonly exams: ReadonlyArray<ExamEvent>;
}

function usePlanner(start: IsoDate, days: number): DayPlan[] {
  const semester = useSemester();
  return useMemo(() => {
    const dueByDate = new Map<string, Assessment[]>();
    for (const a of semester.assessments) {
      if (!a.due || a.state === "excused") continue;
      const d = dueCalendarDate(a.due);
      const list = dueByDate.get(d) ?? [];
      list.push(a);
      dueByDate.set(d, list);
    }
    return Array.from({ length: days }, (_, i) => {
      const date = addCalendarDays(start, i);
      return {
        date,
        meetings: semester.meetings.filter((m) => meetingOccursOn(m, date)).sort((a, b) => clockToMinutes(a.startTime) - clockToMinutes(b.startTime)),
        due: (dueByDate.get(date) ?? []).sort((a, b) => dueSortKeyMs(a.due) - dueSortKeyMs(b.due)),
        exams: (semester.exams ?? []).filter((e) => e.date === date),
      };
    });
  }, [semester, start, days]);
}

function isDone(a: Assessment): boolean {
  return a.state === "submitted" || a.state === "graded" || a.score !== null;
}

/** Saturday/Sunday columns appear only when something happens then (classes, exams or deadlines). */
function hasWeekendItems(plan: ReadonlyArray<DayPlan>): boolean {
  return plan.slice(5).some((d) => d.meetings.length > 0 || d.exams.length > 0 || d.due.length > 0);
}

// ── Weekly timetable ─────────────────────────────────────────────────────────
const HOUR_PX = 44;
const DAY_START = 8;
const DAY_END = 21;

function hourLabel(h: number): string {
  return `${String(h).padStart(2, "0")}:00`;
}

function Timetable({ start, today, courses }: { readonly start: IsoDate; readonly today: IsoDate; readonly courses: ReadonlyMap<string, Course> }) {
  const plan = usePlanner(start, 7);
  const now = useNow();
  const semester = useSemester();
  const { settings } = useHayzen();
  const tz = settings?.timezone ?? "America/Toronto";
  const local = getLocalParts(now, tz);
  const blocks = plan.flatMap((d) => [...d.meetings.map((m) => [m.startTime, m.endTime] as const), ...d.exams.map((e) => [e.startTime, e.endTime] as const)]);
  const firstHour = Math.min(DAY_START, ...blocks.map(([s]) => Math.floor(clockToMinutes(s) / 60)));
  const lastHour = Math.max(DAY_END, ...blocks.map(([, e]) => Math.ceil(clockToMinutes(e) / 60)));
  const hours = Array.from({ length: lastHour - firstHour }, (_, i) => firstHour + i);
  const days = hasWeekendItems(plan) ? plan : plan.slice(0, 5);
  const anyDue = days.some((d) => d.due.length > 0);

  return (
    <div className="card overflow-x-auto">
      <div className="min-w-[680px]" style={{ display: "grid", gridTemplateColumns: `3.25rem repeat(${days.length}, minmax(0, 1fr))` }}>
        <div className="border-b border-line" />
        {days.map((d) => (
          <div key={d.date} className={cx("flex items-baseline gap-1.5 border-b border-l border-line px-2.5 py-2", d.date === today && "bg-brand-soft")}>
            <span className={cx("text-[0.72rem] font-medium uppercase tracking-wide", d.date === today ? "text-brand-ink" : "text-fg-subtle")}>{weekdayOf(d.date)}</span>
            <span className={cx("nums text-[0.95rem] font-semibold", d.date === today && "text-brand-ink")}>{Number(d.date.slice(8))}</span>
          </div>
        ))}

        {anyDue && (
          <>
            <div className="eyebrow border-b border-line px-1.5 py-1.5 text-[0.58rem]">Due</div>
            {days.map((d) => (
              <div key={d.date} className="min-h-8 space-y-1 border-b border-l border-line p-1">
                {d.due.map((a) => {
                  const course = courses.get(a.courseId);
                  const u = classifyUrgency(a, now, tz);
                  const handedIn = submittedLabel(a, tz);
                  return (
                    <Link
                      key={a.id}
                      to="/courses/$courseId"
                      params={{ courseId: a.courseId }}
                      title={`${course?.code ?? ""} ${a.title} · ${dueLabel(a.due, now, a.due?.tz)}${handedIn ? ` · ${handedIn}` : ""}`}
                      className={cx(
                        "block truncate rounded border-l-2 px-1.5 py-0.5 text-[0.68rem] leading-tight",
                        isDone(a)
                          ? "border-fg-subtle bg-surface-2 text-fg-subtle line-through"
                          : u.missed || a.state === "missed"
                            ? "border-line-strong bg-surface-2 text-fg-subtle opacity-70"
                            : u.status === "overdue" || u.status === "due_today"
                              ? "border-bad bg-bad-soft text-bad"
                              : u.status === "due_soon"
                                ? "border-warn bg-warn-soft text-warn"
                                : "border-line-strong bg-surface-2 text-fg-muted",
                      )}
                    >
                      <span className="font-mono font-semibold">{course?.code}</span> {a.title}
                    </Link>
                  );
                })}
              </div>
            ))}
          </>
        )}

        <div className="relative" style={{ height: hours.length * HOUR_PX }}>
          {hours.map((h, i) => (
            <span key={h} className="nums absolute right-1.5 -translate-y-1/2 font-mono text-[0.6rem] text-fg-subtle" style={{ top: i * HOUR_PX }}>
              {i === 0 ? "" : hourLabel(h)}
            </span>
          ))}
        </div>
        {days.map((d) => (
          <div key={d.date} className={cx("relative border-l border-line", d.date === today && "bg-brand-soft/40")} style={{ height: hours.length * HOUR_PX }}>
            {hours.map((h, i) => (
              <div key={h} className="absolute inset-x-0 border-t border-line" style={{ top: i * HOUR_PX }} />
            ))}
            {d.meetings.map((m) => {
              const course = courses.get(m.courseId);
              const top = ((clockToMinutes(m.startTime) - firstHour * 60) / 60) * HOUR_PX;
              const height = Math.max(22, ((clockToMinutes(m.endTime) - clockToMinutes(m.startTime)) / 60) * HOUR_PX - 2);
              const color = course ? COURSE_COLOR[course.color] : null;
              return (
                <div
                  key={m.id}
                  className={cx(
                    "absolute inset-x-1 overflow-hidden rounded-md border-l-[3px] px-1.5 py-1 text-[0.68rem] leading-tight",
                    color ? `${color.soft} ${color.text}` : "bg-surface-2 text-fg-muted",
                  )}
                  style={{ top: top + 1, height, borderLeftColor: "currentColor" }}
                  title={`${course?.code ?? m.courseCode ?? ""} ${m.kind} ${clockLabel(m.startTime)}–${clockLabel(m.endTime)}${m.location ? ` · ${m.location}` : ""}${m.instructor ? ` · ${m.instructor}` : ""}`}
                >
                  <div className="flex items-center gap-1">
                    <span className="truncate font-mono font-bold">{course?.code ?? m.courseCode}</span>
                    <span className="flex-none rounded bg-black/10 px-1 font-mono text-[0.56rem] font-semibold dark:bg-white/10">{MEETING_KIND_SHORT[m.kind]}</span>
                  </div>
                  {height > 34 && m.location && <div className="mt-0.5 truncate text-fg">{m.location}</div>}
                  {height > 52 && m.instructor && <div className="truncate text-fg-muted">{m.instructor}</div>}
                </div>
              );
            })}
            {d.exams.map((e) => {
              const top = ((clockToMinutes(e.startTime) - firstHour * 60) / 60) * HOUR_PX;
              const height = Math.max(26, ((clockToMinutes(e.endTime) - clockToMinutes(e.startTime)) / 60) * HOUR_PX - 2);
              return (
                <div
                  key={e.id}
                  className="absolute inset-x-1 z-[5] overflow-hidden rounded-md border border-warn/50 bg-warn-soft px-1.5 py-1 text-[0.68rem] leading-tight text-warn [background-image:repeating-linear-gradient(135deg,transparent_0_6px,color-mix(in_srgb,var(--warn)_10%,transparent)_6px_12px)]"
                  style={{ top: top + 1, height }}
                  title={`${e.courseCode} ${e.examType} exam ${clockLabel(e.startTime)}–${clockLabel(e.endTime)}${e.location ? ` · ${e.location}` : ""}${e.rows ? ` · Rows ${e.rows}` : ""}`}
                >
                  <div className="flex items-center gap-1">
                    <span className="truncate font-mono font-bold">{e.courseCode}</span>
                    <span className="flex-none rounded bg-warn px-1 text-[0.56rem] font-bold text-bg">EXAM</span>
                  </div>
                  {height > 34 && <div className="mt-0.5 truncate text-fg">{e.delivery === "online" ? "Online" : (e.location ?? "Room TBA")}</div>}
                  {height > 52 && e.rows && <div className="truncate text-fg-muted">Rows {e.rows}</div>}
                </div>
              );
            })}
            {d.date === today && local.minutesOfDay >= firstHour * 60 && local.minutesOfDay <= lastHour * 60 && (
              <div className="absolute inset-x-0 z-10 h-px bg-bad" style={{ top: ((local.minutesOfDay - firstHour * 60) / 60) * HOUR_PX }} aria-label="Now">
                <span className="absolute -left-1 -top-[3px] size-[7px] rounded-full bg-bad" />
              </div>
            )}
          </div>
        ))}
      </div>
      {semester.meetings.length === 0 && (
        <p className="border-t border-line px-4 py-3 text-[0.75rem] text-fg-subtle">No class meetings yet. Your SIS timetable fills this grid after you connect and sync.</p>
      )}
    </div>
  );
}

// ── Agenda ───────────────────────────────────────────────────────────────────
function Agenda({ start, today, courses }: { readonly start: IsoDate; readonly today: IsoDate; readonly courses: ReadonlyMap<string, Course> }) {
  const plan = usePlanner(start, 14);
  const now = useNow();
  const semester = useSemester();
  const { settings } = useHayzen();
  const tz = settings?.timezone ?? "America/Toronto";
  const busy = plan.filter((d) => d.meetings.length > 0 || d.due.length > 0 || d.exams.length > 0);
  if (busy.length === 0) return <EmptyNote>Nothing scheduled in these two weeks.</EmptyNote>;
  return (
    <ol className="space-y-4">
      {busy.map((day) => (
        <li key={day.date} className="grid gap-x-5 gap-y-1.5 sm:grid-cols-[7.5rem_minmax(0,1fr)]">
          <div className="sm:pt-2">
            <div className={cx("text-[0.8125rem] font-semibold", day.date === today && "text-brand-ink")}>{day.date === today ? "Today" : formatDay(day.date, { weekday: "long" })}</div>
            <div className="nums text-[0.7rem] text-fg-subtle">{formatDay(day.date, { month: "short", day: "numeric" })}</div>
          </div>
          <ul className="card divided overflow-hidden">
            {day.exams.map((e) => (
              <li key={e.id} className="flex items-center gap-3 bg-warn-soft/60 px-3.5 py-2">
                <span className="nums w-[4.4rem] flex-none text-[0.75rem] font-semibold text-warn">{clockLabel(e.startTime)}</span>
                <span className="min-w-0 flex-1 truncate text-[0.8125rem] font-medium">
                  {e.examType} exam <span className="text-fg-subtle">· {e.delivery === "online" ? "Online" : (e.location ?? "Room TBA")}{e.rows ? ` · Rows ${e.rows}` : ""}</span>
                </span>
                <CourseTag course={examCourse(semester, e)} code={e.courseCode} />
              </li>
            ))}
            {day.due.map((a) => {
              const u = classifyUrgency(a, now, tz);
              return (
                <li key={a.id} className={cx("group flex items-center gap-3 px-3.5 py-2", (isDone(a) || u.missed || a.state === "missed") && "opacity-55")}>
                  <span className="nums w-[4.4rem] flex-none text-[0.75rem] font-medium">
                    {a.due && !a.due.dateOnly ? dueLabel(a.due, now, a.due.tz).split(" · ")[1] : "Due"}
                  </span>
                  <Link to="/courses/$courseId" params={{ courseId: a.courseId }} className="min-w-0 flex-1 truncate text-[0.8125rem] font-medium hover:text-brand-ink">
                    {a.title}
                  </Link>
                  <CourseTag course={courses.get(a.courseId)} />
                  {isDone(a) ? <HandInTag assessment={a} /> : <UrgencyTag urgency={u.status} daysUntil={u.daysUntil} />}
                  {!isDone(a) && !u.missed && a.state !== "missed" && a.submittable !== false && <SubmitButton assessment={a} />}
                </li>
              );
            })}
            {day.meetings.map((m) => (
              <li key={m.id} className="flex items-center gap-3 px-3.5 py-2 text-[0.8125rem]">
                <span className="nums w-[4.4rem] flex-none text-[0.75rem] text-fg-subtle">{clockLabel(m.startTime)}</span>
                <span className="min-w-0 flex-1 truncate text-fg-muted">
                  <span className="font-mono text-[0.68rem]">{MEETING_KIND_SHORT[m.kind]}</span>
                  {m.location && <span className="text-fg-subtle"> · {m.location}</span>}
                </span>
                <CourseTag course={courses.get(m.courseId)} code={m.courseCode} />
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  );
}

// ── Month ────────────────────────────────────────────────────────────────────
const MONTH_CELL_ITEMS = 3;

/** Deadlines and exams on a month grid. Classes repeat every week, so they stay in the timetable. */
function MonthGrid({ first, today, courses, onPickWeek }: { readonly first: IsoDate; readonly today: IsoDate; readonly courses: ReadonlyMap<string, Course>; readonly onPickWeek: (date: IsoDate) => void }) {
  const weeks = monthWeeks(first);
  const plan = usePlanner(weeks[0]![0]!, weeks.length * 7);
  const semester = useSemester();
  const byDate = new Map(plan.map((d) => [d.date, d]));
  const month = first.slice(0, 7);
  return (
    <div className="card overflow-hidden">
      <div className="grid grid-cols-7 border-b border-line bg-surface-2/50 text-[0.6875rem] font-semibold uppercase tracking-wide text-fg-subtle">
        {WEEK_ORDER.map((d) => (
          <div key={d} className="px-2 py-1.5">
            {d}
          </div>
        ))}
      </div>
      {weeks.map((week) => (
        <div key={week[0]} className="grid grid-cols-7 border-b border-line last:border-b-0">
          {week.map((date) => {
            const day = byDate.get(date);
            const items = [
              ...(day?.exams ?? []).map((e) => ({ key: e.id, exam: true, code: e.courseCode, label: e.examType, course: examCourse(semester, e), done: false })),
              ...(day?.due ?? []).map((a) => ({ key: a.id, exam: false, code: courses.get(a.courseId)?.code, label: a.title, course: courses.get(a.courseId), done: isDone(a) })),
            ];
            const inMonth = date.startsWith(month);
            return (
              <div key={date} className={cx("min-h-[6.5rem] border-r border-line p-1.5 last:border-r-0", !inMonth && "bg-surface-2/40")}>
                <button
                  type="button"
                  onClick={() => onPickWeek(date)}
                  title="Open this week"
                  className={cx(
                    "nums mb-1 grid size-6 cursor-pointer place-items-center rounded-full text-[0.75rem] font-medium hover:bg-hover",
                    date === today ? "bg-brand text-white hover:bg-brand" : inMonth ? "text-fg" : "text-fg-subtle",
                  )}
                >
                  {Number(date.slice(8, 10))}
                </button>
                <ul className="space-y-0.5">
                  {items.slice(0, MONTH_CELL_ITEMS).map((it) => (
                    <li
                      key={it.key}
                      title={[it.code, it.label].filter(Boolean).join(" ")}
                      className={cx(
                        "flex items-center truncate rounded px-1 py-px text-[0.6875rem] leading-snug",
                        it.exam ? "bg-warn-soft font-semibold text-warn" : it.course ? COURSE_COLOR[it.course.color].chip : "bg-surface-2 text-fg-muted",
                        it.done && "line-through opacity-50",
                      )}
                    >
                      <span className="truncate">
                        {it.code && <span className="font-mono font-semibold">{it.code} </span>}
                        {it.label}
                      </span>
                    </li>
                  ))}
                  {items.length > MONTH_CELL_ITEMS && <li className="px-1 text-[0.6875rem] text-fg-subtle">+{items.length - MONTH_CELL_ITEMS} more</li>}
                </ul>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

// ── Upcoming crunch & exam conflicts ─────────────────────────────────────────
const LEVEL_STYLE: Readonly<Record<WorkloadWeekBucket["level"], { readonly label: string; readonly chip: string; readonly bar: string }>> = {
  light: { label: "Light", chip: "bg-surface-2 text-fg-subtle", bar: "bg-line-strong" },
  moderate: { label: "Moderate", chip: "bg-info-soft text-info", bar: "bg-info" },
  heavy: { label: "Heavy", chip: "bg-warn-soft text-warn", bar: "bg-warn" },
  crunch: { label: "Crunch", chip: "bg-bad-soft text-bad", bar: "bg-bad" },
};

/**
 * The next four weeks of deadlines and exams, bucketed by `computeWorkloadHeatmap`, plus any
 * exam conflicts. Renders nothing when every week is light and no exams collide.
 */
function CrunchStrip() {
  const semester = useSemester();
  const now = useNow();
  const { settings } = useHayzen();
  const tz = settings?.timezone ?? "America/Toronto";
  const weeks = useMemo(() => computeWorkloadHeatmap(semester, now, tz, 4), [semester, now, tz]);
  const conflicts = useUpcomingExamConflicts();
  const busy = weeks.some((w) => w.level === "heavy" || w.level === "crunch");
  if (!busy && conflicts.length === 0) return null;

  return (
    <Section
      title="Upcoming crunch & exam conflicts"
      icon={<Flame size={13} />}
      aside={<span>next 4 weeks</span>}
    >
      <div className="card overflow-hidden">
        <ol className="grid grid-cols-2 gap-px bg-line lg:grid-cols-4">
          {weeks.map((w, i) => {
            const style = LEVEL_STYLE[w.level];
            const quiet = w.level === "light" || w.level === "moderate";
            const assessments = w.items.length - w.examCount;
            return (
              <li key={w.weekStart} className={cx("relative min-w-0 bg-surface px-3 py-2.5", quiet && "text-fg-muted")}>
                <span aria-hidden className={cx("absolute inset-x-0 top-0 h-[2px]", style.bar, quiet && "opacity-40")} />
                <div className="flex items-center gap-1.5">
                  <span className="nums truncate text-[0.72rem] font-medium">
                    {i === 0 ? "Next 7 days" : `${formatDay(w.weekStart, { month: "short", day: "numeric" })} – ${formatDay(w.weekEnd, { month: "short", day: "numeric" })}`}
                  </span>
                  <span className={cx("chip ml-auto flex-none", style.chip)}>{style.label}</span>
                </div>
                <p className="nums mt-1 text-[0.7rem] text-fg-subtle">
                  {w.items.length === 0
                    ? "Nothing due"
                    : [
                        assessments > 0 ? `${assessments} due` : null,
                        w.examCount > 0 ? `${w.examCount} exam${w.examCount === 1 ? "" : "s"}` : null,
                        w.totalWeight > 0 ? `${Math.round(w.totalWeight)}% of grades` : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                </p>
                {!quiet && (
                  <ul className="mt-1.5 space-y-0.5">
                    {w.items.slice(0, 3).map((item, j) => (
                      <li key={`${item.date}:${item.courseCode}:${j}`} className="flex min-w-0 items-center gap-1.5 text-[0.7rem] leading-tight">
                        <span className="nums w-8 flex-none text-fg-subtle">{weekdayOf(item.date)}</span>
                        <span className={cx("flex-none font-mono font-semibold", item.kind === "exam" ? "text-warn" : "text-fg")}>{item.courseCode}</span>
                        <span className="min-w-0 truncate text-fg-muted">{item.title}</span>
                      </li>
                    ))}
                    {w.items.length > 3 && <li className="pl-[2.375rem] text-[0.68rem] text-fg-subtle">+{w.items.length - 3} more</li>}
                  </ul>
                )}
              </li>
            );
          })}
        </ol>
        {conflicts.length > 0 && (
          <div className="border-t border-line px-3.5 py-2.5">
            <ExamConflictList conflicts={conflicts} />
          </div>
        )}
      </div>
    </Section>
  );
}

// ── Official exam schedule ───────────────────────────────────────────────────
function ExamSchedule({ today }: { readonly today: IsoDate }) {
  const semester = useSemester();
  const exams = useMemo(
    () => [...(semester.exams ?? [])].sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime)),
    [semester.exams],
  );
  return (
    <Section title="Official exam schedule" icon={<Timer size={13} />} aside={exams.length > 0 ? <span className="nums">{exams.length} exam{exams.length === 1 ? "" : "s"}</span> : undefined}>
      {exams.length === 0 ? (
        <EmptyNote>Your official exam schedule appears here once it's published in your SIS and synced.</EmptyNote>
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-[0.78rem]">
            <thead>
              <tr className="border-b border-line text-left">
                {["Course", "Date", "Time", "Duration", "Location", "Rows", "Mode", ""].map((h) => (
                  <th key={h} className="eyebrow whitespace-nowrap px-3 py-2 text-[0.6rem] font-semibold first:pl-4">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {exams.map((e) => {
                const days = daysBetween(today, e.date);
                const past = days < 0;
                const course = examCourse(semester, e);
                return (
                  <tr key={e.id} className={cx("border-b border-line last:border-b-0 hover:bg-hover", past && "opacity-45")}>
                    <td className="py-2 pl-4 pr-3">
                      <div className="flex items-center gap-2">
                        <CourseTag course={course} code={e.courseCode} />
                        <span className="text-[0.68rem] text-fg-subtle">
                          {e.examType}
                          {e.section ? ` · ${e.section}` : ""}
                          {e.alternate ? " · Alternate" : ""}
                        </span>
                      </div>
                      <div className="mt-0.5 max-w-[16rem] truncate text-[0.72rem] text-fg-muted">{e.title}</div>
                    </td>
                    <td className="nums whitespace-nowrap px-3 py-2 font-medium">{formatDay(e.date, { weekday: "short", month: "short", day: "numeric" })}</td>
                    <td className="nums whitespace-nowrap px-3 py-2 text-fg-muted">
                      {clockLabel(e.startTime)}–{clockLabel(e.endTime)}
                    </td>
                    <td className="nums whitespace-nowrap px-3 py-2 text-fg-muted">{durationLabel(e.durationMinutes) ?? "—"}</td>
                    <td className="px-3 py-2">
                      {e.location ? (
                        <span className="inline-flex items-center gap-1 font-medium">
                          <MapPin size={11} className="text-fg-subtle" /> {e.location}
                        </span>
                      ) : (
                        <span className="text-fg-subtle">TBA</span>
                      )}
                    </td>
                    <td className="nums whitespace-nowrap px-3 py-2 font-mono text-fg-muted">{e.rows ?? "—"}</td>
                    <td className="px-3 py-2">
                      {e.delivery === "online" ? (
                        <span className="chip bg-info-soft text-info">Online</span>
                      ) : e.delivery === "tba" ? (
                        <span className="chip bg-surface-2 text-fg-muted">TBA</span>
                      ) : (
                        <span className="chip bg-surface-2 text-fg-muted">In person</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        {e.sourceIds[0] && <SourceChip sourceId={e.sourceIds[0]} label="Source" />}
                        {!past && <span className={cx("chip", days <= 7 ? "bg-warn-soft text-warn" : "bg-surface-2 text-fg-muted")}>{countdownLabel(days)}</span>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

export default function CalendarPage() {
  const semester = useSemester();
  const now = useNow();
  const { settings } = useHayzen();
  const search = useSearch({ from: "/calendar" });
  const navigate = useNavigate({ from: "/calendar" });
  const view = search.view ?? "week";
  const today = getLocalParts(now, settings?.timezone ?? "America/Toronto").date;
  const monday = addCalendarDays(today, -WEEK_ORDER.indexOf(weekdayOf(today)));
  const [offset, setOffset] = useState(0);
  const first = monthStart(today, offset);
  const start = view === "week" ? addCalendarDays(monday, offset * 7) : view === "month" ? first : addCalendarDays(today, offset * 14);
  const weekPlan = usePlanner(start, 7);
  const end = view === "week" ? addCalendarDays(start, hasWeekendItems(weekPlan) ? 6 : 4) : view === "month" ? addCalendarDays(monthStart(first, 1), -1) : addCalendarDays(start, 13);
  const courses = useMemo(() => new Map<string, Course>(semester.courses.map((c) => [c.id, c])), [semester.courses]);
  const { exportCalendar, exporting } = useCalendarExport();

  const setView = (v: "week" | "month" | "agenda") => {
    setOffset(0);
    void navigate({ search: { view: v } });
  };
  const pickWeek = (date: IsoDate) => {
    setOffset(Math.floor(daysBetween(monday, date) / 7));
    void navigate({ search: { view: "week" } });
  };

  return (
    <div className="enter">
      <PageHeader
        title="Calendar"
        note={
          <span className="nums">
            {view === "month"
              ? formatDay(first, { month: "long", year: "numeric" })
              : `${formatDay(start, { month: "short", day: "numeric" })} – ${formatDay(end, { month: "short", day: "numeric", year: "numeric" })}`}
          </span>
        }
        actions={
          <>
            <div role="tablist" aria-label="Schedule view" className="flex rounded-md border border-line bg-surface p-0.5">
              {(
                [
                  ["week", "Week"],
                  ["month", "Month"],
                  ["agenda", "Agenda"],
                ] as const
              ).map(([v, label]) => (
                <button
                  key={v}
                  role="tab"
                  type="button"
                  aria-selected={view === v}
                  onClick={() => setView(v)}
                  className={cx("rounded px-2.5 py-1 text-[0.75rem] font-medium transition-colors", view === v ? "bg-surface-3 text-fg" : "text-fg-subtle hover:text-fg")}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex items-center rounded-lg border border-border bg-card p-0.5">
              <Button size="icon-xs" variant="ghost" aria-label="Earlier" onClick={() => setOffset((o) => o - 1)}>
                <ChevronLeft />
              </Button>
              <Button size="xs" variant="ghost" disabled={offset === 0} onClick={() => setOffset(0)}>
                <CalendarDays /> {view === "week" ? "This week" : view === "month" ? "This month" : "Today"}
              </Button>
              <Button size="icon-xs" variant="ghost" aria-label="Later" onClick={() => setOffset((o) => o + 1)}>
                <ChevronRight />
              </Button>
            </div>
            {exportCalendar && (
              <Button size="sm" variant="outline" disabled={exporting} onClick={exportCalendar} title="Classes, exams and open deadlines as an RFC 5545 .ics file for Google, Apple or Outlook Calendar">
                <CalendarPlus /> {exporting ? "Exporting…" : "Add to calendar"}
              </Button>
            )}
          </>
        }
      />
      <CrunchStrip />
      <Section title={view === "week" ? "Weekly timetable" : view === "month" ? "Deadlines and exams" : "Next two weeks"}>
        {view === "week" ? (
          <Timetable start={start} today={today} courses={courses} />
        ) : view === "month" ? (
          <MonthGrid first={first} today={today} courses={courses} onPickWeek={pickWeek} />
        ) : (
          <Agenda start={start} today={today} courses={courses} />
        )}
      </Section>
      <ExamSchedule today={today} />
    </div>
  );
}
