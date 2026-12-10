import { describe, expect, it } from "vitest";
import type { MaterialId, QuizQuestion } from "@hayzen/contracts";
import { gradeQuiz, quizMissToFlashcard, spreadAnswerPositions } from "./quiz.js";

const q = (id: string, answerIndex: number, choices = ["A", "B", "C", "D"]): QuizQuestion => ({
  id,
  prompt: `Question ${id}`,
  choices,
  answerIndex,
  explanation: `Because ${id}`,
  materialId: "mat_1" as MaterialId,
  pageNumber: 3,
});

describe("exam prep quiz", () => {
  it("grades picks against the key and counts unanswered questions as missed", () => {
    const result = gradeQuiz([q("1", 0), q("2", 2), q("3", 1)], { "1": 0, "2": 1 });
    expect(result.correct).toBe(1);
    expect(result.total).toBe(3);
    expect(result.percent).toBe(33);
    expect(result.missed.map((m) => m.id)).toEqual(["2", "3"]);
  });

  it("scores an empty quiz as zero instead of NaN", () => {
    expect(gradeQuiz([], {}).percent).toBe(0);
  });

  it("turns a miss into a flashcard with the right answer and explanation, linked to its page", () => {
    const card = quizMissToFlashcard(q("1", 2), "crs_1" as never);
    expect(card).toEqual({
      courseId: "crs_1",
      materialId: "mat_1",
      pageNumber: 3,
      front: "Question 1",
      back: "C\n\nBecause 1",
      tags: ["quiz"],
    });
  });

  it("spreads answers across slots while keeping each key pointing at the same text", () => {
    const original = [q("1", 0), q("2", 0), q("3", 0), q("4", 0), q("5", 0, ["yes", "no"])];
    const spread = spreadAnswerPositions(original);
    expect(spread.map((s) => s.answerIndex)).toEqual([0, 1, 2, 3, 0]);
    spread.forEach((s, i) => {
      expect(s.choices[s.answerIndex]).toBe(original[i]!.choices[0]);
      expect([...s.choices].sort()).toEqual([...original[i]!.choices].sort());
    });
  });
});
