import type {
  Announcement,
  AnnouncementId,
  Assessment,
  AssessmentId,
  Course,
  CourseId,
  Source,
  SourceId,
  UniversityId,
} from "@hayzen/contracts";
import { stripHtml, validateIsoDate } from "./html-text.js";
import { isSupportedTimezone, parseDueAt } from "./time.js";

const ID_RE = /^[1-9]\d{0,19}$/;
const ISO_INSTANT_RE =
  /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const PAGINATION_PARAMS = new Set(["page", "per_page", "bookmark", "cursor"]);
const OFFLINE_SUBMISSION_TYPES = new Set(["none", "not_graded", "on_paper"]);
const COLORS: ReadonlyArray<Course["color"]> = ["moss", "plum", "denim", "ochre", "rose"];

type JsonObj = Record<string, unknown>;
function bad(msg: string): never {
  throw new Error(msg);
}
const isObj = (v: unknown): v is JsonObj =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const asPage = (data: unknown): JsonObj[] => {
  if (!Array.isArray(data) || data.length > 200 || !data.every(isObj)) {
    bad("Invalid Canvas page.");
  }
  return data as JsonObj[];
};
const reqId = (v: unknown): string => {
  const s = typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? String(v) : v;
  return typeof s === "string" && ID_RE.test(s) ? s : bad("Invalid Canvas ID.");
};
const optId = (v: unknown): string | undefined => (v == null ? undefined : reqId(v));
const optBool = (v: unknown): boolean | undefined =>
  v == null ? undefined : typeof v === "boolean" ? v : bad("Invalid Canvas boolean.");
const optNum = (v: unknown, nonNeg = false): number | undefined => {
  if (v == null) return undefined;
  if (typeof v !== "number" || !Number.isFinite(v) || (nonNeg && v < 0))
    bad("Invalid Canvas number.");
  return v as number;
};
const optStr = (v: unknown, max: number): string | undefined => {
  if (v == null) return undefined;
  if (typeof v !== "string") bad("Invalid Canvas string.");
  const s = (v as string).trim();
  return s.length <= max ? s : bad("Oversized Canvas string.");
};
const reqStr = (v: unknown, max: number): string => optStr(v, max) || bad("Missing Canvas string.");
const optInstant = (v: unknown): string | undefined => {
  if (v == null) return undefined;
  if (typeof v !== "string") bad("Invalid Canvas timestamp.");
  const m = ISO_INSTANT_RE.exec(v as string);
  if (!m || !validateIsoDate(m[1]!, m[2]!, m[3]!)) bad("Invalid Canvas timestamp.");
  const ms = Date.parse(v as string);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : bad("Invalid Canvas timestamp.");
};
const optObj = (v: unknown): JsonObj | undefined =>
  v == null ? undefined : isObj(v) ? v : bad("Invalid Canvas object.");
const optArr = (v: unknown, max: number): unknown[] | undefined =>
  v == null ? undefined : Array.isArray(v) && v.length <= max ? v : bad("Invalid Canvas array.");

export const canvasCoursesPath =
  "/api/v1/courses?enrollment_type=student&enrollment_state=active&state%5B%5D=available&include%5B%5D=term&include%5B%5D=concluded&per_page=50";

export function canvasAssignmentsPath(courseId: string): string {
  if (!ID_RE.test(courseId)) bad("Invalid Canvas course identifier.");
  return `/api/v1/courses/${courseId}/assignments?include%5B%5D=submission&override_assignment_dates=true&per_page=50`;
}

export function canvasAnnouncementsPath(courseId: string): string {
  if (!ID_RE.test(courseId)) bad("Invalid Canvas course identifier.");
  return `/api/v1/announcements?context_codes%5B%5D=course_${courseId}&active_only=true&per_page=50`;
}

function canonicalCanvasPath(path: string): string | null {
  const bare = path.replace(/\.json$/, "");
  if (bare === "/api/v1/courses" || bare === "/api/v1/announcements") return bare;
  return /^\/api\/v1\/courses\/[1-9]\d{0,19}\/assignments$/.test(bare) ? bare : null;
}

function compareParam(a: [string, string], b: [string, string]): number {
  const ka = `${a[0]}=${a[1]}`;
  const kb = `${b[0]}=${b[1]}`;
  return ka < kb ? -1 : ka > kb ? 1 : 0;
}

function hasExpectedCanvasParams(url: URL): boolean {
  const path = canonicalCanvasPath(url.pathname);
  if (!path) return false;
  let firstPath: string;
  if (path === "/api/v1/courses") firstPath = canvasCoursesPath;
  else if (path === "/api/v1/announcements") {
    const context = url.searchParams.get("context_codes[]")?.match(/^course_([1-9]\d{0,19})$/);
    if (!context?.[1]) return false;
    firstPath = canvasAnnouncementsPath(context[1]);
  } else firstPath = canvasAssignmentsPath(path.split("/")[4]!);

  const expected = new URL(firstPath, url.origin).searchParams;
  expected.delete("per_page");
  const actual = new URLSearchParams(url.searchParams);
  for (const key of PAGINATION_PARAMS) {
    const values = actual.getAll(key);
    if (values.length > 1 || values.some((v) => v.length > 512)) return false;
    if (key === "per_page" && values.some((v) => !/^(?:[1-9]|[1-4]\d|50)$/.test(v))) return false;
    actual.delete(key);
  }
  // Query filters are fixed; pagination must not add observers, move contexts, or switch roles.
  return (
    JSON.stringify([...actual].sort(compareParam)) ===
    JSON.stringify([...expected].sort(compareParam))
  );
}

/** Transport-side allowlist even if the caller forgets to validate a Canvas pagination link. */
export function isCanvasApiPath(path: string, origin: string): boolean {
  if (!path.startsWith("/api/v1/") || path.length > 2000 || /[\\\s#\p{Cc}]/u.test(path)) {
    return false;
  }
  try {
    const url = new URL(path, origin);
    return url.protocol === "https:" && url.origin === origin && hasExpectedCanvasParams(url);
  } catch {
    return false;
  }
}

/** Follow only the next Link on the same configured origin, endpoint, and course scope. */
export function canvasNextPath(
  header: string | null,
  previous: string,
  origin: string,
): string | null {
  if (!header) return null;
  if (header.length > 12_000) bad("Canvas sent an oversized pagination header.");
  const matches = Array.from(
    header.matchAll(/<([^>]*)>\s*;\s*rel\s*=\s*(?:"([^"]+)"|([^\s,;]+))/gi),
  ).filter((m) => /(?:^|\s)next(?:\s|$)/i.test(m[2] ?? m[3] ?? ""));
  if (matches.length === 0) return null;
  if (matches.length !== 1) bad("Canvas returned conflicting pagination links.");
  const raw = matches[0]![1]!;
  try {
    if (/[\\\s\p{Cc}]/u.test(raw)) bad("Unsafe pagination link.");
    const here = new URL(previous, origin);
    const next = new URL(raw, here);
    const path = next.pathname + next.search;
    if (
      next.origin === origin &&
      canonicalCanvasPath(next.pathname) === canonicalCanvasPath(here.pathname) &&
      !next.username &&
      !next.password &&
      !next.hash &&
      isCanvasApiPath(path, origin) &&
      next.searchParams.get("context_codes[]") === here.searchParams.get("context_codes[]")
    ) {
      return path;
    }
  } catch {
    // Don't echo an untrusted URL in diagnostics.
  }
  throw new Error("Canvas returned an unsafe or out-of-scope pagination link.");
}

export interface CanvasCourse {
  readonly canvasId: string;
  readonly tz: string;
  readonly course: Course;
}

interface CanvasContext {
  readonly origin: string;
  readonly universityId: UniversityId;
  readonly timeZone: string;
}

function gradePercent(score: number | undefined, outOf: number | undefined): number | null {
  if (score == null || outOf == null || outOf <= 0) return null;
  const pct = Math.round((score / outOf) * 10_000) / 100;
  return pct >= 0 && pct <= 150 ? pct : null;
}

export function parseCanvasCourses(data: unknown, context: CanvasContext): CanvasCourse[] {
  return asPage(data).flatMap((row): CanvasCourse[] => {
    const id = reqId(row.id);
    const name = optStr(row.name, 2000);
    const courseCode = optStr(row.course_code, 500);
    const timeZone = optStr(row.time_zone, 100);
    const termName = optStr(optObj(row.term)?.name, 500);
    const concluded = optBool(row.concluded);
    const restricted = optBool(row.access_restricted_by_date);
    const enrollments = optArr(row.enrollments, 100);
    const roles = enrollments?.flatMap((item) => {
      const obj = optObj(item);
      if (!obj) bad("Invalid Canvas enrollment.");
      const role = optStr(obj!.type, 100)?.toLowerCase();
      return role ? [role] : [];
    });
    if (
      concluded ||
      restricted ||
      !name ||
      (roles?.length && roles.some((role) => role !== "student" && role !== "studentenrollment"))
    ) {
      return [];
    }
    const tz = timeZone && isSupportedTimezone(timeZone) ? timeZone : context.timeZone;
    return [
      {
        canvasId: id,
        tz,
        course: {
          id: `course_canvas_${context.universityId}_${id}` as CourseId,
          universityId: context.universityId,
          code: courseCode?.slice(0, 40) || `Canvas ${id}`,
          name: name.slice(0, 180),
          color: COLORS[Number(id.slice(-4)) % COLORS.length]!,
          term: termName?.slice(0, 60) || "Current Semester",
          lmsUrl: `${context.origin}/courses/${id}`,
        },
      },
    ];
  });
}

export function parseCanvasAssignments(
  data: unknown,
  { canvasId: courseId, course, tz }: CanvasCourse,
  context: CanvasContext,
  observedAt: string,
): Array<{ assessment: Assessment; source: Source }> {
  const observedMs = Date.parse(observedAt);
  return asPage(data).flatMap((row) => {
    const id = reqId(row.id);
    const rowCourseId = optId(row.course_id);
    if (rowCourseId && rowCourseId !== courseId) {
      bad("Canvas returned an assignment outside the requested course.");
    }
    const name = reqStr(row.name, 2000);
    const published = optBool(row.published);
    const locked = optBool(row.locked_for_user);
    const dueAt = optInstant(row.due_at);
    const unlockAt = optInstant(row.unlock_at);
    const lockAt = optInstant(row.lock_at);
    const pointsPossible = optNum(row.points_possible, true);
    const quizId = optId(row.quiz_id);
    const isQuizFlag = optBool(row.is_quiz_assignment);
    const rawSubTypes = optArr(row.submission_types, 50);
    const subTypes = rawSubTypes?.map((t) => reqStr(t, 100));
    const sub = optObj(row.submission);
    const visible = optBool(sub?.assignment_visible);
    if (visible === false || published === false) return [];

    const excused = optBool(sub?.excused);
    const missing = optBool(sub?.missing);
    const subScore = optNum(sub?.score);
    const subGrade = optStr(sub?.grade, 120);
    const postedAt = optInstant(sub?.posted_at);
    const submittedAt = optInstant(sub?.submitted_at);
    const workflowState = optStr(sub?.workflow_state, 60);

    const suffix = `${context.universityId}_${courseId}_${id}`;
    const sourceId = `src_canvas_assignment_${suffix}` as SourceId;
    const due = parseDueAt(dueAt, tz);
    const availableFrom = parseDueAt(unlockAt, tz);
    const closesAt = parseDueAt(lockAt, tz);
    const isQuiz = Boolean(quizId || isQuizFlag || subTypes?.includes("online_quiz"));
    const posted = Boolean(postedAt && Date.parse(postedAt) <= observedMs && !excused);
    const score = posted ? gradePercent(subScore, pointsPossible) : null;
    const grade = posted ? subGrade || undefined : undefined;
    const graded = posted && (subScore != null || grade !== undefined);
    const state: Assessment["state"] = excused
      ? "excused"
      : graded
        ? "graded"
        : missing
          ? "missing"
          : submittedAt || workflowState === "submitted" || workflowState === "pending_review"
            ? "submitted"
            : "upcoming";
    const submissionTracked =
      sub != null && (!subTypes?.length || subTypes.some((t) => !OFFLINE_SUBMISSION_TYPES.has(t)));
    const title = name.slice(0, 240);
    const url = `${context.origin}/courses/${courseId}/assignments/${id}`;
    const facts = [
      due?.instant ? `Due: ${due.instant}` : null,
      posted && subScore != null
        ? `Posted score: ${subScore}${pointsPossible == null ? " points" : ` / ${pointsPossible} points`}`
        : null,
      grade === undefined ? null : `Posted grade: ${grade}`,
    ].filter(Boolean);

    return [
      {
        assessment: {
          id: `asmt_canvas_${suffix}` as AssessmentId,
          courseId: course.id,
          title,
          kind: isQuiz ? "Quiz" : "Assignment",
          ...(due ? { due } : {}),
          ...(availableFrom ? { availableFrom } : {}),
          ...(closesAt ? { closesAt } : {}),
          ...(submissionTracked ? { submissionTracked: true } : {}),
          ...(submittedAt ? { submittedAt } : {}),
          ...(locked ? { submittable: false } : {}),
          ...(grade ? { displayedGrade: grade } : {}),
          url,
          weight: null,
          score,
          state,
          sourceIds: [sourceId],
        },
        source: {
          id: sourceId,
          courseId: course.id,
          kind: "canvas_assignment",
          title,
          quote: facts.join(" · "),
          url,
          location: `Canvas · ${course.code}`,
          observedAt,
          authority: "official",
        },
      },
    ];
  });
}

export function parseCanvasAnnouncements(
  data: unknown,
  { canvasId: courseId, course }: CanvasCourse,
  context: CanvasContext,
  observedAt: string,
): Array<{ announcement: Announcement; source: Source }> {
  const observedMs = Date.parse(observedAt);
  return asPage(data).flatMap((row) => {
    const id = reqId(row.id);
    const contextCode = reqStr(row.context_code, 100);
    if (contextCode !== `course_${courseId}`) {
      bad("Canvas returned an announcement outside the requested course.");
    }
    const title = reqStr(row.title, 2000).slice(0, 240);
    const published = optBool(row.published);
    const postedAt = optInstant(row.posted_at);
    if (row.message != null && typeof row.message !== "string") bad("Invalid Canvas message.");
    if (published === false || !postedAt || Date.parse(postedAt) > observedMs) return [];

    const suffix = `${context.universityId}_${courseId}_${id}`;
    const sourceId = `src_canvas_announcement_${suffix}` as SourceId;
    const body = stripHtml(
      ((row.message as string | null | undefined) ?? "").slice(0, 32_000),
    ).slice(0, 1600);
    const url = `${context.origin}/courses/${courseId}/discussion_topics/${id}`;
    return [
      {
        announcement: {
          id: `ann_canvas_${suffix}` as AnnouncementId,
          externalId: `canvas:${suffix}`,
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
          kind: "canvas_announcement",
          title,
          quote: body,
          location: `Canvas · ${course.code} · Announcements`,
          url,
          observedAt,
          authority: "official",
        },
      },
    ];
  });
}
