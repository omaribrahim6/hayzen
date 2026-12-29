import type {
  Announcement,
  AnnouncementId,
  Assessment,
  AssessmentId,
  AssessmentKind,
  Course,
  CourseId,
  Source,
  SourceId,
  UniversityId,
} from "@hayzen/contracts";
import { escapeRegExp } from "./clean.js";
import { extractCourseCode } from "./courses.js";
import { stripHtml, validateIsoDate } from "./html-text.js";
import { parseDueAt } from "./time.js";

/** Blackboard Learn primary keys (e.g. `_12345_1`) or UUIDs; safe in a single URL path segment. */
const BB_ID_RE = /^[A-Za-z0-9_-]{1,120}$/;
const ISO_INSTANT_RE =
  /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const PAGINATION_PARAMS = new Set(["offset", "limit"]);
const COLORS: ReadonlyArray<Course["color"]> = ["moss", "plum", "denim", "ochre", "rose"];
const LETTER_GRADE_RE = /^(?:[A-F][+-]?|SAT|UN|UNSAT|PASS|CR|P|S)$/i;
const PERCENT_TEXT_RE = /^(\d{1,3}(?:\.\d+)?)\s*%$/;
const GLUED_SECTION_CODE_RE =
  /(?:^|[^A-Za-z0-9])([A-Z]{2,5})[\s_-]?(\d{3,4})[A-Z]{2,4}(?=[._\s-]|$)/;
const TERM_LABEL_RE = /\b(Winter|Spring|Summer|Fall)\s+(20\d{2})\b/i;

type JsonObj = Record<string, unknown>;
function bad(msg: string): never {
  throw new Error(msg);
}
const isObj = (v: unknown): v is JsonObj =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const optObj = (v: unknown) =>
  v == null ? undefined : isObj(v) ? v : bad("Invalid Blackboard object.");
const optBool = (v: unknown) =>
  v == null ? undefined : typeof v === "boolean" ? v : bad("Invalid Blackboard boolean.");
const optNum = (v: unknown, nonNeg = false) =>
  v == null
    ? undefined
    : typeof v === "number" && Number.isFinite(v) && (!nonNeg || v >= 0)
      ? v
      : bad("Invalid Blackboard number.");
const optStr = (v: unknown, max: number) => {
  if (v == null) return undefined;
  if (typeof v !== "string") bad("Invalid Blackboard string.");
  const s = v.trim();
  return s.length <= max ? s : bad("Oversized Blackboard string.");
};
const reqStr = (v: unknown, max: number) => optStr(v, max) || bad("Missing Blackboard string.");
const reqId = (v: unknown): string => {
  const s = optStr(v, 120);
  return s && BB_ID_RE.test(s) ? s : bad("Invalid Blackboard ID.");
};
const optId = (v: unknown) => (v == null ? undefined : reqId(v));
const optInstant = (v: unknown) => {
  if (v == null) return undefined;
  const m = typeof v === "string" ? ISO_INSTANT_RE.exec(v) : null;
  if (!m || !validateIsoDate(m[1]!, m[2]!, m[3]!)) bad("Invalid Blackboard timestamp.");
  const ms = Date.parse(v as string);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : bad("Invalid Blackboard timestamp.");
};

function asResults(data: unknown): JsonObj[] {
  if (!isObj(data)) bad("Invalid Blackboard envelope.");
  const results = data.results;
  if (!Array.isArray(results) || results.length > 200 || !results.every(isObj)) {
    bad("Invalid Blackboard results array.");
  }
  return results;
}

export const blackboardMePath = "/learn/api/public/v1/users/me";
export const blackboardEnrollmentsPath =
  "/learn/api/public/v1/users/me/courses?expand=course&limit=100";
export const blackboardEnrollmentsBarePath = "/learn/api/public/v1/users/me/courses?limit=100";

export function blackboardCoursePath(courseId: string): string {
  if (!BB_ID_RE.test(courseId)) bad("Invalid Blackboard course identifier.");
  return `/learn/api/public/v3/courses/${courseId}`;
}

export function blackboardTermPath(termId: string): string {
  if (!BB_ID_RE.test(termId)) bad("Invalid Blackboard term identifier.");
  return `/learn/api/public/v1/terms/${termId}`;
}

export function blackboardColumnsPath(courseId: string): string {
  if (!BB_ID_RE.test(courseId)) bad("Invalid Blackboard course identifier.");
  return `/learn/api/public/v2/courses/${courseId}/gradebook/columns?limit=100`;
}

export function blackboardUserGradesPath(courseId: string, userId: string): string {
  if (!BB_ID_RE.test(courseId) || !BB_ID_RE.test(userId)) {
    bad("Invalid Blackboard course or user identifier.");
  }
  return `/learn/api/public/v2/courses/${courseId}/gradebook/users/${userId}?limit=100`;
}

export function blackboardAnnouncementsPath(courseId: string): string {
  if (!BB_ID_RE.test(courseId)) bad("Invalid Blackboard course identifier.");
  return `/learn/api/public/v1/courses/${courseId}/announcements?limit=50`;
}

function canonicalBlackboardPath(pathname: string): string | null {
  if (
    pathname === "/learn/api/public/v1/users/me" ||
    pathname === "/learn/api/public/v1/users/me/courses"
  ) {
    return pathname;
  }
  if (
    /^\/learn\/api\/public\/v3\/courses\/[A-Za-z0-9_-]{1,120}$/.test(pathname) ||
    /^\/learn\/api\/public\/v1\/terms\/[A-Za-z0-9_-]{1,120}$/.test(pathname) ||
    /^\/learn\/api\/public\/v2\/courses\/[A-Za-z0-9_-]{1,120}\/gradebook\/columns$/.test(
      pathname,
    ) ||
    /^\/learn\/api\/public\/v2\/courses\/[A-Za-z0-9_-]{1,120}\/gradebook\/users\/[A-Za-z0-9_-]{1,120}$/.test(
      pathname,
    ) ||
    /^\/learn\/api\/public\/v1\/courses\/[A-Za-z0-9_-]{1,120}\/announcements$/.test(pathname)
  ) {
    return pathname;
  }
  return null;
}

function hasExpectedBlackboardParams(url: URL): boolean {
  const path = canonicalBlackboardPath(url.pathname);
  if (!path) return false;
  const params = new URLSearchParams(url.searchParams);
  if (path === "/learn/api/public/v1/users/me/courses") {
    const expands = params.getAll("expand");
    if (expands.length > 1 || expands.some((v) => v !== "course")) return false;
    params.delete("expand");
  }
  const singleResource =
    path === "/learn/api/public/v1/users/me" ||
    path.startsWith("/learn/api/public/v3/courses/") ||
    path.startsWith("/learn/api/public/v1/terms/");
  if (singleResource) return [...params].length === 0;
  for (const key of PAGINATION_PARAMS) {
    const values = params.getAll(key);
    if (values.length > 1) return false;
    if (key === "offset" && values.some((v) => !/^\d{1,6}$/.test(v))) return false;
    if (key === "limit" && values.some((v) => !/^(?:[1-9]\d?|1\d\d|200)$/.test(v))) return false;
    params.delete(key);
  }
  return [...params].length === 0;
}

/** Transport-side allowlist for read-only Blackboard Learn REST requests inside the hidden window. */
export function isBlackboardApiPath(path: string, origin: string): boolean {
  if (!path.startsWith("/learn/api/public/") || path.length > 2000 || /[\\\s#\p{Cc}]/u.test(path)) {
    return false;
  }
  try {
    const url = new URL(path, origin);
    return url.protocol === "https:" && url.origin === origin && hasExpectedBlackboardParams(url);
  } catch {
    return false;
  }
}

/** Follow only a same-origin, same-endpoint `paging.nextPage` link. */
export function blackboardNextPath(data: unknown, previous: string, origin: string): string | null {
  if (!isObj(data)) return null;
  const paging = optObj(data.paging);
  const raw = optStr(paging?.nextPage, 2000);
  if (!raw) return null;
  try {
    if (/[\\\s\p{Cc}]/u.test(raw)) bad("Unsafe Blackboard pagination link.");
    const here = new URL(previous, origin);
    const next = new URL(raw, here);
    const path = next.pathname + next.search;
    if (
      next.origin === origin &&
      canonicalBlackboardPath(next.pathname) === canonicalBlackboardPath(here.pathname) &&
      !next.username &&
      !next.password &&
      !next.hash &&
      isBlackboardApiPath(path, origin) &&
      next.searchParams.get("expand") === here.searchParams.get("expand")
    ) {
      return path;
    }
  } catch {
    // Do not echo an untrusted URL in diagnostics.
  }
  throw new Error("Blackboard returned an unsafe or out-of-scope pagination link.");
}

/** Reads only the opaque internal user primary key; never stores student names, IDs, or email. */
export function parseBlackboardUserId(data: unknown): string {
  if (!isObj(data)) bad("Invalid Blackboard user response.");
  return reqId(data.id);
}

export interface BlackboardEnrollment {
  readonly courseId: string;
  readonly embeddedCourse?: JsonObj;
}

/** Active student course enrollments. Non-student roles and unavailable/disabled records are skipped. */
export function parseBlackboardEnrollments(data: unknown): BlackboardEnrollment[] {
  return asResults(data).flatMap((row): BlackboardEnrollment[] => {
    const courseId = reqId(row.courseId);
    const role = optStr(row.courseRoleId, 80);
    if (!role || !/^student$/i.test(role)) return [];
    const available = optStr(optObj(row.availability)?.available, 40);
    if (!available || !/^yes$/i.test(available)) return [];
    const embeddedCourse = optObj(row.course);
    return [{ courseId, ...(embeddedCourse ? { embeddedCourse } : {}) }];
  });
}

export interface BlackboardTerm {
  readonly id: string;
  readonly name: string;
}

export function parseBlackboardTerm(data: unknown): BlackboardTerm {
  if (!isObj(data)) bad("Invalid Blackboard term.");
  return {
    id: reqId(data.id),
    name: reqStr(data.name, 200).slice(0, 60),
  };
}

export interface BlackboardContext {
  readonly origin: string;
  readonly universityId: UniversityId;
  readonly timeZone: string;
}

export interface BlackboardCourse {
  readonly blackboardId: string;
  readonly termId?: string;
  readonly tz: string;
  readonly course: Course;
}

function colorForId(id: string): Course["color"] {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return COLORS[hash % COLORS.length]!;
}

/** Extracts canonical codes including Seneca's glued section codes like `IPC144NAA.02412.2261` -> `IPC 144`. */
function extractBlackboardCourseCode(courseKey: string | undefined, name: string): string | null {
  for (const raw of [courseKey, name]) {
    if (!raw) continue;
    const direct = extractCourseCode(raw);
    if (direct) return direct;
    const glued = GLUED_SECTION_CODE_RE.exec(raw.toUpperCase());
    if (glued) return `${glued[1]} ${glued[2]}`;
  }
  return null;
}

function cleanCourseTitle(name: string, code: string): string {
  const parts = /^([A-Z]{2,5})([\s*_-]?)(\d{3,5}[A-Z]?)$/i.exec(code.trim());
  const pattern = parts
    ? `${escapeRegExp(parts[1]!)}${parts[2] === "*" ? "\\*" : "\\s*"}${escapeRegExp(parts[3]!)}`
    : escapeRegExp(code.trim());
  const stripped = name
    .replace(new RegExp(`^${pattern}[A-Z0-9._-]*\\s*[-–—:]\\s*`, "i"), "")
    .trim();
  return (stripped || name).slice(0, 180);
}

function inferTermName(name: string, courseKey: string | undefined): string | null {
  for (const raw of [name, courseKey]) {
    if (!raw) continue;
    const m = TERM_LABEL_RE.exec(raw);
    if (m) {
      const season = m[1]![0]!.toUpperCase() + m[1]!.slice(1).toLowerCase();
      return `${season} ${m[2]}`;
    }
  }
  return null;
}

export function parseBlackboardCourse(
  data: unknown,
  context: BlackboardContext,
  termName?: string,
): BlackboardCourse | null {
  if (!isObj(data)) bad("Invalid Blackboard course.");
  const id = reqId(data.id);
  if (optBool(data.organization) === true) return null;
  const available = optStr(optObj(data.availability)?.available, 40);
  if (available && !/^yes$/i.test(available)) return null;
  const name = optStr(data.name, 2000);
  if (!name) return null;
  const courseKey = optStr(data.courseId, 500);
  const termId = optId(data.termId);
  const code =
    extractBlackboardCourseCode(courseKey, name) ||
    courseKey?.slice(0, 40) ||
    `Blackboard ${id}`.slice(0, 40);
  const term = (termName || inferTermName(name, courseKey) || "Current Semester").slice(0, 60);
  return {
    blackboardId: id,
    ...(termId ? { termId } : {}),
    tz: context.timeZone,
    course: {
      id: `course_bb_${context.universityId}_${id}` as CourseId,
      universityId: context.universityId,
      code,
      name: cleanCourseTitle(name, code),
      color: colorForId(id),
      term,
      lmsUrl: `${context.origin}/ultra/courses/${id}/outline`,
    },
  };
}

export interface BlackboardColumn {
  readonly id: string;
  readonly name: string;
  readonly externalGrade: boolean;
  readonly isCalculated: boolean;
  readonly possible?: number;
  readonly due?: string;
  readonly gradingType?: string;
}

export function parseBlackboardColumns(data: unknown): BlackboardColumn[] {
  return asResults(data).flatMap((row): BlackboardColumn[] => {
    const id = reqId(row.id);
    const available = optStr(optObj(row.availability)?.available, 40);
    if (available && /^no$/i.test(available)) return [];
    const name = (optStr(row.displayName, 2000) || optStr(row.name, 2000) || "").slice(0, 240);
    if (!name) return [];
    const externalGrade = optBool(row.externalGrade) === true;
    const score = optObj(row.score);
    const possible = optNum(score?.possible, true);
    const grading = optObj(row.grading);
    const gradingType = optStr(grading?.type, 80);
    const due = optInstant(grading?.due);
    const formula = optObj(row.formula);
    const calculationType = optStr(row.calculationType, 80);
    const isCalculated =
      externalGrade ||
      gradingType?.toLowerCase() === "calculated" ||
      Boolean(formula) ||
      Boolean(calculationType);
    return [
      {
        id,
        name,
        externalGrade,
        isCalculated,
        ...(possible === undefined ? {} : { possible }),
        ...(due ? { due } : {}),
        ...(gradingType ? { gradingType } : {}),
      },
    ];
  });
}

export interface BlackboardUserGrade {
  readonly columnId: string;
  readonly status?: string;
  readonly score?: number;
  readonly possible?: number;
  readonly text?: string;
  readonly displayScore?: number;
  readonly displayPossible?: number;
  readonly displayText?: string;
  readonly gradeSymbol?: string;
  readonly exempt: boolean;
  readonly feedback?: string;
  readonly submittedAt?: string;
}

export function parseBlackboardUserGrades(
  data: unknown,
  expectedUserId: string,
): BlackboardUserGrade[] {
  return asResults(data).flatMap((row): BlackboardUserGrade[] => {
    const userId = reqId(row.userId);
    if (userId !== expectedUserId) {
      bad("Blackboard returned a grade row for another user.");
    }
    const columnId = reqId(row.columnId);
    const status = optStr(row.status, 60);
    const score = optNum(row.score);
    const text = optStr(row.text, 120);
    const display = optObj(row.displayGrade);
    const displayScore = optNum(display?.score);
    const displayPossible = optNum(display?.possible, true);
    const displayText = optStr(display?.text, 120);
    const gradeSymbol = optStr(display?.gradeSymbol, 40);
    const exempt = optBool(row.exempt) === true;
    const rawFeedback = row.feedback == null ? undefined : optStr(row.feedback, 32_000);
    const feedback = rawFeedback ? stripHtml(rawFeedback).slice(0, 4000) || undefined : undefined;
    const submittedAt = optInstant(row.lastRelevantDate) ?? optInstant(row.firstRelevantDate);
    return [
      {
        columnId,
        ...(status ? { status } : {}),
        ...(score === undefined ? {} : { score }),
        ...(text ? { text } : {}),
        ...(displayScore === undefined ? {} : { displayScore }),
        ...(displayPossible === undefined ? {} : { displayPossible }),
        ...(displayText ? { displayText } : {}),
        ...(gradeSymbol ? { gradeSymbol } : {}),
        exempt,
        ...(feedback ? { feedback } : {}),
        ...(submittedAt ? { submittedAt } : {}),
      },
    ];
  });
}

function gradePercent(score: number | undefined, outOf: number | undefined): number | null {
  if (score == null || outOf == null || outOf <= 0) return null;
  const pct = Math.round((score / outOf) * 10_000) / 100;
  return pct >= 0 && pct <= 150 ? pct : null;
}

function inferKind(title: string): AssessmentKind {
  if (/\b(?:midterm|final\s+exam|exam(?:ination)?)\b/i.test(title)) return "Exam";
  if (/\b(?:quiz(?:zes)?|test)\b/i.test(title)) return "Quiz";
  if (/\b(?:lab(?:oratory)?|workshop)\b/i.test(title)) return "Lab";
  if (/\b(?:project|capstone|milestone)\b/i.test(title)) return "Project";
  return "Assignment";
}

function extractCourseTotal(
  columns: ReadonlyArray<BlackboardColumn>,
  gradesByColumn: ReadonlyMap<string, BlackboardUserGrade>,
): Course["lmsGrade"] | undefined {
  const candidates = [
    ...columns.filter((c) => c.externalGrade),
    ...columns.filter((c) => !c.externalGrade && c.isCalculated),
  ];
  for (const col of candidates) {
    const g = gradesByColumn.get(col.id);
    if (!g || g.exempt) continue;
    const rawText = g.displayText ?? g.text;
    const pctFromText = rawText ? PERCENT_TEXT_RE.exec(rawText)?.[1] : undefined;
    let percent: number | null = null;
    if (pctFromText !== undefined) {
      const parsed = Number.parseFloat(pctFromText);
      if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 1000) {
        percent = Math.round(parsed * 100) / 100;
      }
    }
    if (percent === null) {
      const score = g.displayScore ?? g.score;
      const possible = g.displayPossible ?? col.possible;
      if (score != null && possible != null && possible > 0) {
        const computed = Math.round((score / possible) * 10_000) / 100;
        if (computed >= 0 && computed <= 1000) percent = computed;
      }
    }
    if (percent === null) continue;
    const letterCandidate =
      g.gradeSymbol ?? (rawText && LETTER_GRADE_RE.test(rawText) ? rawText : undefined);
    return {
      percent,
      ...(letterCandidate && letterCandidate.length <= 20 ? { letter: letterCandidate } : {}),
    };
  }
  return undefined;
}

export function buildBlackboardCoursework(
  bbCourse: BlackboardCourse,
  columns: ReadonlyArray<BlackboardColumn>,
  grades: ReadonlyArray<BlackboardUserGrade>,
  context: BlackboardContext,
  observedAt: string,
): {
  readonly assessments: Array<{ assessment: Assessment; source: Source }>;
  readonly lmsGrade?: Course["lmsGrade"];
} {
  const gradesByColumn = new Map(grades.map((g) => [g.columnId, g]));
  const lmsGrade = extractCourseTotal(columns, gradesByColumn);
  const url = `${context.origin}/ultra/courses/${bbCourse.blackboardId}/grades`;
  const assessments: Array<{ assessment: Assessment; source: Source }> = [];

  for (const col of columns) {
    // Calculated / overall total columns feed `course.lmsGrade`, never the work list.
    if (col.isCalculated) continue;
    const g = gradesByColumn.get(col.id);
    const due = parseDueAt(col.due, bbCourse.tz);
    const status = g?.status?.toLowerCase();
    const exempt = g?.exempt === true;
    const rawScore = g?.score ?? g?.displayScore;
    const possible = g?.displayPossible ?? col.possible;
    const displayGrade = g?.displayText ?? g?.text;
    const isGraded =
      !exempt &&
      status !== "needsgrading" &&
      (status === "graded" || rawScore !== undefined || Boolean(displayGrade));
    const score = isGraded ? gradePercent(rawScore, possible) : null;
    const state: Assessment["state"] = exempt
      ? "excused"
      : isGraded
        ? "graded"
        : status === "needsgrading"
          ? "submitted"
          : "upcoming";
    const suffix = `${context.universityId}_${bbCourse.blackboardId}_${col.id}`;
    const sourceId = `src_bb_assignment_${suffix}` as SourceId;
    const facts = [
      due?.instant ? `Due: ${due.instant}` : null,
      isGraded && rawScore !== undefined
        ? `Posted score: ${rawScore}${possible == null ? " points" : ` / ${possible} points`}`
        : null,
      isGraded && displayGrade ? `Posted grade: ${displayGrade}` : null,
    ].filter(Boolean);

    assessments.push({
      assessment: {
        id: `asmt_bb_${suffix}` as AssessmentId,
        courseId: bbCourse.course.id,
        title: col.name,
        kind: inferKind(col.name),
        ...(due ? { due } : {}),
        ...(col.gradingType
          ? { submissionTracked: col.gradingType.toLowerCase() === "attempts" }
          : {}),
        ...(state === "submitted" && g?.submittedAt ? { submittedAt: g.submittedAt } : {}),
        ...(isGraded && displayGrade ? { displayedGrade: displayGrade } : {}),
        ...(g?.feedback ? { feedback: g.feedback } : {}),
        url,
        weight: null,
        score,
        state,
        sourceIds: [sourceId],
      },
      source: {
        id: sourceId,
        courseId: bbCourse.course.id,
        kind: "blackboard_assignment",
        title: col.name,
        quote: facts.join(" · "),
        url,
        location: `Blackboard · ${bbCourse.course.code}`,
        observedAt,
        authority: "official",
      },
    });
  }

  return { assessments, ...(lmsGrade ? { lmsGrade } : {}) };
}

export function parseBlackboardAnnouncements(
  data: unknown,
  { blackboardId: courseId, course }: BlackboardCourse,
  context: BlackboardContext,
  observedAt: string,
): Array<{ announcement: Announcement; source: Source }> {
  const observedMs = Date.parse(observedAt);
  return asResults(data).flatMap((row) => {
    const id = reqId(row.id);
    const title = reqStr(row.title, 2000).slice(0, 240);
    const duration = optObj(optObj(row.availability)?.duration);
    const durationType = optStr(duration?.type, 40);
    const start = optInstant(duration?.start);
    const end = optInstant(duration?.end);
    if (durationType && /^datesrange$/i.test(durationType)) {
      if (start && Date.parse(start) > observedMs) return [];
      if (end && Date.parse(end) < observedMs) return [];
    }
    const postedAt = start ?? optInstant(row.created) ?? optInstant(row.modified);
    if (!postedAt || Date.parse(postedAt) > observedMs) return [];
    if (row.body != null && typeof row.body !== "string")
      bad("Invalid Blackboard announcement body.");
    const body = stripHtml(((row.body as string | null | undefined) ?? "").slice(0, 32_000)).slice(
      0,
      1600,
    );
    const suffix = `${context.universityId}_${courseId}_${id}`;
    const sourceId = `src_bb_announcement_${suffix}` as SourceId;
    const url = `${context.origin}/ultra/courses/${courseId}/announcements`;
    return [
      {
        announcement: {
          id: `ann_bb_${suffix}` as AnnouncementId,
          externalId: `blackboard:${suffix}`,
          courseId: course.id,
          title,
          body,
          postedAt,
          url,
          sourceId,
        },
        source: {
          id: sourceId,
          courseId: course.id,
          kind: "blackboard_announcement",
          title,
          quote: body,
          location: `Blackboard · ${course.code} · Announcements`,
          url,
          observedAt,
          authority: "official",
        },
      },
    ];
  });
}
