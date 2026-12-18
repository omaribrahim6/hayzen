import {
  AppSettingsSchema,
  HayzenRpcError,
  type Connection,
  type DesktopNotice,
  type UniversityId,
} from "@hayzen/contracts";
import { createDemoSemester } from "@hayzen/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createBrightspaceService } from "../brightspace/sync.js";
import type { BrightspaceBridge } from "../interfaces.js";
import { createSqliteSemesterStore } from "../store/sqlite-store.js";
import { cleanupTempDirs, makeTempDir } from "../test-support.js";
import { createBackgroundSync, summarizeBackgroundDiff } from "./background-sync.js";

afterEach(cleanupTempDirs);

function fixture() {
  let time = Date.parse("2026-12-17T12:00:00Z");
  const state = {
    settings: AppSettingsSchema.parse({ backgroundSync: true, reminders: true, timezone: "UTC" }),
    semester: { ...createDemoSemester(), origin: "real" as "demo" | "real" },
    connection: {
      universityId: "carleton",
      provider: "brightspace",
      state: "connected",
      lastSuccessAt: "2026-12-17T11:00:00Z",
      courseCount: 2,
    } as Connection,
    prefetch: false,
    cookie: true,
  };
  const toast = vi.fn((_notice: DesktopNotice) => true);
  const hasSiteSession = vi.fn(async () => state.cookie);
  const sync = vi.fn(async (_university: UniversityId, _signal: AbortSignal) => {});
  const run = createBackgroundSync({
    store: {
      getSettings: async () => state.settings,
      getOrigin: async () => state.semester.origin,
      getConnection: async () => state.connection,
      getSemester: async () => state.semester,
      listMaterials: async () => [],
    },
    now: () => new Date(time),
    autoStart: false,
    manualPrefetchBusy: () => state.prefetch,
    notify: toast,
    hasSiteSession,
    sync,
  });
  return {
    state,
    toast,
    sync,
    hasSiteSession,
    run,
    advance: (minutes: number) => {
      time += minutes * 60_000;
    },
  };
}

describe("background refresh scheduler", () => {
  it("does no session work when off, in demo, on another campus, or during configured quiet hours", async () => {
    const { state, run, hasSiteSession } = fixture();
    state.settings.backgroundSync = false;
    await run.check();
    state.settings.backgroundSync = true;
    state.semester.origin = "demo";
    await run.check();
    state.semester.origin = "real";
    state.settings.universityId = "uottawa";
    await run.check();
    state.settings.universityId = "carleton";
    state.settings.notifications.quietStart = "11:00";
    state.settings.notifications.quietEnd = "13:00";
    await run.check();
    expect(hasSiteSession).not.toHaveBeenCalled();
    await run.close();
  });

  it("defers while manual PDF prefetch is active and coalesces wake and timer checks", async () => {
    const { state, run, sync } = fixture();
    state.prefetch = true;
    await run.check();
    state.prefetch = false;
    run.suspend();
    await run.check();
    expect(sync).not.toHaveBeenCalled();
    run.resume();
    await Promise.all([run.check(), run.check()]);
    await run.check();
    expect(sync).toHaveBeenCalledTimes(1);
    await run.close();
  });

  it("blocks after missing site auth until a user sync succeeds again", async () => {
    const { state, run, hasSiteSession, sync, advance, toast } = fixture();
    state.cookie = false;
    await run.check();
    advance(240);
    state.cookie = true;
    await run.check();
    expect(hasSiteSession).toHaveBeenCalledTimes(1);
    expect(sync).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    state.connection.lastSuccessAt = "2026-12-17T15:15:00Z";
    await run.check();
    expect(sync).toHaveBeenCalledTimes(1);
    await run.close();
  });

  it("backs off and stops after three transient failures", async () => {
    const { run, sync, advance } = fixture();
    sync.mockRejectedValue(new Error("Synthetic timeout"));
    await run.check();
    advance(59);
    await run.check();
    expect(sync).toHaveBeenCalledTimes(1);
    advance(1);
    await run.check();
    advance(120);
    await run.check();
    advance(240);
    await run.check();
    expect(sync).toHaveBeenCalledTimes(3);
    await run.close();
  });

  it("does not retry a recent failure immediately after restarting the coordinator", async () => {
    const { state, run, sync, advance } = fixture();
    state.connection.state = "error";
    state.connection.lastAttemptAt = "2026-12-17T11:55:00Z";
    await run.check();
    expect(sync).not.toHaveBeenCalled();
    advance(55);
    await run.check();
    expect(sync).toHaveBeenCalledTimes(1);
    await run.close();
  });

  it("cancels an active refresh before a manual operation and emits only a private changed-summary", async () => {
    const { state, run, sync, toast, advance } = fixture();
    let started!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const order: string[] = [];
    sync.mockImplementationOnce(async (_university, signal) => {
      started();
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
      order.push("background cancelled");
    });
    const active = run.check();
    await ready;
    await run.foreground(async () => {
      order.push("manual");
    });
    await active;
    expect(order).toEqual(["background cancelled", "manual"]);
    expect(toast).not.toHaveBeenCalled();

    advance(30);
    sync.mockImplementationOnce(async () => {
      const first = state.semester.assessments[0]!;
      state.semester = {
        ...state.semester,
        assessments: [
          { ...first, score: 73, feedback: "Synthetic private feedback" },
          ...state.semester.assessments.slice(1),
        ],
      };
    });
    await run.check();
    expect(toast).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        kind: "sync",
        title: "Hayzen has an update",
        body: "Open Hayzen to review what's new.",
        route: "/today",
      }),
    );
    expect(JSON.stringify(toast.mock.calls)).not.toContain("Synthetic private feedback");
    expect(JSON.stringify(toast.mock.calls)).not.toContain("73");

    advance(30);
    await run.check();
    expect(toast).toHaveBeenCalledTimes(1);
    await run.close();
  });

  it("ignores unchanged snapshots and ignores changes between campuses", () => {
    const semester = { ...createDemoSemester(), origin: "real" as const };
    expect(
      summarizeBackgroundDiff({ semester, materials: [] }, { semester, materials: [] }),
    ).toEqual({ grades: false, feedback: false, other: false });
    expect(
      summarizeBackgroundDiff(
        { semester, materials: [] },
        {
          semester: {
            ...semester,
            universityId: semester.universityId === "carleton" ? "uottawa" : "carleton",
          },
          materials: [],
        },
      ),
    ).toEqual({ grades: false, feedback: false, other: false });
  });
});

it("uses only the background JSON bridge and stops on synthetic auth expiry without opening or closing a window", async () => {
  const store = createSqliteSemesterStore({ dataDir: makeTempDir("hayzen-background-sync-") });
  const fetchBackgroundJson = vi.fn(async () => ({
    status: 401,
    data: null,
    isJson: false,
    redirectedToSso: true,
  }));
  const beginSync = vi.fn(async () => {});
  const endSync = vi.fn(async () => {});
  const openSignInWindow = vi.fn(async () => {});
  const fetchJson = vi.fn(async () => {
    throw new Error("Must not use the interactive bridge");
  });
  const bridge: BrightspaceBridge = {
    fetchJson,
    fetchBackgroundJson,
    beginSync,
    endSync,
    openSignInWindow,
    checkSession: async () => false,
    clearSession: async () => {},
  };
  try {
    await store.updateSettings({ backgroundSync: true, universityId: "carleton" });
    await store.applyBrightspaceSync({
      universityId: "carleton",
      assessments: [],
      sources: [],
      courses: [],
      proposedChanges: [],
      syncedAt: "2026-12-17T11:00:00Z",
    });
    const service = createBrightspaceService({ store, bridge });
    const signal = new AbortController().signal;
    await expect(service.syncNow("uottawa", signal, "background")).rejects.toBeInstanceOf(
      HayzenRpcError,
    );
    expect(fetchBackgroundJson).not.toHaveBeenCalled();
    await expect(service.syncNow("carleton", signal, "background")).rejects.toMatchObject({
      code: "Unauthorized",
    });
    expect(fetchBackgroundJson).toHaveBeenCalledTimes(1);
    expect(fetchBackgroundJson).toHaveBeenCalledWith("carleton", "/d2l/api/versions/", signal);
    expect(fetchJson).not.toHaveBeenCalled();
    expect(beginSync).not.toHaveBeenCalled();
    expect(endSync).not.toHaveBeenCalled();
    expect(openSignInWindow).not.toHaveBeenCalled();
    expect((await store.getConnection()).state).toBe("needs_reauth");
  } finally {
    await store.close();
  }
});
