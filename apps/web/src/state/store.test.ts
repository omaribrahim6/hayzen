import { afterEach, describe, expect, it, vi } from "vitest";
import { clampSideViewWidth, SIDE_VIEW_DEFAULT_WIDTH, SIDE_VIEW_MIN_WIDTH } from "./store";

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
