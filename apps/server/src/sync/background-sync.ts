import type {
  AppSettings,
  Connection,
  CourseMaterial,
  DesktopNotice,
  SemesterView,
  UniversityId,
} from "@hayzen/contracts";
import { HayzenRpcError } from "@hayzen/contracts";
import { getLocalParts, getUniversity, inQuietHours } from "@hayzen/core";

const MINUTE = 60_000;
const AUTO_INTERVAL = 30 * MINUTE;
const MAX_BACKOFF = 4 * 60 * MINUTE;
const MAX_RUN = 4 * MINUTE;

interface Snapshot {
  readonly semester: Pick<
    SemesterView,
    "origin" | "universityId" | "termLabel" | "assessments" | "announcements" | "changes"
  >;
  readonly materials: ReadonlyArray<Pick<CourseMaterial, "id" | "title" | "fileName">>;
}

interface Options {
  readonly store: {
    readonly getSettings: () => Promise<AppSettings>;
    readonly getOrigin: () => Promise<SemesterView["origin"]>;
    readonly getConnection: () => Promise<Connection>;
    readonly getSemester: () => Promise<SemesterView>;
    readonly listMaterials: () => Promise<readonly CourseMaterial[]>;
  };
  readonly hasSiteSession: (universityId: UniversityId) => Promise<boolean>;
  readonly sync: (universityId: UniversityId, signal: AbortSignal) => Promise<unknown>;
  readonly manualPrefetchBusy: () => boolean;
  readonly notify?: ((notice: DesktopNotice) => boolean) | undefined;
  readonly now?: () => Date;
  readonly autoStart?: boolean;
}

export interface BackgroundSyncController {
  readonly check: () => Promise<void>;
  readonly suspend: () => void;
  readonly resume: () => void;
  readonly foreground: <T>(work: () => Promise<T>) => Promise<T>;
  readonly close: () => Promise<void>;
}

const quiet = (settings: AppSettings, now: Date): boolean => {
  const prefs = settings.notifications;
  return (
    prefs.quietHours &&
    inQuietHours(
      getLocalParts(now, settings.timezone).minutesOfDay,
      prefs.quietStart,
      prefs.quietEnd,
    )
  );
};

export function summarizeBackgroundDiff(before: Snapshot, after: Snapshot) {
  if (
    before.semester.origin !== "real" ||
    after.semester.origin !== "real" ||
    before.semester.universityId !== after.semester.universityId
  ) {
    return { grades: false, feedback: false, other: false };
  }
  const priorAssessments = new Map(before.semester.assessments.map((a) => [a.id, a]));
  const priorAnnouncements = new Map(before.semester.announcements.map((a) => [a.id, a]));
  const priorMaterials = new Map(before.materials.map((m) => [m.id, m]));
  const priorChanges = new Set(before.semester.changes.map((c) => c.id));
  const grades = after.semester.assessments.some((a) => {
    const prior = priorAssessments.get(a.id);
    return (
      (a.score !== null || Boolean(a.displayedGrade?.trim())) &&
      (a.score !== (prior?.score ?? null) || a.displayedGrade !== prior?.displayedGrade)
    );
  });
  const feedback = after.semester.assessments.some(
    (a) => Boolean(a.feedback?.trim()) && a.feedback !== priorAssessments.get(a.id)?.feedback,
  );
  const other =
    before.semester.termLabel !== after.semester.termLabel ||
    after.semester.announcements.some((a) => {
      const prior = priorAnnouncements.get(a.id);
      return !a.dismissed && (!prior || a.title !== prior.title || a.body !== prior.body);
    }) ||
    after.materials.some((m) => {
      const prior = priorMaterials.get(m.id);
      return !prior || m.title !== prior.title || m.fileName !== prior.fileName;
    }) ||
    after.semester.changes.some(
      (c) =>
        c.status === "pending" && c.proposedBy === "brightspace_sync" && !priorChanges.has(c.id),
    );
  return { grades, feedback, other };
}

/** One wake/interval lane. User actions abort it and always run before another background attempt. */
export function createBackgroundSync(opts: Options): BackgroundSyncController {
  const now = opts.now ?? (() => new Date());
  let closed = false;
  let asleep = false;
  let foregroundCount = 0;
  let foregroundTail: Promise<unknown> = Promise.resolve();
  let active: { signal: AbortController; done: Promise<void> } | undefined;
  let identity = "";
  let nextAttemptAt = 0;
  let failures = 0;
  let authBlocked = false;
  let noticeCampus: UniversityId | undefined;

  const canRun = (signal: AbortSignal) =>
    !closed && !asleep && foregroundCount === 0 && !signal.aborted;
  const snapshot = async (): Promise<Snapshot> => {
    const { origin, universityId, termLabel, assessments, announcements, changes } =
      await opts.store.getSemester();
    return {
      semester: { origin, universityId, termLabel, assessments, announcements, changes },
      materials: (await opts.store.listMaterials()).map(({ id, title, fileName }) => ({
        id,
        title,
        fileName,
      })),
    };
  };

  const maybeNotify = (settings: AppSettings, time: Date) => {
    if (noticeCampus !== settings.universityId || quiet(settings, time)) return;
    noticeCampus = undefined;
    if (!settings.reminders || !opts.notify) return;
    opts.notify({
      key: `background-sync:${time.toISOString()}`,
      kind: "sync",
      title: "Hayzen has an update",
      body: "Open Hayzen to review what's new.",
      route: "/today",
    });
  };

  const recordFailure = () => {
    failures = Math.min(3, failures + 1);
    nextAttemptAt = now().getTime() + Math.min(MAX_BACKOFF, AUTO_INTERVAL * 2 ** failures);
  };

  const tick = async (signal: AbortSignal): Promise<void> => {
    const time = now();
    const settings = await opts.store.getSettings();
    if (
      !settings.backgroundSync ||
      !canRun(signal) ||
      (await opts.store.getOrigin()) !== "real" ||
      !canRun(signal)
    ) {
      noticeCampus = undefined;
      return;
    }
    if (getUniversity(settings.universityId).lms?.driver !== "brightspace_d2l") {
      noticeCampus = undefined;
      return;
    }
    if (noticeCampus !== settings.universityId) noticeCampus = undefined;
    maybeNotify(settings, time);
    if (quiet(settings, time) || opts.manualPrefetchBusy()) return;

    const conn = await opts.store.getConnection();
    const success = conn.lastSuccessAt ? Date.parse(conn.lastSuccessAt) : Number.NaN;
    if (
      !canRun(signal) ||
      conn.universityId !== settings.universityId ||
      (conn.state !== "connected" && conn.state !== "error") ||
      !Number.isFinite(success)
    )
      return;

    const key = `${conn.universityId}:${conn.lastSuccessAt}`;
    if (identity !== key) {
      identity = key;
      const lastAttempt = conn.lastAttemptAt ? Date.parse(conn.lastAttemptAt) : Number.NaN;
      nextAttemptAt = Math.max(
        success + AUTO_INTERVAL,
        conn.state === "error" && Number.isFinite(lastAttempt)
          ? lastAttempt + 2 * AUTO_INTERVAL
          : 0,
      );
      failures = 0;
      authBlocked = false;
    }
    if (authBlocked || failures >= 3 || time.getTime() < nextAttemptAt) return;
    nextAttemptAt = time.getTime() + AUTO_INTERVAL;

    try {
      if (!(await opts.hasSiteSession(settings.universityId))) {
        if (canRun(signal)) authBlocked = true;
        return;
      }
      if (!canRun(signal) || opts.manualPrefetchBusy()) return;
      const before = await snapshot();
      if (
        !canRun(signal) ||
        quiet(settings, now()) ||
        before.semester.universityId !== settings.universityId ||
        before.semester.origin !== "real"
      )
        return;
      await opts.sync(settings.universityId, signal);
      if (!canRun(signal)) return;
      const after = await snapshot();
      const current = await opts.store.getSettings();
      if (
        !canRun(signal) ||
        !current.backgroundSync ||
        current.universityId !== settings.universityId
      )
        return;
      failures = 0;
      const changed = summarizeBackgroundDiff(before, after);
      if (
        current.reminders &&
        (changed.other ||
          (current.notifications.grades && changed.grades) ||
          (current.notifications.feedback && changed.feedback))
      ) {
        noticeCampus = current.universityId;
        maybeNotify(current, now());
      }
    } catch (err) {
      if (!canRun(signal)) return;
      if (err instanceof HayzenRpcError && err.code === "Unauthorized") {
        authBlocked = true;
      } else {
        recordFailure();
      }
    }
  };

  const check = (): Promise<void> => {
    if (active) return active.done;
    if (closed || asleep || foregroundCount > 0) return Promise.resolve();
    const controller = new AbortController();
    const expiry = setTimeout(() => {
      if (canRun(controller.signal)) recordFailure();
      controller.abort();
    }, MAX_RUN);
    expiry.unref?.();
    const done = tick(controller.signal)
      .catch(() => undefined)
      .finally(() => {
        clearTimeout(expiry);
        active = undefined;
      });
    active = { signal: controller, done };
    return done;
  };

  const timer = opts.autoStart === false ? undefined : setInterval(() => void check(), MINUTE);
  timer?.unref?.();

  return {
    check,
    suspend() {
      asleep = true;
      active?.signal.abort();
    },
    resume() {
      asleep = false;
      void check();
    },
    async foreground<T>(work: () => Promise<T>): Promise<T> {
      foregroundCount++;
      const interrupted = active;
      interrupted?.signal.abort();
      const task = foregroundTail.then(async () => {
        await interrupted?.done;
        return work();
      });
      foregroundTail = task.catch(() => undefined);
      try {
        return await task;
      } finally {
        foregroundCount--;
      }
    },
    async close() {
      closed = true;
      clearInterval(timer);
      active?.signal.abort();
      await active?.done;
    },
  };
}
