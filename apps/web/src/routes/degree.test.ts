import { createDemoSemester, getUniversity } from "@hayzen/core";
import { describe, expect, it } from "vitest";
import { plannedGrade, recordDate } from "./degree";

describe("plannedGrade", () => {
  const course = { ...createDemoSemester().courses[0]!, lmsGrade: undefined };

  it("starts a what-if at the course's letter, or B+ before anything is graded", () => {
    const carleton = getUniversity("carleton");
    expect(plannedGrade(carleton, course, 86)).toBe("A");
    expect(plannedGrade(carleton, course, null)).toBe("B+");
  });

  it("starts at the number itself where grades are percentages", () => {
    const school = { ...getUniversity("carleton"), percentGrades: { passMark: 50 } };
    expect(plannedGrade(school, course, 86.4)).toBe("86");
    expect(plannedGrade(school, course, 103)).toBe("100");
    expect(plannedGrade(school, course, null)).toBe("80");
  });

  it("never rounds a percentage across the pass mark", () => {
    const start = (passMark: number, current: number) =>
      plannedGrade({ ...getUniversity("carleton"), percentGrades: { passMark } }, course, current);
    expect(start(50, 49.5)).toBe("49.5");
    expect(start(50, 50)).toBe("50");
    expect(start(50, 50.4)).toBe("50");
    expect(start(59.5, 59.5)).toBe("60");
    expect(start(49.3, 49.4)).toBe("49.4");
  });
});

describe("recordDate", () => {
  it("writes ISO dates like the rest of the app and leaves a school's own wording alone", () => {
    expect(recordDate("2026-12-23")).toBe("Dec 23, 2026");
    expect(recordDate("Sep 08, 2026")).toBe("Sep 08, 2026");
  });
});
