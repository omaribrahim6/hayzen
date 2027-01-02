import { createDemoSemester, getUniversity } from "@hayzen/core";
import { describe, expect, it } from "vitest";
import {
  earnedCredits,
  emptyAuditMessage,
  emptyDegreeMessage,
  gradeTone,
  plannedGrade,
  recordDate,
  requirementProgress,
  showAuditStatistic,
} from "./degree";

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

describe("earnedCredits", () => {
  it("adds up the transcript only where the school reports no total", () => {
    const { profile, degreeAudit, ...grades } = createDemoSemester();
    const transcript = grades.transcript.slice(0, 1);
    expect(earnedCredits({ ...grades, transcript, profile })).toBe(profile?.totalEarnedCredits);
    expect(earnedCredits({ ...grades, transcript, degreeAudit })).toBe(degreeAudit?.earnedCredits);
    expect(earnedCredits({ ...grades, transcript })).toBe(transcript[0]?.earnedCredits);
    expect(earnedCredits({ ...grades, transcript: [] })).toBeUndefined();
  });
});

describe("empty degree page", () => {
  it("does not promise an audit where Hayzen cannot sync one", () => {
    const western = getUniversity("western");
    expect(emptyAuditMessage(western, false)).toContain("can't sync a degree audit from Western");
    expect(emptyDegreeMessage(western)).toContain("Your program and transcript");
    expect(emptyDegreeMessage(western)).not.toContain("audit");
    // Hayzen reads grades from Quest, but not the program.
    expect(emptyDegreeMessage(getUniversity("waterloo"))).toMatch(/^Your transcript appears here/);
    expect(emptyDegreeMessage(getUniversity("guelph"))).toContain("can't sync your program");
    const carleton = getUniversity("carleton");
    expect(emptyAuditMessage(carleton, false)).toContain("appears here once");
    expect(emptyAuditMessage(carleton, true)).toContain("no completed audit was found");
    expect(emptyDegreeMessage(carleton)).toContain("degree audit");
  });
});

describe("showAuditStatistic", () => {
  it("hides absent Concordia audit totals while preserving reported values, including zero", () => {
    const concordia = getUniversity("concordia");
    expect(showAuditStatistic(concordia, undefined)).toBe(false);
    expect(showAuditStatistic(concordia, 0)).toBe(true);
    expect(showAuditStatistic(concordia, 3.5)).toBe(true);
  });

  it("preserves the existing placeholder behavior for other universities", () => {
    expect(showAuditStatistic(getUniversity("carleton"), undefined)).toBe(true);
    expect(showAuditStatistic(getUniversity("mcmaster"), undefined)).toBe(true);
    expect(showAuditStatistic(getUniversity("sheridan"), undefined)).toBe(false);
    expect(showAuditStatistic(getUniversity("tmu"), undefined)).toBe(false);
    expect(showAuditStatistic(getUniversity("uiuc"), undefined)).toBe(false);
    expect(showAuditStatistic(getUniversity("uiuc"), 0)).toBe(true);
  });
});

describe("requirementProgress", () => {
  const base = { title: "Synthetic", status: "incomplete" as const, remainingCourses: [] };

  it("labels course counts as courses, never as credits", () => {
    expect(requirementProgress({ ...base, earnedCourses: 4, requiredCourses: 10 })).toEqual({
      label: "4 / 10 courses",
      ratio: 0.4,
    });
    expect(requirementProgress({ ...base, earnedCredits: 3, requiredCredits: 6 })).toEqual({
      label: "3.0 / 6.0 cr",
      ratio: 0.5,
    });
    expect(requirementProgress(base)).toBeNull();
  });

  it("shows both counts when a requirement has both", () => {
    expect(
      requirementProgress({
        ...base,
        earnedCredits: 6,
        requiredCredits: 6,
        earnedCourses: 1,
        requiredCourses: 2,
      }),
    ).toEqual({ label: "6.0 / 6.0 cr · 1 / 2 courses", ratio: 0.5 });
  });
});

describe("recordDate", () => {
  it("writes ISO dates like the rest of the app and leaves a school's own wording alone", () => {
    expect(recordDate("2026-12-23")).toBe("Dec 23, 2026");
    expect(recordDate("Sep 08, 2026")).toBe("Sep 08, 2026");
  });
});

describe("gradeTone", () => {
  it("colours letter grades including F+/F- and keeps non-letter codes neutral", () => {
    expect(gradeTone("A+")).toBe("text-ok");
    expect(gradeTone("B-")).toBe("text-fg");
    expect(gradeTone("C+")).toBe("text-warn");
    expect(gradeTone("F+")).toBe("text-bad");
    expect(gradeTone("F-")).toBe("text-bad");
    expect(gradeTone("E")).toBe("text-bad");
    expect(gradeTone("AEG")).toBe("text-fg-muted");
    expect(gradeTone("CR")).toBe("text-fg-muted");
    expect(gradeTone("85")).toBe("text-fg-muted");
  });
});
