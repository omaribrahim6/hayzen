// Replaces the running .app with a downloaded one. macOS's own updater (Squirrel.Mac) refuses to
// touch an app without an Apple Developer ID signature, so unsigned builds swap the bundle themselves.
// electron-updater has already checked the zip against the release manifest's SHA-512 by this point.
import { execFile, spawn } from "node:child_process";
import { accessSync, constants, readdirSync, renameSync, rmSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

const STAGE_PREFIX = ".hayzen-update-";
const PREVIOUS_APP = "previous.app";

/**
 * The .app this process runs from, or null when it can't be replaced: opened straight from the
 * disk image or Downloads (macOS runs those from a read-only copy), or no write access to its folder.
 */
export function replaceableBundle(execPath: string): string | null {
  const bundle = dirname(dirname(dirname(execPath)));
  if (!bundle.endsWith(".app")) return null;
  try {
    accessSync(dirname(bundle), constants.W_OK);
    accessSync(bundle, constants.W_OK);
    return bundle;
  } catch {
    return null;
  }
}

/** Unpacks the update beside the installed app, so installing it is only a rename on the same disk. */
export async function stageUpdate(zip: string, bundle: string): Promise<string> {
  const folder = dirname(bundle);
  for (const name of readdirSync(folder)) {
    if (name.startsWith(STAGE_PREFIX)) rmSync(join(folder, name), { recursive: true, force: true });
  }
  const stage = await mkdtemp(join(folder, STAGE_PREFIX));
  try {
    await promisify(execFile)("/usr/bin/ditto", ["-x", "-k", zip, stage]);
    stagedApp(stage);
    return stage;
  } catch (err) {
    rmSync(stage, { recursive: true, force: true });
    throw err;
  }
}

function stagedApp(stage: string): string {
  const name = readdirSync(stage).find((n) => n.endsWith(".app") && n !== PREVIOUS_APP);
  if (!name) throw new Error("The update has no app in it.");
  return join(stage, name);
}

/** Puts the staged app in the installed one's place. Either both renames happen or neither does. */
export function swapBundle(bundle: string, stage: string): void {
  const next = stagedApp(stage);
  const previous = join(stage, PREVIOUS_APP);
  renameSync(bundle, previous);
  try {
    renameSync(next, bundle);
  } catch (err) {
    renameSync(previous, bundle);
    throw err;
  }
}

/** Once this process has exited, deletes the old app and, when asked, opens the new one. */
export function finishAfterExit(bundle: string, stage: string, relaunch: boolean): void {
  spawn(
    "/bin/sh",
    [
      "-c",
      'while kill -0 "$APP_PID" 2>/dev/null; do sleep 0.2; done; rm -rf "$STAGE"; [ -z "$REOPEN" ] || open "$REOPEN"',
    ],
    {
      detached: true,
      stdio: "ignore",
      env: {
        PATH: "/usr/bin:/bin",
        APP_PID: String(process.pid),
        STAGE: stage,
        REOPEN: relaunch ? bundle : "",
      },
    },
  ).unref();
}
