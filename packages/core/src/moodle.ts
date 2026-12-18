import type {
  Assessment,
  AssessmentId,
  Course,
  CourseId,
  Source,
  SourceId,
  UniversityId,
} from "@hayzen/contracts";
import { MoodleAssignmentsSchema, MoodleEnrolledCoursesSchema } from "@hayzen/contracts/moodle";
import { stripHtml } from "./html-text.js";
import { parseDueAt } from "./time.js";
import type { MoodleDriverConfig } from "./universities.js";

type MoodleContext = MoodleDriverConfig & { readonly universityId: UniversityId };
const palette: ReadonlyArray<Course["color"]> = ["moss", "plum", "denim", "ochre", "rose"];

function dueAt(timestamp: number | undefined, timeZone: string) {
  return timestamp ? parseDueAt(new Date(timestamp * 1000).toISOString(), timeZone) : undefined;
}

function moodleUrl(config: MoodleDriverConfig, path: string): string {
  return `${config.origin}${config.basePath ?? ""}${path}`;
}

export function parseMoodleCourses(raw: unknown, context: MoodleContext) {
  const data = MoodleEnrolledCoursesSchema.parse(raw);
  const courses = data.courses.flatMap((entry): Array<{ moodleId: string; course: Course }> => {
    if (entry.visible === false || entry.visible === 0) return [];
    const name = stripHtml(entry.fullname).slice(0, 180);
    if (!name) return [];
    const code = stripHtml(entry.shortname ?? "").slice(0, 40) || `Moodle ${entry.id}`;
    return [
      {
        moodleId: entry.id,
        course: {
          id: `course_moodle_${context.universityId}_${entry.id}` as CourseId,
          universityId: context.universityId,
          code,
          name,
          color: palette[Number(entry.id.slice(-4)) % palette.length]!,
          term: "Current Semester",
          lmsUrl: moodleUrl(context, `/course/view.php?id=${entry.id}`),
        },
      },
    ];
  });
  return { courses, received: data.courses.length, nextOffset: data.nextoffset };
}

export function parseMoodleAssignments(
  raw: unknown,
  courses: ReadonlyMap<string, Course>,
  context: MoodleContext,
  observedAt: string,
): Array<{ assessment: Assessment; source: Source }> {
  const response = MoodleAssignmentsSchema.parse(raw);
  if (response.warnings.some((warning) => warning.item === "course")) {
    throw new Error("Moodle permissions changed for an enrolled course.");
  }
  return response.courses.flatMap((group) => {
    const course = courses.get(group.id);
    if (!course) throw new Error("Moodle returned an unrequested course.");
    return group.assignments.flatMap((entry): Array<{ assessment: Assessment; source: Source }> => {
      if (entry.course !== group.id)
        throw new Error("Moodle returned an assignment outside its course.");
      const title = stripHtml(entry.name).slice(0, 240);
      if (!title) return [];
      const suffix = `${context.universityId}_${group.id}_${entry.cmid}`;
      const sourceId = `src_moodle_assignment_${suffix}` as SourceId;
      const url = moodleUrl(context, `/mod/assign/view.php?id=${entry.cmid}`);
      // Moodle applies the authenticated user's overrides before exposing these timestamps.
      // The metadata has neither a released grade nor a verified submission status.
      const due = dueAt(entry.duedate, context.timeZone);
      const availableFrom = dueAt(entry.allowsubmissionsfromdate, context.timeZone);
      const closesAt = dueAt(entry.cutoffdate, context.timeZone);
      return [
        {
          assessment: {
            id: `asmt_moodle_${suffix}` as AssessmentId,
            courseId: course.id,
            title,
            kind: "Assignment",
            url,
            ...(due ? { due } : {}),
            ...(availableFrom ? { availableFrom } : {}),
            ...(closesAt ? { closesAt } : {}),
            ...(entry.nosubmissions ? { submittable: false } : {}),
            weight: null,
            score: null,
            state: "upcoming",
            sourceIds: [sourceId],
          },
          source: {
            id: sourceId,
            courseId: course.id,
            title,
            kind: "moodle_assignment",
            authority: "official",
            location: `Moodle · ${course.code}`,
            url,
            quote: due?.instant ? `Due: ${due.instant}` : "",
            observedAt,
          },
        },
      ];
    });
  });
}
