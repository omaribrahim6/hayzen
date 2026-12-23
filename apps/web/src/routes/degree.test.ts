import { describe, expect, it } from "vitest";
import { recordDate } from "./degree";

describe("recordDate", () => {
  it("writes ISO dates like the rest of the app and leaves a school's own wording alone", () => {
    expect(recordDate("2026-12-23")).toBe("Dec 23, 2026");
    expect(recordDate("Sep 08, 2026")).toBe("Sep 08, 2026");
  });
});
