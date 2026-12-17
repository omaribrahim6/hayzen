import { existsSync } from "node:fs";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { KeyedLock, type ExtractedPageDraft } from "@hayzen/core";

export const PDF_TEXT_VERSION = 1;
export function isPdfDocument(mime: string, fileName: string): boolean {
  return mime.toLowerCase().includes("pdf") || fileName.toLowerCase().endsWith(".pdf");
}
type Result = { pageCount: number; pages: ExtractedPageDraft[] };
const lock = new KeyedLock();
let waiting = 0;

function workerPath(): string {
  // Bundled Electron runs from CJS; its installed worker and data sit OUTSIDE app.asar.
  const resources = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (resources) {
    const packaged = join(resources, "pdf-runtime", "extract.mjs");
    if (existsSync(packaged)) return packaged;
  }
  // Standalone/tsx loads ESM beside the source; development Electron has the same
  // layout relative to dist-electron/main.cjs.
  return join(import.meta.dirname, "pdf-runtime", "extract.mjs");
}

/** A failure does not invent a page or index PDF syntax; callers can still cache the original. */
export async function extractPdfPages(bytes: Buffer, signal?: AbortSignal): Promise<Result> {
  const unavailable = (): Result => ({ pageCount: 0, pages: [] });
  if (signal?.aborted) return unavailable();
  if (bytes.byteLength > 20 * 1024 * 1024 || waiting >= 6) return unavailable();
  waiting++;
  try {
    return await lock.run("pdf", async () => {
      if (signal?.aborted) return unavailable();
      const data = new Uint8Array(bytes); // Never transfer/detach the caller's blob or Node's Buffer pool.
      const worker = new Worker(workerPath(), {
        workerData: data,
        transferList: [data.buffer],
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
      // PDF.js may log optional renderer diagnostics during import; drain them locally.
      worker.stdout.resume();
      worker.stderr.resume();
      try {
        return await new Promise<Result>((resolve) => {
          const settle = (value?: Result | null) => {
            clearTimeout(timer);
            signal?.removeEventListener("abort", abort);
            resolve(signal?.aborted ? unavailable() : (value ?? unavailable()));
          };
          const abort = () => settle();
          const timer = setTimeout(abort, 20_000);
          worker.once("message", settle);
          worker.once("error", abort);
          worker.once("exit", abort);
          signal?.addEventListener("abort", abort, { once: true });
        });
      } finally {
        await worker.terminate();
      }
    });
  } catch {
    // A missing or unavailable worker must not prevent saving the original document.
    return unavailable();
  } finally {
    waiting--;
  }
}
