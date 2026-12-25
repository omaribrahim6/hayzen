import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { isBrowserCovered } from "./BrowserTab";
import { FloatingWindows } from "./FloatingWindows";

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
}));

vi.mock("./SideView", () => ({
  TabContent: () => <div data-tab-content="" />,
  TabGlyph: () => null,
}));

vi.mock("~/state/store", () => ({
  clampSideViewWidth: (w: number) => w,
  useUi: () => ({ sidebarOpen: true }),
  useStudy: () => ({
    sideView: {
      open: true,
      maximized: false,
      width: 480,
      tabs: [{ id: "browser:1", kind: "browser", title: "Google", url: "https://example.com" }],
      windows: {
        "browser:1": {
          rect: { x: 100, y: 80, w: 600, h: 500 },
          z: 1,
          minimized: false,
        },
      },
    },
    dockTab: vi.fn(),
    setWindowRect: vi.fn(),
    setWindowMinimized: vi.fn(),
    raiseWindow: vi.fn(),
    closeTab: vi.fn(),
  }),
}));

describe("FloatingWindows accessibility & browser visibility", () => {
  it("marks floating windows with data-floating-window instead of modal role=dialog", () => {
    vi.stubGlobal("document", { querySelector: () => null });
    vi.stubGlobal("window", { innerWidth: 1280, innerHeight: 800 });
    try {
      const html = renderToStaticMarkup(<FloatingWindows />);
      expect(html).not.toContain('role="dialog"');
      expect(html).toContain("data-floating-window");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

function box(x: number, y: number, width: number, height: number) {
  return { left: x, right: x + width, top: y, bottom: y + height, width, height };
}

describe("isBrowserCovered", () => {
  it("keeps a popped-out browser visible inside its own floating window and alongside non-overlapping windows", () => {
    const own = { getBoundingClientRect: () => box(100, 80, 500, 440), style: { zIndex: "1" } };
    const other = { getBoundingClientRect: () => box(650, 80, 500, 440), style: { zIndex: "2" } };
    const host = {
      getBoundingClientRect: () => box(100, 120, 500, 400),
      closest: (sel: string) => (sel === "[data-floating-window]" ? own : null),
    };
    const doc = {
      querySelector: () => null,
      querySelectorAll: () => [own, other],
    };
    expect(isBrowserCovered(host, doc)).toBe(false);
  });

  it("hides a popped-out browser when a higher-z floating window overlaps it", () => {
    const own = { getBoundingClientRect: () => box(100, 80, 500, 440), style: { zIndex: "1" } };
    const above = { getBoundingClientRect: () => box(300, 100, 400, 400), style: { zIndex: "2" } };
    const host = {
      getBoundingClientRect: () => box(100, 120, 500, 400),
      closest: (sel: string) => (sel === "[data-floating-window]" ? own : null),
    };
    const doc = {
      querySelector: () => null,
      querySelectorAll: () => [own, above],
    };
    expect(isBrowserCovered(host, doc)).toBe(true);
  });

  it("keeps a docked browser visible when floating windows are minimized or non-overlapping", () => {
    const host = {
      getBoundingClientRect: () => box(800, 40, 480, 760),
      closest: () => null,
    };
    const doc = {
      querySelector: () => null,
      querySelectorAll: () => [
        { getBoundingClientRect: () => box(0, 0, 0, 0) }, // minimized
        { getBoundingClientRect: () => box(40, 40, 700, 700) }, // snapped left, no overlap
      ],
    };
    expect(isBrowserCovered(host, doc)).toBe(false);
  });

  it("hides a docked browser when a visible floating window overlaps it", () => {
    const host = {
      getBoundingClientRect: () => box(800, 40, 480, 760),
      closest: () => null,
    };
    const doc = {
      querySelector: () => null,
      querySelectorAll: () => [{ getBoundingClientRect: () => box(600, 100, 400, 400) }],
    };
    expect(isBrowserCovered(host, doc)).toBe(true);
  });

  it("hides any browser when a modal dialog or menu is open", () => {
    const host = {
      getBoundingClientRect: () => box(100, 120, 500, 400),
      closest: () => ({}) as Element,
    };
    const doc = {
      querySelector: () => ({}) as Element,
      querySelectorAll: () => [],
    };
    expect(isBrowserCovered(host, doc)).toBe(true);
  });
});
