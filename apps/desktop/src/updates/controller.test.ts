import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import type { DesktopUpdateState } from "@hayzen/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const app = Object.assign(new EventEmitter(), {
  isPackaged: true,
  getVersion: () => "1.0.0",
  getAppPath: () => dir,
  quit: vi.fn(),
});
const native = new EventEmitter();
const handlers = new Map<string, (event: object) => unknown>();
const updater = Object.assign(new EventEmitter(), {
  autoInstallOnAppQuit: undefined as boolean | undefined,
  allowPrerelease: true,
  allowDowngrade: true,
  channel: null as string | null,
  checkForUpdates: async () => updater.emit("update-available", { version: "2.0.0" }),
  downloadUpdate: vi.fn(async () => {
    updater.emit("update-downloaded", { version: "2.0.0" });
    return ["/cache/update.zip"];
  }),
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
const mac = {
  replaceableBundle: vi.fn((): string | null => "/Applications/Hayzen.app"),
  stageUpdate: vi.fn(async () => "/Applications/.hayzen-update-x"),
  swapBundle: vi.fn(),
  finishAfterExit: vi.fn(),
};
vi.mock("./mac-install.js", () => mac);

const restore = vi.fn(async () => {});
const openExternal = vi.fn(async () => {});
const check = () => handlers.get("hayzen:checkForUpdate")!({});
const install = () => handlers.get("hayzen:installUpdate")!({});
const state = () => handlers.get("hayzen:getUpdateState")!({}) as DesktopUpdateState;
const failure = {
  status: "downloaded",
  errorContext: "install",
  canRetry: true,
  message: expect.stringContaining("cancelled"),
};
let dir: string;

/** Starts the controller as an installed build on `platform`; a .deb unless told otherwise. */
async function start(platform: NodeJS.Platform = "linux") {
  if (platform === "linux") writeFileSync(join(dir, "package-type"), "deb");
  vi.stubGlobal(
    "process",
    Object.create(process, { resourcesPath: { value: dir }, platform: { value: platform } }),
  );
  const { startUpdateController } = await import("./controller.js");
  startUpdateController({
    beforeInstall: async () => {},
    afterInstallFailed: restore,
    assertTrustedSender: () => {},
    openExternal,
  });
  await check();
  await setImmediate();
}

async function startUnsignedMac() {
  writeFileSync(join(dir, "package.json"), '{"hayzenBuild":{"macSigned":false}}');
  await start("darwin");
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "hayzen-update-"));
  writeFileSync(join(dir, "app-update.yml"), "provider: github\nowner: o\nrepo: r");
  vi.stubEnv("HAYZEN_DISABLE_AUTO_UPDATE", "");
});

afterEach(() => {
  app.emit("will-quit");
  for (const emitter of [app, native, updater]) emitter.removeAllListeners();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

describe("background updates", () => {
  it("downloads a found update by itself and installs it on quit", async () => {
    await start("win32");
    expect(state()).toMatchObject({
      status: "downloaded",
      downloadedVersion: "2.0.0",
      installsOnQuit: true,
    });
    expect(updater.autoInstallOnAppQuit).toBe(true);
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
  });

  it("follows only published releases and never downgrades, even from a prerelease build", async () => {
    await start("win32");
    expect(updater).toMatchObject({
      channel: "latest",
      allowPrerelease: false,
      allowDowngrade: false,
    });
  });

  it("waits for a click to install a .deb, which asks for a password", async () => {
    await start("linux");
    expect(state()).toMatchObject({ status: "downloaded", installsOnQuit: false });
    expect(updater.autoInstallOnAppQuit).toBe(false);
  });

  it("only offers the release page to an unsigned Mac app it can't replace", async () => {
    mac.replaceableBundle.mockReturnValueOnce(null);
    await startUnsignedMac();
    expect(state()).toMatchObject({ status: "available", manualInstall: true });
    expect(updater.downloadUpdate).not.toHaveBeenCalled();
    await handlers.get("hayzen:downloadUpdate")!({});
    expect(openExternal).toHaveBeenCalledWith("https://github.com/o/r/releases/tag/v2.0.0");
  });

  it("tries a failed download again on the next check", async () => {
    updater.downloadUpdate.mockRejectedValueOnce(new Error("offline"));
    await start("win32");
    expect(state()).toMatchObject({ status: "available", errorContext: "download" });
    await check();
    await setImmediate();
    expect(state()).toMatchObject({ status: "downloaded", errorContext: null });
  });
});

describe("unsigned Mac builds", () => {
  const bundle = "/Applications/Hayzen.app";
  const stage = "/Applications/.hayzen-update-x";
  const manual = { status: "available", manualInstall: true, installsOnQuit: false };

  it("replaces the app when the student quits", async () => {
    await startUnsignedMac();
    expect(mac.stageUpdate).toHaveBeenCalledWith("/cache/update.zip", bundle);
    expect(state()).toMatchObject({ status: "downloaded", installsOnQuit: true });
    // Squirrel.Mac must stay out of it.
    expect(updater.autoInstallOnAppQuit).toBe(false);
    expect(mac.swapBundle).not.toHaveBeenCalled();
    app.emit("quit", {}, 0);
    expect(mac.swapBundle).toHaveBeenCalledWith(bundle, stage);
    expect(mac.finishAfterExit).toHaveBeenCalledWith(bundle, stage, false);
  });

  it("replaces the app once and reopens it on Restart to update", async () => {
    await startUnsignedMac();
    await install();
    app.emit("quit", {}, 0);
    expect(mac.swapBundle).toHaveBeenCalledTimes(1);
    expect(mac.finishAfterExit).toHaveBeenCalledWith(bundle, stage, true);
    expect(app.quit).toHaveBeenCalled();
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
  });

  it("keeps running and links to the release page when macOS blocks the swap", async () => {
    mac.swapBundle.mockImplementationOnce(() => {
      throw new Error("EPERM");
    });
    await startUnsignedMac();
    await install();
    expect(state()).toMatchObject({ ...manual, message: expect.stringContaining("EPERM") });
    expect(restore).toHaveBeenCalledTimes(1);
    expect(app.quit).not.toHaveBeenCalled();
  });

  it("links to the release page when the update can't be unpacked", async () => {
    mac.stageUpdate.mockRejectedValueOnce(new Error("no space"));
    await startUnsignedMac();
    expect(state()).toMatchObject(manual);
  });
});

describe("installing", () => {
  beforeEach(() => start());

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
    expect(state()).toMatchObject(failure);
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
    },
  );
});
