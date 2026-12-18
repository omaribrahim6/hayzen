import {
  MAX_OFFLINE_PENDING_INK,
  OFFLINE_NOTEBOOK_BYTE_LIMIT,
  OfflineNotebookVaultSchema,
  type OfflineNotebookVault,
  OfflineStrokeSchema,
  type OfflineNotebookSnapshot,
  type OfflineStroke,
} from "@hayzen/contracts";

const DATABASE = "hayzen-companion-offline";
const STORE = "local";
const RECORD = "pinned-notebook";
const EPOCH = "epoch";
const scopedShell = "hayzen-ipad-public-";
export const COMPANION_OFFLINE_PURGED = "hayzen:companion-offline-purged";
// One notebook, at most one MiB of downloaded ink and one MiB of explicitly drafted strokes.
const DRAFT_LIMIT = OFFLINE_NOTEBOOK_BYTE_LIMIT;
export type { OfflineNotebookVault };

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("Offline storage is not available in this browser."));
      return;
    }
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open offline storage."));
    request.onblocked = () => reject(new Error("Close the other Hayzen tab before trying again."));
  });
}

function access<T>(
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

function values(store: IDBObjectStore, next: (epoch: number, current: unknown) => void) {
  const generation = store.get(EPOCH);
  const saved = store.get(RECORD);
  saved.onsuccess = () =>
    next(typeof generation.result === "number" ? generation.result : 0, saved.result);
}
function parse(raw: unknown): OfflineNotebookVault | null {
  if (raw === undefined) return null;
  const checked = OfflineNotebookVaultSchema.safeParse(raw);
  if (!checked.success)
    throw new Error(
      "This offline notebook could not be read. Forget the local copy before pinning another.",
    );
  return checked.data;
}
function checkSize(value: unknown, limit: number, message: string) {
  if (new TextEncoder().encode(JSON.stringify(value)).byteLength > limit) throw new Error(message);
}
export function readOfflineNotebook() {
  return access<{ epoch: number; vault: OfflineNotebookVault | null }>(
    "readonly",
    (store, done, fail) =>
      values(store, (epoch, raw) => {
        try {
          done({ epoch, vault: parse(raw) });
        } catch (e) {
          fail(e);
        }
      }),
  );
}
export function pinOfflineNotebook(input: {
  epoch: number;
  binding: string;
  notebook: OfflineNotebookSnapshot;
}) {
  checkSize(
    input.notebook,
    OFFLINE_NOTEBOOK_BYTE_LIMIT,
    "This notebook is too large for an offline copy.",
  );
  const record = OfflineNotebookVaultSchema.parse({
    version: 1,
    binding: input.binding,
    notebook: input.notebook,
    draft: [],
  });
  return access<OfflineNotebookVault>("readwrite", (store, done, fail) =>
    values(store, (epoch, current) => {
      try {
        if (epoch !== input.epoch)
          throw new Error(
            "Offline storage was cleared. Pin the notebook again if you want a new copy.",
          );
        if (parse(current)?.draft.length)
          throw new Error("Sync or save the existing draft before replacing the pinned notebook.");
        store.put(record, RECORD);
        done(record);
      } catch (e) {
        fail(e);
      }
    }),
  );
}

type Stamp = Pick<OfflineNotebookVault, "binding" | "notebook">;
function editDraft(stamp: Stamp, edit: (pending: OfflineStroke[]) => OfflineStroke[]) {
  return access<OfflineNotebookVault>("readwrite", (store, done, fail) =>
    values(store, (_epoch, raw) => {
      try {
        const current = parse(raw);
        if (
          !current ||
          current.binding !== stamp.binding ||
          current.notebook.layout !== stamp.notebook.layout ||
          current.notebook.materialId !== stamp.notebook.materialId
        )
          throw new Error("The pinned notebook changed. Reopen it to continue.");
        const draft = edit(current.draft);
        if (draft.length > MAX_OFFLINE_PENDING_INK)
          throw new Error("Offline draft limit reached. Sync or save a copy before adding more.");
        checkSize(
          draft,
          DRAFT_LIMIT,
          "This draft is too large. Sync or save a copy before adding more.",
        );
        const next = { ...current, draft };
        store.put(next, RECORD);
        done(next);
      } catch (e) {
        fail(e);
      }
    }),
  );
}
export function appendOfflineStroke(stamp: Stamp, stroke: OfflineStroke) {
  return editDraft(stamp, (pending) => [...pending, OfflineStrokeSchema.parse(stroke)]);
}
export function removeOfflineStroke(stamp: Stamp, id: OfflineStroke["id"]) {
  return editDraft(stamp, (pending) => pending.filter((s) => s.id !== id));
}

export async function clearOfflineNotebook(): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  await access<void>("readwrite", (store, done) =>
    values(store, (epoch) => {
      store.delete(RECORD);
      // No identity or note data survives; the anonymous generation prevents in-flight writes from recreating a forgotten copy.
      store.put(epoch + 1, EPOCH);
      done(undefined);
    }),
  );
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
  await clearOfflineNotebook();
  await removePublicOfflineShell();
}

export async function purgeCompanionOfflineSession(): Promise<void> {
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
      /* IndexedDB purge is still attempted. */
    }
  }
  await forgetOfflineNotebook();
}
