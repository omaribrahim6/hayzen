import type { ClassMeeting, TranscriptCourse, UniversityId, Weekday } from "@hayzen/contracts";
import { getUniversity, type UniversityProfile } from "./universities.js";

/**
 * Pure deterministic CGPA & free-study-slot engines.
 * Rule 3 ("Code computes, AI interprets"): the AI never guesses GPA math or free calendar gaps.
 */

export interface TermGpaSummary {
  readonly termCode: string;
  readonly termLabel: string;
  readonly courseCount: number;
  readonly earnedCredits: number;
  readonly gpaHours: number;
  readonly qualityPoints: number;
  readonly termGpa: number | null;
}

export interface CgpaSummary {
  readonly gpaScale: number;
  readonly cumulativeGpa: number | null;
  readonly totalEarnedCredits: number;
  readonly totalAttemptedCredits: number;
  readonly totalGpaHours: number;
  readonly totalQualityPoints: number;
  readonly terms: ReadonlyArray<TermGpaSummary>;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

type PercentGrades = UniversityProfile["percentGrades"];

/** The number in a final grade ("85", "87.5%") at a school that grades in percentages. */
function percentGrade(grade: string, percentGrades: PercentGrades): number | undefined {
  const m = percentGrades && /^(\d{1,3}(?:\.\d+)?)\s*%?$/.exec(grade);
  return m && Number(m[1]) <= 100 ? Number(m[1]) : undefined;
}

/** Convert a final grade to the value that counts toward the school's average. */
export function finalGradePoints(
  rawGrade: string,
  rules: {
    readonly gradePoints: Readonly<Record<string, number>>;
    readonly percentGrades?: PercentGrades;
  },
): number | undefined {
  const grade = rawGrade.trim().toUpperCase();
  if (Object.hasOwn(rules.gradePoints, grade)) {
    const pts = rules.gradePoints[grade];
    return Number.isFinite(pts) ? pts : undefined;
  }
  const percent = percentGrade(grade, rules.percentGrades);
  return percent === undefined
    ? undefined
    : Math.max(percent, rules.percentGrades?.averageFloor ?? 0);
}

/** Whether a final grade earns no credit: a listed failing grade (default: F), or a percentage below the pass mark. */
export function isFailingGrade(
  rawGrade: string,
  rules: {
    readonly failingGrades?: ReadonlyArray<string> | undefined;
    readonly percentGrades?: PercentGrades;
  },
): boolean {
  const grade = rawGrade.trim().toUpperCase();
  if ((rules.failingGrades ?? ["F"]).some((g) => g.toUpperCase() === grade)) return true;
  const percent = percentGrade(grade, rules.percentGrades);
  return percent !== undefined && percent < rules.percentGrades!.passMark;
}

export function computeCgpaSummary(
  transcript: ReadonlyArray<TranscriptCourse>,
  universityId: UniversityId = "carleton",
): CgpaSummary {
  const uni = getUniversity(universityId);
  const byTerm = new Map<string, { label: string; courses: TranscriptCourse[] }>();
  for (const c of transcript) {
    const entry = byTerm.get(c.termCode) ?? { label: c.termLabel, courses: [] };
    entry.courses.push(c);
    byTerm.set(c.termCode, entry);
  }

  const hasTranscriptGpaHours = transcript.some((c) => c.gpaHours > 0);
  let totalEarned = 0;
  let totalAttempted = 0;
  let totalGpaHours = 0;
  let totalQp = 0;
  const terms: TermGpaSummary[] = [];

  for (const [termCode, { label, courses }] of [...byTerm.entries()].sort((a, b) =>
    b[0].localeCompare(a[0]),
  )) {
    let earned = 0;
    let gpaHours = 0;
    let qp = 0;
    for (const c of courses) {
      earned += c.earnedCredits;
      totalAttempted += c.attemptedCredits;
      if (c.gpaHours > 0) {
        gpaHours += c.gpaHours;
        qp += c.qualityPoints;
      } else if (!hasTranscriptGpaHours && !c.repeatCode) {
        // Fallback only when the transcript source omits GPA hours entirely;
        // when GPA hours are present, gpaHours === 0 denotes repeated/excluded courses.
        const pts = finalGradePoints(c.finalGrade, uni);
        if (pts !== undefined && c.attemptedCredits > 0) {
          gpaHours += c.attemptedCredits;
          qp += pts * c.attemptedCredits;
        }
      }
    }
    totalEarned += earned;
    totalGpaHours += gpaHours;
    totalQp += qp;
    terms.push({
      termCode,
      termLabel: label,
      courseCount: courses.length,
      earnedCredits: round2(earned),
      gpaHours: round2(gpaHours),
      qualityPoints: round2(qp),
      termGpa: gpaHours > 0 ? round2(qp / gpaHours) : null,
    });
  }

  return {
    gpaScale: uni.gpaMaximum,
    cumulativeGpa: totalGpaHours > 0 ? round2(totalQp / totalGpaHours) : null,
    totalEarnedCredits: round2(totalEarned),
    totalAttemptedCredits: round2(totalAttempted),
    totalGpaHours: round2(totalGpaHours),
    totalQualityPoints: round2(totalQp),
    terms,
  };
}

/** Whether a course can count in the school's average. Waterloo's PD courses, for example, never do. */
export function countsInAverage(
  courseCode: string,
  uni: { readonly uncountedSubjects?: ReadonlyArray<string> | undefined },
): boolean {
  const subject = /^[A-Z]+/.exec(courseCode.trim().toUpperCase())?.[0];
  return !subject || !uni.uncountedSubjects?.includes(subject);
}

export interface PlannedCourseProjection {
  readonly courseCode?: string | undefined;
  readonly credits: number;
  readonly expectedGrade: string;
}

export interface CgpaSimulationResult {
  readonly gpaScale: number;
  readonly currentGpa: number | null;
  readonly projectedGpa: number | null;
  readonly delta: number | null;
  readonly projectedTotalCredits: number;
  readonly unmappedGrades: ReadonlyArray<string>;
  /** Planned courses left out because their subject never counts in the average. */
  readonly uncountedCourses: ReadonlyArray<string>;
}

export function simulateCgpa(
  transcript: ReadonlyArray<TranscriptCourse>,
  planned: ReadonlyArray<PlannedCourseProjection>,
  universityId: UniversityId = "carleton",
): CgpaSimulationResult {
  const uni = getUniversity(universityId);
  const base = computeCgpaSummary(transcript, universityId);
  let extraHours = 0;
  let extraQp = 0;
  let extraCredits = 0;
  const unmappedGrades: string[] = [];
  const uncountedCourses: string[] = [];
  const zeroPoint = new Set((uni.zeroPointGrades ?? []).map((g) => g.toUpperCase()));

  for (const p of planned) {
    if (p.courseCode && !countsInAverage(p.courseCode, uni)) {
      uncountedCourses.push(p.courseCode);
      continue;
    }
    const grade = p.expectedGrade.trim().toUpperCase();
    // Zero-point grades (uOttawa EIN/ABS) count in the GPA at 0 without being on the letter scale.
    const pts = zeroPoint.has(grade) ? 0 : finalGradePoints(p.expectedGrade, uni);
    if (pts === undefined) {
      unmappedGrades.push(p.expectedGrade);
      continue;
    }
    if (p.credits > 0) {
      extraHours += p.credits;
      extraQp += pts * p.credits;
      // A failing grade can still carry points (uOttawa E = 1) but never earns credit.
      if (pts > 0 && !isFailingGrade(grade, uni)) extraCredits += p.credits;
    }
  }

  const totalHours = base.totalGpaHours + extraHours;
  const totalQp = base.totalQualityPoints + extraQp;
  const projectedGpa = totalHours > 0 ? round2(totalQp / totalHours) : null;
  const delta =
    base.cumulativeGpa !== null && projectedGpa !== null
      ? round2(projectedGpa - base.cumulativeGpa)
      : null;

  return {
    gpaScale: uni.gpaMaximum,
    currentGpa: base.cumulativeGpa,
    projectedGpa,
    delta,
    projectedTotalCredits: round2(base.totalEarnedCredits + extraCredits),
    unmappedGrades,
    uncountedCourses,
  };
}

export interface FreeStudySlot {
  readonly day: Weekday;
  readonly startTime: string;
  readonly endTime: string;
  readonly durationMinutes: number;
}

const WEEKDAYS: ReadonlyArray<Weekday> = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function toMinutes(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return Number.NaN;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return Number.NaN;
  return h * 60 + min;
}

function fromMinutes(total: number): string {
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/**
 * Deterministically finds open study blocks (>= minDurationMinutes) across the student's real
 * weekly class timetable between `dayStart` (default 08:30) and `dayEnd` (default 21:00).
 */
export function findFreeStudySlots(
  meetings: ReadonlyArray<ClassMeeting>,
  opts?: {
    readonly days?: ReadonlyArray<Weekday>;
    readonly dayStart?: string;
    readonly dayEnd?: string;
    readonly minDurationMinutes?: number;
    readonly bufferMinutes?: number;
  },
): FreeStudySlot[] {
  const targetDays = [...new Set(opts?.days ?? WEEKDAYS.slice(0, 5))];
  const startMin = toMinutes(opts?.dayStart ?? "08:30");
  const endMin = toMinutes(opts?.dayEnd ?? "21:00");
  if (!Number.isFinite(startMin) || !Number.isFinite(endMin) || endMin <= startMin) {
    return [];
  }
  const minDur = Math.max(1, opts?.minDurationMinutes ?? 60);
  const buffer = Math.max(0, opts?.bufferMinutes ?? 15);
  const slots: FreeStudySlot[] = [];

  for (const day of targetDays) {
    const busy = meetings
      .filter((m) => m.day === day)
      .flatMap((m): Array<readonly [number, number]> => {
        const rawStart = toMinutes(m.startTime);
        const rawEnd = toMinutes(m.endTime);
        if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd) || rawStart === rawEnd)
          return [];
        // Midnight-crossing meeting (e.g. 19:30–00:30) blocks until end-of-day on its start day.
        const effectiveEnd = rawEnd < rawStart ? rawEnd + 1440 : rawEnd;
        const clampedStart = Math.max(startMin, rawStart - buffer);
        const clampedEnd = Math.min(endMin, effectiveEnd + buffer);
        return clampedEnd > clampedStart ? [[clampedStart, clampedEnd] as const] : [];
      })
      .sort((a, b) => a[0] - b[0]);

    const merged: Array<[number, number]> = [];
    for (const [s, e] of busy) {
      const prev = merged.at(-1);
      if (prev && s <= prev[1]) prev[1] = Math.max(prev[1], e);
      else merged.push([s, e]);
    }

    let cursor = startMin;
    for (const [s, e] of merged) {
      if (s - cursor >= minDur) {
        slots.push({
          day,
          startTime: fromMinutes(cursor),
          endTime: fromMinutes(s),
          durationMinutes: s - cursor,
        });
      }
      cursor = Math.max(cursor, e);
    }
    if (endMin - cursor >= minDur) {
      slots.push({
        day,
        startTime: fromMinutes(cursor),
        endTime: fromMinutes(endMin),
        durationMinutes: endMin - cursor,
      });
    }
  }

  return slots;
}
