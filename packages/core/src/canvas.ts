import type {
  Announcement,
  AnnouncementId,
  Assessment,
  AssessmentId,
  CategoryId,
  Course,
  CourseGradingRules,
  CourseId,
  DueAt,
  GradeCategory,
  Source,
  SourceId,
  UniversityId,
} from "@hayzen/contracts";
import { extractCourseCode } from "./courses.js";
import { stripHtml, validateIsoDate } from "./html-text.js";
import { isSupportedTimezone, parseDueAt } from "./time.js";

const ID_RE = /^[1-9]\d{0,19}$/;
const ISO_INSTANT_RE =
  /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const PAGINATION_PARAMS = new Set(["page", "per_page", "bookmark", "cursor"]);
/** Submission types Canvas does not collect, so it never marks them missing on its own. */
const UNCOLLECTED_TYPES = new Set(["none", "not_graded", "on_paper", "external_tool", "wiki_page"]);
const COLORS: ReadonlyArray<Course["color"]> = ["moss", "plum", "denim", "ochre", "rose"];

type JsonObj = Record<string, unknown>;
function bad(msg: string): never {
  throw new Error(msg);
}
const isObj = (v: unknown): v is JsonObj =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const asPage = (data: unknown): JsonObj[] =>
  Array.isArray(data) && data.length <= 200 && data.every(isObj)
    ? data
    : bad("Invalid Canvas page.");
const reqId = (v: unknown): string => {
  const s = typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? String(v) : v;
  return typeof s === "string" && ID_RE.test(s) ? s : bad("Invalid Canvas ID.");
};
const optId = (v: unknown) => (v == null ? undefined : reqId(v));
const optBool = (v: unknown) =>
  v == null ? undefined : typeof v === "boolean" ? v : bad("Invalid Canvas boolean.");
const optNum = (v: unknown, nonNeg = false) =>
  v == null
    ? undefined
    : typeof v === "number" && Number.isFinite(v) && (!nonNeg || v >= 0)
      ? v
      : bad("Invalid Canvas number.");
const optStr = (v: unknown, max: number) => {
  if (v == null) return undefined;
  if (typeof v !== "string") bad("Invalid Canvas string.");
  const s = v.trim();
  return s.length <= max ? s : bad("Oversized Canvas string.");
};
const reqStr = (v: unknown, max: number) => optStr(v, max) || bad("Missing Canvas string.");
const optInstant = (v: unknown) => {
  if (v == null) return undefined;
  const m = typeof v === "string" ? ISO_INSTANT_RE.exec(v) : null;
  if (!m || !validateIsoDate(m[1]!, m[2]!, m[3]!)) bad("Invalid Canvas timestamp.");
  const ms = Date.parse(v as string);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : bad("Invalid Canvas timestamp.");
};
const optObj = (v: unknown) =>
  v == null ? undefined : isObj(v) ? v : bad("Invalid Canvas object.");
const optArr = (v: unknown, max: number) =>
  v == null ? undefined : Array.isArray(v) && v.length <= max ? v : bad("Invalid Canvas array.");

export const canvasCoursesPath =
  "/api/v1/courses?enrollment_type=student&enrollment_state=active&state%5B%5D=available&include%5B%5D=term&include%5B%5D=concluded&include%5B%5D=total_scores&per_page=50";

export function canvasAssignmentsPath(courseId: string): string {
  if (!ID_RE.test(courseId)) bad("Invalid Canvas course identifier.");
  return `/api/v1/courses/${courseId}/assignments?include%5B%5D=submission&override_assignment_dates=true&per_page=50`;
}

/** The course's grade weights and drop rules. */
export function canvasGroupsPath(courseId: string): string {
  if (!ID_RE.test(courseId)) bad("Invalid Canvas course identifier.");
  return `/api/v1/courses/${courseId}/assignment_groups?per_page=50`;
}

export function canvasAnnouncementsPath(courseId: string): string {
  if (!ID_RE.test(courseId)) bad("Invalid Canvas course identifier.");
  return `/api/v1/announcements?context_codes%5B%5D=course_${courseId}&active_only=true&per_page=50`;
}

function canonicalCanvasPath(path: string): string | null {
  const bare = path.replace(/\.json$/, "");
  if (bare === "/api/v1/courses" || bare === "/api/v1/announcements") return bare;
  return /^\/api\/v1\/courses\/[1-9]\d{0,19}\/(?:assignments|assignment_groups)$/.test(bare)
    ? bare
    : null;
}

const compareParam = (a: [string, string], b: [string, string]) =>
  `${a[0]}=${a[1]}` < `${b[0]}=${b[1]}` ? -1 : `${a[0]}=${a[1]}` > `${b[0]}=${b[1]}` ? 1 : 0;

function hasExpectedCanvasParams(url: URL): boolean {
  const path = canonicalCanvasPath(url.pathname);
  if (!path) return false;
  let firstPath: string;
  if (path === "/api/v1/courses") firstPath = canvasCoursesPath;
  else if (path === "/api/v1/announcements") {
    const context = url.searchParams.get("context_codes[]")?.match(/^course_([1-9]\d{0,19})$/);
    if (!context?.[1]) return false;
    firstPath = canvasAnnouncementsPath(context[1]);
  } else {
    const [id, list] = path.split("/").slice(4) as [string, string];
    firstPath = list === "assignment_groups" ? canvasGroupsPath(id) : canvasAssignmentsPath(id);
  }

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
  if (!path.startsWith("/api/v1/") || path.length > 2000 || /[\\\s#\p{Cc}]/u.test(path))
    return false;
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
    header.matchAll(/<([^<>]*)>\s*;\s*rel\s*=\s*(?:"([^"]+)"|([^\s,;]+))/gi),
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
  /** True when the course weights its assignment groups, false when it totals points, absent when unknown. */
  readonly groupWeights?: boolean;
  readonly course: Course;
}

interface CanvasContext {
  readonly origin: string;
  readonly universityId: UniversityId;
  readonly timeZone: string;
  readonly skipTerms?: ReadonlyArray<string>;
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
    const enrollments = optArr(row.enrollments, 100)?.map(
      (item) => optObj(item) ?? bad("Invalid Canvas enrollment."),
    );
    const roles = enrollments?.flatMap((item) => {
      const role = optStr(item.type, 100);
      return role ? [role.toLowerCase()] : [];
    });
    const graded = enrollments?.find((item) => typeof item.computed_current_score === "number");
    const percent = optNum(graded?.computed_current_score);
    const letter = optStr(graded?.computed_current_grade, 500);
    const groupWeights = optBool(row.apply_assignment_group_weights);
    if (
      optBool(row.concluded) ||
      optBool(row.access_restricted_by_date) ||
      !name ||
      (termName && context.skipTerms?.includes(termName)) ||
      (roles?.length && roles.some((r) => r !== "student" && r !== "studentenrollment"))
    ) {
      return [];
    }
    return [
      {
        canvasId: id,
        tz: timeZone && isSupportedTimezone(timeZone) ? timeZone : context.timeZone,
        ...(groupWeights === undefined ? {} : { groupWeights }),
        course: {
          id: `course_canvas_${context.universityId}_${id}` as CourseId,
          universityId: context.universityId,
          // Schools can put IDs in the code: UIUC's "cs_225_120268_200001" is CS 225.
          code:
            (courseCode && extractCourseCode(courseCode)) ||
            courseCode?.slice(0, 40) ||
            `Canvas ${id}`,
          name: name.slice(0, 180),
          color: COLORS[Number(id.slice(-4)) % COLORS.length]!,
          term: termName?.slice(0, 60) || "Current Semester",
          lmsUrl: `${context.origin}/courses/${id}`,
          ...(percent !== undefined && percent >= 0 && percent <= 1000
            ? { lmsGrade: { percent, ...(letter && letter.length <= 20 ? { letter } : {}) } }
            : {}),
        },
      },
    ];
  });
}

export interface CanvasAssignment {
  readonly groupId?: string;
  /** Points toward the course total; 0 for work that does not count. */
  readonly countedPoints: number;
  /** Points earned on work worth none, which Canvas adds on top as extra credit. */
  readonly extraPoints: number;
  readonly assessment: Assessment;
  readonly source: Source;
}

export interface CanvasGroup {
  readonly id: string;
  readonly name: string;
  readonly weight: number;
  readonly dropLowest: number;
  /** It also drops the highest scores or protects some items, which Hayzen's drop rule cannot repeat. */
  readonly otherDrops: boolean;
}

export function parseCanvasGroups(data: unknown): CanvasGroup[] {
  return asPage(data).map((row) => {
    const rules = optObj(row.rules);
    return {
      id: reqId(row.id),
      name: (optStr(row.name, 500) || "Assignments").slice(0, 120),
      weight: optNum(row.group_weight, true) ?? 0,
      dropLowest: optNum(rules?.drop_lowest, true) ?? 0,
      otherDrops:
        (optNum(rules?.drop_highest, true) ?? 0) > 0 ||
        Boolean(optArr(rules?.never_drop, 1000)?.length),
    };
  });
}

type CategoryLink = Pick<Assessment, "weight" | "categoryId" | "categoryWeight">;

const CATEGORY_PREFIX = "cat_canvas_";

/** True for a grading category imported from Canvas, rather than one the student or an outline set up. */
export function isCanvasCategory(id: string | undefined): boolean {
  return id?.startsWith(CATEGORY_PREFIX) ?? false;
}

/**
 * Canvas's "current" total from the parsed work: graded items only, each group on its points after drops, groups by
 * weight. Null when nothing is graded.
 */
function canvasTotal(pools: ReadonlyArray<CanvasPool>): number | null {
  let earned = 0;
  let weight = 0;
  for (const pool of pools) {
    const graded = pool.items
      .filter((r) => r.countedPoints > 0 && r.assessment.score !== null)
      .sort((a, b) => a.assessment.score! - b.assessment.score!);
    const kept = graded.slice(Math.min(pool.dropLowest, Math.max(0, graded.length - 1)));
    const possible = kept.reduce((sum, r) => sum + r.countedPoints, 0);
    if (possible <= 0) continue;
    const got = kept.reduce((sum, r) => sum + (r.countedPoints * r.assessment.score!) / 100, 0);
    const extra = pool.items.reduce((sum, r) => sum + r.extraPoints, 0);
    earned += (pool.weight * (got + extra)) / possible;
    weight += pool.weight;
  }
  return weight > 0 ? (earned / weight) * 100 : null;
}

interface CanvasPool extends Pick<CanvasGroup, "id" | "name" | "weight" | "dropLowest"> {
  readonly items: ReadonlyArray<CanvasAssignment>;
}

/**
 * The course's own grading setup as Hayzen categories. A weighted course uses its group weights. Any other course
 * totals points, so an item weighs its share of all points. Returns null when Canvas uses a rule the grade engine
 * cannot repeat, or when these weights do not add up to the total Canvas reports: no weight is better than a wrong one.
 */
export function canvasGrading(
  course: CanvasCourse,
  groups: ReadonlyArray<CanvasGroup>,
  rows: ReadonlyArray<CanvasAssignment>,
): {
  readonly grading: CourseGradingRules;
  readonly links: ReadonlyMap<string, CategoryLink>;
} | null {
  if (course.groupWeights === undefined || groups.length === 0) return null;
  const active = rows.filter((r) => r.assessment.state !== "excused");
  const inTotal = course.groupWeights ? groups.filter((g) => g.weight > 0) : groups;
  if (inTotal.some((g) => g.otherDrops || g.weight > 100)) return null;
  if (!course.groupWeights && inTotal.some((g) => g.dropLowest > 0)) return null;
  // One pool for a points course; one per weighted group otherwise.
  const pools: CanvasPool[] = course.groupWeights
    ? inTotal.map((g) => ({ ...g, items: active.filter((r) => r.groupId === g.id) }))
    : [{ id: "points", name: "All points", weight: 100, dropLowest: 0, items: active }];
  const official = course.course.lmsGrade?.percent;
  const total = canvasTotal(pools);
  if (official !== undefined && (total === null || Math.abs(total - official) > 0.5)) return null;

  const categories: GradeCategory[] = [];
  const links = new Map<string, CategoryLink>();
  const round = (n: number) => Math.round(n * 100) / 100;
  let bonus = 0;
  for (const pool of pools) {
    const items = pool.items.filter((r) => r.countedPoints > 0);
    const points = items.reduce((sum, r) => sum + r.countedPoints, 0);
    const equal =
      pool.dropLowest > 0 && items.every((r) => r.countedPoints === items[0]!.countedPoints);
    const slots = Math.max(1, items.length - pool.dropLowest);
    const categoryId =
      `${CATEGORY_PREFIX}${course.course.universityId}_${course.canvasId}_${pool.id}` as CategoryId;
    categories.push({
      id: categoryId,
      name: pool.name,
      weight: pool.weight,
      dropLowest: pool.dropLowest,
      itemWeighting: equal ? "equal" : "weighted",
    });
    for (const { assessment, countedPoints } of items) {
      const share = (countedPoints / points) * 100;
      links.set(
        assessment.id,
        equal
          ? { categoryId, weight: round(pool.weight / slots) }
          : { categoryId, categoryWeight: share, weight: round((pool.weight * share) / 100) },
      );
    }
    if (points > 0) {
      const counted = equal ? (points * slots) / items.length : points;
      bonus += pool.items.reduce((sum, r) => sum + r.extraPoints, 0) * (pool.weight / counted);
    }
  }
  if (links.size === 0 || bonus > 50) return null;
  // Work that does not count still belongs somewhere, or the engine reads the setup as unfinished.
  const uncounted = active.filter((r) => !links.has(r.assessment.id));
  if (uncounted.length > 0) {
    const home = categories.find((c) => c.itemWeighting === "weighted");
    // An equal-weight category would count it as one more item, so without another it gets its own.
    const categoryId =
      home?.id ??
      (`${CATEGORY_PREFIX}${course.course.universityId}_${course.canvasId}_uncounted` as CategoryId);
    if (!home)
      categories.push({
        id: categoryId,
        name: "Not weighted",
        weight: 0,
        dropLowest: 0,
        itemWeighting: "equal",
      });
    for (const { assessment } of uncounted)
      links.set(assessment.id, { categoryId, ...(home ? { categoryWeight: 0 } : {}), weight: 0 });
  }
  const bonusPoints = round(bonus);
  return { grading: { categories, ...(bonusPoints > 0 ? { bonusPoints } : {}) }, links };
}

export function parseCanvasAssignments(
  data: unknown,
  { canvasId: courseId, course, tz }: CanvasCourse,
  context: CanvasContext,
  observedAt: string,
): CanvasAssignment[] {
  const observedMs = Date.parse(observedAt);
  return asPage(data).flatMap((row) => {
    const id = reqId(row.id);
    const groupId = optId(row.assignment_group_id);
    const rowCourseId = optId(row.course_id);
    if (rowCourseId && rowCourseId !== courseId) {
      bad("Canvas returned an assignment outside the requested course.");
    }
    const title = reqStr(row.name, 2000).slice(0, 240);
    const sub = optObj(row.submission);
    if (optBool(sub?.assignment_visible) === false || optBool(row.published) === false) return [];

    const due = parseDueAt(optInstant(row.due_at), tz);
    const availableFrom = parseDueAt(optInstant(row.unlock_at), tz);
    const closesAt = parseDueAt(optInstant(row.lock_at), tz);
    const pointsPossible = optNum(row.points_possible, true);
    const locked = optBool(row.locked_for_user);
    const subTypes = optArr(row.submission_types, 50)?.map((t) => reqStr(t, 100));
    const isQuiz = Boolean(
      optId(row.quiz_id) || optBool(row.is_quiz_assignment) || subTypes?.includes("online_quiz"),
    );

    const excused = optBool(sub?.excused);
    const missing = optBool(sub?.missing);
    const subScore = optNum(sub?.score);
    const subGrade = optStr(sub?.grade, 120);
    const postedAt = optInstant(sub?.posted_at);
    const submittedAt = optInstant(sub?.submitted_at);
    const workflow = optStr(sub?.workflow_state, 60);

    const posted = Boolean(postedAt && Date.parse(postedAt) <= observedMs && !excused);
    const score = posted ? gradePercent(subScore, pointsPossible) : null;
    const grade = posted ? subGrade || undefined : undefined;
    const state: Assessment["state"] = excused
      ? "excused"
      : posted && (subScore != null || grade !== undefined)
        ? "graded"
        : missing
          ? "missing"
          : submittedAt || workflow === "submitted" || workflow === "pending_review"
            ? "submitted"
            : "upcoming";
    const isPast = (due: DueAt | undefined) =>
      due?.instant !== undefined && Date.parse(due.instant) <= observedMs;
    // New Quizzes run as an outside tool, but Canvas does collect them.
    const collected =
      optBool(row.is_quiz_lti_assignment) ||
      !subTypes ||
      subTypes.some((t) => !UNCOLLECTED_TYPES.has(t));
    // Canvas can also report open work as not missing after its due date: the instructor let it off.
    const letOff = state === "upcoming" && missing === false && isPast(due);
    // Locked also means "opens later" or "finish an earlier module first"; only a passed lock date closes work.
    const closed = locked && isPast(closesAt);
    const suffix = `${context.universityId}_${courseId}_${id}`;
    const sourceId = `src_canvas_assignment_${suffix}` as SourceId;
    const url = `${context.origin}/courses/${courseId}/assignments/${id}`;
    const facts = [
      due?.instant ? `Due: ${due.instant}` : null,
      posted && subScore != null
        ? `Posted score: ${subScore}${pointsPossible == null ? " points" : ` / ${pointsPossible} points`}`
        : null,
      grade === undefined ? null : `Posted grade: ${grade}`,
    ].filter(Boolean);

    const counts =
      optBool(row.omit_from_final_grade) !== true && optStr(row.grading_type, 100) !== "not_graded";
    return [
      {
        ...(groupId ? { groupId } : {}),
        countedPoints: counts ? (pointsPossible ?? 0) : 0,
        extraPoints: counts && posted && !pointsPossible ? Math.max(0, subScore ?? 0) : 0,
        assessment: {
          id: `asmt_canvas_${suffix}` as AssessmentId,
          courseId: course.id,
          title,
          kind: isQuiz ? "Quiz" : "Assignment",
          ...(due ? { due } : {}),
          ...(availableFrom ? { availableFrom } : {}),
          ...(closesAt ? { closesAt } : {}),
          ...(sub ? { submissionTracked: collected && !letOff } : {}),
          ...(submittedAt ? { submittedAt } : {}),
          ...(closed ? { submittable: false } : {}),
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
    if (reqStr(row.context_code, 100) !== `course_${courseId}`) {
      bad("Canvas returned an announcement outside the requested course.");
    }
    const title = reqStr(row.title, 2000).slice(0, 240);
    const postedAt = optInstant(row.posted_at);
    if (row.message != null && typeof row.message !== "string") bad("Invalid Canvas message.");
    if (optBool(row.published) === false || !postedAt || Date.parse(postedAt) > observedMs) {
      return [];
    }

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
