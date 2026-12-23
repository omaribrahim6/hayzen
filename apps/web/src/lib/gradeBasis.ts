import type { Course } from "@hayzen/contracts";
import { getUniversity, lmsName, type GradeSummary } from "@hayzen/core";

/** What a course's current grade rests on: the LMS's own total, or the graded share of Hayzen's calculation. */
export function gradeBasis(
  course: Pick<Course, "lmsGrade" | "universityId">,
  summary: Pick<GradeSummary, "currentPercent" | "gradedWeight">,
): string {
  const share = `${Math.round(summary.gradedWeight)}% graded`;
  if (!course.lmsGrade || summary.currentPercent !== course.lmsGrade.percent) return share;
  const total = `${lmsName(getUniversity(course.universityId))} total`;
  return summary.gradedWeight > 0 ? `${total} · ${share}` : total;
}
