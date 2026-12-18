import {
  CanvasAnnouncementPageSchema,
  CanvasAssignmentPageSchema,
  CanvasCoursePageSchema,
} from "@hayzen/contracts/canvas";
import {
  type Announcement,
  type AnnouncementId,
  type Assessment,
  type AssessmentId,
  type Course,
  type CourseId,
  type Source,
  type SourceId,
  type UniversityId,
} from "@hayzen/contracts";
import { stripHtml } from "./html-text.js";
import { isSupportedTimezone, parseDueAt } from "./time.js";

const idPattern = /^[1-9]\d{0,19}$/;

export const canvasCoursesPath =
  "/api/v1/courses?enrollment_type=student&enrollment_state=active&state%5B%5D=available&include%5B%5D=term&include%5B%5D=concluded&per_page=50";

export function canvasAssignmentsPath(courseId: string): string {
  if (!idPattern.test(courseId)) throw new Error("Invalid Canvas course identifier.");
  return `/api/v1/courses/${courseId}/assignments?include%5B%5D=submission&override_assignment_dates=true&per_page=50`;
}

export function canvasAnnouncementsPath(courseId: string): string {
  if (!idPattern.test(courseId)) throw new Error("Invalid Canvas course identifier.");
  return `/api/v1/announcements?context_codes%5B%5D=course_${courseId}&active_only=true&per_page=50`;
}

const paginationParams = new Set(["page", "per_page", "bookmark", "cursor"]);
function canonicalCanvasPath(path: string): string | null {
  const bare = path.replace(/\.json$/, "");
  if (bare === "/api/v1/courses" || bare === "/api/v1/announcements") return bare;
  return /^\/api\/v1\/courses\/[1-9]\d{0,19}\/assignments$/.test(bare) ? bare : null;
}

function expectedCanvasParams(url: URL): URLSearchParams | null {
  const path = canonicalCanvasPath(url.pathname);
  if (!path) return null;
  let firstPath: string;
  if (path === "/api/v1/courses") firstPath = canvasCoursesPath;
  else if (path === "/api/v1/announcements") {
    const context = url.searchParams.get("context_codes[]")?.match(/^course_([1-9]\d{0,19})$/);
    if (!context?.[1]) return null;
    firstPath = canvasAnnouncementsPath(context[1]);
  } else firstPath = canvasAssignmentsPath(path.split("/")[4]!);
  const expected = new URL(firstPath, url.origin).searchParams;
  expected.delete("per_page");
  return expected;
}

function hasExpectedCanvasParams(url: URL): boolean {
  const expected = expectedCanvasParams(url);
  if (!expected) return false;
  const actual = new URLSearchParams(url.searchParams);
  for (const key of paginationParams) {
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

function compareParam(a: [string, string], b: [string, string]): number {
  return (a[0] + "=" + a[1]).localeCompare(b[0] + "=" + b[1]);
}

/** Transport-side allowlist even if the caller forgets to validate a Canvas pagination link. */
export function isCanvasApiPath(path: string, origin: string): boolean {
  if (!path.startsWith("/api/v1/") || path.length > 2000 || /[\\\s#]/.test(path)) return false;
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
  if (header.length > 12_000) throw new Error("Canvas sent an oversized pagination header.");
  const matches = Array.from(
    header.matchAll(/<([^>]*)>\s*;\s*rel\s*=\s*(?:"([^"]+)"|([^\s,;]+))/gi),
  ).filter((m) => /(?:^|\s)next(?:\s|$)/i.test(m[2] ?? m[3] ?? ""));
  if (matches.length === 0) return null;
  if (matches.length !== 1) throw new Error("Canvas returned conflicting pagination links.");
  const raw = matches[0]![1]!;
  try {
    if (/[\\\s]/.test(raw)) throw new Error();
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

const colors: ReadonlyArray<Course["color"]> = ["moss", "plum", "denim", "ochre", "rose"];
const asInstant = (value: string) => new Date(value).toISOString();
const gradePercent = (score: number | null | undefined, outOf: number | null | undefined) => {
  if (score == null || outOf == null || outOf <= 0) return null;
  const percentage = Math.round((score / outOf) * 10_000) / 100;
  // The app's score contract is bounded. Keep the actual posted points in evidence.
  return percentage >= 0 && percentage <= 150 ? percentage : null;
};

export function parseCanvasCourses(data: unknown, context: CanvasContext): CanvasCourse[] {
  return CanvasCoursePageSchema.parse(data).flatMap((row): CanvasCourse[] => {
    const roles = row.enrollments?.flatMap(({ type }) => (type ? [type.toLowerCase()] : []));
    if (
      row.concluded ||
      row.access_restricted_by_date ||
      !row.name ||
      (roles?.length && roles.some((role) => role !== "student" && role !== "studentenrollment"))
    )
      return [];
    const code = row.course_code?.slice(0, 40) || `Canvas ${row.id}`;
    const colorIndex = Number(row.id.slice(-4)) % colors.length;
    const tz =
      row.time_zone && isSupportedTimezone(row.time_zone) ? row.time_zone : context.timeZone;
    return [
      {
        canvasId: row.id,
        tz,
        course: {
          id: `course_canvas_${context.universityId}_${row.id}` as CourseId,
          universityId: context.universityId,
          code,
          name: row.name.slice(0, 180),
          color: colors[colorIndex]!,
          term: row.term?.name?.slice(0, 60) || "Current Semester",
          lmsUrl: `${context.origin}/courses/${row.id}`,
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
  return CanvasAssignmentPageSchema.parse(data).flatMap((row) => {
    if (row.course_id && row.course_id !== courseId) {
      throw new Error("Canvas returned an assignment outside the requested course.");
    }
    const sub = row.submission;
    if (sub?.assignment_visible === false || row.published === false) return [];
    const suffix = `${context.universityId}_${courseId}_${row.id}`;
    const sourceId = `src_canvas_assignment_${suffix}` as SourceId;
    const due = parseDueAt(row.due_at, tz);
    const availableFrom = parseDueAt(row.unlock_at, tz);
    const closesAt = parseDueAt(row.lock_at, tz);
    const isQuiz = Boolean(
      row.quiz_id || row.is_quiz_assignment || row.submission_types?.includes("online_quiz"),
    );
    // Canvas's assignment endpoint already includes the requesting user's effective due date and
    // their own submission. Never request everyone else's submissions or assignment overrides.
    const posted = Boolean(
      sub?.posted_at && Date.parse(sub.posted_at) <= Date.parse(observedAt) && !sub.excused,
    );
    const score = posted ? gradePercent(sub?.score, row.points_possible) : null;
    const grade = posted ? sub?.grade?.trim() || undefined : undefined;
    const graded = posted && (sub?.score != null || grade !== undefined);
    const state: Assessment["state"] = sub?.excused
      ? "excused"
      : graded
        ? "graded"
        : sub?.missing
          ? "missing"
          : sub?.submitted_at || sub?.workflow_state === "submitted"
            ? "submitted"
            : "upcoming";
    const title = row.name.slice(0, 240);
    const url = `${context.origin}/courses/${courseId}/assignments/${row.id}`;
    const facts = [
      due?.instant ? `Due: ${due.instant}` : null,
      posted && sub?.score != null
        ? `Posted score: ${sub.score}${row.points_possible == null ? " points" : ` / ${row.points_possible} points`}`
        : null,
      grade === undefined ? null : `Posted grade: ${grade}`,
    ].filter(Boolean);
    const assessment: Assessment = {
      id: `asmt_canvas_${suffix}` as AssessmentId,
      courseId: course.id,
      title,
      kind: isQuiz ? "Quiz" : "Assignment",
      ...(due ? { due } : {}),
      ...(availableFrom ? { availableFrom } : {}),
      ...(closesAt ? { closesAt } : {}),
      ...(sub != null ? { submissionTracked: true } : {}),
      ...(sub?.submitted_at ? { submittedAt: asInstant(sub.submitted_at) } : {}),
      ...(row.locked_for_user ? { submittable: false } : {}),
      ...(grade ? { displayedGrade: grade } : {}),
      url,
      weight: null,
      score,
      state,
      sourceIds: [sourceId],
    };
    return [
      {
        assessment,
        source: {
          id: sourceId,
          courseId: course.id,
          kind: "canvas_assignment" as const,
          title,
          quote: facts.join(" · "),
          url,
          location: `Canvas · ${course.code}`,
          observedAt,
          authority: "official" as const,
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
  return CanvasAnnouncementPageSchema.parse(data).flatMap((row) => {
    if (row.context_code !== `course_${courseId}`) {
      throw new Error("Canvas returned an announcement outside the requested course.");
    }
    if (
      row.published === false ||
      !row.posted_at ||
      Date.parse(row.posted_at) > Date.parse(observedAt)
    ) {
      return [];
    }
    const suffix = `${context.universityId}_${courseId}_${row.id}`;
    const sourceId = `src_canvas_announcement_${suffix}` as SourceId;
    const title = row.title.slice(0, 240);
    const body = stripHtml(row.message?.slice(0, 32_000) ?? "").slice(0, 1600);
    const url = `${context.origin}/courses/${courseId}/discussion_topics/${row.id}`;
    return [
      {
        announcement: {
          id: `ann_canvas_${suffix}` as AnnouncementId,
          externalId: `canvas:${suffix}`,
          courseId: course.id,
          title,
          body,
          postedAt: asInstant(row.posted_at),
          url,
          sourceId,
        },
        source: {
          id: sourceId,
          courseId: course.id,
          kind: "canvas_announcement" as const,
          title,
          quote: body,
          location: `Canvas · ${course.code} · Announcements`,
          url,
          observedAt,
          authority: "official" as const,
        },
      },
    ];
  });
}
