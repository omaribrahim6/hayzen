import { runInNewContext } from "node:vm";
import { it, expect, vi } from "vitest";
import type { BrowserWindow, Session } from "electron";

type Listener = (...args: unknown[]) => unknown;
class MockEmitter {
  private listeners = new Map<string, Listener[]>();
  on(event: string, fn: Listener) {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), fn]);
    return this;
  }
  once(event: string, fn: Listener) {
    const wrapped: Listener = (...args) => {
      this.listeners.set(
        event,
        (this.listeners.get(event) ?? []).filter((l) => l !== wrapped),
      );
      return fn(...args);
    };
    return this.on(event, wrapped);
  }
  emit(event: string, ...args: unknown[]) {
    return (this.listeners.get(event) ?? []).map((fn) => fn(...args));
  }
}

const mockWindows: FakeWindow[] = [];
class FakeWindow extends MockEmitter {
  destroyed = false;
  titles: string[] = [];
  loadedUrl = "";
  windowOpenHandler: ((details: { url: string }) => { action: string }) | null = null;
  execResult: unknown = null;
  readonly options: Record<string, unknown>;
  readonly webContents: MockEmitter & {
    getURL: () => string;
    setWindowOpenHandler: (fn: (details: { url: string }) => { action: string }) => void;
    executeJavaScriptInIsolatedWorld: ReturnType<typeof vi.fn>;
  };

  constructor(options: Record<string, unknown>) {
    super();
    this.options = options;
    const wc = Object.assign(new MockEmitter(), {
      getURL: () => this.loadedUrl,
      setWindowOpenHandler: (fn: (details: { url: string }) => { action: string }) => {
        this.windowOpenHandler = fn;
      },
      executeJavaScriptInIsolatedWorld: vi.fn(async () => this.execResult),
    });
    this.webContents = wc;
    mockWindows.push(this);
  }
  isDestroyed() {
    return this.destroyed;
  }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.emit("closed");
  }
  setTitle(t: string) {
    this.titles.push(t);
  }
  async loadURL(url: string) {
    this.loadedUrl = url;
  }
}

vi.mock("electron", () => ({
  app: { getPath: () => "" },
  session: { fromPartition: () => ({}) },
  BrowserWindow: FakeWindow,
}));

const { readYorkTimetable, yorkTableScript } = await import("./york-timetable.js");

it("only extracts the course table from York's class schedule application", () => {
  const row = (...values: string[]) => ({ cells: values.map((innerText) => ({ innerText })) });
  const header = row(
    "Course",
    "Term",
    "Dates",
    "Sec",
    "Type",
    "Days",
    "Start Time",
    "Duration",
    "Room",
  );
  const fields = [
    "SC/TEST 1 234 3.00",
    "W",
    "Jan 6, 2031 – Apr 8, 2031",
    "Z",
    "LAB 01",
    "M",
    "10:00",
    "80",
    "",
  ];
  const table = { rows: [header, row(...fields)] };
  const location = {
    origin: "https://w2prod.sis.yorku.ca",
    pathname: "/Apps/WebObjects/cdm.woa/wo/example",
  };
  const document = { querySelectorAll: () => [{ rows: [row("Unrelated details")] }, table] };
  const read = () => runInNewContext(yorkTableScript, { location, document });
  expect(read()).toBe(fields.join("\t"));
  location.origin = "https://passportyork.yorku.ca";
  expect(read()).toBeNull();
  location.origin = "https://w2prod.sis.yorku.ca";
  location.pathname = "/another-app";
  expect(read()).toBeNull();
});

it("hardens the York timetable window title bar, navigation, cookies, and size limit", async () => {
  mockWindows.length = 0;
  const flushStore = vi.fn(async () => undefined);
  const sess = { cookies: { flushStore } } as unknown as Session;
  const parent = {} as BrowserWindow;

  const p1 = readYorkTimetable(parent, sess);
  const win1 = mockWindows.at(-1)!;
  expect(win1.options.webPreferences).toMatchObject({
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
  });
  expect(win1.windowOpenHandler?.({ url: "https://evil.example" })).toEqual({ action: "deny" });

  // Title bar pins the current site hostname and ignores remote page <title>.
  win1.loadedUrl = "https://passportyork.yorku.ca/ppylogin/ppylogin";
  const titleEvt = { preventDefault: vi.fn() };
  win1.emit("page-title-updated", titleEvt, "Fake Title");
  expect(titleEvt.preventDefault).toHaveBeenCalled();
  expect(win1.titles.at(-1)).toContain("passportyork.yorku.ca");

  // Non-HTTPS and SSO logout navigations are blocked before any request is sent.
  const httpEvt = { preventDefault: vi.fn() };
  win1.webContents.emit(
    "will-navigate",
    httpEvt,
    "http://w2prod.sis.yorku.ca/Apps/WebObjects/cdm.woa/",
  );
  expect(httpEvt.preventDefault).toHaveBeenCalled();
  const logoutEvt = { preventDefault: vi.fn() };
  win1.webContents.emit("will-redirect", logoutEvt, "https://passportyork.yorku.ca/saml/logout");
  expect(logoutEvt.preventDefault).toHaveBeenCalled();

  // Oversized script output destroys the modal cleanly instead of hanging until timeout.
  win1.loadedUrl = "https://w2prod.sis.yorku.ca/Apps/WebObjects/cdm.woa/wo/result";
  win1.execResult = "x".repeat(65537);
  await Promise.all(win1.webContents.emit("did-finish-load"));
  expect(win1.isDestroyed()).toBe(true);
  await expect(p1).resolves.toBeNull();
  expect(flushStore).toHaveBeenCalled();
});
