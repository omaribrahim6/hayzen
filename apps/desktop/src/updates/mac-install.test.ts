import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { replaceableBundle, swapBundle } from "./mac-install.js";

let folder: string;
let bundle: string;
let stage: string;

const makeApp = (path: string, version: string) => {
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, "version"), version);
};

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "hayzen-mac-"));
  bundle = join(folder, "Hayzen.app");
  stage = join(folder, ".hayzen-update-x");
  makeApp(bundle, "old");
  makeApp(join(stage, "Hayzen.app"), "new");
});
afterEach(() => {
  chmodSync(folder, 0o755);
  rmSync(folder, { recursive: true, force: true });
});

it("puts the new app in place and keeps the old one in the stage until the app exits", () => {
  swapBundle(bundle, stage);
  expect(readFileSync(join(bundle, "version"), "utf8")).toBe("new");
  expect(readFileSync(join(stage, "previous.app", "version"), "utf8")).toBe("old");
});

it("leaves the installed app alone when the stage has no app", () => {
  rmSync(join(stage, "Hayzen.app"), { recursive: true });
  expect(() => swapBundle(bundle, stage)).toThrow(/no app/);
  expect(readFileSync(join(bundle, "version"), "utf8")).toBe("old");
  expect(readdirSync(stage)).toEqual([]);
});

it("finds the .app only when it can be replaced", () => {
  const exec = join(bundle, "Contents/MacOS/Hayzen");
  expect(replaceableBundle(exec)).toBe(bundle);
  expect(replaceableBundle(join(folder, "a/b/c/hayzen"))).toBeNull();
  expect(existsSync(bundle)).toBe(true);
});

// Windows has no read-only folders in this sense.
it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
  "won't try to replace an app in a folder it can't write to",
  () => {
    chmodSync(folder, 0o555);
    expect(replaceableBundle(join(bundle, "Contents/MacOS/Hayzen"))).toBeNull();
  },
);
