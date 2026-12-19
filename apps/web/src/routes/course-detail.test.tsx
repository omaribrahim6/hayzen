import { evaluateCourseGrades } from "@hayzen/core";
import { describe, expect, it } from "vitest";
import { OfflinePreviewTransport } from "~/rpc/offline";
import { assessmentRestoreInput, validateNumberCell } from "./course-detail";

describe("course-detail assessment undo restore", () => {
  it("preserves grading category and keeps course weights at 100% after delete + undo", async () => {
    const transport = new OfflinePreviewTransport();
    const initial = await transport.call("semester.get");
    const comp = initial.courses.find((c) => c.code === "COMP 3005")!;
    const assignmentsCat = comp.grading!.categories[0]!;

    const created = await transport.call("assessment.create", {
      courseId: comp.id,
      title: "Undo Category Regression",
      kind: "Assignment",
      weight: 5,
      categoryId: assignmentsCat.id,
    });
    expect(created.categoryId).toBe(assignmentsCat.id);

    await transport.call("assessment.delete", { id: created.id });
    const restored = await transport.call("assessment.create", assessmentRestoreInput(created));

    expect(restored.categoryId).toBe(assignmentsCat.id);

    const after = await transport.call("semester.get");
    const compItems = after.assessments.filter((a) => a.courseId === comp.id);
    const grades = evaluateCourseGrades(comp, compItems);
    expect(grades.summary.totalWeight).toBe(100);
    expect(grades.notes.some((n) => n.includes("Grading weights total"))).toBe(false);
  });
});

describe("course-detail inline number cell validation", () => {
  it("rejects non-numeric and out-of-range inputs with explicit range messages while allowing bonus scores up to 150%", () => {
    expect(validateNumberCell("abc", 150)).toEqual({ ok: false, message: "Enter 0–150%" });
    expect(validateNumberCell("-1", 150)).toEqual({ ok: false, message: "Enter 0–150%" });
    expect(validateNumberCell("151", 150)).toEqual({ ok: false, message: "Enter 0–150%" });
    expect(validateNumberCell("105", 100)).toEqual({ ok: false, message: "Enter 0–100%" });

    expect(validateNumberCell("", 150)).toEqual({ ok: true, value: null });
    expect(validateNumberCell("88.5%", 150)).toEqual({ ok: true, value: 88.5 });
    expect(validateNumberCell("110", 150)).toEqual({ ok: true, value: 110 });
    expect(validateNumberCell("100", 100)).toEqual({ ok: true, value: 100 });
  });
});
