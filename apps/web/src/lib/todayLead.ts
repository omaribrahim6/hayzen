import type { ClassMeeting, SemesterView } from "@hayzen/contracts";
import { getUniversity, universityCapabilities, type DayEntry, type TermBreak } from "@hayzen/core";
import { formatDay } from "./format";
import { examLabel, minutesLabel, type NextClassInfo } from "./schedule";

const KIND_WORD: Readonly<Record<ClassMeeting["kind"], string>> = {
  Lecture: "lecture",
  Lab: "lab",
  Tutorial: "tutorial",
  Seminar: "seminar",
  OfficeHours: "office hours",
};

export interface TodayLead {
  /** The one sentence that answers "what's next". */
  readonly headline: string;
  /** Where, when it's a class or an exam. */
  readonly place: string | null;
  /** What follows it: the next deadline today and the next free stretch. */
  readonly follow: string | null;
}

export interface TodayLeadInput {
  /** True when class times or exams are unknown, so having no next class says nothing about the week. */
  readonly noTimetable?: boolean;
  /** The coming semester, while it has not started. */
  readonly coming?: TermBreak | null;
  readonly next: NextClassInfo | null;
  readonly today: ReadonlyArray<DayEntry>;
  readonly nowMin: number;
  /** "10:05 AM" style clock for minutes of the day. */
  readonly clock: (minutes: number) => string;
  /** "Friday" style name for a date that isn't today. */
  readonly dayName: (date: string) => string;
}

/** Without class times, or where exams are not read, an empty day may still have some. */
export function timesUnknown(semester: SemesterView): boolean {
  if (semester.meetings.length === 0) return true;
  // Sample Data has exams at every school.
  if (semester.exams.length > 0) return false;
  return !universityCapabilities(getUniversity(semester.universityId)).exams;
}

function dueWhen(atMin: number | null, clock: (m: number) => string): string {
  if (atMin === null) return "today";
  return atMin >= 17 * 60 ? `tonight at ${clock(atMin)}` : `at ${clock(atMin)}`;
}

/** Plain-language summary of the day for the top of Today. Pure: every fact comes from the inputs. */
export function todayLead({
  noTimetable = false,
  coming = null,
  next,
  today,
  nowMin,
  clock,
  dayName,
}: TodayLeadInput): TodayLead {
  const dueLater = today.find(
    (e): e is DayEntry & { kind: "due" } =>
      e.kind === "due" && (e.atMin === null || e.atMin >= nowMin),
  );
  const free = today.find(
    (e): e is DayEntry & { kind: "free" } => e.kind === "free" && e.endMin > nowMin,
  );
  const dueLine = dueLater
    ? `${dueLater.assessment.title} is due ${dueWhen(dueLater.atMin, clock)}`
    : null;
  const freeLine = free
    ? `You're free ${clock(Math.max(free.startMin, nowMin))} to ${clock(free.endMin)}`
    : null;

  const exam = today.find(
    (e): e is DayEntry & { kind: "exam" } => e.kind === "exam" && e.status !== "done",
  );
  const examName =
    exam &&
    `${exam.course?.code ?? exam.exam.courseCode} ${exam.exam.deferral?.status === "submitted" ? "tentative " : ""}${examLabel(exam.exam).toLowerCase()}`;
  const classFirst =
    next &&
    next.status !== "later" &&
    (next.status === "in_progress" ||
      (exam?.startMin ?? 24 * 60) >= toMinutes(next.meeting.startTime));

  if (classFirst) {
    const code = next.course?.code ?? next.meeting.courseCode ?? "Class";
    const what = `${code} ${KIND_WORD[next.meeting.kind]}`;
    const headline =
      next.status === "in_progress"
        ? `${what} until ${clock(toMinutes(next.meeting.endTime))}`
        : `${what} ${minutesLabel(next.minutesUntil ?? 0)}`;
    const examLine =
      exam &&
      (exam.startMin === null
        ? `${examName} is also today.`
        : exam.startMin < toMinutes(next.meeting.endTime)
          ? `${examName} at ${clock(exam.startMin)} overlaps it.`
          : `After that, ${examName} at ${clock(exam.startMin)}.`);
    const follow = [
      examLine,
      dueLine && (examLine ? `${dueLine}.` : `After that, ${dueLine}.`),
      freeLine && `${freeLine}.`,
    ]
      .filter(Boolean)
      .join(" ");
    return { headline, place: next.meeting.location ?? null, follow: follow || null };
  }

  const laterClass = next
    ? `Next class: ${next.course?.code ?? next.meeting.courseCode ?? "Class"} ${KIND_WORD[next.meeting.kind]}, ${next.status === "later" ? `${dayName(next.date)} ` : ""}at ${clock(toMinutes(next.meeting.startTime))}.`
    : null;
  if (exam) {
    const when =
      exam.startMin === null || exam.endMin === null
        ? "today"
        : exam.status === "in_progress"
          ? `until ${clock(exam.endMin)}`
          : minutesLabel(exam.startMin - nowMin);
    const follow = [
      exam.startMin === null && "Its time is still to be announced.",
      dueLine && `${dueLine}.`,
      laterClass,
    ]
      .filter(Boolean)
      .join(" ");
    return {
      headline: `${examName} ${when}`,
      place: exam.exam.location ?? null,
      follow: follow || null,
    };
  }
  if (dueLine) return { headline: dueLine, place: null, follow: laterClass };
  const comingLine = coming
    ? `${coming.label} classes start ${formatDay(coming.firstClassDate, { weekday: "long", month: "long", day: "numeric" })}.`
    : null;
  if (coming?.onBreak) {
    return coming.daysUntil === 1
      ? { headline: "Classes start tomorrow", place: null, follow: laterClass }
      : { headline: "Enjoy your break", place: null, follow: comingLine };
  }
  return {
    headline: next
      ? "No more classes today"
      : !noTimetable
        ? "Nothing scheduled this week"
        : today.some((e) => e.kind === "due")
          ? "Nothing else due today"
          : "Nothing due today",
    place: null,
    follow: laterClass ?? comingLine,
  };
}

function toMinutes(clock: string): number {
  const [h, m] = clock.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}
