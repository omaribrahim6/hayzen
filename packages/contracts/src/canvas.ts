import { z } from "zod";

const idPattern = /^[1-9]\d{0,19}$/;
const canvasId = z
  .union([z.string(), z.number().int().positive()])
  .transform(String)
  .pipe(z.string().regex(idPattern));
const instant = z.string().datetime({ offset: true });
const maybeInstant = instant.nullish();
const courseRecord = z.object({
  id: canvasId,
  name: z.string().trim().max(2000).optional(),
  course_code: z.string().trim().max(500).nullish(),
  time_zone: z.string().max(100).nullish(),
  term: z.object({ name: z.string().trim().max(500).nullish() }).nullish(),
  access_restricted_by_date: z.boolean().optional(),
  concluded: z.boolean().optional(),
  enrollments: z
    .array(z.object({ type: z.string().optional() }))
    .max(100)
    .nullish(),
});
const submissionRecord = z.object({
  assignment_visible: z.boolean().optional(),
  excused: z.boolean().nullish(),
  missing: z.boolean().optional(),
  score: z.number().nullish(),
  grade: z.string().max(120).nullish(),
  posted_at: maybeInstant,
  submitted_at: maybeInstant,
  workflow_state: z.string().optional(),
});
const assignmentRecord = z.object({
  id: canvasId,
  course_id: canvasId.optional(),
  name: z.string().trim().min(1).max(2000),
  published: z.boolean().optional(),
  locked_for_user: z.boolean().optional(),
  due_at: maybeInstant,
  unlock_at: maybeInstant,
  lock_at: maybeInstant,
  points_possible: z.number().nonnegative().nullish(),
  quiz_id: canvasId.nullish(),
  is_quiz_assignment: z.boolean().optional(),
  submission_types: z.array(z.string()).max(50).optional(),
  submission: submissionRecord.nullish(),
});
const announcementRecord = z.object({
  id: canvasId,
  context_code: z.string(),
  title: z.string().trim().min(1).max(2000),
  message: z.string().nullish(),
  posted_at: maybeInstant,
  published: z.boolean().optional(),
});

export const CanvasCoursePageSchema = z.array(courseRecord).max(200);
export const CanvasAssignmentPageSchema = z.array(assignmentRecord).max(200);
export const CanvasAnnouncementPageSchema = z.array(announcementRecord).max(200);
