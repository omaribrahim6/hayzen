import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_CONTEXT_ITEMS } from "~/lib/studyContext";
import { LiveRpcClient } from "~/rpc/client";
import {
  clampSideViewWidth,
  HayzenProvider,
  SIDE_VIEW_DEFAULT_WIDTH,
  SIDE_VIEW_MIN_WIDTH,
  useHayzen,
  useStudy,
  useUi,
} from "./store";

describe("clampSideViewWidth", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reserves room for both the 248px sidebar and <main> at a 1024px window", () => {
    // 1024 - 248 (sidebar) - 420 (min main) = 356px max Side View
    expect(clampSideViewWidth(460, { viewportWidth: 1024, sidebarOpen: true })).toBe(356);
    expect(clampSideViewWidth(700, { viewportWidth: 1024, sidebarOpen: true })).toBe(356);
    expect(
      clampSideViewWidth(SIDE_VIEW_MIN_WIDTH, { viewportWidth: 1024, sidebarOpen: true }),
    ).toBe(SIDE_VIEW_MIN_WIDTH);
  });

  it("allows wider Side View at 1024px when the sidebar is collapsed", () => {
    // 1024 - 420 (min main) = 604px max Side View
    expect(
      clampSideViewWidth(SIDE_VIEW_DEFAULT_WIDTH, { viewportWidth: 1024, sidebarOpen: false }),
    ).toBe(SIDE_VIEW_DEFAULT_WIDTH);
    expect(clampSideViewWidth(700, { viewportWidth: 1024, sidebarOpen: false })).toBe(604);
  });

  it("keeps the default width at 1440px with sidebar open and caps against min main width", () => {
    // 1440 - 248 (sidebar) - 420 (min main) = 772px max Side View
    expect(
      clampSideViewWidth(SIDE_VIEW_DEFAULT_WIDTH, { viewportWidth: 1440, sidebarOpen: true }),
    ).toBe(SIDE_VIEW_DEFAULT_WIDTH);
    expect(clampSideViewWidth(900, { viewportWidth: 1440, sidebarOpen: true })).toBe(772);
  });

  it("does not shrink the persisted width below the <lg overlay breakpoint (800px)", () => {
    vi.stubGlobal("window", { innerWidth: 800 });
    expect(clampSideViewWidth(SIDE_VIEW_DEFAULT_WIDTH, { sidebarOpen: true })).toBe(
      SIDE_VIEW_DEFAULT_WIDTH,
    );
    expect(clampSideViewWidth(600, { viewportWidth: 800, sidebarOpen: true })).toBe(600);
  });
});

describe("syncAll", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("joins a sync that is already running, and can run again after it fails", async () => {
    let settle!: { resolve: (v: unknown) => void; reject: (e: Error) => void };
    const call = vi
      .spyOn(LiveRpcClient.prototype, "call")
      .mockImplementation((method) =>
        method === "university.syncAll"
          ? (new Promise((resolve, reject) => (settle = { resolve, reject })) as never)
          : (new Promise(() => {}) as never),
      );
    const syncs = () => call.mock.calls.filter(([m]) => m === "university.syncAll").length;
    let syncAll!: ReturnType<typeof useHayzen>["syncAll"];
    function Probe() {
      ({ syncAll } = useHayzen());
      return null;
    }
    renderToStaticMarkup(createElement(HayzenProvider, null, createElement(Probe)));

    const both = [syncAll(), syncAll()];
    expect(syncs()).toBe(1);
    settle.resolve({ coursesSynced: 4, connections: [] });
    const [first, second] = await Promise.all(both);
    expect(first).toMatchObject({ coursesSynced: 4 });
    expect(second).toBe(first);

    const failing = syncAll();
    settle.reject(new Error("offline"));
    await expect(failing).rejects.toThrow("offline");
    void syncAll();
    expect(syncs()).toBe(3);
  });

  it("starts a new sync after signing in, once the one that missed the sign-in ends", async () => {
    const finish: Array<(value: unknown) => void> = [];
    vi.spyOn(LiveRpcClient.prototype, "call").mockImplementation(
      (method) =>
        new Promise((resolve) => {
          if (method === "university.syncAll") finish.push(resolve);
        }) as never,
    );
    let syncAll!: ReturnType<typeof useHayzen>["syncAll"];
    function Probe() {
      ({ syncAll } = useHayzen());
      return null;
    }
    renderToStaticMarkup(createElement(HayzenProvider, null, createElement(Probe)));

    void syncAll();
    const signedIn = [syncAll({ fresh: true }), syncAll({ fresh: true })];
    expect(finish).toHaveLength(1);
    finish[0]!({ coursesSynced: 1, connections: [] });
    await vi.waitFor(() => expect(finish).toHaveLength(2));
    finish[1]!({ coursesSynced: 4, connections: [] });
    for (const summary of await Promise.all(signedIn))
      expect(summary).toMatchObject({ coursesSynced: 4 });
    expect(finish).toHaveLength(2);
  });
});

describe("requestNewChat", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("clears attached composer context and saved ask draft when starting a new chat", () => {
    const storage = new Map<string, string>([["hayzen:ask-draft", "first chat draft"]]);
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
    });

    let addContextItem!: ReturnType<typeof useStudy>["addContextItem"];
    let requestNewChat!: ReturnType<typeof useUi>["requestNewChat"];
    function Probe() {
      ({ addContextItem } = useStudy());
      ({ requestNewChat } = useUi());
      return null;
    }

    renderToStaticMarkup(createElement(HayzenProvider, null, createElement(Probe)));

    // Fill the composer context to capacity.
    for (let i = 0; i < MAX_CONTEXT_ITEMS; i++) {
      expect(addContextItem({ kind: "assessment", id: `asg_${i}`, label: `Item ${i}` })).toBe(true);
    }
    expect(addContextItem({ kind: "assessment", id: "asg_extra", label: "Extra" })).toBe(false);

    requestNewChat();

    // After New chat, stale attachments and saved draft are cleared so new items attach cleanly.
    expect(addContextItem({ kind: "assessment", id: "asg_fresh", label: "Fresh" })).toBe(true);
    expect(storage.has("hayzen:ask-draft")).toBe(false);
  });
});
