import type { Assessment, Course } from "@hayzen/contracts";
import type { CourseGradesResult } from "@hayzen/core";

/** What an item counts for in the final grade, by the confirmed outline when there is one. Null when no rule covers it. */
export function assessmentCounts(
  course: Course,
  grades: Pick<CourseGradesResult, "effectiveWeights" | "droppedAssessmentIds">,
  a: Assessment,
): { readonly percent: number; readonly rule: string } | null {
  const plan = course.syllabus?.plan;
  const weight = grades.effectiveWeights[a.id];
  const rule = plan
    ? weight !== undefined &&
      plan.components.find((c) =>
        c.items.some(
          (i) =>
            i.assessmentId === a.id ||
            (!i.assessmentId && i.title.toLowerCase() === a.title.trim().toLowerCase()),
        ),
      )
    : course.grading?.categories?.find((c) => c.id === a.categoryId);
  if (!rule) return null;
  return {
    percent: grades.droppedAssessmentIds.includes(a.id) ? 0 : (weight ?? 0),
    rule: `${rule.name}: ${rule.weight}% of the course`,
  };
}

/** Work the outline grades that no synced or added assessment stands for yet, such as a final exam. Heaviest first. */
export function outlineOnlyItems(
  grades: Pick<CourseGradesResult, "planInputs">,
  items: ReadonlyArray<Assessment>,
): ReadonlyArray<{ readonly title: string; readonly weight: number }> {
  const listed = new Set<string>(items.map((a) => a.id));
  return (grades.planInputs ?? [])
    .filter((i) => !listed.has(i.id))
    .toSorted((a, b) => b.weight - a.weight);
}
