import type { Assessment, Course } from "@hayzen/contracts";
import { evaluateCourseGrades } from "@hayzen/core";
import { describe, expect, it } from "vitest";
import { assessmentCounts, outlineOnlyItems } from "./gradeCounts";

const item = (id: string, title: string, score: number | null, categoryId?: string) =>
  ({
    id,
    courseId: "c1",
    title,
    kind: "Quiz",
    weight: null,
    score,
    state: score === null ? "upcoming" : "graded",
    sourceIds: [],
    ...(categoryId ? { categoryId } : {}),
  }) as unknown as Assessment;
const items = [
  item("q1", "Quiz 1", 90),
  item("q2", "Quiz 2", 60),
  item("mock", "Practice quiz", 50, "cat"),
];
const grading = {
  categories: [{ id: "cat", name: "Practice", weight: 5, dropLowest: 0, itemWeighting: "equal" }],
};
const outlined = {
  id: "c1",
  code: "SYNT 1001",
  universityId: "carleton",
  grading,
  syllabus: {
    plan: {
      components: [
        {
          name: "Quizzes",
          weight: 40,
          keepBest: 1,
          items: [{ title: "Quiz 1", assessmentId: "q1" }, { title: "Quiz 2" }],
        },
        { name: "Project", weight: 10, items: [{ title: "Project" }] },
        { name: "Final", weight: 50, items: [{ title: "Final exam" }] },
      ],
      minimums: [],
    },
  },
} as unknown as Course;

describe("what an assessment counts for", () => {
  it("follows the confirmed outline, not the gradebook category", () => {
    const grades = evaluateCourseGrades(outlined, items);
    expect(items.map((a) => assessmentCounts(outlined, grades, a))).toEqual([
      { percent: 40, rule: "Quizzes: 40% of the course" },
      { percent: 0, rule: "Quizzes: 40% of the course" },
      null,
    ]);
  });

  it("uses the gradebook category without an outline", () => {
    const { syllabus: _none, ...rest } = outlined;
    const course = rest as Course;
    const grades = evaluateCourseGrades(course, items);
    expect(items.map((a) => assessmentCounts(course, grades, a)?.percent)).toEqual([
      undefined,
      undefined,
      5,
    ]);
  });

  it("lists outline work with no row of its own, heaviest first", () => {
    const grades = evaluateCourseGrades(outlined, items);
    expect(outlineOnlyItems(grades, items).map((i) => [i.title, i.weight])).toEqual([
      ["Final exam", 50],
      ["Project", 10],
    ]);
  });
});
