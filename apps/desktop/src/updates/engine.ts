// Thin wrapper over electron-updater, bundled as its own lazily required chunk (`updater.cjs`) so
// cold start never parses the updater, its YAML parser or its HTTP stack. Loaded only once
// the first update check runs, 15 seconds after launch.
import { autoUpdater } from "electron-updater";

export interface UpdaterEvents {
  readonly onAvailable: (version: string) => void;
  readonly onNotAvailable: () => void;
  readonly onProgress: (percent: number) => void;
  readonly onDownloaded: (version: string) => void;
  readonly onError: (error: unknown) => void;
}

export interface UpdaterEngine {
  readonly check: () => Promise<void>;
  /** Resolves to the downloaded file, already checked against the manifest's SHA-512. */
  readonly download: (options: { readonly disableDifferential: boolean }) => Promise<string>;
  readonly quitAndInstall: () => void;
}

export function createUpdaterEngine(
  events: UpdaterEvents,
  options: { readonly installOnQuit: boolean },
): UpdaterEngine {
  // The controller starts downloads itself, so it can track progress and skip builds that can't self-install.
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = options.installOnQuit;
  // Set explicitly: a build with a prerelease version would otherwise follow prereleases.
  autoUpdater.channel = "latest";
  autoUpdater.allowPrerelease = false;
  // The channel setter above silently enables downgrades. An older build may lack migrations this
  // one already ran against the student's database.
  autoUpdater.allowDowngrade = false;
  autoUpdater.logger = null;

  const versionOf = (info: unknown) =>
    typeof info === "object" &&
    info !== null &&
    typeof (info as { version?: unknown }).version === "string"
      ? (info as { version: string }).version
      : "";

  autoUpdater.on("update-available", (info) => events.onAvailable(versionOf(info)));
  autoUpdater.on("update-not-available", () => events.onNotAvailable());
  autoUpdater.on("download-progress", (p) =>
    events.onProgress(typeof p?.percent === "number" ? p.percent : 0),
  );
  autoUpdater.on("update-downloaded", (info) => events.onDownloaded(versionOf(info)));
  autoUpdater.on("error", (err) => events.onError(err));

  return {
    async check() {
      await autoUpdater.checkForUpdates();
    },
    async download({ disableDifferential }) {
      autoUpdater.disableDifferentialDownload = disableDifferential;
      const [file] = await autoUpdater.downloadUpdate();
      if (!file) throw new Error("The download left no file.");
      return file;
    },
    quitAndInstall() {
      // Silent installer, relaunch afterwards.
      autoUpdater.quitAndInstall(true, true);
    },
  };
}
