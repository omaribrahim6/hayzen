import { useCallback, useEffect, useState, useRef } from "react";
import { relativeTime } from "~/lib/format";
import { errorMessage, type LiveRpcClient } from "~/rpc/client";
import { useClock } from "./classMode";
import {
  bindWorkspace,
  readSession,
  saveSemester,
  type Scope,
  type Snapshot,
} from "./offline-companion-store";

export function useCompanion(transport: LiveRpcClient, online: boolean) {
  const [data, setData] = useState<Snapshot>();
  const [scope, setScope] = useState<Scope>();
  const [verifiedConnection, setVerifiedConnection] = useState<LiveRpcClient["status"]>();
  const [error, setError] = useState<string>();
  const latest = useRef(0);
  const updateScope = useCallback((next: Scope) => {
    setScope((old) => (old?.binding === next.binding && old.epoch === next.epoch ? old : next));
  }, []);
  const load = useCallback(async () => {
    const request = ++latest.current;
    try {
      const local = await readSession().catch(() => null);
      if (request !== latest.current) return;
      if (!online && local?.snapshot) setData((old) => old ?? local.snapshot);
      if (!online) {
        if (local?.binding) updateScope({ epoch: local.epoch, binding: local.binding });
        return;
      }
      const connection = transport.status;
      const { binding } = await transport.call("notebooks.offlineBinding", {});
      if (request !== latest.current) return;
      const verified = local && (await bindWorkspace(local.epoch, binding));
      if (request !== latest.current) return;
      if (connection !== transport.status) return;
      if (verified) updateScope(verified);
      setVerifiedConnection(verified ? connection : undefined);
      const semester = await transport.call("semester.get");
      if (request !== latest.current) return;
      setData({ semester, cachedAt: new Date().toISOString() });
      setError(undefined);
      if (verified) await saveSemester(verified, semester);
    } catch (err) {
      if (request === latest.current) setError(errorMessage(err));
    }
  }, [transport, online, updateScope]);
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
    canSync: online && transport.status === verifiedConnection,
    error,
    load,
  };
}

export function OfflineBanner({
  cachedAt,
  retry,
}: {
  cachedAt: string | undefined;
  retry: () => void;
}) {
  const now = useClock();
  return (
    <div
      role="status"
      className="flex flex-none items-center justify-between gap-2 border-b border-border bg-muted/60 px-4 py-2 text-xs text-muted-foreground"
    >
      <span>
        {cachedAt
          ? "Computer offline · saved " + relativeTime(cachedAt, now)
          : "Computer is offline. Connect once on the same Wi-Fi to save your schedule and courses here."}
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
