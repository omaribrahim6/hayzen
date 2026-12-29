import { describe, expect, it } from "vitest";
import {
  blackboardAnnouncementsPath,
  blackboardColumnsPath,
  blackboardCoursePath,
  blackboardEnrollmentsPath,
  blackboardMePath,
  blackboardNextPath,
  blackboardTermPath,
  blackboardUserGradesPath,
  buildBlackboardCoursework,
  isBlackboardApiPath,
  parseBlackboardAnnouncements,
  parseBlackboardColumns,
  parseBlackboardCourse,
  parseBlackboardEnrollments,
  parseBlackboardTerm,
  parseBlackboardUserGrades,
  parseBlackboardUserId,
} from "./blackboard.js";

const ORIGIN = "https://learn.example.invalid";
const CTX = { origin: ORIGIN, universityId: "seneca", timeZone: "America/Toronto" } as const;

describe("Blackboard API allowlist and pagination", () => {
  it("allows only fixed read-only endpoints on the configured origin", () => {
    expect(isBlackboardApiPath(blackboardMePath, ORIGIN)).toBe(true);
    expect(isBlackboardApiPath(blackboardEnrollmentsPath, ORIGIN)).toBe(true);
    expect(isBlackboardApiPath(blackboardCoursePath("_101_1"), ORIGIN)).toBe(true);
    expect(isBlackboardApiPath(blackboardTermPath("_22_1"), ORIGIN)).toBe(true);
    expect(isBlackboardApiPath(blackboardColumnsPath("_101_1"), ORIGIN)).toBe(true);
    expect(isBlackboardApiPath(blackboardUserGradesPath("_101_1", "_99_1"), ORIGIN)).toBe(true);
    expect(isBlackboardApiPath(blackboardAnnouncementsPath("_101_1"), ORIGIN)).toBe(true);

    // Rejects arbitrary endpoints, roster/classmates, unexpected query params, and path traversal.
    expect(isBlackboardApiPath("/learn/api/public/v1/courses/_101_1/users", ORIGIN)).toBe(false);
    expect(isBlackboardApiPath("/learn/api/public/v1/users/me/courses?expand=user", ORIGIN)).toBe(
      false,
    );
    expect(isBlackboardApiPath("/learn/api/public/v1/users/me?limit=10", ORIGIN)).toBe(false);
    expect(isBlackboardApiPath("/learn/api/public/v3/courses/../users", ORIGIN)).toBe(false);
    expect(isBlackboardApiPath("https://evil.invalid/learn/api/public/v1/users/me", ORIGIN)).toBe(
      false,
    );
  });

  it("follows only same-origin, same-endpoint paging.nextPage links", () => {
    const first = blackboardColumnsPath("_101_1");
    expect(
      blackboardNextPath(
        {
          results: [],
          paging: {
            nextPage: `${ORIGIN}/learn/api/public/v2/courses/_101_1/gradebook/columns?offset=100&limit=100`,
          },
        },
        first,
        ORIGIN,
      ),
    ).toBe("/learn/api/public/v2/courses/_101_1/gradebook/columns?offset=100&limit=100");

    // Cross-course or cross-origin pagination must throw.
    expect(() =>
      blackboardNextPath(
        {
          results: [],
          paging: {
            nextPage: `${ORIGIN}/learn/api/public/v2/courses/_202_1/gradebook/columns?offset=100`,
          },
        },
        first,
        ORIGIN,
      ),
    ).toThrow();
    expect(() =>
      blackboardNextPath(
        {
          results: [],
          paging: {
            nextPage:
              "https://other.invalid/learn/api/public/v2/courses/_101_1/gradebook/columns?offset=100",
          },
        },
        first,
        ORIGIN,
      ),
    ).toThrow();
  });
});

describe("Blackboard parsers", () => {
  it("reads only the internal user id from /users/me and filters active student enrollments", () => {
    expect(
      parseBlackboardUserId({
        id: "_987_1",
        userName: "jstudent",
        studentId: "123456789",
        name: { given: "Jane", family: "Student" },
      }),
    ).toBe("_987_1");

    const enrollments = parseBlackboardEnrollments({
      results: [
        {
          courseId: "_101_1",
          courseRoleId: "Student",
          availability: { available: "Yes" },
          course: {
            id: "_101_1",
            courseId: "IPC144NAA.02412.2261",
            name: "IPC144NAA - Introduction to Programming Using C",
            termId: "_50_1",
            organization: false,
            availability: { available: "Yes" },
          },
        },
        {
          courseId: "_102_1",
          courseRoleId: "Student",
          availability: { available: "Disabled" },
        },
        {
          courseId: "_103_1",
          courseRoleId: "Instructor",
          availability: { available: "Yes" },
        },
      ],
    });
    expect(enrollments).toHaveLength(1);
    expect(enrollments[0]!.courseId).toBe("_101_1");

    const term = parseBlackboardTerm({ id: "_50_1", name: "Winter 2026" });
    const parsed = parseBlackboardCourse(enrollments[0]!.embeddedCourse, CTX, term.name);
    expect(parsed?.course.code).toBe("IPC 144");
    expect(parsed?.course.name).toBe("Introduction to Programming Using C");
    expect(parsed?.course.term).toBe("Winter 2026");
    expect(parsed?.course.lmsUrl).toBe(`${ORIGIN}/ultra/courses/_101_1/outline`);

    // Organizations are skipped.
    expect(
      parseBlackboardCourse(
        {
          id: "_200_1",
          name: "Student Hub",
          organization: true,
          availability: { available: "Yes" },
        },
        CTX,
      ),
    ).toBeNull();
  });

  it("extracts overall course totals into lmsGrade and keeps calculated columns out of assessments", () => {
    const course = parseBlackboardCourse(
      {
        id: "_101_1",
        courseId: "BTP100NAA.01001.2261",
        name: "BTP100NAA - Programming Fundamentals",
        availability: { available: "Yes" },
      },
      CTX,
      "Winter 2026",
    )!;
    const columns = parseBlackboardColumns({
      results: [
        {
          id: "_col_total",
          name: "Overall Grade",
          externalGrade: true,
          score: { possible: 100 },
          grading: { type: "Calculated" },
          availability: { available: "Yes" },
        },
        {
          id: "_col_1",
          name: "Workshop 1",
          externalGrade: false,
          score: { possible: 20 },
          grading: { type: "Attempts", due: "2026-02-10T04:59:00.000Z" },
          availability: { available: "Yes" },
        },
        {
          id: "_col_2",
          name: "Midterm Exam",
          externalGrade: false,
          score: { possible: 50 },
          grading: { type: "Manual", due: "2026-02-20T18:00:00.000Z" },
          availability: { available: "Yes" },
        },
        {
          id: "_col_3",
          name: "Quiz 2",
          externalGrade: false,
          score: { possible: 10 },
          grading: { type: "Attempts" },
          availability: { available: "Yes" },
        },
        {
          id: "_col_hidden",
          name: "Draft Lab",
          externalGrade: false,
          score: { possible: 10 },
          availability: { available: "No" },
        },
      ],
    });
    const grades = parseBlackboardUserGrades(
      {
        results: [
          {
            userId: "_987_1",
            columnId: "_col_total",
            status: "Graded",
            displayGrade: { score: 86.5, possible: 100, text: "86.5%", gradeSymbol: "A" },
          },
          {
            userId: "_987_1",
            columnId: "_col_1",
            status: "Graded",
            score: 18,
            displayGrade: { text: "18/20" },
            feedback: "<p>Clean pointer logic.</p>",
          },
          {
            userId: "_987_1",
            columnId: "_col_2",
            status: "NeedsGrading",
            lastRelevantDate: "2026-02-20T17:45:00.000Z",
          },
          {
            userId: "_987_1",
            columnId: "_col_3",
            exempt: true,
          },
        ],
      },
      "_987_1",
    );

    const { assessments, lmsGrade } = buildBlackboardCoursework(
      course,
      columns,
      grades,
      CTX,
      "2026-02-21T12:00:00.000Z",
    );
    expect(lmsGrade).toEqual({ percent: 86.5, letter: "A" });
    expect(assessments.map((a) => a.assessment.title)).toEqual([
      "Workshop 1",
      "Midterm Exam",
      "Quiz 2",
    ]);
    expect(assessments[0]!.assessment).toMatchObject({
      kind: "Lab",
      score: 90,
      state: "graded",
      submissionTracked: true,
      displayedGrade: "18/20",
      feedback: "Clean pointer logic.",
    });
    expect(assessments[1]!.assessment).toMatchObject({
      kind: "Exam",
      score: null,
      state: "submitted",
      submissionTracked: false,
      submittedAt: "2026-02-20T17:45:00.000Z",
    });
    expect(assessments[2]!.assessment).toMatchObject({
      kind: "Quiz",
      score: null,
      state: "excused",
    });

    // Rejects grade rows belonging to another user.
    expect(() =>
      parseBlackboardUserGrades(
        { results: [{ userId: "_other_1", columnId: "_col_1", score: 10 }] },
        "_987_1",
      ),
    ).toThrow();
  });

  it("parses available course announcements and strips HTML without reading author info", () => {
    const course = parseBlackboardCourse(
      { id: "_101_1", courseId: "IPC144", name: "IPC144", availability: { available: "Yes" } },
      CTX,
    )!;
    const rows = parseBlackboardAnnouncements(
      {
        results: [
          {
            id: "_ann_1",
            title: "Lab room moved",
            body: "<p>Meet in <b>DB2080</b> this week.</p>",
            created: "2026-01-15T14:00:00.000Z",
            creator: "_prof_1",
            availability: { duration: { type: "Permanent" } },
          },
          {
            id: "_ann_future",
            title: "Scheduled notice",
            body: "<p>Not yet.</p>",
            created: "2026-01-15T14:00:00.000Z",
            availability: {
              duration: { type: "DatesRange", start: "2026-03-01T00:00:00.000Z" },
            },
          },
        ],
      },
      course,
      CTX,
      "2026-02-01T12:00:00.000Z",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.announcement).toMatchObject({
      title: "Lab room moved",
      body: "Meet in DB2080 this week.",
      postedAt: "2026-01-15T14:00:00.000Z",
    });
    expect(rows[0]!.source.kind).toBe("blackboard_announcement");
  });

  it(
    "handles regex-special course keys without ReDoS and fails closed on missing role/userId",
    { timeout: 2_000 },
    () => {
      // Unescaped regex metacharacters and asterisk codes must not throw or backtrack.
      const evilKey = "(a+)+";
      const evilName = `${"a".repeat(1500)}!`;
      const parsedEvil = parseBlackboardCourse(
        { id: "_501_1", courseId: evilKey, name: evilName, availability: { available: "Yes" } },
        CTX,
      );
      expect(parsedEvil?.course.code).toBe(evilKey);
      expect(parsedEvil?.course.name).toBe(evilName.slice(0, 180));

      const asterisk = parseBlackboardCourse(
        {
          id: "_502_1",
          courseId: "BIOL*1080",
          name: "BIOL*1080 - Biological Concepts",
          availability: { available: "Yes" },
        },
        CTX,
      );
      expect(asterisk?.course.name).toBe("Biological Concepts");

      // Enrollments missing courseRoleId or availability fail closed.
      expect(
        parseBlackboardEnrollments({
          results: [
            { courseId: "_1_1", availability: { available: "Yes" } },
            { courseId: "_2_1", courseRoleId: "Student" },
          ],
        }),
      ).toEqual([]);

      // Grade rows missing userId fail closed.
      expect(() =>
        parseBlackboardUserGrades({ results: [{ columnId: "_c1", score: 10 }] }, "_987_1"),
      ).toThrow();
    },
  );
});
