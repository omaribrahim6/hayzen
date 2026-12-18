import { z } from "zod";

const moodleId = z
  .union([z.number().int().positive(), z.string()])
  .transform(String)
  .pipe(z.string().regex(/^[1-9]\d{0,19}$/));
const moodleTimestamp = z.number().int().min(0).max(253402300799).optional();
const moodleName = z.string().trim().min(1).max(1000);
const course = z.object({
  id: moodleId,
  fullname: moodleName,
  shortname: z.string().trim().max(300).optional(),
  visible: z.union([z.boolean(), z.literal(0), z.literal(1)]).optional(),
});

export const MoodleEnrolledCoursesSchema = z.object({
  courses: z.array(course).max(50),
  nextoffset: z.number().int().min(0).max(50_000),
});

const assignment = z.object({
  id: moodleId,
  cmid: moodleId,
  course: moodleId,
  name: moodleName,
  duedate: moodleTimestamp,
  allowsubmissionsfromdate: moodleTimestamp,
  cutoffdate: moodleTimestamp,
  nosubmissions: z.union([z.boolean(), z.literal(0), z.literal(1)]).optional(),
});

export const MoodleAssignmentsSchema = z.object({
  courses: z.array(z.object({ id: moodleId, assignments: z.array(assignment).max(400) })).max(10),
  warnings: z
    .array(z.object({ item: z.string().optional() }))
    .max(500)
    .default([]),
});
