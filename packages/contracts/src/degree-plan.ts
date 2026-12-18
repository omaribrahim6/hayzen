import { z } from "zod";

export const PlannerCourseCodeSchema = z
  .string()
  .trim()
  .min(1)
  .max(32)
  .regex(/^[A-Za-z]{2,8}[ -]?\d{2,6}[A-Za-z]{0,3}$/, "Enter one exact course code (e.g. EXAM 101)");
const id = z
  .string()
  .min(1)
  .max(40)
  .regex(/^[A-Za-z0-9_-]+$/);
const common = { id, label: z.string().trim().min(1).max(120).optional() };
const minCredits = z.number().min(0.001).max(1_000);
const refs = z.array(id).min(1).max(40);
const DegreeRuleSchema = z.discriminatedUnion("kind", [
  z.object({ ...common, kind: z.literal("course"), code: PlannerCourseCodeSchema }),
  z.object({ ...common, kind: z.literal("all_of"), children: refs }),
  z.object({
    ...common,
    kind: z.literal("n_of"),
    children: refs,
    count: z.number().int().min(1).max(40),
  }),
  z.object({
    ...common,
    kind: z.literal("credits"),
    eligible: z.array(PlannerCourseCodeSchema).min(1).max(80),
    minimum: minCredits,
  }),
  z.object({
    ...common,
    kind: z.literal("gpa"),
    scope: z.enum(["overall", "major"]),
    minimum: z.number().min(0).max(12),
  }),
]);
export const DegreeRuleGraphSchema = z.object({
  root: id,
  rules: z.array(DegreeRuleSchema).min(1).max(80),
});
export type DegreeRuleGraph = z.infer<typeof DegreeRuleGraphSchema>;
export type DegreeRule = z.infer<typeof DegreeRuleSchema>;

export const GraduationPlanSchema = z.object({
  terms: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(40),
        courses: z
          .array(
            z.object({ code: PlannerCourseCodeSchema, credits: minCredits.max(20).optional() }),
          )
          .max(12),
      }),
    )
    .max(12),
  prerequisites: z
    .array(
      z.object({
        code: PlannerCourseCodeSchema,
        /** null = explicitly no prerequisites; no entry = not known. Only use verified catalog or user-entered rules. */
        rule: DegreeRuleGraphSchema.nullable(),
      }),
    )
    .max(60),
});
export type GraduationPlan = z.infer<typeof GraduationPlanSchema>;
