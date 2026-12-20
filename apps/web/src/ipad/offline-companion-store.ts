import type { SemesterView } from "@hayzen/contracts";
import { access, purgeCompanionOfflineSession } from "./offline-notebook-vault";

export interface Scope {
  epoch: number;
  binding: string;
}
export interface Snapshot {
  semester: SemesterView;
  cachedAt: string;
}

export function readSession() {
  return access<{ epoch: number; binding?: string; snapshot?: Snapshot }>(
    "readonly",
    (store, done) => {
      const epoch = store.get("epoch"),
        binding = store.get("binding"),
        legacy = store.get("pinned-notebook"),
        snapshot = store.get("semester");
      snapshot.onsuccess = () =>
        done({
          epoch: epoch.result ?? 0,
          binding: binding.result ?? legacy.result?.binding,
          snapshot: binding.result ? snapshot.result : undefined,
        });
    },
  );
}

export async function bindSession(epoch: number, binding: string): Promise<Scope> {
  if (!/^[a-f0-9]{64}$/.test(binding)) throw new Error("Could not verify the workspace.");
  const match = await access<boolean>("readwrite", (store, done, fail) => {
    const current = store.get("epoch"),
      saved = store.get("binding"),
      legacy = store.get("pinned-notebook");
    legacy.onsuccess = () => {
      if ((current.result ?? 0) !== epoch) return fail(new Error("Session cleared."));
      const previous = saved.result ?? legacy.result?.binding;
      if (previous && previous !== binding) return done(false);
      store.put(binding, "binding");
      done(true);
    };
  });
  if (!match) {
    await purgeCompanionOfflineSession();
    throw new Error("Workspace changed. Pair again.");
  }
  return { epoch, binding };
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

export function saveSemester(scope: Scope, view: SemesterView) {
  const {
    revision,
    origin,
    universityId,
    termLabel,
    courses,
    assessments,
    meetings,
    exams,
    tasks,
    changes,
  } = view;
  const snapshot: Snapshot = {
    cachedAt: new Date().toISOString(),
    semester: {
      revision,
      origin,
      universityId,
      termLabel,
      courses,
      assessments,
      meetings,
      exams,
      tasks,
      changes,
      transcript: [],
      holds: [],
      announcements: [],
      sources: [],
      connections: [],
    },
  };
  return scoped<Snapshot>(scope, "readwrite", (store, done) => {
    store.put(snapshot, "semester");
    done(snapshot);
  });
}
