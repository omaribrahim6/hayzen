import type { CourseId, QuizQuestion } from "@hayzen/contracts";

export interface QuizResult {
  readonly correct: number;
  readonly total: number;
  /** Whole percent, rounded; 0 for an empty quiz. */
  readonly percent: number;
  /** Unanswered questions count as missed. */
  readonly missed: ReadonlyArray<QuizQuestion>;
}

/** Grades picked choice indexes (by question id) against the answer key. */
export function gradeQuiz(questions: ReadonlyArray<QuizQuestion>, picks: Readonly<Record<string, number>>): QuizResult {
  const missed = questions.filter((q) => picks[q.id] !== q.answerIndex);
  const correct = questions.length - missed.length;
  return {
    correct,
    total: questions.length,
    percent: questions.length === 0 ? 0 : Math.round((correct / questions.length) * 100),
    missed,
  };
}

/** A missed question as `flashcards.create` input: the question on the front, the answer and why on the back. */
export function quizMissToFlashcard(q: QuizQuestion, courseId?: CourseId) {
  return {
    ...(courseId ? { courseId } : {}),
    materialId: q.materialId,
    pageNumber: q.pageNumber,
    front: q.prompt,
    back: `${q.choices[q.answerIndex]}\n\n${q.explanation}`,
    tags: ["quiz"],
  };
}

/**
 * Models put the right answer in the same slot far too often. Swaps each question's correct
 * choice into a slot that cycles with its position, so the key isn't guessable from the layout.
 */
export function spreadAnswerPositions(questions: ReadonlyArray<QuizQuestion>): QuizQuestion[] {
  return questions.map((q, i) => {
    const target = i % q.choices.length;
    if (target === q.answerIndex) return q;
    const choices = [...q.choices];
    [choices[target], choices[q.answerIndex]] = [choices[q.answerIndex]!, choices[target]!];
    return { ...q, choices, answerIndex: target };
  });
}
