import type { SemesterView } from "@hayzen/contracts";
import {
  access,
  checkPendingWork,
  clearCompanionOfflineCache,
  scoped,
  type Scope,
} from "./offline-notebook-vault";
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

export class PendingWorkspace extends Error {
  constructor(
    readonly scope: Scope,
    readonly target: string,
  ) {
    super("This device has unsynced work in another workspace.");
  }
}

export async function bindSession(epoch: number, binding: string, discard = false): Promise<Scope> {
  if (!/^[a-f0-9]{64}$/.test(binding)) throw new Error("Could not verify the workspace.");
  const { switched, ...scope } = await access<Scope & { switched: boolean }>(
    "readwrite",
    (store, done, fail) => {
      const current = store.get("epoch"),
        saved = store.get("binding");

      saved.onsuccess = () => {
        const now = current.result ?? 0;
        // An overlapping load may have moved this device to the same workspace already.
        if (saved.result === binding) return done({ epoch: now, binding, switched: false });
        if (now !== epoch) return fail(new Error("Session cleared."));
        const switched = saved.result !== undefined;
        const commit = () => {
          if (switched) {
            store.clear();
            store.put(epoch + 1, "epoch");
          }
          store.put(binding, "binding");
          done({ epoch: switched ? epoch + 1 : epoch, binding, switched });
        };
        if (!switched || discard) return commit();
        checkPendingWork(store, (pending) =>
          pending
            ? fail(new PendingWorkspace({ epoch, binding: saved.result }, binding))
            : commit(),
        );
      };
    },
  );
  if (switched) await clearCompanionOfflineCache();
  return scope;
}

export function saveSemester(scope: Scope, view: SemesterView) {
  const {
    revision,
    origin,
    universityId,
    termLabel,
    nextTerm,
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
      ...(nextTerm ? { nextTerm } : {}),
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
