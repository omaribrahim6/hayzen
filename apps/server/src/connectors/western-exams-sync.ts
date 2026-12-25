import type { Connection, ConnectionState, SourceId } from "@hayzen/contracts";
import {
  isPlatformSignInCompleteUrl,
  parseWesternExamSchedule,
  transitionConnection,
} from "@hayzen/core";
import type { PeopleSoftSyncContext } from "./peoplesoft-sync.js";

type ExamSyncContext = Pick<
  PeopleSoftSyncContext,
  | "store"
  | "fetchPortalPage"
  | "universityId"
  | "uni"
  | "syncedAt"
  | "emit"
  | "signal"
  | "lookupCourseId"
>;

export async function syncWesternExams(
  ctx: ExamSyncContext,
  previous?: Connection,
): Promise<number> {
  const entryUrl = ctx.uni.examPortalUrl;
  if (!entryUrl || ctx.signal?.aborted) return 0;
  const platform = "western_exams";
  const fail = async (kind: Extract<ConnectionState, "needs_reauth" | "error">, error: string) => {
    await ctx.store.saveConnection(
      transitionConnection(previous, platform, ctx.universityId, {
        kind,
        attemptAt: ctx.syncedAt,
        error,
      })!,
    );
    ctx.emit({ platform, phase: kind, message: error, done: 1, total: 1 });
    return 0;
  };
  ctx.emit({
    platform,
    phase: "fetching",
    message: "Reading Western’s personal exam schedule…",
    done: 0,
    total: 1,
  });
  try {
    const url = new URL(entryUrl);
    const page = await ctx.fetchPortalPage(
      ctx.universityId,
      {
        entryUrl,
        expectedOrigin: url.origin,
        path: url.pathname,
        method: "GET",
      },
      ctx.signal,
    );
    if (ctx.signal?.aborted) return 0;
    if (
      page.redirectedToSso ||
      page.status === 401 ||
      /<meta\b[^>]*\burl\s*=\s*[^>]*\/oneexperience\/login\.cfm|<input\b[^>]*\btype=["']?password\b/i.test(
        page.html,
      ) ||
      (page.finalUrl !== "" &&
        !isPlatformSignInCompleteUrl(page.finalUrl, ctx.universityId, platform))
    ) {
      return fail(
        "needs_reauth",
        "Sign in to Western Exam Schedule to refresh your personal exams.",
      );
    }
    if (page.status !== 200) {
      return fail(
        "error",
        page.status
          ? `Western Exam Schedule returned HTTP ${page.status}.`
          : "Hayzen could not load the Western Exam Schedule for sync.",
      );
    }
    const sourceId = "src_western_exam_schedule" as SourceId;
    const schedule = parseWesternExamSchedule(page.html, ctx.lookupCourseId, sourceId);
    if ("reason" in schedule) {
      return fail("error", `Could not import Western Exam Schedule because ${schedule.reason}.`);
    }
    const { exams } = schedule;
    const saved = await ctx.store.applySisSync({
      universityId: ctx.universityId,
      provider: platform,
      meetings: [],
      exams,
      transcript: [],
      holds: [],
      holdsSynced: false,
      sources: exams.length
        ? [
            {
              id: sourceId,
              kind: "banner_exam",
              title: "Western Personal Exam Schedule",
              location: "Western One Experience · Personal Exam Schedule",
              quote: exams
                .map((exam) =>
                  `${exam.courseCode}: ${exam.date} ${exam.startTime}–${exam.endTime} ${exam.location ?? ""}`.trim(),
                )
                .join(" | ")
                .slice(0, 3000),
              url: entryUrl,
              observedAt: ctx.syncedAt,
              authority: "official",
            },
          ]
        : [],
      syncedAt: ctx.syncedAt,
    });
    ctx.emit({
      platform,
      phase: "done",
      message: `Synced ${saved.examsSynced} scheduled exams.`,
      done: 1,
      total: 1,
    });
    return saved.examsSynced;
  } catch (error) {
    if (ctx.signal?.aborted) return 0;
    return fail("error", error instanceof Error ? error.message : "Western exam sync failed.");
  }
}
