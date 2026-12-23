import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const handlers = new Map<string, (event: object, value?: unknown) => unknown>();
const createServer = vi.fn();
let install: { beforeInstall: () => Promise<void>; afterInstallFailed: () => Promise<void> };

class FakeWindow extends EventEmitter {
  static getAllWindows = () => [];
  webContents = Object.assign(new EventEmitter(), {
    session: { setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn() },
    setWindowOpenHandler: vi.fn(),
  });
  loadURL = async () => undefined;
  isDestroyed = () => false;
}

vi.mock("electron", () => ({
  app: Object.assign(new EventEmitter(), {
    isPackaged: false,
    setPath: vi.fn(),
    getPath: () => dir,
    getVersion: () => "1.0.0",
    setAppUserModelId: vi.fn(),
    commandLine: { appendSwitch: vi.fn() },
    requestSingleInstanceLock: () => true,
    whenReady: async () => undefined,
    quit: vi.fn(),
  }),
  BrowserWindow: FakeWindow,
  ipcMain: { handle: handlers.set.bind(handlers) },
  Menu: { setApplicationMenu: vi.fn() },
  nativeTheme: { shouldUseDarkColors: false },
  net: {},
  Notification: class {},
  protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
  screen: { getAllDisplays: () => [] },
  shell: {},
}));
vi.mock("@hayzen/server", () => ({
  createServer,
  companionTlsFromEnv: () => undefined,
  loadSavedCompanionTls: () => undefined,
}));
vi.mock("./study-browser.js", () => ({ createStudyBrowser: () => ({ reset: vi.fn() }) }));
vi.mock("./browser-session.js", () => ({ createElectronBrightspaceBridge: () => ({}) }));
vi.mock("./safe-storage.js", () => ({
  createElectronSafeStorage: () => ({}),
  electronSessionCookieCipher: {},
}));
vi.mock("./session-cookie-vault.js", () => ({ createSessionCookieVault: () => ({}) }));
vi.mock("./updates/controller.js", () => ({
  appVersion: () => "1.0.0",
  startUpdateController: (options: typeof install) => (install = options),
}));

const server = () => ({ wsUrl: "ws://127.0.0.1:1", token: "t", close: vi.fn(async () => {}) });
const bootstrap = () =>
  Promise.resolve(handlers.get("hayzen:bootstrap")!({ senderFrame: { url: "app://hayzen/" } }));
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "hayzen-main-"));
  vi.stubEnv("HAYZEN_USER_DATA_DIR", dir);
  vi.stubEnv("HAYZEN_DEV_URL", "");
  vi.stubGlobal("process", Object.create(process, { resourcesPath: { value: dir } }));
  handlers.clear();
  createServer.mockReset();
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

/** The first window request is already waiting when the launch fails. */
async function startWithFailedLaunch() {
  let fail!: (error: Error) => void;
  createServer.mockReturnValueOnce(new Promise((_resolve, reject) => (fail = reject)));
  createServer.mockResolvedValue(server());
  await import("./main.js");
  await vi.waitFor(() => expect(handlers.has("hayzen:bootstrap")).toBe(true));
  const first = expect(bootstrap()).rejects.toThrow("database is locked");
  fail(new Error("database is locked"));
  await first;
}

it("starts the local server again when the window reconnects after a failed launch", async () => {
  await startWithFailedLaunch();
  await expect(bootstrap()).resolves.toMatchObject({ wsUrl: "ws://127.0.0.1:1" });
  await bootstrap();
  expect(createServer).toHaveBeenCalledTimes(2);
});

it("keeps the server closed while an update installs, even after a failed launch", async () => {
  await startWithFailedLaunch();
  await install.beforeInstall();
  await expect(bootstrap()).rejects.toThrow("temporarily unavailable");
  expect(createServer).toHaveBeenCalledTimes(1);
  await install.afterInstallFailed();
  await expect(bootstrap()).resolves.toMatchObject({ token: "t" });
});
