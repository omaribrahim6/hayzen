import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const app = Object.assign(new EventEmitter(), { isPackaged: true, getVersion: () => "1.0.0" });
const native = new EventEmitter();
const handlers = new Map<string, (event: object, value?: unknown) => unknown>();
const updater = Object.assign(new EventEmitter(), {
  checkForUpdates: async () => updater.emit("update-available", { version: "2.0.0" }),
  downloadUpdate: async () => updater.emit("update-downloaded", { version: "2.0.0" }),
  quitAndInstall: vi.fn(),
});
vi.mock("electron", () => ({
  app,
  autoUpdater: native,
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: handlers.set.bind(handlers) },
  powerMonitor: { on: vi.fn() },
}));
vi.mock("electron-updater", () => ({ autoUpdater: updater }));

const restore = vi.fn(async () => {});
const install = () => handlers.get("hayzen:installUpdate")!({});
const failure = {
  status: "downloaded",
  errorContext: "install",
  canRetry: true,
  message: expect.stringContaining("cancelled"),
};
let dir: string;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "hayzen-update-"));
  writeFileSync(join(dir, "app-update.yml"), "provider: github");
  writeFileSync(join(dir, "package-type"), "deb");
  vi.stubGlobal("process", Object.create(process, { resourcesPath: { value: dir } }));
  vi.stubEnv("HAYZEN_DISABLE_AUTO_UPDATE", "");
  const { startUpdateController } = await import("./controller.js");
  startUpdateController({
    dataDir: dir,
    beforeInstall: async () => {},
    afterInstallFailed: restore,
    assertTrustedSender: () => {},
    openExternal: async () => {},
  });
  await handlers.get("hayzen:checkForUpdate")!({});
  await handlers.get("hayzen:downloadUpdate")!({});
});

afterEach(() => {
  app.emit("will-quit");
  for (const emitter of [app, native, updater]) emitter.removeAllListeners();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

it("waits for recovery on synchronous installer errors and accepts a retry", async () => {
  updater.quitAndInstall.mockImplementationOnce(() => {
    updater.emit("error", new Error("cancelled"));
    updater.emit("error", new Error("duplicate"));
  });
  expect(await install()).toMatchObject({ accepted: true, state: failure });
  expect(restore).toHaveBeenCalledTimes(1);
  expect(await install()).toMatchObject({ accepted: true });
});

it("recovers once when Squirrel reports an error after install returns", async () => {
  await install();
  updater.emit("error", new Error("cancelled"));
  await setImmediate();
  expect(restore).toHaveBeenCalledTimes(1);
  expect(handlers.get("hayzen:getUpdateState")!({})).toMatchObject(failure);
  expect(await install()).toMatchObject({ accepted: true });
});

it.each(["before-quit-for-update", "before-quit"])(
  "keeps SQLite closed during a slow %s",
  async (event) => {
    await install();
    await setImmediate();
    updater.emit("error", new Error("spawn failed"));
    (event === "before-quit" ? app : native).emit(event);
    await setImmediate();
    expect(restore).not.toHaveBeenCalled();
    expect(await install()).toMatchObject({
      accepted: false,
      state: { status: "downloaded", errorContext: null },
    });
    await expect(handlers.get("hayzen:setUpdateChannel")!({}, "nightly")).rejects.toThrow(/Wait/);
  },
);
