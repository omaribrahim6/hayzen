import type { Flashcard, FsrsRating } from "@hayzen/contracts";
import { HayzenRpcError } from "@hayzen/contracts/protocol";
import { scheduleFlashcardReview } from "@hayzen/core";
import type { RpcTransport } from "~/rpc/client";
import { scoped, type Scope } from "./offline-companion-store";

type Review = { id: Flashcard["id"]; rating: FsrsRating; reviewedAt: string };
export type Deck = { cards: Flashcard[]; queue: Review[]; conflicts?: number };

export function readDeck(scope: Scope, edit?: (deck: Deck) => Deck) {
  return scoped<Deck>(scope, edit ? "readwrite" : "readonly", (store, done, fail) => {
    const request = store.get("deck");
    request.onsuccess = () => {
      try {
        const deck: Deck = request.result ?? { cards: [], queue: [] };
        const next = edit ? edit(deck) : deck;
        if (edit) store.put(next, "deck");
        done(next);
      } catch (e) {
        fail(e);
      }
    };
  });
}

export function rateCard(scope: Scope, review: Review) {
  return readDeck(scope, (deck) => {
    const card = deck.cards.find((c) => c.id === review.id);
    if (!card) throw new Error("This card was removed.");
    const next = {
      ...card,
      ...scheduleFlashcardReview(card, review.rating, new Date(review.reviewedAt)),
    };
    return {
      ...deck,
      cards: deck.cards.map((c) => (c.id === card.id ? next : c)),
      queue: [...deck.queue, review],
    };
  });
}

export async function syncDeck(scope: Scope, transport: Pick<RpcTransport, "call" | "status">) {
  let deck = await readDeck(scope);
  while (transport.status.kind === "open") {
    const review = deck.queue[0];
    if (!review) {
      const cards = await transport.call("flashcards.list", {});
      return readDeck(scope, (d) => (d.queue.length ? d : { ...d, cards }));
    }
    const { id, rating, reviewedAt } = review;
    let conflict = false;
    try {
      await transport.call("flashcards.review", {
        id,
        rating,
        offline: { binding: scope.binding, reviewedAt },
      });
    } catch (e) {
      if (
        !(e instanceof HayzenRpcError) ||
        e.details === "workspace-changed" ||
        (e.code !== "NotFound" && e.code !== "Conflict")
      )
        throw e;
      conflict = e.code === "Conflict";
    }
    deck = await readDeck(scope, (d) => {
      const first = d.queue[0];
      return first?.id === id && first.reviewedAt === reviewedAt
        ? {
            ...d,
            queue: d.queue.slice(1),
            ...(conflict ? { conflicts: (d.conflicts ?? 0) + 1 } : {}),
          }
        : d;
    });
  }
  return deck;
}
