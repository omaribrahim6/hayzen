import type { IsoDate, SemesterView } from "@hayzen/contracts";
import { diffCalendarDays, dueCalendarDate } from "./time.js";

/** This close to a term's first class, the term before it is over even if its finals were never synced. */
const TERM_OVER_LEAD_DAYS = 7;

export interface TermBreak {
  /** The coming semester, e.g. "Winter 2027". */
  readonly label: string;
  readonly firstClassDate: IsoDate;
  readonly daysUntil: number;
  /** True once the student is done: no class, exam or deadline is left before that first class. */
  readonly onBreak: boolean;
}

/**
 * The coming semester's first class, or null when it is unknown or already here. The date comes from the
 * portal's early listing, or from the live timetable once Hayzen has switched to a term that has not begun.
 */
export function termBreak(
  semester: Pick<SemesterView, "termLabel" | "nextTerm" | "meetings" | "exams" | "assessments">,
  today: IsoDate,
): TermBreak | null {
  const { meetings, nextTerm } = semester;
  const listed = meetings.every((m) => m.startDate)
    ? meetings.map((m) => m.startDate!).sort()[0]
    : undefined;
  const coming =
    nextTerm ?? (listed ? { label: semester.termLabel, firstClassDate: listed } : null);
  if (!coming || today >= coming.firstClassDate) return null;

  const { label, firstClassDate } = coming;
  const ahead = (date: IsoDate) => date >= today && date < firstClassDate;
  const daysUntil = diffCalendarDays(today, firstClassDate);
  const exams = semester.exams ?? [];
  const busy =
    meetings.some(
      (m) => (m.startDate ?? "") < firstClassDate && (m.endDate ?? firstClassDate) >= today,
    ) ||
    exams.some((e) => ahead(e.date)) ||
    semester.assessments.some(
      (a) => a.due && a.score === null && a.state === "upcoming" && ahead(dueCalendarDate(a.due)),
    );
  const finalsDone =
    daysUntil <= TERM_OVER_LEAD_DAYS ||
    exams.some((e) => e.examType !== "Midterm" && e.date < today);
  return { label, firstClassDate, daysUntil, onBreak: !busy && finalsDone };
}
