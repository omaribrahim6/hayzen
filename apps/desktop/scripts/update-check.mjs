// Proves a packaged build can update itself on this OS: runs it against a local feed that offers
// the same installers as version 99.0.0, then checks that quitting (and, on macOS, "Restart to
// update") really replaced the installed app. Run after scripts/package.mjs.
//
// On Windows this installs Hayzen for the current user, and on macOS it opens the new app with its
// normal data folder, so outside CI it only runs on Linux.
import { execFileSync, spawn } from "node:child_process";
import {
  cpSync,
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const release = resolve(dirname(fileURLToPath(import.meta.url)), "../release");
const { platform } = process;
const OFFERED = "99.0.0";
const MARKER = "old-build.txt";

if (platform !== "linux" && !process.env.CI) {
  console.error("[update-check] Outside CI this only runs on Linux: it would install Hayzen here.");
  process.exit(1);
}

const server = createServer((req, res) => {
  const name = basename(new URL(req.url, "http://localhost").pathname);
  const file = join(release, name);
  if (!existsSync(file)) return res.writeHead(404).end();
  if (name.endsWith(".yml")) {
    return res.end(readFileSync(file, "utf8").replace(/^version: .*/m, `version: ${OFFERED}`));
  }
  res.writeHead(200, { "Content-Length": statSync(file).size });
  if (req.method === "HEAD") return res.end();
  createReadStream(file).pipe(res);
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const feed = `http://127.0.0.1:${server.address().port}`;

async function until(what, seconds, probe) {
  const deadline = Date.now() + seconds * 1000;
  let last;
  while (Date.now() < deadline) {
    last = await probe();
    if (last === true) return;
    await sleep(500);
  }
  throw new Error(`Timed out waiting for ${what}. Last seen: ${JSON.stringify(last)}`);
}

/** Runs an expression in the app's window over the DevTools protocol. */
async function evaluate(port, expression) {
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const page = targets.find((t) => t.type === "page" && t.url.startsWith("app://hayzen"));
  if (!page) throw new Error("The Hayzen window isn't open yet.");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  try {
    return await new Promise((done, fail) => {
      ws.onerror = () => fail(new Error("DevTools connection failed."));
      ws.onclose = () => fail(new Error("DevTools connection closed."));
      ws.onopen = () =>
        ws.send(
          JSON.stringify({
            id: 1,
            method: "Runtime.evaluate",
            params: { expression, awaitPromise: true, returnByValue: true },
          }),
        );
      ws.onmessage = ({ data }) => done(JSON.parse(data).result?.result?.value);
    });
  } finally {
    ws.close();
  }
}

/** Copies the unpacked build into `dir` as the installed app and points it at the local feed. */
function installOldBuild(dir) {
  const [from, exe, resources] = {
    win32: ["win-unpacked", "Hayzen.exe", "resources"],
    darwin: [
      `mac${process.arch === "arm64" ? "-arm64" : ""}/Hayzen.app`,
      "Contents/MacOS/Hayzen",
      "Contents/Resources",
    ],
    linux: ["linux-unpacked", "hayzen", "resources"],
  }[platform];
  const app = join(dir, platform === "darwin" ? "Hayzen.app" : "Hayzen");
  cpSync(join(release, from), app, { recursive: true, verbatimSymlinks: true });
  writeFileSync(join(app, resources, MARKER), "");
  // The .deb and the AppImage are built from one folder; this marks the .deb.
  rmSync(join(app, resources, "package-type"), { force: true });
  writeFileSync(
    join(app, resources, "app-update.yml"),
    `provider: generic\nurl: ${feed}\nchannel: latest\nupdaterCacheDirName: ${basename(dir)}\n`,
  );

  const appImage = join(dir, "Hayzen-x86_64.AppImage");
  if (platform === "linux") writeFileSync(appImage, "old build", { mode: 0o755 });
  const windowsInstall = join(process.env.LOCALAPPDATA ?? "", "Programs", "Hayzen", "Hayzen.exe");
  if (platform === "win32" && existsSync(windowsInstall)) throw new Error("Hayzen is installed.");

  return {
    app,
    exe: join(app, exe),
    env: platform === "linux" ? { APPIMAGE: appImage, XDG_CACHE_HOME: join(dir, "cache") } : {},
    isUpdated: () => {
      if (platform === "win32") return existsSync(windowsInstall);
      if (platform === "linux") return statSync(appImage).size > 1e6;
      return existsSync(join(app, exe)) && !existsSync(join(app, resources, MARKER));
    },
  };
}

async function check(mode, port) {
  const dir = mkdtempSync(join(tmpdir(), `hayzen-update-${mode}-`));
  const old = installOldBuild(dir);
  const data = join(dir, "data");
  mkdirSync(data);
  let output = "";
  const flags = platform === "linux" ? ["--no-sandbox", "--ozone-platform=headless"] : [];
  const child = spawn(old.exe, [`--remote-debugging-port=${port}`, ...flags], {
    env: { ...process.env, ...old.env, HAYZEN_USER_DATA_DIR: data },
  });
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (d) => (output += d));
  try {
    await until(`${mode}: the update to download`, 75, async () => {
      if (child.exitCode !== null) throw new Error(`The app exited with ${child.exitCode}.`);
      try {
        const state = await evaluate(port, "window.hayzen.getUpdateState()");
        return state?.status === "downloaded" || state;
      } catch (err) {
        return err.message;
      }
    });
    if (old.isUpdated()) throw new Error("The app was replaced while it was still running.");
    console.log(`[update-check] ${mode}: downloaded by itself, installed app untouched`);

    if (mode === "restart") evaluate(port, "window.hayzen.installUpdate()").catch(() => undefined);
    else if (platform === "win32") evaluate(port, "window.close()").catch(() => undefined);
    else child.kill("SIGTERM");
    await until(`${mode}: the app to quit`, 20, () => child.exitCode !== null);
    await until(`${mode}: the new version to be installed`, 45, old.isUpdated);
    if (platform === "darwin") {
      execFileSync("codesign", ["--verify", "--deep", old.app], { stdio: "inherit" });
      await until(`${mode}: the old version to be cleaned up`, 15, () => {
        const left = readdirSync(dir).filter((n) => n.startsWith(".hayzen-update-"));
        return left.length === 0 || left;
      });
    }
    if (mode === "restart") {
      const running = () =>
        execFileSync("ps", ["-axo", "pid=,command="], { encoding: "utf8" })
          .split("\n")
          .filter((line) => line.includes(old.exe));
      await until("restart: the new version to open", 30, () => running().length > 0);
      process.kill(Number.parseInt(running()[0], 10));
    }
    console.log(`[update-check] ${mode}: new version installed`);
  } catch (err) {
    console.error(output);
    throw err;
  } finally {
    child.kill();
    await sleep(500);
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
}

try {
  const modes = platform === "darwin" ? ["quit", "restart"] : ["quit"];
  await Promise.all(modes.map((mode, i) => check(mode, 9333 + i)));
  process.exit(0);
} catch (err) {
  console.error(`[update-check] ${err.message}`);
  process.exit(1);
}
