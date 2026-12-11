import { describe, expect, it } from "vitest";
import { modeOf } from "./modes";

describe("modeOf", () => {
  it("puts the assistant in Ask", () => {
    expect(modeOf("/ask")).toBe("ask");
  });

  it("puts every semester page in Plan", () => {
    for (const path of ["/", "/calendar", "/courses", "/courses/c1", "/degree", "/inbox", "/settings"]) {
      expect(modeOf(path)).toBe("plan");
    }
  });

  it("does not mistake a lookalike path for Ask", () => {
    expect(modeOf("/asking")).toBe("plan");
  });
});
