import type { ChatMessage } from "@hayzen/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CompletedMessages, EmptyStateView } from "./assistant";

vi.mock("~/state/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/state/store")>()),
  useSemester: () => ({ sources: [], changes: [] }),
  useUi: () => ({}),
}));

describe("EmptyStateView", () => {
  it("uses safe min-h-full centering instead of fixed 16vh top padding so short viewports do not clip", () => {
    const html = renderToStaticMarkup(
      createElement(EmptyStateView, {
        termLabel: "Fall 2026",
        starters: [],
        onStarter: () => undefined,
        blocked: createElement("div", null, "Connect an AI provider to start"),
      }),
    );

    expect(html).not.toContain("pt-[min(16vh,128px)]");
    expect(html).toContain("min-h-full");
    expect(html).toContain("my-auto");
    expect(html).toContain("What should Hayzen do?");
    expect(html).toContain("Connect an AI provider to start");
  });
});

describe("CompletedMessages", () => {
  const chat = (count: number): ReadonlyArray<ChatMessage> =>
    Array.from({ length: count }, (_, i) => ({
      id: `msg_${i}` as ChatMessage["id"],
      threadId: "thr_1" as ChatMessage["threadId"],
      role: i % 2 === 0 ? "user" : "assistant",
      content: `message ${i}.`,
      createdAt: "2026-12-01T00:00:00.000Z",
      verifiedSourceIds: [],
      unverifiedClaims: false,
      toolCalls: [],
      proposedChangeIds: [],
      contextItems: [],
    }));
  const render = (count: number) =>
    renderToStaticMarkup(
      createElement(CompletedMessages, {
        shown: chat(count),
        scroller: { current: null },
        canMutate: true,
        editingId: null,
        lastUserIndex: count - 2,
        lastAssistantIndex: count - 1,
        materials: [],
        fileUrl: () => null,
        providers: [],
        providerReady: true,
        onStartEdit: () => undefined,
        onRegenerate: () => undefined,
        onSend: () => undefined,
        onSaveProgress: async () => undefined,
      }),
    );
  const drawn = (html: string) => [...html.matchAll(/message (\d+)\./g)].map((m) => Number(m[1]));

  it("draws only the latest messages of a long chat, and offers the earlier ones", () => {
    const html = render(400);
    expect(drawn(html)).toEqual(Array.from({ length: 30 }, (_, i) => 370 + i));
    expect(html).toContain("Show earlier messages");
  });

  it("keeps Edit and Regenerate on the last exchange of a long chat", () => {
    const html = render(400);
    expect(html.split('aria-label="Edit message"')).toHaveLength(2);
    expect(html.split('aria-label="Regenerate answer"')).toHaveLength(2);
    expect(html.indexOf("message 398.")).toBeLessThan(html.indexOf('aria-label="Edit message"'));
    expect(html.indexOf("message 399.")).toBeLessThan(
      html.indexOf('aria-label="Regenerate answer"'),
    );
  });

  it("draws a short chat in full without the button", () => {
    const html = render(30);
    expect(drawn(html)).toHaveLength(30);
    expect(html).not.toContain("Show earlier messages");
  });
});
