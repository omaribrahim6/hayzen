import "fake-indexeddb/auto";
import type { Flashcard, FlashcardId } from "@hayzen/contracts";
import { HayzenRpcError } from "@hayzen/contracts/protocol";
import { isFlashcardDue, scheduleFlashcardReview } from "@hayzen/core";
import { it, expect, vi } from "vitest";
import { bindSession, readSession } from "./offline-companion-store";
import { purgeCompanionOfflineSession } from "./offline-notebook-vault";
import { rateCard, readDeck, syncDeck } from "./offline-reviews";

it("persists FSRS updates and replays FIFO across an interruption and a deleted card", async () => {
  const scope = await bindSession((await readSession()).epoch, "a".repeat(64));
  const reviewedAt = "2026-10-02T12:00:00.000Z";
  const cards: Flashcard[] = ["one", "two", "three"].map((id) => ({
    id: id as FlashcardId,
    front: id,
    back: id,
    tags: [],
    state: "new",
    dueAt: reviewedAt,
    createdAt: reviewedAt,
    stability: 0,
    difficulty: 5,
    reps: 0,
    lapses: 0,
  }));
  await readDeck(scope, () => ({ cards, queue: [] }));
  for (const { id } of cards) await rateCard(scope, { id, rating: 3, reviewedAt });
  const saved = await readDeck(scope);
  expect(saved.cards[0]).toMatchObject(scheduleFlashcardReview(cards[0]!, 3, new Date(reviewedAt)));
  expect(isFlashcardDue(saved.cards[0]!, new Date(reviewedAt))).toBe(false);
  const call = vi
    .fn()
    .mockResolvedValueOnce(saved.cards[0])
    .mockRejectedValueOnce(new HayzenRpcError("Unavailable", "Disconnected"))
    .mockRejectedValueOnce(new HayzenRpcError("NotFound", "Deleted"))
    .mockResolvedValueOnce(saved.cards[2])
    .mockResolvedValueOnce([saved.cards[0], saved.cards[2]]);
  const transport = { call, status: { kind: "open" as const, serverVersion: "test" } };
  await expect(syncDeck(scope, transport)).rejects.toThrow("Disconnected");
  expect((await readDeck(scope)).queue.map((r) => r.id)).toEqual(["two", "three"]);
  expect((await syncDeck(scope, transport)).queue).toEqual([]);
  expect(call.mock.calls.map((c) => c[1].id)).toEqual(["one", "two", "two", "three", undefined]);
  await rateCard(scope, { id: cards[0]!.id, rating: 1, reviewedAt });
  await purgeCompanionOfflineSession();
  await expect(readDeck(scope)).rejects.toThrow("cleared");
  const fresh = await bindSession((await readSession()).epoch, scope.binding);
  expect(await readDeck(fresh)).toEqual({ cards: [], queue: [] });
});

it("records a rejected review without blocking the next card or losing the notice on refresh", async () => {
  const scope = await bindSession((await readSession()).epoch, "a".repeat(64));
  const queue = ["hidden", "next"].map((id) => ({
    id: id as FlashcardId,
    rating: 3 as const,
    reviewedAt: "2026-10-02T12:00:00.000Z",
  }));
  await readDeck(scope, () => ({ cards: [], queue }));
  const call = vi
    .fn()
    .mockRejectedValueOnce(new HayzenRpcError("Conflict", "Page hidden"))
    .mockResolvedValueOnce({})
    .mockResolvedValue([]);
  const transport = { call, status: { kind: "open" as const, serverVersion: "test" } };
  const result = await syncDeck(scope, transport);
  expect(call.mock.calls.map((c) => c[1].id)).toEqual(["hidden", "next", undefined]);
  expect(result.queue).toEqual([]);
  expect(await syncDeck(scope, transport)).toMatchObject({ conflicts: 1, queue: [] });
});

it("keeps reviews queued if the desktop changes workspace during replay", async () => {
  const scope = await bindSession((await readSession()).epoch, "a".repeat(64));
  const queue = [
    { id: "card" as FlashcardId, rating: 3 as const, reviewedAt: new Date().toISOString() },
  ];
  await readDeck(scope, () => ({ cards: [], queue }));
  const call = vi
    .fn()
    .mockRejectedValueOnce(
      new HayzenRpcError("Conflict", "Workspace changed.", "workspace-changed"),
    )
    .mockResolvedValue([]);
  await expect(
    syncDeck(scope, { call, status: { kind: "open", serverVersion: "test" } }),
  ).rejects.toThrow("Workspace changed");
  expect((await readDeck(scope)).queue).toEqual(queue);
});
