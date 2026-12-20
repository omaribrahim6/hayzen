import { expect, it } from "vitest";
import { AssessmentSchema } from "./domain.js";

it("limits assessment links to bounded HTTP(S) URLs", () => {
  const url = AssessmentSchema.shape.url;
  expect(url.parse("https://example.edu/course")).toBe("https://example.edu/course");
  for (const raw of [
    "file:///notes",
    "javascript:alert(1)",
    "https://example.edu/" + "a".repeat(600),
  ])
    expect(url.safeParse(raw).success).toBe(false);
});
