// Desktop auto-update orchestration. Mirrors the behaviour of t3code
// apps/desktop/src/updates/DesktopUpdates.ts (MIT) without the Effect runtime:
// check 15s after launch, every hour, and 15s after the computer wakes; download in the background;
// install when the student quits or asks to restart; never offer a downgrade.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { app, autoUpdater, BrowserWindow, ipcMain, powerMonitor } from "electron";
import type { DesktopUpdateActionResult, DesktopUpdateState } from "@hayzen/contracts";
import {
  createInitialState,
  getDisabledReason,
  onCheckFailure,
  onCheckStart,
  onDownloadComplete,
  onDownloadFailure,
  onDownloadProgress,
  onDownloadStart,
  onInstallFailure,
  onNoUpdate,
  onUpdateAvailable,
  parseGithubFeed,
  redactMessage,
  releaseUrlFor,
  shouldBroadcastProgress,
} from "./state.js";
import type { UpdaterEngine, UpdaterEvents } from "./engine.js";
import { finishAfterExit, replaceableBundle, stageUpdate, swapBundle } from "./mac-install.js";

const STARTUP_DELAY_MS = 15_000;
const POLL_INTERVAL_MS = 60 * 60_000;
const RETRY_DELAY_MS = 2 * 60_000;
const STATE_CHANNEL = "hayzen:updateState";

/** Build facts the packaging script writes into the staged package.json. */
interface HayzenBuildInfo {
  /** False for an unsigned macOS build: Squirrel.Mac refuses to install those in place. */
  readonly macSigned?: unknown;
}

function readBuildInfo(): HayzenBuildInfo {
  try {
    const pkg = JSON.parse(readFileSync(join(app.getAppPath(), "package.json"), "utf8")) as {
      hayzenBuild?: HayzenBuildInfo;
    };
    return pkg.hayzenBuild ?? {};
  } catch {
    return {};
  }
}

export interface UpdateControllerOptions {
  /** Flush and stop everything that writes to disk before the installer replaces the app. */
  readonly beforeInstall: () => Promise<void>;
  /** Undo `beforeInstall` when the installer could not be started. */
  readonly afterInstallFailed: () => Promise<void>;
  readonly assertTrustedSender: (event: Electron.IpcMainInvokeEvent) => void;
  readonly openExternal: (url: string) => Promise<void>;
}

/** The dev/start launchers pass the checkout's version; packaged builds fall back to the bundle's. */
export function appVersion(): string {
  return process.env.HAYZEN_BUILD_VERSION?.trim() || app.getVersion();
}

export function startUpdateController(options: UpdateControllerOptions): void {
  const version = appVersion();
  const buildInfo = readBuildInfo();
  const appUpdateYml = join(process.resourcesPath, "app-update.yml");
  let feedYml = "";
  try {
    if (app.isPackaged && existsSync(appUpdateYml)) feedYml = readFileSync(appUpdateYml, "utf8");
  } catch {
    feedYml = "";
  }
  const feed = parseGithubFeed(feedYml);

  // electron-builder drops a `package-type` marker into resources for .deb installs.
  const isDeb =
    process.platform === "linux" && existsSync(join(process.resourcesPath, "package-type"));
  const unsignedMac = process.platform === "darwin" && buildInfo.macSigned === false;
  // Squirrel.Mac refuses unsigned apps, so those replace their own .app when they can.
  const macBundle = unsignedMac ? replaceableBundle(process.execPath) : null;
  const manualInstall = unsignedMac && !macBundle;

  const disabledReason = getDisabledReason({
    isPackaged: app.isPackaged,
    // Any electron-updater provider works; only the release-page link needs GitHub.
    hasFeedConfig: /^provider:\s*\S+/m.test(feedYml),
    disabledByEnv: process.env.HAYZEN_DISABLE_AUTO_UPDATE === "1",
    platform: process.platform,
    isAppImage: Boolean(process.env.APPIMAGE),
    isDeb,
  });

  let state: DesktopUpdateState = createInitialState({
    currentVersion: version,
    disabledReason,
    manualInstall,
    // Installing a .deb asks for the administrator password, so it waits for the student's click.
    installsOnQuit: !manualInstall && !isDeb,
  });

  let engine: UpdaterEngine | null = null;
  let busy: "check" | "download" | "install" | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let quitting = false;
  let onInstallError: ((err: unknown) => void) | null = null;
  /** The unpacked update waiting to take `macBundle`'s place. */
  let macStage: string | null = null;
  const markQuitting = () => {
    quitting = true;
  };

  const broadcast = () => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(STATE_CHANNEL, state);
    }
  };
  const setState = (next: DesktopUpdateState, notify = true) => {
    state = next;
    if (notify) broadcast();
  };
  const now = () => new Date().toISOString();

  const loadEngine = async (): Promise<UpdaterEngine> => {
    if (engine) return engine;
    const { createUpdaterEngine } = await import("./engine.js");
    autoUpdater.on("before-quit-for-update", markQuitting);
    const events: UpdaterEvents = {
      onAvailable: (v) => setState(onUpdateAvailable(state, v, releaseUrlFor(feed, v), now())),
      onNotAvailable: () => setState(onNoUpdate(state, now())),
      onProgress: (percent) => {
        const notify = shouldBroadcastProgress(state, percent);
        setState(onDownloadProgress(state, percent), notify);
      },
      onDownloaded: (v) => {
        // A Mac update still has to be unpacked; download() finishes it.
        if (!macBundle) setState(onDownloadComplete(state, v || state.availableVersion || ""));
      },
      // Check and download reject their promises. Install can fail by event alone.
      onError: (err) => onInstallError?.(err),
    };
    engine = createUpdaterEngine(events, { installOnQuit: state.installsOnQuit && !macBundle });
    return engine;
  };

  /** Puts the new .app in place. Synchronous, because it also runs while the app is quitting. */
  const installMacUpdate = (relaunch: boolean) => {
    if (!macBundle || !macStage) return;
    swapBundle(macBundle, macStage);
    finishAfterExit(macBundle, macStage, relaunch);
    macStage = null;
  };
  /** This Mac won't let Hayzen replace itself, so point the student at the release page instead. */
  const fallBackToManual = (message: string) =>
    setState({
      ...onDownloadFailure(state, message),
      manualInstall: true,
      installsOnQuit: false,
    });

  const scheduleRetry = () => {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void check("retry");
    }, RETRY_DELAY_MS);
  };

  const result = (accepted: boolean): DesktopUpdateActionResult => ({ accepted, state });

  async function check(_reason: string): Promise<DesktopUpdateActionResult> {
    if (!state.enabled || quitting || busy !== null) return result(false);
    // A downloaded update is already waiting for a restart; re-checking would only discard it.
    if (state.status === "downloaded") return result(false);
    busy = "check";
    setState(onCheckStart(state));
    try {
      const e = await loadEngine();
      // electron-updater emits available/not-available before this resolves.
      await e.check();
      if (state.status === "checking") setState(onNoUpdate(state, now()));
    } catch (err) {
      setState(onCheckFailure(state, `Couldn't check for updates: ${redactMessage(err)}`, now()));
      scheduleRetry();
    } finally {
      busy = null;
    }
    if (state.status === "available" && !state.manualInstall) void download();
    return result(true);
  }

  async function download(): Promise<DesktopUpdateActionResult> {
    if (!state.enabled || quitting || busy !== null || state.status !== "available")
      return result(false);
    if (state.manualInstall) {
      if (state.releaseUrl) await options.openExternal(state.releaseUrl);
      return result(true);
    }
    busy = "download";
    setState(onDownloadStart(state));
    try {
      const e = await loadEngine();
      // Intel builds under Rosetta jump to arm64 packages; a block diff against x64 files can't apply.
      const file = await e.download({ disableDifferential: app.runningUnderARM64Translation });
      if (macBundle) {
        try {
          macStage = await stageUpdate(file, macBundle);
          setState(onDownloadComplete(state, state.availableVersion ?? ""));
        } catch (err) {
          fallBackToManual(`Couldn't prepare the update: ${redactMessage(err)}`);
        }
      }
    } catch (err) {
      setState(onDownloadFailure(state, `Download failed: ${redactMessage(err)}`));
    } finally {
      busy = null;
    }
    return result(true);
  }

  async function install(): Promise<DesktopUpdateActionResult> {
    if (!state.enabled || quitting || busy !== null || state.status !== "downloaded" || !engine)
      return result(false);
    busy = "install";
    let recovery: Promise<void> | undefined;
    const fail = (err: unknown) => {
      recovery ??= recover(err);
    };
    async function recover(err: unknown) {
      // BaseUpdater queues quit with setImmediate even if NSIS reports a spawn error.
      await setImmediate();
      if (quitting) return;
      await options.afterInstallFailed().catch(() => undefined);
      if (quitting) return;
      onInstallError = null;
      busy = null;
      const message = `Couldn't start the installer: ${redactMessage(err)}`;
      if (macBundle) fallBackToManual(message);
      else setState(onInstallFailure(state, message));
    }
    try {
      await options.beforeInstall();
      if (quitting) return result(false);
      onInstallError = fail;
      if (macBundle) {
        installMacUpdate(true);
        app.quit();
      } else engine.quitAndInstall();
    } catch (err) {
      fail(err);
    }
    await recovery;
    return result(true);
  }

  const handle = (channel: string, invoke: () => unknown) => {
    ipcMain.handle(channel, (event) => {
      options.assertTrustedSender(event);
      return invoke();
    });
  };
  handle("hayzen:getUpdateState", () => state);
  handle("hayzen:checkForUpdate", () => check("manual"));
  handle("hayzen:downloadUpdate", () => download());
  handle("hayzen:installUpdate", () => install());

  app.on("before-quit", markQuitting);

  if (!state.enabled) return;

  const startup = setTimeout(() => void check("startup"), STARTUP_DELAY_MS);
  const poll = setInterval(() => void check("poll"), POLL_INTERVAL_MS);
  let resumeTimer: ReturnType<typeof setTimeout> | null = null;
  powerMonitor.on("resume", () => {
    if (resumeTimer) clearTimeout(resumeTimer);
    resumeTimer = setTimeout(() => void check("resume"), STARTUP_DELAY_MS);
  });
  app.on("quit", (_event, exitCode) => {
    if (exitCode !== 0) return;
    try {
      installMacUpdate(false);
    } catch {
      // The installed app is untouched; the next launch offers the update again.
    }
  });
  app.on("will-quit", () => {
    clearTimeout(startup);
    clearInterval(poll);
    if (resumeTimer) clearTimeout(resumeTimer);
    if (retryTimer) clearTimeout(retryTimer);
  });
}
