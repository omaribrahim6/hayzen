import { evaluateCourseGrades } from "@hayzen/core";
import { describe, expect, it } from "vitest";
import { OfflinePreviewTransport } from "~/rpc/offline";
import { assessmentRestoreInput } from "./course-detail";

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
