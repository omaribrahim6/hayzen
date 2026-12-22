import type { SemesterView } from "@hayzen/contracts";
import { access, clearCompanionOfflineCache, scoped, type Scope } from "./offline-notebook-vault";
export { scoped, type Scope };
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
        snapshot = store.get("semester");
      snapshot.onsuccess = () =>
        done({
          epoch: epoch.result ?? 0,
          binding: binding.result,
          snapshot: binding.result ? snapshot.result : undefined,
        });
    },
  );
}

class WorkspaceChanged extends Error {}

export async function bindSession(epoch: number, binding: string): Promise<Scope> {
  if (!/^[a-f0-9]{64}$/.test(binding)) throw new Error("Could not verify the workspace.");
  const match = await access<boolean>("readwrite", (store, done, fail) => {
    const current = store.get("epoch"),
      saved = store.get("binding");

    saved.onsuccess = () => {
      if ((current.result ?? 0) !== epoch) return fail(new Error("Session cleared."));
      const previous = saved.result;
      if (previous && previous !== binding) return done(false);
      store.put(binding, "binding");
      done(true);
    };
  });
  if (!match) {
    await clearCompanionOfflineCache();
    throw new WorkspaceChanged("Workspace changed.");
  }
  return { epoch, binding };
}

/** Binds to the desktop's workspace, starting over with an empty cache when it switched. */
export async function bindWorkspace(epoch: number, binding: string): Promise<Scope> {
  try {
    return await bindSession(epoch, binding);
  } catch (err) {
    if (!(err instanceof WorkspaceChanged)) throw err;
    // Clearing moved the epoch on by one. Any other epoch means the device was forgotten meanwhile.
    return await bindSession(epoch + 1, binding);
  }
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
