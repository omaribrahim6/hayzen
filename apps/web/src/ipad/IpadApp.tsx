import { clearPdfDocumentCache } from "../pdf/pdfjs";
import {
  hasUnsyncedOfflineWork,
  installPublicOfflineShell,
  purgeCompanionOfflineSession,
  relayWorkspaceClear,
  recoveryCopy,
} from "./offline-notebook-vault";
import { Loader2, Share, SquarePlus } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { HayzenMark } from "~/components/HayzenMark";
import { cx } from "~/lib/format";
import { LiveRpcClient } from "~/rpc/client";
import {
  cleanUrl,
  clearToken,
  forgetInstallLink,
  getToken,
  prepareInstall,
  probeSession,
  redeem,
  shouldOfferInstall,
  skipInstall,
  unpair,
  type InstallResult,
} from "./session";
import { PhoneApp, usePhone } from "./Phone";
import { useCompanion } from "./useCompanion";
import { saveLocalNotebookFile } from "~/components/NotebookPageControls";
import { Workspace } from "./Workspace";
import { Mascot } from "~/components/Mascot";

type Phase =
  | { readonly kind: "booting" }
  | { readonly kind: "pair"; readonly message?: string }
  | { readonly kind: "confirm-replace"; readonly code: string }
  | { readonly kind: "install"; readonly token: string }
  | { readonly kind: "ready"; readonly token: string };

export async function boot(): Promise<Phase> {
  const params = new URLSearchParams(location.search);
  const code = params.get("code");

  const installTicket =
    params.get("install") ?? new URLSearchParams(location.hash.slice(1)).get("install");
  let message: string | undefined;

  if (installTicket && !getToken()) {
    try {
      await redeem({ installTicket });
    } catch (err) {
      message = err instanceof Error ? err.message : String(err);
    }
  } else if (code) {
    const existing = getToken();
    if (existing) {
      const status = await probeSession(existing);
      if (status === "unauthorized") {
        if (await hasUnsyncedOfflineWork()) {
          cleanUrl();
          return { kind: "confirm-replace", code };
        }
        try {
          await redeem({ code });
        } catch (err) {
          if (!getToken()) message = err instanceof Error ? err.message : String(err);
        }
      }
    } else {
      try {
        await redeem({ code });
      } catch (err) {
        if (!getToken()) message = err instanceof Error ? err.message : String(err);
      }
    }
  }
  const token = getToken();
  if (!token) {
    cleanUrl();
    return { kind: "pair", ...(message ? { message } : {}) };
  }
  if (shouldOfferInstall()) return { kind: "install", token };
  cleanUrl();
  return { kind: "ready", token };
}

export function IpadApp() {
  const [phase, setPhase] = useState<Phase>({ kind: "booting" });
  const unpaired = useCallback((message: string) => setPhase({ kind: "pair", message }), []);
  useEffect(() => {
    void boot().then(setPhase);
  }, []);

  switch (phase.kind) {
    case "booting":
      return (
        <Centered>
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        </Centered>
      );
    case "pair":
      return <PairScreen message={phase.message} onPaired={() => void boot().then(setPhase)} />;
    case "confirm-replace":
      return <ConfirmReplaceScreen code={phase.code} onPaired={() => void boot().then(setPhase)} />;
    case "install":
      return (
        <InstallScreen
          token={phase.token}
          onUnpaired={unpaired}
          onSkip={() => setPhase({ kind: "ready", token: phase.token })}
        />
      );
    case "ready":
      return <Session token={phase.token} onUnpaired={unpaired} />;
  }
}

const STORAGE_WARNING = "Clear Hayzen’s site storage to remove any remaining local data.";

export async function endSession(
  transport: Pick<LiveRpcClient, "stop">,
  token: string,
  forget: boolean,
) {
  transport.stop();
  clearToken();
  const revoked = forget ? unpair(token) : Promise.resolve(true);
  const local = await purgeCompanionOfflineSession().then(
    () => "Local data cleared.",
    () => STORAGE_WARNING,
  );
  return (
    ((await revoked)
      ? "This device is no longer paired. "
      : "Couldn’t confirm unpairing. Remove this device in Settings on your computer. ") + local
  );
}

function Session({
  token,
  onUnpaired,
}: {
  readonly token: string;
  readonly onUnpaired: (message: string) => void;
}) {
  const [clearing, setClearing] = useState(false);
  const transport = useMemo(() => {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    return new LiveRpcClient(async () => ({ wsUrl: `${proto}//${location.host}/rpc`, token }));
  }, [token]);
  useEffect(() => {
    void installPublicOfflineShell();
    transport.start();
    let probe: AbortController | undefined;
    const revoked = () => {
      if (getToken() !== token) return;
      setClearing(true);
      void endSession(transport, token, false).then(onUnpaired);
    };
    const off = transport.onStatus((s) => {
      probe?.abort();
      if (s.kind === "unauthorized") revoked();
      // A rejected WebSocket upgrade hides the HTTP status from the browser.
      if (s.kind === "reconnecting") {
        probe = new AbortController();
        void fetch("/pair/session", {
          headers: { authorization: "Bearer " + token },
          cache: "no-store",
          redirect: "error",
          signal: probe.signal,
        })
          .then((res) => {
            if (res.status === 401) revoked();
          })
          .catch(() => undefined);
      }
    });
    const changed = (e: StorageEvent) => {
      if (e.key === "hayzen.ipad.deviceToken" && getToken() !== token) {
        transport.stop();
        void clearPdfDocumentCache();
        onUnpaired("Pairing changed in another tab. Reopen Hayzen to continue.");
      }
    };
    window.addEventListener("storage", changed);
    window.addEventListener("storage", relayWorkspaceClear);
    return () => {
      window.removeEventListener("storage", changed);
      window.removeEventListener("storage", relayWorkspaceClear);
      probe?.abort();
      off();
      transport.stop();
    };
  }, [transport, token, onUnpaired]);
  const phone = usePhone();
  const companion = useCompanion(transport);
  const [exportError, setExportError] = useState(false);
  const forgetDevice = useCallback(async () => {
    setClearing(true);
    onUnpaired(await endSession(transport, token, true));
  }, [transport, token, onUnpaired]);
  if (clearing) return <Centered>Clearing local data…</Centered>;
  const { blocked, load, status } = companion;
  if (blocked)
    return (
      <Centered>
        <div className="max-w-md space-y-4">
          <Title>Sync paused</Title>
          <p>
            This device has unsynced work in another workspace. Switch back on your computer, then
            check again. You can also save a recovery file with your notebook drafts, reviews and
            ink.
          </p>
          <button
            type="button"
            className="block font-semibold"
            onClick={() => (status.kind === "open" ? void load() : transport.retryNow())}
          >
            Check again
          </button>
          <button
            type="button"
            className="block font-semibold"
            onClick={() =>
              void recoveryCopy(blocked.scope)
                .then((blob) => saveLocalNotebookFile(blob, "hayzen-recovery.json"))
                .catch(() => setExportError(true))
            }
          >
            Save recovery copy
          </button>
          {exportError && (
            <p role="alert">Could not save a copy. Keep this device paired and try again.</p>
          )}
          <button
            type="button"
            disabled={status.kind !== "open"}
            className="block text-destructive-foreground disabled:opacity-50"
            onClick={() => {
              if (
                window.confirm(
                  "Permanently delete unsynced work on this device and switch workspaces?",
                )
              )
                void load(blocked);
            }}
          >
            Discard local work and switch
          </button>
        </div>
      </Centered>
    );
  const props = { transport, companion, onForgetDevice: forgetDevice };
  return phone ? (
    <PhoneApp key={companion.scope?.binding} {...props} />
  ) : (
    <Workspace key={companion.scope?.binding} {...props} />
  );
}

function Centered({ children }: { readonly children: ReactNode }) {
  return (
    <div className="hz-safe-top flex h-full items-center justify-center p-8 text-foreground">
      {children}
    </div>
  );
}

function Title({
  eyebrow,
  mark,
  children,
}: {
  readonly eyebrow?: ReactNode;
  readonly mark?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <>
      {mark ?? <HayzenMark className="h-8 w-[38px] text-foreground" />}
      {eyebrow}
      <h1
        className={cx(
          "font-display text-[1.9rem] leading-tight font-bold",
          eyebrow ? "mt-1.5" : "mt-5",
        )}
      >
        {children}
      </h1>
    </>
  );
}

function ConfirmReplaceScreen({
  code,
  onPaired,
}: {
  readonly code: string;
  readonly onPaired: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [kept, setKept] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const replace = async () => {
    setBusy(true);
    setError(null);
    try {
      await redeem({ code });
      onPaired();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Centered>
      <div className="w-full max-w-[470px]">
        <Title mark={<Mascot pose="reauth" className="-mb-2 -ml-3 size-24" />}>
          {kept ? "Offline work kept" : "Replace this pairing?"}
        </Title>
        {kept ? (
          <p className="mt-4 text-[0.9rem] leading-relaxed text-foreground/85">
            Your local data was not cleared right now. Reopen Hayzen on your original computer to
            sync it; if this device was revoked on that computer, reconnecting to it will still
            clear offline data.
          </p>
        ) : (
          <>
            <p className="mt-4 text-[0.9rem] leading-relaxed text-foreground/85">
              This device is no longer paired with this computer, and it still has unsynced
              handwriting, notebook drafts, or flashcard reviews. Pairing with the new QR code will
              delete them.
            </p>
            <div className="mt-6 flex flex-col gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => void replace()}
                className="inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-[10px] border-[1.5px] border-destructive bg-destructive text-sm font-semibold text-destructive-foreground disabled:opacity-60"
              >
                {busy && <Loader2 className="size-4 animate-spin" />} Replace and clear offline data
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setKept(true)}
                className="inline-flex h-11 w-full cursor-pointer items-center justify-center rounded-[10px] border-[1.5px] border-border bg-background text-sm font-semibold text-foreground disabled:opacity-60"
              >
                Keep local data
              </button>
            </div>
            {error && <p className="mt-4 text-sm text-destructive-foreground">{error}</p>}
          </>
        )}
      </div>
    </Centered>
  );
}

function PairScreen({
  message,
  onPaired,
}: {
  readonly message?: string | undefined;
  readonly onPaired: () => void;
}) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(message ?? null);
  const submit = async () => {
    if (!code.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await redeem({ code });
      onPaired();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Centered>
      <div className="w-full max-w-[470px]">
        <Title
          mark={message ? <Mascot pose="reauth" className="-mb-2 -ml-3 size-24" /> : undefined}
        >
          {message ? "Pair this device again" : "Connect to your computer"}
        </Title>
        <ol className="mt-6 space-y-3.5 text-[0.9rem] text-foreground/85">
          <li className="flex items-center gap-3">
            <Step n={1} />
            <span>
              On your computer, open Hayzen, then{" "}
              <span className="font-bold text-foreground">Settings → iPad &amp; Mobile</span>
            </span>
          </li>
          <li className="flex items-center gap-3">
            <Step n={2} />
            <span>
              Click <span className="font-bold text-foreground">Show QR code</span>
            </span>
          </li>
          <li className="flex items-center gap-3">
            <Step n={3} /> Point your camera at it
          </li>
        </ol>
        <form
          className="mt-8 space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <label className="block text-xs font-medium text-muted-foreground" htmlFor="pair-code">
            Or type the pairing code shown under the QR code
          </label>
          <input
            id="pair-code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={7}
            placeholder="123 456"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            className="h-11 w-full rounded-[10px] border-[1.5px] border-input bg-background px-3 font-mono text-base tracking-widest outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <button
            type="submit"
            disabled={busy || !code.trim()}
            className="inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-[10px] border-[1.5px] border-(--button-edge) bg-(--button) text-sm font-semibold text-(--button-foreground) disabled:opacity-60"
          >
            {busy && <Loader2 className="size-4 animate-spin" />} Connect
          </button>
        </form>
        {error && <p className="mt-4 text-sm text-destructive-foreground">{error}</p>}
      </div>
    </Centered>
  );
}

function InstallScreen({
  token,
  onSkip,
  onUnpaired,
}: {
  readonly token: string;
  readonly onSkip: () => void;
  readonly onUnpaired: (message: string) => void;
}) {
  const [state, setState] = useState<InstallResult | "preparing">("preparing");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const ac = new AbortController();
    void prepareInstall(token, ac.signal).then(async (result) => {
      if (ac.signal.aborted) return;
      if (result === "unauthorized") {
        setState(result);
        const message = await purgeCompanionOfflineSession().then(
          () => "Scan a new QR code to pair Safari again.",
          () => STORAGE_WARNING,
        );
        if (!ac.signal.aborted)
          onUnpaired("Safari’s pairing expired or moved to your Home Screen. " + message);
      } else setState(result);
    });
    return () => ac.abort();
  }, [token, attempt, onUnpaired]);
  if (state === "unauthorized") return <Centered>Clearing local data…</Centered>;
  return (
    <Centered>
      <div className="w-full max-w-[470px]">
        <Title
          eyebrow={
            <p className="mt-5 text-sm font-semibold text-success-foreground">
              Paired with your computer
            </p>
          }
        >
          Add Hayzen to your Home Screen
        </Title>
        <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground">
          It opens full screen, without Safari's address bar, and stays paired.
        </p>
        {state === "refreshed" && (
          <p role="status" className="mt-4 text-sm">
            The previous link expired or is no longer available. Add Hayzen again using this fresh
            link.
          </p>
        )}
        {(state === "ready" || state === "refreshed") && (
          <ol className="mt-6 space-y-3.5 text-[0.9rem] text-foreground/85">
            <li className="flex items-center gap-3">
              <Step n={1} />
              <span>
                Tap <Share className="mx-0.5 inline size-4 align-[-3px]" aria-label="Share" /> in
                Safari's toolbar
              </span>
            </li>
            <li className="flex items-center gap-3">
              <Step n={2} />
              <span>
                Choose <SquarePlus className="mx-0.5 inline size-4 align-[-3px]" aria-hidden />{" "}
                <span className="font-bold text-foreground">Add to Home Screen</span>
              </span>
            </li>
            <li className="flex items-center gap-3">
              <Step n={3} /> Open Hayzen from your Home Screen
            </li>
          </ol>
        )}
        {state === "preparing" && (
          <p className="mt-6 flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" /> Getting the install link ready…
          </p>
        )}
        {(state === "failed" || state === "unreachable") && (
          <div role="alert" className="mt-6 text-sm">
            <p>
              {state === "unreachable"
                ? "Couldn’t reach your computer. Open Hayzen there and check your connection."
                : "Couldn’t prepare an install link."}
            </p>
            <button
              type="button"
              className="mt-2 font-semibold"
              onClick={() => {
                setState("preparing");
                retry((n) => n + 1);
              }}
            >
              Try again
            </button>
          </div>
        )}
        <button
          type="button"
          onClick={() => {
            forgetInstallLink();
            skipInstall();
            onSkip();
          }}
          className="mt-9 cursor-pointer text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          Keep using it in Safari
        </button>
      </div>
    </Centered>
  );
}

function Step({ n }: { readonly n: number }) {
  return (
    <span className="grid size-[26px] flex-none place-items-center rounded-lg border-[1.5px] border-input bg-(--surface-raised) text-xs font-bold tabular-nums">
      {n}
    </span>
  );
}
