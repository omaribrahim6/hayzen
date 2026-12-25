import { existsSync } from "node:fs";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import type { ExtractedPageDraft } from "@hayzen/core";

export { isPdfDocument, PDF_TEXT_VERSION } from "@hayzen/core/materials";
export const MAX_PDF_BYTES = 20 * 1024 * 1024;
const MAX_IN_FLIGHT = 6;
const WORKER_TIMEOUT_MS = 20_000;
/** Loading PDF.js costs far more than reading a typical PDF, so a run of PDFs shares one worker. */
const IDLE_WORKER_MS = 5_000;

type Result = { pageCount: number; pages: ExtractedPageDraft[] };
const unavailable = (): Result => ({ pageCount: 0, pages: [] });

let running = false;
const queue: Array<() => void> = [];

function acquireSlot(signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  if (!running) {
    running = true;
    return Promise.resolve(true);
  }
  if (queue.length >= MAX_IN_FLIGHT - 1) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    const grant = () => {
      signal?.removeEventListener("abort", onAbort);
      resolve(true);
    };
    const onAbort = () => {
      const idx = queue.indexOf(grant);
      if (idx !== -1) queue.splice(idx, 1);
      resolve(false);
    };
    queue.push(grant);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function releaseSlot(): void {
  const next = queue.shift();
  if (next) next();
  else running = false;
}

function workerPath(): string {
  // Packaged Electron keeps the worker and PDF.js assets outside app.asar in resourcesPath.
  const resources = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (resources) {
    const packaged = join(resources, "pdf-runtime", "extract.mjs");
    if (existsSync(packaged)) return packaged;
  }
  // Source/tsx loads beside this file; dev Electron builds the same layout beside dist-electron/main.cjs.
  return join(import.meta.dirname, "pdf-runtime", "extract.mjs");
}

let idle: { worker: Worker; timer: NodeJS.Timeout } | undefined;

function takeWorker(): Worker {
  if (idle) {
    const { worker, timer } = idle;
    idle = undefined;
    clearTimeout(timer);
    worker.off("exit", forgetIdle);
    worker.ref();
    return worker;
  }
  const worker = new Worker(workerPath(), {
    env: {},
    stdout: true,
    stderr: true,
    execArgv: [],
    resourceLimits: {
      maxOldGenerationSizeMb: 128,
      maxYoungGenerationSizeMb: 16,
      stackSizeMb: 4,
    },
  });
  // Stays attached through terminate() so late teardown errors cannot crash main.
  worker.on("error", () => undefined);
  worker.stdout.resume();
  worker.stderr.resume();
  return worker;
}

function forgetIdle(): void {
  if (idle) clearTimeout(idle.timer);
  idle = undefined;
}

function keepWorker(worker: Worker): void {
  const timer = setTimeout(() => {
    forgetIdle();
    void worker.terminate().catch(() => undefined);
  }, IDLE_WORKER_MS);
  timer.unref();
  worker.once("exit", forgetIdle);
  worker.unref();
  idle = { worker, timer };
}

/** A failure does not invent a page or index PDF syntax; callers can still cache the original. */
export async function extractPdfPages(bytes: Buffer, signal?: AbortSignal): Promise<Result> {
  if (signal?.aborted || bytes.byteLength === 0 || bytes.byteLength > MAX_PDF_BYTES) {
    return unavailable();
  }
  if (!(await acquireSlot(signal))) return unavailable();
  try {
    if (signal?.aborted) return unavailable();
    const data = new Uint8Array(bytes); // Copy so transferring never detaches caller bytes or Buffer pool.
    const worker = takeWorker();
    const result = await new Promise<Result | null>((resolve) => {
      const settle = (value: Result | null) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        worker.off("message", settle);
        worker.off("messageerror", abort);
        worker.off("exit", abort);
        resolve(value);
      };
      const abort = () => settle(null);
      const timer = setTimeout(abort, WORKER_TIMEOUT_MS);
      timer.unref();
      worker.once("message", settle);
      worker.once("messageerror", abort);
      worker.once("exit", abort);
      signal?.addEventListener("abort", abort, { once: true });
      worker.postMessage(data, [data.buffer]);
    });
    // A worker that failed, timed out or was cancelled is never reused for the next document.
    if (result) keepWorker(worker);
    else await worker.terminate().catch(() => undefined);
    return result && !signal?.aborted ? result : unavailable();
  } catch {
    return unavailable();
  } finally {
    releaseSlot();
  }
}
