import { setTimeout } from "node:timers/promises";
import {
  HayzenRpcError,
  type Announcement,
  type Assessment,
  type CourseId,
  type Source,
  type SyncProgressEvent,
  type UniversityId,
} from "@hayzen/contracts";
import { MAX_ANNOUNCEMENTS_PER_COURSE, type BlackboardDriverConfig } from "@hayzen/core";
import {
  blackboardAnnouncementsPath,
  blackboardColumnsPath,
  blackboardCoursePath,
  blackboardEnrollmentsBarePath,
  blackboardEnrollmentsPath,
  blackboardMePath,
  blackboardNextPath,
  blackboardTermPath,
  blackboardUserGradesPath,
  buildBlackboardCoursework,
  parseBlackboardAnnouncements,
  parseBlackboardColumns,
  parseBlackboardCourse,
  parseBlackboardEnrollments,
  parseBlackboardTerm,
  parseBlackboardUserGrades,
  parseBlackboardUserId,
  type BlackboardCourse,
} from "@hayzen/core/blackboard";
import type { BrightspaceBridge, ProposeChangeInput, SemesterStore } from "../interfaces.js";
import { dueDisplay } from "./canvas-sync.js";

const MAX_PAGES = 12;
const MAX_REQUESTS = 200;
const MAX_COURSES = 50;
const MAX_INLINE_RETRY_MS = 3000;
const DEFAULT_RETRY_MS = 1000;

function retryDelay(retryAfter: string | undefined): number {
  if (!retryAfter) return DEFAULT_RETRY_MS;
  if (/^\d+$/.test(retryAfter)) return Number(retryAfter) * 1000;
  const ts = Date.parse(retryAfter);
  return Number.isFinite(ts) ? Math.max(0, ts - Date.now()) : DEFAULT_RETRY_MS;
}

function isRateLimited(status: number, remaining: string | undefined): boolean {
  if (status === 429) return true;
  if (status !== 403 || !remaining?.trim()) return false;
  const parsed = Number(remaining);
  return Number.isFinite(parsed) && parsed <= 0;
}

const dueKey = (due: Assessment["due"]): string => due?.instant ?? due?.date ?? "";

/** Collect a complete bounded Blackboard Learn snapshot before touching SQLite. */
export async function syncBlackboardLms(params: {
  readonly config: BlackboardDriverConfig;
  readonly universityId: UniversityId;
  readonly bridge: BrightspaceBridge;
  readonly store: SemesterStore;
  readonly signal?: AbortSignal | undefined;
  readonly emit: (event: SyncProgressEvent) => void;
}) {
  const { config, universityId, bridge, store, signal, emit } = params;
  const observedAt = new Date().toISOString();
  const context = { ...config, universityId };
  let requests = 0;

  const checkCancelled = () => {
    if (signal?.aborted) throw new HayzenRpcError("Unavailable", "Blackboard sync cancelled.");
  };
  const progress = (
    phase: "fetching" | "reconciling",
    message: string,
    done: number,
    total: number,
  ) => emit({ platform: "brightspace", phase, message, done, total });

  const request = async (path: string, optional: boolean) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      checkCancelled();
      if (++requests > MAX_REQUESTS) {
        throw new HayzenRpcError(
          "Unavailable",
          "Blackboard sync hit its request limit. Previous data was kept.",
        );
      }
      const res = await bridge.fetchJson(universityId, path, signal);
      checkCancelled();
      if (res.redirectedToSso || res.status === 401) {
        throw new HayzenRpcError(
          "Unauthorized",
          "Your Blackboard session expired. Please sign in again.",
        );
      }
      if (isRateLimited(res.status, res.rateLimitRemaining)) {
        const delay = retryDelay(res.retryAfter);
        if (attempt === 0 && delay <= MAX_INLINE_RETRY_MS) {
          await setTimeout(delay, undefined, { signal }).catch(checkCancelled);
          continue;
        }
        throw new HayzenRpcError(
          "Unavailable",
          "Blackboard is rate-limiting sync. Try again later; previous data was kept.",
        );
      }
      if (optional && (res.status === 403 || res.status === 404)) return null;
      if (res.status !== 200 || !res.isJson) {
        throw new HayzenRpcError(
          "Unavailable",
          res.status
            ? `Blackboard did not return the expected data (HTTP ${res.status}). Previous data was kept.`
            : "Could not reach Blackboard (connection reset or timed out). Previous data was kept.",
        );
      }
      return res;
    }
    throw new HayzenRpcError("Unavailable", "Blackboard did not finish the request.");
  };

  const collectPages = async <T>(
    first: string,
    parse: (data: unknown) => T[],
    optional: boolean,
  ): Promise<T[] | null> => {
    const rows: T[] = [];
    let path: string | null = first;
    const seen = new Set<string>();
    while (path !== null) {
      if (seen.has(path) || seen.size >= MAX_PAGES) {
        throw new HayzenRpcError(
          "Unavailable",
          "Blackboard returned too many or repeated pages. Previous data was kept.",
        );
      }
      seen.add(path);
      const page = await request(path, optional);
      if (!page) return null;
      try {
        rows.push(...parse(page.data));
        path = blackboardNextPath(page.data, path, config.origin);
      } catch {
        throw new HayzenRpcError(
          "Unavailable",
          "Blackboard returned malformed or out-of-scope data. Previous data was kept.",
        );
      }
    }
    return rows;
  };

  progress("fetching", "Checking your Blackboard account…", 0, 1);
  const meRes = await request(blackboardMePath, false);
  let userId: string;
  try {
    userId = parseBlackboardUserId(meRes!.data);
  } catch {
    throw new HayzenRpcError(
      "Unavailable",
      "Blackboard returned an unexpected user profile. Previous data was kept.",
    );
  }

  progress("fetching", "Reading your active Blackboard courses…", 0, 1);
  // Try expand=course first (1 request); if a campus rejects `expand`, fall back to bare enrollments.
  let enrollments = await collectPages(blackboardEnrollmentsPath, parseBlackboardEnrollments, true);
  if (enrollments === null) {
    enrollments =
      (await collectPages(blackboardEnrollmentsBarePath, parseBlackboardEnrollments, false)) ?? [];
  }
  if (enrollments.length > MAX_COURSES) {
    throw new HayzenRpcError(
      "Unavailable",
      "Blackboard returned too many active courses to sync safely. Previous data was kept.",
    );
  }

  const termCache = new Map<string, string | null>();
  const resolveTermName = async (termId: string | undefined): Promise<string | undefined> => {
    if (!termId) return undefined;
    if (termCache.has(termId)) return termCache.get(termId) ?? undefined;
    const res = await request(blackboardTermPath(termId), true);
    if (!res) {
      termCache.set(termId, null);
      return undefined;
    }
    try {
      const term = parseBlackboardTerm(res.data);
      termCache.set(termId, term.name);
      return term.name;
    } catch {
      termCache.set(termId, null);
      return undefined;
    }
  };

  const courses = new Map<string, BlackboardCourse>();
  for (const enrollment of enrollments) {
    if (courses.has(enrollment.courseId)) continue;
    let rawCourse: unknown = enrollment.embeddedCourse;
    if (!rawCourse) {
      const courseRes = await request(blackboardCoursePath(enrollment.courseId), true);
      if (!courseRes) continue;
      rawCourse = courseRes.data;
    }
    try {
      const initial = parseBlackboardCourse(rawCourse, context);
      if (!initial) continue;
      const termName = await resolveTermName(initial.termId);
      const parsed = termName ? parseBlackboardCourse(rawCourse, context, termName) : initial;
      if (parsed) courses.set(parsed.blackboardId, parsed);
    } catch {
      throw new HayzenRpcError(
        "Unavailable",
        "Blackboard returned malformed course metadata. Previous data was kept.",
      );
    }
  }

  const prev = await store.getSemester();
  const previousAssessments =
    prev.origin === "real"
      ? new Map(prev.assessments.map((assessment) => [assessment.id, assessment]))
      : new Map<Assessment["id"], Assessment>();
  const assessments = new Map<Assessment["id"], Assessment>();
  const announcements = new Map<Announcement["id"], Announcement>();
  const announcementCourseIds: CourseId[] = [];
  const sources = new Map<Source["id"], Source>();
  const proposedChanges: ProposeChangeInput[] = [];
  let done = 0;

  for (const bbCourse of courses.values()) {
    progress("fetching", `Reading ${bbCourse.course.code} from Blackboard…`, done++, courses.size);
    const columns =
      (await collectPages(
        blackboardColumnsPath(bbCourse.blackboardId),
        parseBlackboardColumns,
        true,
      )) ?? [];
    const userGrades =
      columns.length > 0
        ? ((await collectPages(
            blackboardUserGradesPath(bbCourse.blackboardId, userId),
            (data) => parseBlackboardUserGrades(data, userId),
            true,
          )) ?? [])
        : [];
    const { assessments: rows, lmsGrade } = buildBlackboardCoursework(
      bbCourse,
      columns,
      userGrades,
      context,
      observedAt,
    );
    if (lmsGrade) {
      courses.set(bbCourse.blackboardId, {
        ...bbCourse,
        course: { ...bbCourse.course, lmsGrade },
      });
    }
    for (const { assessment, source } of rows) {
      if (assessments.has(assessment.id)) continue;
      sources.set(source.id, source);
      const old = previousAssessments.get(assessment.id);
      if (old && dueKey(old.due) !== dueKey(assessment.due)) {
        proposedChanges.push({
          courseId: old.courseId,
          entityType: "assessment",
          entityId: old.id,
          entityTitle: old.title,
          field: "due",
          oldValue: old.due ?? null,
          newValue: assessment.due ?? null,
          oldDisplay: dueDisplay(old.due),
          newDisplay: dueDisplay(assessment.due),
          reason: assessment.due
            ? "Blackboard published a new due date."
            : "Blackboard removed this due date.",
          proposedBy: "blackboard_sync",
          sourceIds: [source.id],
        });
        const { due: _freshDue, ...unchanged } = assessment;
        assessments.set(assessment.id, { ...unchanged, ...(old.due ? { due: old.due } : {}) });
      } else {
        assessments.set(assessment.id, assessment);
      }
    }

    const announcementRows = await collectPages(
      blackboardAnnouncementsPath(bbCourse.blackboardId),
      (data) => parseBlackboardAnnouncements(data, bbCourse, context, observedAt),
      true,
    );
    if (announcementRows !== null) {
      announcementCourseIds.push(bbCourse.course.id);
      const courseAnns = new Map<
        Announcement["id"],
        { announcement: Announcement; source: Source }
      >();
      for (const item of announcementRows) {
        if (!courseAnns.has(item.announcement.id)) courseAnns.set(item.announcement.id, item);
      }
      const recentAnns = [...courseAnns.values()]
        .sort((a, b) => Date.parse(b.announcement.postedAt) - Date.parse(a.announcement.postedAt))
        .slice(0, MAX_ANNOUNCEMENTS_PER_COURSE);
      for (const { announcement, source } of recentAnns) {
        announcements.set(announcement.id, announcement);
        sources.set(source.id, source);
      }
    }
  }

  checkCancelled();
  progress("reconciling", "Saving your Blackboard courses on this device…", done, done);
  return store.applyBrightspaceSync({
    universityId,
    lmsDriver: "blackboard_lms",
    courses: [...courses.values()].map((item) => item.course),
    assessments: [...assessments.values()],
    announcements: [...announcements.values()],
    announcementCourseIds,
    sources: [...sources.values()],
    proposedChanges,
    syncedAt: observedAt,
  });
}
