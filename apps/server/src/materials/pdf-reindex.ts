import { createHash } from "node:crypto";
import { open } from "node:fs/promises";
import type { SemesterOrigin } from "@hayzen/contracts";
import type { SemesterStore } from "../interfaces.js";
import { resolveBlobPath } from "./blob-store.js";
import { extractPdfPages, isPdfDocument, PDF_TEXT_VERSION } from "./pdf-pages.js";

// Blob content is immutable. Never redownload, switch workspace, delete a material,
// or guess other pages if a legacy blob is missing/unreadable.
export async function reindexCachedPdfs(
  dataDir: string,
  store: SemesterStore,
  origin: SemesterOrigin,
  signal: AbortSignal,
) {
  if (origin !== "real" || signal.aborted || (await store.getOrigin()) !== origin) return;
  for (const material of await store.listMaterials()) {
    if (signal.aborted || (await store.getOrigin()) !== origin) return;
    if (
      (material.pdfTextVersion ?? 0) >= PDF_TEXT_VERSION ||
      (material.downloadState !== "indexed" && material.downloadState !== "cached") ||
      !material.sha256 ||
      !isPdfDocument(material.mimeType, material.fileName)
    )
      continue;
    const path = resolveBlobPath(dataDir, material.sha256);
    if (!path) continue;
    try {
      const file = await open(path, "r");
      let bytes: Buffer;
      try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.size <= 0 || stat.size > 20 * 1024 * 1024) continue;
        bytes = await file.readFile({ signal });
      } finally {
        await file.close();
      }
      if (createHash("sha256").update(bytes).digest("hex") !== material.sha256) continue;
      const { pages } = await extractPdfPages(bytes, signal);
      if (!signal.aborted && pages.length)
        await store.replacePdfIndex(origin, material.id, material.sha256, PDF_TEXT_VERSION, pages);
    } catch {
      // No private file paths/errors in logs. Untouched old indexes can retry on next startup.
    }
  }
}

export function watchPdfIndexes(dataDir: string, store: SemesterStore): () => Promise<void> {
  let closed = false,
    active: SemesterOrigin | undefined,
    controller: AbortController | undefined;
  let pending: Promise<void> = Promise.resolve(),
    timer: NodeJS.Timeout | undefined;
  const schedule = (origin: SemesterOrigin) => {
    if (closed || active === origin) return;
    active = origin;
    clearTimeout(timer);
    controller?.abort();
    if (origin !== "real") return;
    const next = new AbortController();
    controller = next;
    timer = setTimeout(() => {
      pending = pending
        .then(() => reindexCachedPdfs(dataDir, store, origin, next.signal))
        .catch(() => undefined);
    }, 3000);
    timer.unref();
  };
  const unsub = store.subscribe(({ origin }) => schedule(origin));
  void store
    .getOrigin()
    .then((origin) => {
      if (!active) schedule(origin);
    })
    .catch(() => undefined);
  return async () => {
    closed = true;
    clearTimeout(timer);
    unsub();
    controller?.abort();
    await pending;
  };
}
