import type { Assessment, ClassMeeting, Course, ExamEvent } from "@hayzen/contracts";
import type { DayEntry } from "@hayzen/core";
import { describe, expect, it } from "vitest";
import type { NextClassInfo } from "./schedule";
import { todayLead } from "./todayLead";

const clock = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
const dayName = () => "Friday";
const course = { code: "SYSC 2310" } as Course;
const meeting = {
  kind: "Lecture",
  startTime: "10:05",
  endTime: "11:25",
  location: "Mackenzie 3380",
} as ClassMeeting;
const a3 = { title: "Assignment 3" } as Assessment;

function next(status: NextClassInfo["status"], minutesUntil: number | null = null): NextClassInfo {
  return { meeting, course, date: "2026-11-18", status, minutesUntil };
}

const exam = (status: "in_progress" | "upcoming" | "done", at: number | null): DayEntry => ({
  kind: "exam",
  startMin: at,
  endMin: at === null ? null : at + 120,
  exam: { courseCode: "SYSC 2310", examType: "Final", location: "Gym B" } as ExamEvent,
  course,
  status,
});

describe("todayLead", () => {
  it("leads with today's exam when no class comes first", () => {
    const base = { nowMin: 720, clock, dayName };
    const lead = todayLead({ ...base, next: next("later"), today: [exam("upcoming", 840)] });
    expect(lead).toEqual({
      headline: "SYSC 2310 final exam in 2 h",
      place: "Gym B",
      follow: "Next class: SYSC 2310 lecture, Friday at 10:05.",
    });
    expect(todayLead({ ...base, next: null, today: [exam("in_progress", 660)] }).headline).toBe(
      "SYSC 2310 final exam until 13:00",
    );
    expect(todayLead({ ...base, next: null, today: [exam("upcoming", null)] })).toEqual({
      headline: "SYSC 2310 final exam today",
      place: "Gym B",
      follow: "Its time is still to be announced.",
    });
    expect(todayLead({ ...base, next: null, today: [exam("done", 480)] }).headline).toBe(
      "Nothing scheduled this week",
    );
  });

  it("does not call the week empty when it knows no class times", () => {
    const base = { noTimetable: true, next: null, nowMin: 720, clock, dayName };
    const due = (atMin: number): DayEntry => ({ kind: "due", atMin, assessment: a3, course });
    expect(todayLead({ ...base, today: [] }).headline).toBe("Nothing due today");
    expect(todayLead({ ...base, today: [due(600)] }).headline).toBe("Nothing else due today");
    expect(todayLead({ ...base, today: [due(1439)] }).headline).toBe(
      "Assignment 3 is due tonight at 23:59",
    );
  });

  it("keeps a class that comes before the exam in the lead, and says the exam follows", () => {
    const lead = todayLead({
      next: next("upcoming", 25),
      today: [exam("upcoming", 840)],
      nowMin: 580,
      clock,
      dayName,
    });
    expect(lead.headline).toBe("SYSC 2310 lecture in 25 min");
    expect(lead.follow).toBe("After that, SYSC 2310 final exam at 14:00.");
    expect(
      todayLead({
        next: next("upcoming", 25),
        today: [exam("upcoming", 590)],
        nowMin: 580,
        clock,
        dayName,
      }).headline,
    ).toBe("SYSC 2310 final exam in 10 min");
  });

  it("doesn't say an exam follows a class it overlaps, or one whose time isn't known", () => {
    const follow = (at: number | null) =>
      todayLead({
        next: next("upcoming", 25),
        today: [exam("upcoming", at)],
        nowMin: 580,
        clock,
        dayName,
      }).follow;
    expect(follow(640)).toBe("SYSC 2310 final exam at 10:40 overlaps it.");
    expect(follow(685)).toBe("After that, SYSC 2310 final exam at 11:25.");
    expect(follow(null)).toBe("SYSC 2310 final exam is also today.");
  });

  it("leads with the next class and where it is", () => {
    const lead = todayLead({ next: next("upcoming", 25), today: [], nowMin: 580, clock, dayName });
    expect(lead).toEqual({
      headline: "SYSC 2310 lecture in 25 min",
      place: "Mackenzie 3380",
      follow: null,
    });
  });

  it("says until when during class", () => {
    expect(
      todayLead({ next: next("in_progress"), today: [], nowMin: 620, clock, dayName }).headline,
    ).toBe("SYSC 2310 lecture until 11:25");
  });

  it("follows with tonight's deadline and the next free stretch", () => {
    const today: DayEntry[] = [
      { kind: "free", startMin: 690, endMin: 785 },
      { kind: "due", atMin: 23 * 60 + 59, assessment: a3, course: undefined },
    ];
    const lead = todayLead({ next: next("upcoming", 25), today, nowMin: 580, clock, dayName });
    expect(lead.follow).toBe(
      "After that, Assignment 3 is due tonight at 23:59. You're free 11:30 to 13:05.",
    );
  });

  it("leads with a deadline when classes are over", () => {
    const today: DayEntry[] = [
      { kind: "due", atMin: 17 * 60 + 30, assessment: a3, course: undefined },
    ];
    const lead = todayLead({ next: next("later"), today, nowMin: 900, clock, dayName });
    expect(lead).toEqual({
      headline: "Assignment 3 is due tonight at 17:30",
      place: null,
      follow: "Next class: SYSC 2310 lecture, Friday at 10:05.",
    });
  });

  it("ignores deadlines that already passed today", () => {
    const today: DayEntry[] = [{ kind: "due", atMin: 9 * 60, assessment: a3, course: undefined }];
    expect(todayLead({ next: null, today, nowMin: 900, clock, dayName })).toEqual({
      headline: "Nothing scheduled this week",
      place: null,
      follow: null,
    });
  });

  it("says to enjoy the break and when classes start, but only once the student is done", () => {
    const base = { next: null, today: [], nowMin: 720, clock, dayName };
    const coming = { label: "Winter 2027", firstClassDate: "2027-01-11", daysUntil: 19 };
    const starts = "Winter 2027 classes start Monday, January 11.";
    expect(todayLead({ ...base, coming: { ...coming, onBreak: true } })).toEqual({
      headline: "Enjoy your break",
      place: null,
      follow: starts,
    });
    expect(
      todayLead({ ...base, noTimetable: true, coming: { ...coming, onBreak: false } }),
    ).toEqual({ headline: "Nothing due today", place: null, follow: starts });
    expect(
      todayLead({
        ...base,
        next: next("later"),
        coming: { ...coming, daysUntil: 1, onBreak: true },
      }),
    ).toEqual({
      headline: "Classes start tomorrow",
      place: null,
      follow: "Next class: SYSC 2310 lecture, Friday at 10:05.",
    });
    const due: DayEntry = { kind: "due", atMin: 1439, assessment: a3, course };
    expect(
      todayLead({ ...base, today: [due], coming: { ...coming, onBreak: true } }).headline,
    ).toBe("Assignment 3 is due tonight at 23:59");
  });
});
