import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "./server.js";

const dataDir = process.env.HAYZEN_DATA_DIR ?? join(homedir(), ".hayzen-dev");
const port = process.env.HAYZEN_PORT ? Number(process.env.HAYZEN_PORT) : 3793;
const token = process.env.HAYZEN_TOKEN || undefined;

const { version } = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
) as { version: string };

const server = await createServer({
  version,
  dataDir,
  port,
  ...(token ? { token } : {}),
  companionAppDir: resolve(fileURLToPath(new URL(".", import.meta.url)), "../../web/dist"),
});

console.log(`Hayzen server listening on ${server.wsUrl}`);
if (!token) console.log("Set HAYZEN_TOKEN to connect a standalone development client.");
console.log(`Data dir: ${dataDir}`);

let shuttingDown = false;
const shutdown = async () => {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    await server.close();
  } finally {
    process.exit(0);
  }
};
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
