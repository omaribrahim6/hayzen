import type { Assessment, ClassMeeting, ExamEvent, SemesterView } from "@hayzen/contracts";
import { describe, expect, it } from "vitest";
import { termBreak } from "./term-break.js";

const nextTerm = { label: "Winter 2027", firstClassDate: "2027-01-11" };
const classes = (startDate?: string, endDate?: string) => ({ startDate, endDate }) as ClassMeeting;
const exam = (date: string, examType = "Final") => ({ date, examType }) as ExamEvent;
const due = (date: string, state = "upcoming") =>
  ({ due: { date }, state, score: null }) as unknown as Assessment;
const fall = (extra: Partial<SemesterView> = {}) => ({
  termLabel: "Fall 2026",
  nextTerm,
  meetings: [classes("2026-09-09", "2026-12-08")],
  exams: [exam("2026-12-15")],
  assessments: [],
  ...extra,
});

describe("termBreak", () => {
  it("starts after the last final and stops on the first day of class", () => {
    const on = (today: string) => termBreak(fall(), today)?.onBreak;
    expect(on("2026-12-07")).toBe(false);
    expect(on("2026-12-15")).toBe(false);
    expect(termBreak(fall(), "2026-12-16")).toEqual({ ...nextTerm, daysUntil: 26, onBreak: true });
    expect(on("2027-01-10")).toBe(true);
    expect(termBreak(fall(), "2027-01-11")).toBeNull();
    expect(termBreak(fall(), "2027-02-20")).toBeNull();
  });

  it("carries on through the switch to the new semester, whose timetable has the date", () => {
    const winter = {
      termLabel: "Winter 2027",
      meetings: [classes("2027-01-12", "2027-04-10"), classes("2027-01-11", "2027-04-10")],
      exams: [exam("2027-04-20")],
      assessments: [due("2027-01-29")],
    };
    expect(termBreak(winter, "2027-01-05")).toEqual({ ...nextTerm, daysUntil: 6, onBreak: true });
    expect(termBreak(winter, "2027-01-11")).toBeNull();
  });

  it("does not call it a break while work or an exam is left, or finals may still be coming", () => {
    const on = (extra: Partial<SemesterView>, today = "2026-12-20") =>
      termBreak(fall(extra), today)?.onBreak;
    expect(on({ exams: [exam("2026-12-15"), exam("2026-12-21")] })).toBe(false);
    expect(on({ assessments: [due("2026-12-22")] })).toBe(false);
    expect(on({ meetings: [classes("2026-09-09")] })).toBe(false);
    expect(on({ exams: [] })).toBe(false);
    expect(on({ exams: [exam("2026-10-20", "Midterm")] })).toBe(false);
    expect(on({ exams: [] }, "2027-01-04")).toBe(true);
    expect(on({ exams: [exam("2026-12-15"), exam("2027-01-20", "Deferred")] })).toBe(true);
    expect(on({ assessments: [due("2026-12-01", "missing")] })).toBe(true);
  });

  it("stays quiet with no known start date, and during a normal term", () => {
    const { nextTerm: _, ...unknown } = fall();
    expect(termBreak(unknown, "2026-12-20")).toBeNull();
    expect(termBreak({ ...unknown, meetings: [classes()] }, "2026-12-20")).toBeNull();
    expect(termBreak({ ...unknown, meetings: [] }, "2026-12-20")).toBeNull();
    expect(termBreak(unknown, "2026-10-28")).toBeNull();
  });
});
