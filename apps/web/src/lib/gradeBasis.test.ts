import { describe, expect, it } from "vitest";
import { getUniversity, registerUniversity } from "@hayzen/core";
import { gradeBasis } from "./gradeBasis";

const { brightspaceOrigin: _none, sis: _sis, audit: _audit, ...school } = getUniversity();
registerUniversity({
  ...school,
  id: "synthetic-canvas",
  lms: { driver: "canvas_lms", origin: "https://canvas.example.invalid", timeZone: "UTC" },
});

describe("gradeBasis", () => {
  it("names the LMS only when the number shown is its own total", () => {
    const canvas = { universityId: "synthetic-canvas", lmsGrade: { percent: 91.37 } };
    expect(gradeBasis(canvas, { currentPercent: 91.37, gradedWeight: 84.4 })).toBe(
      "Canvas total · 84% graded",
    );
    expect(gradeBasis(canvas, { currentPercent: 91.37, gradedWeight: 0 })).toBe("Canvas total");
    expect(gradeBasis(canvas, { currentPercent: 80, gradedWeight: 50 })).toBe("50% graded");
    expect(gradeBasis({ universityId: "carleton" }, { currentPercent: 80, gradedWeight: 50 })).toBe(
      "50% graded",
    );
  });
});
