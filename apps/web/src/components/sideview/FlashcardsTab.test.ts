import { expect, it } from "vitest";
import { reviewKey } from "./FlashcardsTab";

const el = (tagName: string, button = false) =>
  ({ tagName, closest: () => (button ? {} : null) }) as unknown as HTMLElement;
const body = el("BODY");
const panel = el("DIV");
const cardButton = el("BUTTON", true);
const input = el("INPUT");
const inside = new Set([panel, cardButton, input]);
const deck = {
  contains: (node: Node | null) => inside.has(node as HTMLElement),
  ownerDocument: { body },
} as unknown as HTMLElement;

it("reviews from the deck or the bare page, and leaves other keys alone", () => {
  for (const target of [body, panel]) {
    expect(reviewKey(" ", target, deck, false)).toBe("reveal");
    expect(reviewKey("Enter", target, deck, false)).toBe("reveal");
    expect(reviewKey("3", target, deck, false)).toBeNull();
    expect(reviewKey("3", target, deck, true)).toBe(3);
    expect(reviewKey("5", target, deck, true)).toBeNull();
  }
  expect(reviewKey("3", cardButton, deck, true)).toBe(3);
  expect(reviewKey(" ", cardButton, deck, false)).toBeNull();
  expect(reviewKey("3", input, deck, true)).toBeNull();
  const elsewhere = el("BUTTON", true);
  expect(reviewKey("Enter", elsewhere, deck, false)).toBeNull();
  expect(reviewKey("3", elsewhere, deck, true)).toBeNull();
});
