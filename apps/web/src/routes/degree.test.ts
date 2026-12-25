import { createDemoSemester, getUniversity } from "@hayzen/core";
import { describe, expect, it } from "vitest";
import { emptyAuditMessage, emptyDegreeMessage, plannedGrade, recordDate } from "./degree";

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

describe("empty degree page", () => {
  it("does not promise an audit where Hayzen cannot sync one", () => {
    const western = getUniversity("western");
    expect(emptyAuditMessage(western, false)).toContain("can't sync a degree audit from Western");
    expect(emptyDegreeMessage(western)).not.toContain("audit");
    // Hayzen reads no grades from Waterloo's student system.
    expect(emptyDegreeMessage(getUniversity("waterloo"))).toContain("can't sync your program");
    const carleton = getUniversity("carleton");
    expect(emptyAuditMessage(carleton, false)).toContain("appears here once");
    expect(emptyAuditMessage(carleton, true)).toContain("no completed audit was found");
    expect(emptyDegreeMessage(carleton)).toContain("degree audit");
  });
});

describe("recordDate", () => {
  it("writes ISO dates like the rest of the app and leaves a school's own wording alone", () => {
    expect(recordDate("2026-12-23")).toBe("Dec 23, 2026");
    expect(recordDate("Sep 08, 2026")).toBe("Sep 08, 2026");
  });
});
