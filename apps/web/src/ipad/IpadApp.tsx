import { Loader2, Share, SquarePlus } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { LiveRpcClient } from "~/rpc/client";
import { cleanUrl, clearToken, getToken, isStandalone, prepareInstall, redeem, shouldOfferInstall, skipInstall } from "./session";
import { PhoneApp, usePhone } from "./Phone";
import { Workspace } from "./Workspace";

type Phase =
  | { readonly kind: "booting" }
  | { readonly kind: "pair"; readonly message?: string }
  | { readonly kind: "install"; readonly token: string }
  | { readonly kind: "ready"; readonly token: string };

async function boot(): Promise<Phase> {
  const params = new URLSearchParams(location.search);
  const code = params.get("code");
  const installTicket = params.get("install");
  let message: string | undefined;

  if (installTicket && !getToken()) {
    try {
      await redeem({ installTicket });
    } catch (err) {
      message = err instanceof Error ? err.message : String(err);
    }
  } else if (code) {
    try {
      await redeem({ code });
    } catch (err) {
      // A stale QR on a tablet that's already paired just opens the app.
      if (!getToken()) message = err instanceof Error ? err.message : String(err);
    }
  }
  const token = getToken();
  if (!token) {
    cleanUrl();
    return { kind: "pair", ...(message ? { message } : {}) };
  }
  if (shouldOfferInstall()) return { kind: "install", token };
  if (!isStandalone()) cleanUrl();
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
      return <Centered><Loader2 className="size-5 animate-spin text-muted-foreground" /></Centered>;
    case "pair":
      return <PairScreen message={phase.message} onPaired={() => void boot().then(setPhase)} />;
    case "install":
      return <InstallScreen token={phase.token} onSkip={() => setPhase({ kind: "ready", token: phase.token })} />;
    case "ready":
      return <Session token={phase.token} onUnpaired={unpaired} />;
  }
}

function Session({ token, onUnpaired }: { readonly token: string; readonly onUnpaired: (message: string) => void }) {
  const transport = useMemo(() => {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    return new LiveRpcClient(async () => ({ wsUrl: `${proto}//${location.host}/rpc`, token }));
  }, [token]);
  useEffect(() => {
    transport.start();
    const off = transport.onStatus((s) => {
      if (s.kind === "unauthorized") {
        clearToken();
        onUnpaired("This iPad isn't paired anymore. Scan a new QR code from Hayzen on your computer.");
      }
    });
    return () => {
      off();
      transport.stop();
    };
  }, [transport, onUnpaired]);
  const phone = usePhone();
  return phone ? <PhoneApp transport={transport} /> : <Workspace transport={transport} />;
}

function Centered({ children }: { readonly children: ReactNode }) {
  return <div className="hz-safe-top flex h-full items-center justify-center p-8 text-foreground">{children}</div>;
}

function PairScreen({ message, onPaired }: { readonly message?: string | undefined; readonly onPaired: () => void }) {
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
      <div className="w-full max-w-sm">
        <h1 className="text-xl font-semibold tracking-tight">Connect to Hayzen</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          On your computer, open Hayzen → Settings → iPad & Tablets and tap <span className="text-foreground">Show QR code</span>. Point the iPad's Camera at it.
        </p>
        {isStandalone() && (
          <form
            className="mt-6 space-y-2"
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
              className="h-10 w-full rounded-lg border border-input bg-background px-3 font-mono text-sm tracking-widest outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <button
              type="submit"
              disabled={busy || !code.trim()}
              className="inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-primary text-sm font-medium text-primary-foreground disabled:opacity-60"
            >
              {busy && <Loader2 className="size-4 animate-spin" />} Connect
            </button>
          </form>
        )}
        {error && <p className="mt-4 text-sm text-destructive-foreground">{error}</p>}
      </div>
    </Centered>
  );
}

function InstallScreen({ token, onSkip }: { readonly token: string; readonly onSkip: () => void }) {
  const [state, setState] = useState<"preparing" | "ready" | "failed">("preparing");
  useEffect(() => {
    void prepareInstall(token).then((ok) => setState(ok ? "ready" : "failed"));
  }, [token]);
  return (
    <Centered>
      <div className="w-full max-w-sm">
        <p className="text-sm font-medium text-success-foreground">Paired with your computer</p>
        <h1 className="mt-1 text-xl font-semibold tracking-tight">Add Hayzen to your Home Screen</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">It opens full screen, without Safari's address bar, and stays paired.</p>
        <ol className="mt-6 space-y-3 text-sm">
          <li className="flex items-center gap-3">
            <Step n={1} /> Tap <Share className="size-4" aria-label="Share" /> in Safari's toolbar
          </li>
          <li className="flex items-center gap-3">
            <Step n={2} /> Choose <SquarePlus className="size-4" aria-hidden /> <span className="font-medium">Add to Home Screen</span>
          </li>
          <li className="flex items-center gap-3">
            <Step n={3} /> Open Hayzen from your Home Screen
          </li>
        </ol>
        {state === "preparing" && (
          <p className="mt-6 flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" /> Getting the install link ready…
          </p>
        )}
        {state === "failed" && <p className="mt-6 text-xs text-destructive-foreground">Couldn't prepare the install link. Reload this page to try again.</p>}
        <button
          type="button"
          onClick={() => {
            skipInstall();
            onSkip();
          }}
          className="mt-8 cursor-pointer text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          Keep using it in Safari
        </button>
      </div>
    </Centered>
  );
}

function Step({ n }: { readonly n: number }) {
  return <span className="grid size-6 flex-none place-items-center rounded-full bg-muted text-xs font-semibold tabular-nums">{n}</span>;
}
