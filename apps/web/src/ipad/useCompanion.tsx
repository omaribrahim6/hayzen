import { useCallback, useEffect, useState, useRef } from "react";
import { relativeTime } from "~/lib/format";
import { errorMessage, type LiveRpcClient } from "~/rpc/client";
import { useClock } from "./classMode";
import {
  bindSession,
  PendingWorkspace,
  readSession,
  saveSemester,
  type Scope,
  type Snapshot,
} from "./offline-companion-store";

export type Companion = ReturnType<typeof useCompanion>;
export function useCompanion(transport: LiveRpcClient) {
  const [status, setStatus] = useState(transport.status);
  useEffect(() => {
    const off = transport.onStatus(setStatus);
    setStatus(transport.status);
    return off;
  }, [transport]);
  const [blocked, setBlocked] = useState<PendingWorkspace>();
  const [data, setData] = useState<Snapshot>();
  const [scope, setScope] = useState<Scope>();
  const [verifiedConnection, setVerifiedConnection] = useState<LiveRpcClient["status"]>();
  const [error, setError] = useState<string>();
  const latest = useRef(0);
  const updateScope = useCallback((next: Scope) => {
    setScope((old) => (old?.binding === next.binding && old.epoch === next.epoch ? old : next));
  }, []);
  const load = useCallback(
    async (discard?: PendingWorkspace) => {
      const online = status.kind === "open";
      const request = ++latest.current;
      let bound = false;
      try {
        const local = await readSession();
        if (request !== latest.current) return;
        if (!online && local.snapshot) setData((old) => old ?? local.snapshot);
        if (!online) {
          if (local.binding) updateScope({ epoch: local.epoch, binding: local.binding });
          return;
        }
        const connection = status;
        if (transport.status !== connection) return;
        const { binding } = await transport.call("notebooks.offlineBinding", {});
        if (request !== latest.current || connection !== transport.status) return;
        if (local.binding !== binding) {
          setVerifiedConnection(undefined);
          setData(undefined);
        }
        const verified = await bindSession(
          local.epoch,
          binding,
          discard?.target === binding && discard.scope.epoch === local.epoch,
        );
        if (request !== latest.current) return;
        if (connection !== transport.status) return;
        setBlocked(undefined);
        updateScope(verified);
        bound = true;
        setVerifiedConnection(connection);
        const semester = await transport.call("semester.get");
        if (request !== latest.current) return;
        setData({ semester, cachedAt: new Date().toISOString() });
        setError(undefined);
        await saveSemester(verified, semester);
      } catch (err) {
        if (request !== latest.current) return;
        if (!bound) setVerifiedConnection(undefined);
        if (err instanceof PendingWorkspace) setBlocked(err);
        setError(errorMessage(err));
      }
    },
    [transport, status, updateScope],
  );
  useEffect(() => {
    void load();
    const off = transport.subscribe("semester.subscribe", {}, () => void load());
    return () => {
      latest.current++;
      off();
    };
  }, [load, transport]);
  return {
    semester: data?.semester,
    cachedAt: data?.cachedAt,
    scope,
    blocked,
    status,
    canSync: status.kind === "open" && status === verifiedConnection && transport.status === status,
    error,
    load,
  };
}

export function OfflineBanner({
  cachedAt,
  retry,
  message,
}: {
  cachedAt: string | undefined;
  retry: () => void;
  message?: string | undefined;
}) {
  const now = useClock();
  return (
    <div
      role="status"
      className="flex flex-none items-center justify-between gap-2 border-b border-border bg-muted/60 px-4 py-2 text-xs text-muted-foreground"
    >
      <span>
        {message ??
          (cachedAt
            ? "Computer offline · saved " + relativeTime(cachedAt, now)
            : "Computer is offline. Connect once on the same Wi-Fi to save your schedule and courses here.")}
      </span>
      <button
        type="button"
        className="rounded-md border border-border bg-background px-2 py-1 text-foreground"
        onClick={retry}
      >
        Retry
      </button>
    </div>
  );
}

export function WifiNotice() {
  if (typeof window === "undefined" || window.location.protocol !== "http:") return null;
  return (
    <p role="status" className="flex-none border-b border-border bg-muted px-4 py-2 text-xs">
      Others on this network can read your data. Sync drafts here before switching, then pair again
      over HTTPS from Settings on your computer.
    </p>
  );
}
