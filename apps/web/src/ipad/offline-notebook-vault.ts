import { clearPdfDocumentCache } from "../pdf/pdfjs";
import type {
  OfflineNotebookVault,
  OfflineNotebookSnapshot,
  InkStroke,
  CourseId,
  MaterialId,
  NotebookPaper,
} from "@hayzen/contracts";
import {
  MAX_OFFLINE_NOTEBOOK_PAGES,
  MAX_OFFLINE_SAVED_INK,
  MAX_OFFLINE_PENDING_INK,
  OFFLINE_NOTEBOOK_BYTE_LIMIT,
} from "@hayzen/contracts/protocol";

const DATABASE = "hayzen-companion-offline";
const STORE = "local";
const RECORD = "pinned-notebook";
const EPOCH = "epoch";
const scopedShell = "hayzen-ipad-public-";
export const COMPANION_OFFLINE_PURGED = "hayzen:companion-offline-purged";
export const COMPANION_CACHE_CLEARED = "hayzen:companion-cache-cleared";
const WORKSPACE_KEYS = ["hayzen.ipad.pendingInk", "hayzen.ipad.open", "hayzen.ipad.openRight"];

const DRAFT_LIMIT = OFFLINE_NOTEBOOK_BYTE_LIMIT;
export interface Scope {
  epoch: number;
  binding: string;
}
export function scoped<T>(
  scope: Scope,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore, done: (result: T) => void, fail: (error: unknown) => void) => void,
) {
  return access<T>(mode, (store, done, fail) => {
    const epoch = store.get("epoch"),
      binding = store.get("binding");
    binding.onsuccess = () => {
      if ((epoch.result ?? 0) !== scope.epoch || binding.result !== scope.binding)
        return fail(new Error("Session cleared."));
      run(store, done, fail);
    };
  });
}

export type Pin = OfflineNotebookVault & { pdfBytes?: number; create?: { courseId?: CourseId } };
export interface PinInfo {
  id: MaterialId;
  title: string;
  bytes: number;
  pending: boolean;
  pdf: boolean;
}
export const PDF_LIMIT = 20 * 1024 * 1024;
export const TOTAL_LIMIT = 150 * 1024 * 1024;
function info(pin: Pin): PinInfo {
  return {
    id: pin.notebook.materialId,
    title: pin.notebook.title,
    bytes: (pin.pdfBytes ?? 0) + new TextEncoder().encode(JSON.stringify(pin)).length,
    pending: !!pin.create || pin.draft.length > 0,
    pdf: !!pin.pdfBytes,
  };
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("Offline storage is not available in this browser."));
      return;
    }
    const request = indexedDB.open(DATABASE, 2);
    request.onupgradeneeded = (event) => {
      if (!event.oldVersion) {
        request.result.createObjectStore(STORE);
        return;
      }
      const store = request.transaction!.objectStore(STORE);
      const old = store.get(RECORD);
      old.onsuccess = () => {
        const pin = old.result as Pin | undefined;
        if (!pin) return;
        store.put(pin.binding, "binding");
        store.put([info(pin)], "pins");
        store.put(pin, "pin:" + pin.notebook.materialId);
        store.delete(RECORD);
      };
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open offline storage."));
    request.onblocked = () => reject(new Error("Close the other Hayzen tab before trying again."));
  });
}

export function access<T>(
  mode: IDBTransactionMode,
  read: (store: IDBObjectStore, done: (result: T) => void, fail: (error: unknown) => void) => void,
): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        let result: T;
        let failure: unknown;
        const done = (value: T) => {
          result = value;
        };
        const fail = (error: unknown) => {
          failure = error;
          tx.abort();
        };
        tx.oncomplete = () => {
          db.close();
          resolve(result);
        };
        tx.onabort = () => {
          db.close();
          reject(failure ?? tx.error ?? new Error("Offline storage transaction did not finish."));
        };
        try {
          read(tx.objectStore(STORE), done, fail);
        } catch (error) {
          fail(error);
        }
      }),
  );
}

function validStroke(s: InkStroke) {
  return (
    typeof s?.color === "string" &&
    s.color.length <= 32 &&
    s.width > 0 &&
    s.width <= 0.05 &&
    Array.isArray(s.points) &&
    s.points.length > 0 &&
    s.points.length <= 5000 &&
    s.points.every(
      (p) =>
        Array.isArray(p) &&
        p.length === 2 &&
        p.every((v) => Number.isFinite(v) && v >= 0 && v <= 1),
    )
  );
}
function parse(raw: unknown): Pin | null {
  if (raw === undefined) return null;
  const v = raw as Pin;
  const book = v?.notebook;
  if (
    v?.version !== 1 ||
    !/^[a-f0-9]{64}$/.test(v.binding) ||
    !book ||
    typeof book.title !== "string" ||
    typeof book.materialId !== "string" ||
    !/^[a-f0-9]{64}$/.test(book.layout) ||
    !Array.isArray(book.pages) ||
    !book.pages.length ||
    book.pages.length > MAX_OFFLINE_NOTEBOOK_PAGES ||
    !book.pages.every(
      (p) => typeof p?.key === "string" && ["lined", "blank", "grid", "dotted"].includes(p.paper),
    ) ||
    !Array.isArray(book.ink) ||
    book.ink.length > MAX_OFFLINE_SAVED_INK ||
    !book.ink.every(
      (a) =>
        Array.isArray(a?.strokes) &&
        a.strokes.every(validStroke) &&
        Array.isArray(a.rects) &&
        a.rects.every(
          (r) => r && [r.x, r.y, r.w, r.h].every((n) => Number.isFinite(n) && n >= 0 && n <= 1),
        ),
    ) ||
    !Array.isArray(v.draft) ||
    v.draft.length > MAX_OFFLINE_PENDING_INK ||
    !v.draft.every(
      (d) =>
        /^off_[a-f0-9]{32}$/.test(d?.id) &&
        (v.pdfBytes ? "pdf_" + d.page : book.pages[d.page - 1]?.key) === d.pageKey &&
        validStroke(d.stroke),
    )
  )
    throw new Error(
      "This offline notebook could not be read. Forget the local copy before pinning another.",
    );
  return v;
}
function checkSize(value: unknown, limit: number, message: string) {
  if (new TextEncoder().encode(JSON.stringify(value)).byteLength > limit) throw new Error(message);
}

export function listPins(scope: Scope) {
  return scoped<PinInfo[]>(scope, "readonly", (store, done) => {
    const req = store.get("pins");
    req.onsuccess = () => done(req.result ?? []);
  });
}
export function readPin(scope: Scope, id: MaterialId) {
  return scoped<Pin>(scope, "readonly", (store, done, fail) => {
    const req = store.get("pin:" + id);
    req.onsuccess = () => {
      try {
        const pin = parse(req.result);
        if (!pin || pin.binding !== scope.binding)
          throw new Error("This copy is no longer available.");
        done(pin);
      } catch (e) {
        fail(e);
      }
    };
  });
}
export function readPdf(scope: Scope, id: MaterialId) {
  return scoped<Blob>(scope, "readonly", (store, done, fail) => {
    const req = store.get("pdf:" + id);
    req.onsuccess = () =>
      req.result instanceof Blob ? done(req.result) : fail(new Error("PDF unavailable."));
  });
}

function updatePin(
  scope: Scope,
  id: MaterialId,
  edit: (current: Pin | null) => Pin | null,
  blob?: Blob,
) {
  return scoped<Pin | null>(scope, "readwrite", (store, done, fail) => {
    const index = store.get("pins"),
      req = store.get("pin:" + id);
    req.onsuccess = () => {
      try {
        const pins: PinInfo[] = (index.result ?? []).filter((p: PinInfo) => p.id !== id);
        const next = edit(parse(req.result));
        if (next) {
          parse(next);
          if (next.binding !== scope.binding || next.notebook.materialId !== id)
            throw new Error("Workspace changed.");
          checkSize(
            next.notebook,
            OFFLINE_NOTEBOOK_BYTE_LIMIT,
            "This copy has too much ink to save offline.",
          );
          checkSize(next.draft, DRAFT_LIMIT, "Draft full. Sync before writing more.");
          pins.push(info(next));
          if (pins.reduce((n, p) => n + p.bytes, 0) > TOTAL_LIMIT)
            throw new Error("Offline storage is full. Remove another copy first.");
          if (blob) store.put(blob, "pdf:" + id);
          store.put(next, "pin:" + id);
        } else {
          store.delete("pin:" + id);
          store.delete("pdf:" + id);
        }
        store.put(pins, "pins");
        done(next);
      } catch (e) {
        fail(e);
      }
    };
  });
}
export async function savePin(
  scope: Scope,
  notebook: OfflineNotebookSnapshot,
  blob?: Blob,
  create?: Pin["create"],
) {
  if (blob && (!blob.size || blob.size > PDF_LIMIT)) throw new Error("Choose a PDF up to 20 MiB.");
  return (await updatePin(
    scope,
    notebook.materialId,
    (old) => {
      if (old?.draft.length || old?.create) throw new Error("Sync this draft first.");
      return {
        version: 1,
        binding: scope.binding,
        notebook,
        draft: [],
        ...(blob ? { pdfBytes: blob.size } : {}),
        ...(create ? { create } : {}),
      };
    },
    blob,
  ))!;
}
export function unpin(scope: Scope, id: MaterialId, discard = false) {
  return updatePin(scope, id, (old) => {
    if (!discard && (old?.draft.length || old?.create))
      throw new Error("Sync this draft or save a recovery copy before removing it.");
    return null;
  });
}
export function randomSuffix() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (v) =>
    v.toString(16).padStart(2, "0"),
  ).join("");
}
export function createOfflineNotebook(
  scope: Scope,
  title: string,
  paper: NotebookPaper,
  courseId?: CourseId,
) {
  const id = ("nb_off_" + randomSuffix()) as MaterialId;
  return savePin(
    scope,
    { materialId: id, title, layout: "0".repeat(64), pages: [{ key: id, paper }], ink: [] },
    undefined,
    courseId ? { courseId } : {},
  );
}
export function retainSyncedInk(
  notebook: OfflineNotebookSnapshot,
  row: OfflineNotebookSnapshot["ink"][number],
) {
  const ink = [...notebook.ink, row];
  const encoder = new TextEncoder();
  let remaining =
    OFFLINE_NOTEBOOK_BYTE_LIMIT -
    encoder.encode(JSON.stringify({ ...notebook, ink: [] })).byteLength;
  let start = ink.length;
  while (start > 0 && ink.length - start < MAX_OFFLINE_SAVED_INK) {
    const bytes =
      encoder.encode(JSON.stringify(ink[start - 1])).byteLength + (start === ink.length ? 0 : 1);
    if (bytes > remaining) break;
    remaining -= bytes;
    start--;
  }
  return { ...notebook, ink: ink.slice(start) };
}
export async function editPin(scope: Scope, pin: Pin, edit: (current: Pin) => Pin) {
  return (await updatePin(scope, pin.notebook.materialId, (old) => {
    if (!old || old.notebook.layout !== pin.notebook.layout)
      throw new Error("This copy changed. Reopen it to continue.");
    return edit(old);
  }))!;
}

export async function clearOfflineNotebook(): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  await access<void>("readwrite", (store, done) => {
    const epoch = store.get(EPOCH);
    epoch.onsuccess = () => {
      store.clear();
      store.put((epoch.result ?? 0) + 1, EPOCH);
      done(undefined);
    };
  });
}

export async function installPublicOfflineShell(): Promise<boolean> {
  // Browsers explicitly disable same-origin service workers on ordinary HTTP LAN.
  if (!window.isSecureContext || !("serviceWorker" in navigator)) return false;
  try {
    const registration = await navigator.serviceWorker.register("/ipad/offline-worker.js", {
      scope: "/ipad/",
    });
    if (registration.active) return true;
    return await Promise.race([
      navigator.serviceWorker.ready.then(
        (ready) => ready.scope === new URL("/ipad/", location.origin).href,
      ),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 3500)),
    ]);
  } catch {
    return false;
  }
}

async function removePublicOfflineShell() {
  if (window.isSecureContext && "serviceWorker" in navigator) {
    const registration = await navigator.serviceWorker.getRegistration("/ipad/");
    if (registration?.scope === new URL("/ipad/", location.origin).href)
      await registration.unregister();
  }
  if ("caches" in window)
    for (const name of await caches.keys())
      if (name.startsWith(scopedShell)) await caches.delete(name);
}
export async function forgetOfflineNotebook(): Promise<void> {
  const results = await Promise.allSettled([
    clearOfflineNotebook(),
    clearPdfDocumentCache(),
    ...(typeof window !== "undefined" ? [removePublicOfflineShell()] : []),
  ]);
  for (const result of results) if (result.status === "rejected") throw result.reason;
}

export function checkPendingWork(store: IDBObjectStore, done: (pending: boolean) => void) {
  const pins = store.get("pins");
  const deck = store.get("deck");
  deck.onsuccess = () => {
    try {
      const raw = typeof window === "undefined" ? null : localStorage.getItem(WORKSPACE_KEYS[0]!);
      const ink: unknown = JSON.parse(raw ?? "[]");
      done(
        !Array.isArray(ink) ||
          ink.length > 0 ||
          (pins.result ?? []).some((pin: PinInfo) => pin.pending) ||
          !!deck.result?.queue?.length,
      );
    } catch {
      done(true);
    }
  };
}

export async function hasUnsyncedOfflineWork(): Promise<boolean> {
  try {
    return await access<boolean>("readonly", checkPendingWork);
  } catch {
    return true;
  }
}

export function recoveryCopy(scope: Scope) {
  return scoped<Blob>(scope, "readonly", (store, done) => {
    const pins = store.getAll(IDBKeyRange.bound("pin:", "pin:\uffff"));
    const deck = store.get("deck");
    deck.onsuccess = () => {
      const data = {
        binding: scope.binding,
        notebooks: pins.result.filter((pin: Pin) => pin.create || pin.draft.length),
        reviews: deck.result?.queue ?? [],
        pendingInk: localStorage.getItem(WORKSPACE_KEYS[0]!),
      };
      done(new Blob([JSON.stringify(data)], { type: "application/json" }));
    };
  });
}

/** The desktop switched workspaces: drop what this device kept outside the store, but stay paired. */
export async function clearCompanionOfflineCache(): Promise<void> {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(COMPANION_CACHE_CLEARED));
    try {
      for (const key of WORKSPACE_KEYS) localStorage.removeItem(key);
    } catch {
      /* Storage is unavailable, so nothing was kept there. */
    }
  }
  await clearPdfDocumentCache();
}

/** Another tab dropped the old workspace's ink; this tab holds its own copy in memory. */
export function relayWorkspaceClear(e: Pick<StorageEvent, "key" | "newValue">): void {
  if (e.key === WORKSPACE_KEYS[0] && e.newValue === null)
    window.dispatchEvent(new Event(COMPANION_CACHE_CLEARED));
}

export async function purgeCompanionOfflineSession(): Promise<void> {
  let failed = false;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(COMPANION_OFFLINE_PURGED));
    try {
      const keys: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key?.startsWith("hayzen.ipad.")) keys.push(key);
      }
      for (const key of keys) localStorage.removeItem(key);
    } catch {
      failed = true;
    }
  }
  await forgetOfflineNotebook();
  if (failed) throw new Error("Could not clear local storage.");
}
