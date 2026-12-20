import type { Flashcard, FsrsRating } from "@hayzen/contracts";
import { isFlashcardDue } from "@hayzen/core";
import { useEffect, useState, useCallback, useRef } from "react";
import { errorMessage, type LiveRpcClient } from "~/rpc/client";
import { useClock } from "./classMode";
import type { Scope } from "./offline-companion-store";
import { rateCard, readDeck, syncDeck, type Deck } from "./offline-reviews";

export function useDeck(transport: LiveRpcClient, scope: Scope | undefined, online: boolean) {
  const [deck, setDeck] = useState<Deck>();
  const [error, setError] = useState("");
  const work = useRef(Promise.resolve());
  const sync = useCallback(() => {
    if (!scope) return;
    work.current = work.current
      .then(async () => {
        const local = await readDeck(scope);
        setDeck(local);
        if (online && transport.status.kind === "open") setDeck(await syncDeck(scope, transport));
        setError("");
      })
      .catch((e) => setError(errorMessage(e)));
  }, [online, scope, transport]);
  useEffect(() => {
    sync();
    if (online) return transport.subscribe("semester.subscribe", {}, sync);
  }, [sync, online, transport]);
  useEffect(() => {
    if (!online || !error) return;
    const timer = setInterval(sync, 15000);
    return () => clearInterval(timer);
  }, [online, error, sync]);
  async function rate(card: Flashcard, rating: FsrsRating) {
    if (!scope) return;
    try {
      setDeck(await rateCard(scope, { id: card.id, rating, reviewedAt: new Date().toISOString() }));
      setError("");
      if (online) sync();
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  async function dismissConflicts() {
    if (!scope) return;
    try {
      setDeck(
        await readDeck(scope, (d) => ({
          ...d,
          conflicts: Math.max(0, (d.conflicts ?? 0) - (deck?.conflicts ?? 0)),
        })),
      );
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  return { deck, error, rate, sync, dismissConflicts };
}

export function CompanionFlashcards({
  review,
  onClose,
}: {
  review: ReturnType<typeof useDeck>;
  onClose?: () => void;
}) {
  const { deck, error, rate, sync } = review;
  const now = useClock();
  const due = deck?.cards.filter((c) => !c.pageHidden && isFlashcardDue(c, now)) ?? [];
  const card = due[0];
  const [shown, setShown] = useState<Flashcard>();
  const [busy, setBusy] = useState(false);
  return (
    <section className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-5 overflow-y-auto px-5 py-6">
      <header className="flex items-center justify-between">
        <h2 className="text-xl font-semibold">Flashcards</h2>
        {onClose && (
          <button className="p-2" onClick={onClose}>
            Done
          </button>
        )}
      </header>
      {!!deck?.queue.length && (
        <p className="text-xs text-muted-foreground">{deck.queue.length} waiting to sync</p>
      )}
      {!!deck?.conflicts && (
        <p role="status" className="text-sm text-muted-foreground">
          {deck.conflicts} {deck.conflicts === 1 ? "review" : "reviews"} couldn’t sync. Check your
          clock and review those cards again when available.{" "}
          <button className="underline" onClick={() => void review.dismissConflicts()}>
            Dismiss
          </button>
        </p>
      )}
      {error && (
        <p role="status">
          {error}{" "}
          <button onClick={sync} className="underline">
            Retry
          </button>
        </p>
      )}
      {card ? (
        <>
          <p className="text-sm text-muted-foreground">{due.length} due</p>
          <p className="whitespace-pre-wrap text-xl wrap-anywhere">{card.front}</p>
          {shown?.id === card.id ? (
            <>
              <p className="border-t border-border pt-5 whitespace-pre-wrap wrap-anywhere">
                {card.back}
              </p>
              <div className="mt-auto grid grid-cols-4 gap-2">
                {([1, 2, 3, 4] as const).map((r) => (
                  <button
                    key={r}
                    disabled={busy}
                    className="rounded-lg border border-border py-4 text-sm font-medium"
                    onClick={() => {
                      setBusy(true);
                      void rate(card, r).finally(() => {
                        setShown(undefined);
                        setBusy(false);
                      });
                    }}
                  >
                    {["Again", "Hard", "Good", "Easy"][r - 1]}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <button
              className="mt-auto rounded-lg bg-foreground py-4 text-background"
              onClick={() => setShown(card)}
            >
              Show answer
            </button>
          )}
        </>
      ) : (
        <p>
          {deck?.cards.length
            ? "All caught up."
            : deck
              ? "No flashcards saved yet."
              : "Connect to your computer to load your flashcards."}
        </p>
      )}
    </section>
  );
}
