import type {
  Assessment,
  ClassMeeting,
  Course,
  ExamEvent,
  IsoDate,
  SemesterView,
  Weekday,
} from "@hayzen/contracts";
import { normalizeCourseCode } from "./courses.js";
import { clockToMinutes, dueCalendarDate, getLocalParts } from "./time.js";

const WEEKDAYS: readonly Weekday[] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** The weekday of a calendar date (UTC noon, so no timezone can shift it). */
export function weekdayOfDate(date: IsoDate): Weekday {
  const [y, m, d] = date.split("-").map(Number);
  return WEEKDAYS[new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1, 12)).getUTCDay()]!;
}

export type DayEntry =
  | {
      readonly kind: "class";
      readonly startMin: number;
      readonly endMin: number;
      readonly meeting: ClassMeeting;
      readonly course: Course | undefined;
      readonly status: "done" | "in_progress" | "upcoming";
    }
  | {
      readonly kind: "exam";
      /** Both null while the school has not set a time. */
      readonly startMin: number | null;
      readonly endMin: number | null;
      readonly exam: ExamEvent;
      readonly course: Course | undefined;
      readonly status: "done" | "in_progress" | "upcoming";
    }
  | {
      readonly kind: "due";
      /** Minutes of the local day it is due at; null when only the date is known. */
      readonly atMin: number | null;
      readonly assessment: Assessment;
      readonly course: Course | undefined;
    }
  | { readonly kind: "free"; readonly startMin: number; readonly endMin: number };

export interface DayTimelineOptions {
  /** Gaps between classes and exams shorter than this aren't worth offering. Default 60. */
  readonly minFreeMinutes?: number;
}

/** An exam's course by ID, or by code when the school's schedule has no ID for it. */
export function examCourse(
  semester: Pick<SemesterView, "courses">,
  exam: ExamEvent,
): Course | undefined {
  return (
    semester.courses.find((c) => c.id === exam.courseId) ??
    semester.courses.find(
      (c) => normalizeCourseCode(c.code) === normalizeCourseCode(exam.courseCode),
    )
  );
}

/**
 * One local day in time order: its classes and exams, the unfinished work due that day, and the
 * free gaps between them that are still ahead of `now`. Anything with no clock time sorts last.
 */
export function buildDayTimeline(
  semester: SemesterView,
  date: IsoDate,
  now: Date,
  tz: string,
  options: DayTimelineOptions = {},
): ReadonlyArray<DayEntry> {
  const minFree = options.minFreeMinutes ?? 60;
  const local = getLocalParts(now, tz);
  const isToday = local.date === date;
  const isPast = date < local.date;
  const nowMin = isToday ? local.minutesOfDay : isPast ? 24 * 60 : -1;
  const courses = new Map(semester.courses.map((c) => [c.id, c]));
  const weekday = weekdayOfDate(date);
  const statusOf = (startMin: number, endMin: number) =>
    nowMin >= endMin ? "done" : nowMin >= startMin ? "in_progress" : "upcoming";

  const classes = semester.meetings
    .filter(
      (m) =>
        m.day === weekday &&
        (!m.startDate || date >= m.startDate) &&
        (!m.endDate || date <= m.endDate),
    )
    .map((meeting): DayEntry & { kind: "class" } => {
      const startMin = clockToMinutes(meeting.startTime);
      const endMin = clockToMinutes(meeting.endTime);
      return {
        kind: "class",
        startMin,
        endMin,
        meeting,
        course: courses.get(meeting.courseId),
        status: statusOf(startMin, endMin),
      };
    });

  const exams = (semester.exams ?? [])
    .filter((e) => e.date === date)
    .map((exam): DayEntry & { kind: "exam" } => {
      const timed = !exam.deferral?.timeTba;
      const startMin = timed ? clockToMinutes(exam.startTime) : null;
      const endMin = timed ? clockToMinutes(exam.endTime) : null;
      return {
        kind: "exam",
        startMin,
        endMin,
        exam,
        course: examCourse(semester, exam),
        status: statusOf(startMin ?? 24 * 60, endMin ?? 24 * 60),
      };
    });

  const due = semester.assessments
    .filter(
      (a) =>
        a.due &&
        a.score === null &&
        (a.state === "upcoming" || a.state === "missing") &&
        dueCalendarDate(a.due) === date,
    )
    .map((assessment): DayEntry & { kind: "due" } => {
      const instant = assessment.due?.instant;
      const atMin =
        !assessment.due?.dateOnly && instant
          ? getLocalParts(new Date(instant), tz).minutesOfDay
          : null;
      return { kind: "due", atMin, assessment, course: courses.get(assessment.courseId) };
    });

  const free: Array<DayEntry & { kind: "free" }> = [];
  const busy = [...classes, ...exams]
    .flatMap(({ startMin, endMin }) =>
      startMin === null || endMin === null ? [] : [{ startMin, endMin }],
    )
    .sort((a, b) => a.startMin - b.startMin);
  let busyUntil = busy[0]?.endMin ?? 0;
  for (const { startMin, endMin } of busy.slice(1)) {
    const start = Math.max(busyUntil, nowMin);
    if (startMin - start >= minFree) free.push({ kind: "free", startMin: start, endMin: startMin });
    busyUntil = Math.max(busyUntil, endMin);
  }

  const at = (e: DayEntry) => (e.kind === "due" ? e.atMin : e.startMin) ?? 24 * 60;
  return [...classes, ...exams, ...due, ...free].sort((a, b) => at(a) - at(b));
}
