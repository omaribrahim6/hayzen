import type { CategoryId, DueAt, GradeCategory, IsoDate } from "@hayzen/contracts";
import { describe, expect, it } from "vitest";
import { describeCategoryShare, resolveSubmittedDue } from "./AddDialogs";

describe("describeCategoryShare", () => {
  it("matches equal-split drop-lowest effective weight", () => {
    const cat: GradeCategory = {
      id: "cat_assign" as CategoryId,
      name: "Assignments",
      weight: 30,
      dropLowest: 1,
      itemWeighting: "equal",
    };
    expect(describeCategoryShare(cat, 5)).toBe(
      "Counts 7.5% (30% split equally across 4 counted items, lowest dropped).",
    );
    expect(describeCategoryShare(cat, 4)).toBe(
      "Counts 10% (30% split equally across 3 counted items, lowest dropped).",
    );
  });

  it("handles single-item and multi-drop equal categories", () => {
    const finalCat: GradeCategory = {
      id: "cat_final" as CategoryId,
      name: "Final Exam",
      weight: 30,
      dropLowest: 0,
      itemWeighting: "equal",
    };
    expect(describeCategoryShare(finalCat, 1)).toBe("Counts 30% (Final Exam is 30% of course).");

    const quizCat: GradeCategory = {
      id: "cat_quiz" as CategoryId,
      name: "Quizzes",
      weight: 10,
      dropLowest: 2,
      itemWeighting: "equal",
    };
    expect(describeCategoryShare(quizCat, 6)).toBe(
      "Counts 2.5% (10% split equally across 4 counted items, lowest 2 dropped).",
    );
    expect(describeCategoryShare(quizCat, 1)).toBe("Counts 10% (Quizzes is 10% of course).");
    expect(describeCategoryShare(quizCat, 2)).toBe(
      "Counts 10% (10% split equally across 1 counted item, lowest dropped).",
    );
  });

  it("explains weighted-item categories without inventing a flat weight", () => {
    const labCat: GradeCategory = {
      id: "cat_labs" as CategoryId,
      name: "Labs",
      weight: 15,
      dropLowest: 0,
      itemWeighting: "weighted",
    };
    expect(describeCategoryShare(labCat, 4)).toBe("Weighted inside Labs (15% of course).");
  });
});

describe("resolveSubmittedDue", () => {
  const chicagoDue: DueAt = {
    date: "2026-03-10" as IsoDate,
    instant: "2026-03-11T04:59:59.000Z",
    tz: "America/Chicago",
    dateOnly: false,
  };

  it("leaves due unchanged when editing other fields on an item in another time zone", () => {
    const res = resolveSubmittedDue({
      existingDue: chicagoDue,
      date: "2026-03-10" as IsoDate,
      time: "23:59",
      settingsTz: "America/Toronto",
      editing: true,
    });
    expect(res).toEqual({ changed: false, due: chicagoDue });
  });

  it("preserves the existing item timezone when the student changes the date or time", () => {
    const res = resolveSubmittedDue({
      existingDue: chicagoDue,
      date: "2026-03-12" as IsoDate,
      time: "23:59",
      settingsTz: "America/Toronto",
      editing: true,
    });
    expect(res.changed).toBe(true);
    expect(res.due).toEqual({
      date: "2026-03-12",
      instant: "2026-03-13T04:59:00.000Z",
      tz: "America/Chicago",
      dateOnly: false,
    });
  });

  it("clears the deadline when the date is removed", () => {
    const res = resolveSubmittedDue({
      existingDue: chicagoDue,
      date: null,
      time: null,
      settingsTz: "America/Toronto",
      editing: true,
    });
    expect(res).toEqual({ changed: true, due: undefined });
  });

  it("uses settings timezone when creating a new item", () => {
    const res = resolveSubmittedDue({
      existingDue: undefined,
      date: "2026-03-10" as IsoDate,
      time: "23:59",
      settingsTz: "America/Toronto",
      editing: false,
    });
    expect(res.changed).toBe(true);
    expect(res.due).toEqual({
      date: "2026-03-10",
      instant: "2026-03-11T03:59:00.000Z",
      tz: "America/Toronto",
      dateOnly: false,
    });
  });
});
