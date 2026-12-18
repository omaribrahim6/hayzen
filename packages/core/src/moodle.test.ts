import { describe, expect, it } from "vitest";
import { AssessmentSchema, CourseSchema, SourceSchema } from "@hayzen/contracts";
import { parseMoodleAssignments, parseMoodleCourses } from "./moodle.js";
import { getUniversity, listUniversitySummaries, registerUniversity } from "./universities.js";

const config = {
  driver: "moodle_lms" as const,
  origin: "https://moodle.example.invalid",
  basePath: "/learning",
  timeZone: "America/Vancouver",
  universityId: "moodle-fixture",
};
const rawCourse = {
  id: "9007199254740993",
  fullname: "Synthetic &amp; Practice",
  shortname: "SYN 105",
};
const observed = "2026-10-12T12:00:00.000Z";
const deadline = "2026-10-10T04:00:00.000Z";
const timestamp = Date.parse(deadline) / 1000;

describe("Moodle API projection", () => {
  it("keeps only selected visible course fields and supports an installation prefix and 64-bit string IDs", () => {
    const result = parseMoodleCourses(
      {
        nextoffset: 7,
        courses: [
          {
            ...rawCourse,
            summary: "ignored payload",
            user_id: "redacted fixture field",
            viewurl: "https://elsewhere.example.invalid",
          },
          { id: 50, fullname: "Not visible", visible: false },
        ],
      },
      config,
    );
    expect(result).toMatchObject({
      nextOffset: 7,
      received: 2,
      courses: [
        expect.objectContaining({
          moodleId: rawCourse.id,
          course: expect.objectContaining({
            id: `course_moodle_moodle-fixture_${rawCourse.id}`,
            term: "Current Semester",
            name: "Synthetic & Practice",
            lmsUrl: `${config.origin}/learning/course/view.php?id=${rawCourse.id}`,
          }),
        }),
      ],
    });
    expect(CourseSchema.safeParse(result.courses[0]?.course).success).toBe(true);
    expect(JSON.stringify(result)).not.toMatch(/elsewhere|ignored payload|redacted fixture field/);
    expect(() =>
      parseMoodleCourses(
        { nextoffset: 1, courses: [{ ...rawCourse, id: Number(rawCourse.id) }] },
        config,
      ),
    ).toThrow();
  });

  it("uses Moodle's effective timestamps and the course-module link without treating a max score as a grade", () => {
    const [entry] = parseMoodleCourses({ nextoffset: 1, courses: [rawCourse] }, config).courses;
    const courses = new Map([[entry!.moodleId, entry!.course]]);
    const results = parseMoodleAssignments(
      {
        courses: [
          {
            id: rawCourse.id,
            assignments: [
              {
                id: 80,
                cmid: 880,
                course: rawCourse.id,
                name: "Worksheet &amp; notes",
                duedate: timestamp,
                allowsubmissionsfromdate: 0,
                cutoffdate: timestamp + 3600,
                nosubmissions: 1,
                grade: 25,
                intro: "<script>private fixture</script>",
                html_url: "https://elsewhere.example.invalid",
              },
              { id: 81, cmid: 881, course: rawCourse.id, name: "Undated", duedate: 0 },
            ],
          },
        ],
      },
      courses,
      config,
      observed,
    );
    expect(results[0]?.assessment).toMatchObject({
      id: `asmt_moodle_moodle-fixture_${rawCourse.id}_880`,
      title: "Worksheet & notes",
      due: { instant: deadline, date: "2026-10-09", tz: "America/Vancouver" },
      closesAt: { instant: "2026-10-10T05:00:00.000Z" },
      submittable: false,
      score: null,
      weight: null,
      state: "upcoming",
      url: `${config.origin}/learning/mod/assign/view.php?id=880`,
    });
    expect(results[0]?.assessment.submissionTracked).toBeUndefined();
    expect(results[1]?.assessment.due).toBeUndefined();
    expect(results[0]?.source.quote).toContain(deadline);
    expect(AssessmentSchema.safeParse(results[0]?.assessment).success).toBe(true);
    expect(SourceSchema.safeParse(results[0]?.source).success).toBe(true);
    expect(JSON.stringify(results)).not.toMatch(/elsewhere|private fixture/);
  });

  it("rejects mismatched courses and course-level permission warnings but accepts hidden-module omissions", () => {
    const entry = parseMoodleCourses({ nextoffset: 1, courses: [rawCourse] }, config).courses[0]!;
    const courses = new Map([[entry.moodleId, entry.course]]);
    const parse = (raw: unknown) => parseMoodleAssignments(raw, courses, config, observed);
    expect(() => parse({ courses: [{ id: 7, assignments: [] }] })).toThrow("unrequested");
    expect(() =>
      parse({
        courses: [
          { id: rawCourse.id, assignments: [{ id: 1, cmid: 9, course: 7, name: "Wrong course" }] },
        ],
      }),
    ).toThrow("outside");
    expect(() => parse({ courses: [], warnings: [{ item: "course" }] })).toThrow("permissions");
    expect(
      parse({ courses: [{ id: rawCourse.id, assignments: [] }], warnings: [{ item: "module" }] }),
    ).toEqual([]);
  });

  it("declares an opt-in service rather than pretending a browser SSO session is sufficient", () => {
    const base = getUniversity("carleton");
    const profile = {
      id: "moodle-fixture",
      name: "Moodle Fixture",
      shortName: "Fixture",
      domain: "example.invalid",
      portalName: "Registrar",
      portalUrl: "https://registrar.example.invalid",
      gpaMaximum: 4,
      courseExample: "SYN 105",
      letterGrades: base.letterGrades,
      gradePoints: base.gradePoints,
      ssoIdpHost: "sso.example.invalid",
      ...(base.sis && { sis: base.sis }),
      lms: config,
    };
    registerUniversity(profile);
    expect(listUniversitySummaries().find(({ id }) => id === profile.id)).toMatchObject({
      drivers: expect.arrayContaining(["moodle_lms"]),
      capabilities: { lms: true, singleSso: false },
    });
    expect(() =>
      registerUniversity({
        ...profile,
        lms: { ...config, origin: "https://moodle.example.invalid/page" },
      }),
    ).toThrow(/bare origin/);
    expect(() =>
      registerUniversity({ ...profile, lms: { ...config, basePath: "/a/../b" } }),
    ).toThrow(/safe path/);
    expect(() =>
      registerUniversity({ ...profile, lms: { ...config, timeZone: "invalid" } }),
    ).toThrow(/IANA/);
  });
});
