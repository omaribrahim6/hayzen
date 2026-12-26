import { describe, expect, it } from "vitest";
import { AssessmentSchema, CourseSchema, SourceSchema, type Assessment } from "@hayzen/contracts";
import { currentLetterGrade, evaluateCourseGrades } from "./grades.js";
import { describeAvailabilityWindow } from "./lms-activity.js";
import { classifyUrgency } from "./today.js";
import {
  canvasAnnouncementsPath,
  canvasAssignmentsPath,
  canvasCoursesPath,
  canvasGrading,
  canvasGroupsPath,
  canvasNextPath,
  isCanvasApiPath,
  parseCanvasAnnouncements,
  parseCanvasAssignments,
  parseCanvasCourses,
  parseCanvasGroups,
  type CanvasCourse,
} from "./canvas.js";
import {
  getUniversity,
  isSessionLmsHomeUrl,
  listUniversitySummaries,
  registerUniversity,
} from "./universities.js";

const context = {
  universityId: "canvas-fixture",
  origin: "https://canvas.example.invalid",
  timeZone: "America/Toronto",
};
const observedAt = "2026-10-10T12:00:00Z";
const id = "9007199254740993";
const fixture = {
  id,
  name: "Synthetic Circuits",
  course_code: "SYN 1234",
  time_zone: "America/Vancouver",
  term: { name: "Fall 2026" },
  enrollments: [{ type: "student", user_id: "non-persisted" }],
};

describe("Canvas data mapping", () => {
  it("validates wide IDs, uses the course timezone and discards inaccessible or privileged courses", () => {
    const rows = parseCanvasCourses(
      [
        fixture,
        { ...fixture, id: 43, concluded: true },
        { ...fixture, id: 44, access_restricted_by_date: true },
        { ...fixture, id: 45, enrollments: [{ type: "student" }, { type: "teacher" }] },
      ],
      context,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      canvasId: id,
      tz: "America/Vancouver",
      course: {
        id: `course_canvas_canvas-fixture_${id}`,
        name: fixture.name,
        code: fixture.course_code,
        term: "Fall 2026",
        lmsUrl: `${context.origin}/courses/${id}`,
      },
    });
    expect(CourseSchema.safeParse(rows[0]?.course).success).toBe(true);
    expect(JSON.stringify(rows)).not.toContain("non-persisted");
    expect(() => parseCanvasCourses([{ ...fixture, id: Number(id) }], context)).toThrow();
  });

  it("maps the student's effective due timestamp and own released grade, without inventing a weight", () => {
    const course = parseCanvasCourses([fixture], context)[0]!;
    const [row] = parseCanvasAssignments(
      [
        {
          id: 17,
          course_id: id,
          name: "Week 2 quiz",
          due_at: "2026-10-10T03:00:00Z",
          points_possible: 20,
          is_quiz_assignment: true,
          quiz_id: 27,
          html_url: "https://unrelated.example.invalid/link",
          submission: {
            score: 18,
            grade: "18",
            posted_at: "2026-10-10T09:00:00Z",
            submitted_at: "2026-10-10T02:00:00Z",
            user_id: "non-persisted",
          },
        },
      ],
      course,
      context,
      observedAt,
    );
    expect(row?.assessment).toMatchObject({
      id: `asmt_canvas_canvas-fixture_${id}_17`,
      due: {
        instant: "2026-10-10T03:00:00.000Z",
        date: "2026-10-09",
        dateOnly: false,
        tz: "America/Vancouver",
      },
      kind: "Quiz",
      submissionTracked: true,
      score: 90,
      weight: null,
      state: "graded",
      url: `${context.origin}/courses/${id}/assignments/17`,
    });
    expect(row?.source.quote).toContain("18 / 20 points");
    expect(AssessmentSchema.safeParse(row?.assessment).success).toBe(true);
    expect(SourceSchema.safeParse(row?.source).success).toBe(true);
    expect(JSON.stringify(row)).not.toContain("non-persisted");
  });

  it("does not treat an unposted grade or inaccessible work as a posted assessment", () => {
    const course = parseCanvasCourses([fixture], context)[0]!;
    const rows = parseCanvasAssignments(
      [
        {
          id: 1,
          name: "Not posted",
          points_possible: 100,
          submission: { score: 0, posted_at: null, workflow_state: "submitted" },
        },
        { id: 2, name: "Excused", submission: { excused: true, score: 0, posted_at: observedAt } },
        { id: 3, name: "Hidden", submission: { assignment_visible: false } },
        { id: 4, name: "Unpublished", published: false },
        {
          id: 5,
          name: "Actual zero",
          points_possible: 20,
          submission: { score: 0, posted_at: observedAt },
        },
        {
          id: 6,
          name: "Practice",
          points_possible: 0,
          submission: { score: 1, posted_at: observedAt },
        },
        {
          id: 7,
          name: "Essay quiz",
          submission_types: ["online_quiz"],
          submission: { workflow_state: "pending_review" },
        },
        {
          id: 8,
          name: "In-class exam",
          submission_types: ["on_paper"],
          submission: { workflow_state: "unsubmitted" },
        },
      ],
      course,
      context,
      observedAt,
    ).map((row) => row.assessment);
    expect(
      rows.map(({ title, score, state, submissionTracked }) => ({
        title,
        score,
        state,
        submissionTracked,
      })),
    ).toEqual([
      { title: "Not posted", score: null, state: "submitted", submissionTracked: true },
      { title: "Excused", score: null, state: "excused", submissionTracked: true },
      { title: "Actual zero", score: 0, state: "graded", submissionTracked: true },
      { title: "Practice", score: null, state: "graded", submissionTracked: true },
      { title: "Essay quiz", score: null, state: "submitted", submissionTracked: true },
      { title: "In-class exam", score: null, state: "upcoming", submissionTracked: false },
    ]);
    expect(() => parseCanvasCourses("not-an-array", context)).toThrow();
    expect(() =>
      parseCanvasAssignments(
        [{ id: 9, name: "Bad date", due_at: "2026-02-30T00:00:00Z" }],
        course,
        context,
        observedAt,
      ),
    ).toThrow();
    expect(() =>
      parseCanvasAssignments(
        [{ id: 10, name: "Negative", points_possible: -5 }],
        course,
        context,
        observedAt,
      ),
    ).toThrow();
  });

  it("calls work missed only when Canvas does, not when it is done on paper or in another tool", () => {
    const course = parseCanvasCourses([fixture], context)[0]!;
    const due_at = "2026-09-01T04:59:00Z"; // over a month before `observedAt`
    const lock_at = "2026-09-02T04:59:00Z";
    const work = (id: number, types: string[], extra = {}, submission = {}) => ({
      id,
      name: `Work ${id}`,
      due_at,
      submission_types: types,
      submission: { workflow_state: "unsubmitted", missing: false, ...submission },
      ...extra,
    });
    const status = (row: object) => {
      const [parsed] = parseCanvasAssignments([row], course, context, observedAt);
      expect(AssessmentSchema.safeParse(parsed?.assessment).success).toBe(true);
      return classifyUrgency(parsed!.assessment, new Date(observedAt)).status;
    };
    const locked = { lock_at, locked_for_user: true };

    expect(status(work(1, ["on_paper"]))).toBe("past");
    expect(status(work(2, ["none"]))).toBe("past");
    expect(status(work(3, []))).toBe("past");
    expect(status(work(4, ["external_tool"], locked))).toBe("past");
    // Online work the instructor let off: Canvas reports it as not missing.
    expect(status(work(5, ["online_upload"], locked))).toBe("past");

    expect(status(work(6, ["online_upload"], locked, { missing: true }))).toBe("missed");
    expect(status(work(7, ["on_paper"], locked, { missing: true }))).toBe("missed");
    // New Quizzes run as an outside tool, but Canvas collects them.
    const newQuiz = work(8, ["external_tool"], { is_quiz_lti_assignment: true, due_at: null });
    const [quiz] = parseCanvasAssignments([newQuiz], course, context, observedAt);
    expect(quiz?.assessment.submissionTracked).toBe(true);
  });

  it("closes work once its lock date passes, not while it is still to open", () => {
    const course = parseCanvasCourses([fixture], context)[0]!;
    const read = (extra: object) =>
      parseCanvasAssignments(
        [{ id: 1, name: "Reading", locked_for_user: true, submission: {}, ...extra }],
        course,
        context,
        observedAt,
      )[0]!.assessment;
    const now = new Date(observedAt);

    const opensLater = read({ unlock_at: "2026-10-20T13:00:00Z" });
    expect(opensLater).not.toHaveProperty("submittable");
    expect(classifyUrgency(opensLater, now)).toMatchObject({ status: "no_date", missed: false });
    expect(describeAvailabilityWindow(opensLater, now)?.kind).toBe("not_open_yet");

    // Behind an unfinished module, Canvas sends no date at all.
    const behindModule = read({ lock_info: { context_module: { id: 5 } } });
    expect(behindModule).not.toHaveProperty("submittable");
    expect(classifyUrgency(behindModule, now).missed).toBe(false);

    expect(read({ lock_at: "2026-10-01T13:00:00Z" }).submittable).toBe(false);
  });

  it("strips announcement HTML, authors and payload links; ignores future and unpublished notices", () => {
    const course = parseCanvasCourses([fixture], context)[0]!;
    const notice = {
      id: 5,
      context_code: `course_${id}`,
      title: "Lab room moved",
      message: "<p>Room &amp; time updated</p><script>findThisScript();</script>",
      posted_at: observedAt,
      author: { email: "private-placeholder" },
      html_url: "https://unrelated.example.invalid/link",
    };
    const rows = parseCanvasAnnouncements(
      [
        notice,
        { ...notice, id: 6, posted_at: "2027-01-01T00:00:00Z" },
        { ...notice, id: 7, published: false },
      ],
      course,
      context,
      observedAt,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.announcement).toMatchObject({
      body: "Room & time updated",
      url: `${context.origin}/courses/${id}/discussion_topics/5`,
    });
    const data = JSON.stringify(rows);
    for (const unwanted of ["findThisScript", "private-placeholder", "unrelated.example"]) {
      expect(data).not.toContain(unwanted);
    }
    expect(() =>
      parseCanvasAnnouncements(
        [{ ...notice, context_code: "course_2" }],
        course,
        context,
        observedAt,
      ),
    ).toThrow();
    expect(() =>
      parseCanvasAssignments(
        [{ id: 1, course_id: 2, name: "Wrong context" }],
        course,
        context,
        observedAt,
      ),
    ).toThrow();
  });
});

describe("Canvas grades", () => {
  const enrollment = (score: number | null, letter: string | null = null) => [
    { type: "student", computed_current_score: score, computed_current_grade: letter },
  ];
  const courseWith = (extra: object) => parseCanvasCourses([{ ...fixture, ...extra }], context)[0]!;
  const work = (id: number, group: number, points: number, score: number | null, extra = {}) => ({
    id,
    name: `Item ${id}`,
    assignment_group_id: group,
    points_possible: points,
    grading_type: "points",
    submission:
      score === null ? {} : { score, grade: String(score), posted_at: "2026-10-01T00:00:00Z" },
    ...extra,
  });
  const group = (id: number, group_weight: number, rules = {}) => ({
    id,
    name: `Group ${id}`,
    group_weight,
    rules,
  });
  const setup = (course: CanvasCourse, groups: object[], items: object[]) => {
    const rows = parseCanvasAssignments(items, course, context, observedAt);
    const result = canvasGrading(course, parseCanvasGroups(groups), rows);
    const linked = rows.map((r) => ({ ...r.assessment, ...result?.links.get(r.assessment.id) }));
    const graded = { ...course.course, ...(result ? { grading: result.grading } : {}) };
    return {
      result,
      own: evaluateCourseGrades({ ...graded, lmsGrade: undefined }, linked),
      linked,
    };
  };

  it("keeps Canvas's own total and letter, and nothing when the instructor hides them", () => {
    expect(courseWith({ enrollments: enrollment(91.37, "A-") }).course.lmsGrade).toEqual({
      percent: 91.37,
      letter: "A-",
    });
    expect(courseWith({ enrollments: enrollment(88) }).course.lmsGrade).toEqual({ percent: 88 });
    expect(courseWith({ enrollments: enrollment(null) }).course.lmsGrade).toBeUndefined();
    expect(courseWith({}).course).not.toHaveProperty("lmsGrade");
  });

  it("reads group weights, drops and point shares so the result equals Canvas's total", () => {
    // Homework: 50, 90, 100 of 100 with the lowest dropped = 95%. Exams: (40 + 160) / 250 = 80%.
    const course = courseWith({
      apply_assignment_group_weights: true,
      enrollments: enrollment(86),
    });
    const { result, own } = setup(
      course,
      [group(1, 40, { drop_lowest: 1 }), group(2, 60)],
      [work(1, 1, 100, 50), work(2, 1, 100, 90), work(3, 1, 100, 100), work(4, 2, 50, 40)].concat(
        work(5, 2, 200, 160),
        work(6, 2, 10, 10, { omit_from_final_grade: true }),
      ),
    );
    expect(result?.grading.categories).toMatchObject([
      { name: "Group 1", weight: 40, dropLowest: 1, itemWeighting: "equal" },
      { name: "Group 2", weight: 60, dropLowest: 0, itemWeighting: "weighted" },
    ]);
    expect(own.summary.currentPercent).toBeCloseTo(86, 6);
    expect(own.summary.complete).toBe(true);
    expect(own.droppedAssessmentIds).toEqual(["asmt_canvas_canvas-fixture_9007199254740993_1"]);
    expect([...result!.links.values()].map((l) => l.weight)).toEqual([20, 20, 20, 12, 48, 0]);
  });

  it("can still project when every weighted group drops scores and some work does not count", () => {
    const course = courseWith({
      apply_assignment_group_weights: true,
      enrollments: enrollment(90),
    });
    const { own, linked } = setup(
      course,
      [group(1, 100, { drop_lowest: 1 }), group(2, 0)],
      [work(1, 1, 10, 5), work(2, 1, 10, 9), work(3, 1, 10, null), work(4, 2, 10, 10)],
    );
    expect(own.summary).toMatchObject({ complete: true, totalWeight: 100 });
    expect(linked[3]!.weight).toBe(0);
  });

  it("projects a points course without scores for zero-point or omitted work", () => {
    const { own } = setup(
      courseWith({ apply_assignment_group_weights: false }),
      [group(1, 0)],
      [
        work(1, 1, 10, 8),
        work(2, 1, 0, null),
        work(3, 1, 10, null, { omit_from_final_grade: true }),
      ],
    );
    expect(own.simulation).toMatchObject({
      projectedFinal: 80,
      requiredOnOpen: null,
      heaviestOpen: null,
      openWeight: 0,
    });
  });

  it("keeps a replaceable drop open but ignores the separate unweighted group", () => {
    const course = courseWith({ apply_assignment_group_weights: true });
    const { own, linked, result } = setup(
      course,
      [group(1, 100, { drop_lowest: 1 }), group(2, 0)],
      [work(1, 1, 10, 7), work(2, 1, 10, null), work(3, 2, 10, null)],
    );
    const quiz = linked[1]!;
    expect(own.droppedAssessmentIds).toContain(quiz.id);
    expect(own.simulation.heaviestOpen).toEqual(quiz);
    expect(own.simulation.requiredOnOpen).toBeCloseTo(85);
    const scenario = evaluateCourseGrades(
      { ...course.course, grading: result!.grading },
      linked,
      85,
      { [quiz.id]: 90 },
    );
    expect(scenario.simulation).toMatchObject({
      projectedFinal: 90,
      requiredOnOpen: null,
      heaviestOpen: null,
    });
  });

  it("totals points when groups are not weighted, with zero-point work as extra credit", () => {
    const course = courseWith({
      apply_assignment_group_weights: false,
      enrollments: enrollment(95),
    });
    const { result, linked } = setup(
      course,
      [group(1, 0), group(2, 0)],
      [work(1, 1, 20, 18), work(2, 2, 80, 72), work(3, 2, 0, 5), work(4, 2, 0, null)],
    );
    expect(result?.grading).toMatchObject({
      categories: [{ name: "All points", weight: 100 }],
      bonusPoints: 5,
    });
    expect(linked.map((a) => a.weight)).toEqual([20, 80, 0, 0]);
  });

  it("leaves weights out when it cannot repeat a rule or reach Canvas's total", () => {
    const weighted = { apply_assignment_group_weights: true };
    const items = [work(1, 1, 10, 9)];
    const none = (extra: object, groups: object[]) =>
      expect(setup(courseWith(extra), groups, items).result).toBeNull();
    none({}, [group(1, 100)]); // Canvas did not say how the course is graded
    none(weighted, []);
    none(weighted, [group(1, 100, { drop_highest: 1 })]);
    none(weighted, [group(1, 100, { drop_lowest: 1, never_drop: [1] })]);
    none({ apply_assignment_group_weights: false }, [group(1, 0, { drop_lowest: 1 })]);
    none({ ...weighted, enrollments: enrollment(70) }, [group(1, 100)]); // it says 70; these weights say 90
    expect(
      setup(courseWith({ ...weighted, enrollments: enrollment(90.2) }), [group(1, 100)], items)
        .result,
    ).not.toBeNull();
  });

  it("shows Canvas's total as the current grade, except where only our own math answers", () => {
    const { course } = courseWith({ enrollments: enrollment(91.37, "A-") });
    const item = (extra: object) =>
      ({
        id: "a",
        courseId: course.id,
        title: "x",
        kind: "Quiz",
        weight: 100,
        score: 60,
        displayedGrade: "60",
        state: "graded",
        sourceIds: ["s"],
        ...extra,
      }) as unknown as Assessment;
    const current = (a: Assessment, scenario = {}) =>
      evaluateCourseGrades(course, [a], 85, scenario).summary.currentPercent;
    expect(current(item({}))).toBe(91.37);
    const typed = { displayedGrade: undefined };
    expect(current(item({ ...typed, sourceIds: [] }))).toBe(60); // work the student added
    expect(current(item(typed))).toBe(60); // a score the student typed in before Canvas posts one
    const unweighted = [item({ weight: null }), item({ ...typed, id: "b", sourceIds: [] })];
    // Our math cannot see all the graded work here, so Canvas's total is still the better answer.
    expect(evaluateCourseGrades(course, unweighted).summary.currentPercent).toBe(91.37);
    expect(current(item({}), { b: 100 })).toBe(60); // a what-if
    expect(currentLetterGrade(course, 91.37)).toBe("A-");
    expect(currentLetterGrade(course, 60)).not.toBe("A-");
  });

  it("may read grade weights but nothing else about a course", () => {
    const path = canvasGroupsPath("42");
    expect(isCanvasApiPath(path, context.origin)).toBe(true);
    expect(isCanvasApiPath(`${path}&include%5B%5D=submission`, context.origin)).toBe(false);
    expect(isCanvasApiPath(path.replace("groups", "groups/7"), context.origin)).toBe(false);
  });
});

describe("Canvas API request boundary", () => {
  it("registers a bare HTTPS origin and accepts only matching Canvas landing URLs", () => {
    const base = getUniversity();
    const profile = {
      id: "manifest-fixture",
      name: "Synthetic College",
      shortName: "Synthetic",
      domain: "example.invalid",
      portalName: "Registrar",
      portalUrl: "https://registrar.example.invalid",
      gpaMaximum: base.gpaMaximum,
      courseExample: fixture.course_code,
      letterGrades: base.letterGrades,
      gradePoints: base.gradePoints,
      lms: { driver: "canvas_lms" as const, origin: context.origin, timeZone: "America/Vancouver" },
    };
    registerUniversity(profile);
    for (const path of ["/", "/courses", "/courses/125", "/dashboard"])
      expect(isSessionLmsHomeUrl(context.origin + path, profile)).toBe(true);
    expect(isSessionLmsHomeUrl(`${context.origin}/login/canvas`, profile)).toBe(false);
    expect(isSessionLmsHomeUrl("https://other.example.invalid/courses", profile)).toBe(false);
    expect(() =>
      registerUniversity({
        ...profile,
        lms: { ...profile.lms, origin: context.origin + "/courses" },
      }),
    ).toThrow(/bare origin/);
    expect(() =>
      registerUniversity({ ...profile, lms: { ...profile.lms, timeZone: "Not/AZone" } }),
    ).toThrow(/IANA timezone/);
  });

  it("shows UIUC's course codes plainly and leaves out its OPEN LEARNING sites", () => {
    const uiuc = getUniversity("uiuc");
    if (uiuc.lms?.driver !== "canvas_lms") throw new Error("UIUC runs Canvas");
    const site = (id: number, course_code: string, term: string) => ({
      id,
      course_code,
      name: `Synthetic ${id}`,
      term: { name: term },
    });
    const parsed = parseCanvasCourses(
      [
        site(1, "syn_101_120268_200001", "2026 - Fall"),
        site(2, "synunit_resources_open_200002", "OPEN"),
        site(3, "synunit_seminar_200003", "2026 - Fall"),
      ],
      { ...uiuc.lms, universityId: "uiuc" },
    );
    expect(parsed.map((c) => c.course.code)).toEqual(["SYN 101", "synunit_seminar_200003"]);
  });

  it("ships a UIUC manifest that passes the same checks as a registered one", () => {
    const uiuc = getUniversity("uiuc");
    expect(uiuc.id).toBe("uiuc");
    expect(() => registerUniversity(uiuc)).not.toThrow();
    expect(isSessionLmsHomeUrl("https://canvas.illinois.edu/?login_success=1", uiuc)).toBe(true);
    expect(isSessionLmsHomeUrl("https://canvas.illinois.edu/login/saml", uiuc)).toBe(false);
    expect(listUniversitySummaries().find((u) => u.id === "uiuc")).toMatchObject({
      drivers: ["canvas_lms", "uachieve_audit"],
      capabilities: { lms: true, timetable: false, exams: false, degreeAudit: true },
    });
  });

  it("ships a U of T manifest for Quercus that leaves out non-class sites", () => {
    const uoft = getUniversity("utoronto");
    if (uoft.lms?.driver !== "canvas_lms") throw new Error("U of T runs Canvas");
    expect(() => registerUniversity(uoft)).not.toThrow();
    const site = (id: number, course_code: string, term: string) => ({
      id,
      course_code,
      name: `Synthetic ${id}`,
      term: { name: term },
    });
    const parsed = parseCanvasCourses(
      [
        site(1, "CSC148H1 S LEC0101", "2026 Winter"),
        site(2, "2026-SYNTHETIC-PROGRAM", "Default Term"),
      ],
      { ...uoft.lms, universityId: "utoronto" },
    );
    expect(parsed.map((c) => c.course.code)).toEqual(["CSC148H1"]);
    const awarded = [...uoft.letterGrades.map(([letter]) => letter), "F"].sort();
    expect(Object.keys(uoft.gradePoints).sort()).toEqual(awarded);
  });

  it("ships an Ontario Tech manifest for Canvas that preserves its course codes and leaves out non-class sites", () => {
    const otu = getUniversity("ontariotechu");
    expect(otu.id).toBe("ontariotechu");
    if (otu.lms?.driver !== "canvas_lms") throw new Error("Ontario Tech runs Canvas");
    expect(() => registerUniversity(otu)).not.toThrow();
    expect(isSessionLmsHomeUrl("https://learn.ontariotechu.ca/courses", otu)).toBe(true);
    expect(isSessionLmsHomeUrl("https://learn.ontariotechu.ca/login/saml", otu)).toBe(false);
    const parsed = parseCanvasCourses(
      [
        {
          id: 1,
          course_code: "CSCI-1060U-001",
          name: "Synthetic Programming I",
          term: { name: "Fall 2026" },
        },
        {
          id: 2,
          course_code: "202609 - Synthetic Course - CSCI-2000U - 41234.202609.XLIST",
          name: "Synthetic Course",
          term: { name: "Fall 2026" },
        },
        {
          id: 3,
          course_code: "202609 - Crosslisted - CSCI-3000U/MATH-3000U - 41235.202609.XLIST",
          name: "Synthetic Crosslisted",
          term: { name: "Winter 2027" },
        },
        {
          id: 4,
          course_code: "CSCI 5010G",
          name: "Synthetic Graduate",
          term: { name: "Spring/Summer 2026" },
        },
        {
          id: 5,
          course_code: "CSCI-2998W-001",
          name: "Synthetic Work Term",
          term: { name: "Winter 2027" },
        },
        {
          id: 6,
          course_code: "csci1061u_202609",
          name: "Synthetic Lowercase",
          term: { name: "Fall 2026" },
        },
        {
          id: 7,
          course_code: "SYNTHETIC-ADVISING",
          name: "Synthetic Advising Hub",
          term: { name: "Default Term" },
        },
      ],
      { ...otu.lms, universityId: "ontariotechu" },
    );
    expect(parsed.map((c) => c.course.code)).toEqual([
      "CSCI 1060U",
      "CSCI 2000U",
      "CSCI 3000U",
      "CSCI 5010G",
      "CSCI 2998W",
      "CSCI 1061U",
    ]);
    expect(listUniversitySummaries().find((u) => u.id === "ontariotechu")).toMatchObject({
      name: "Ontario Tech University",
      shortName: "Ontario Tech",
      gpaMaximum: 4.3,
      drivers: ["canvas_lms"],
      capabilities: {
        lms: true,
        timetable: false,
        exams: false,
        officialGrades: false,
        degreeAudit: false,
        singleSso: false,
      },
    });
    const awarded = [...otu.letterGrades.map(([letter]) => letter), "F"].sort();
    expect(Object.keys(otu.gradePoints).sort()).toEqual(awarded);
  });

  it("follows the opaque next Link while keeping the exact course and selection filters", () => {
    const path = canvasAssignmentsPath(id);
    const link = `${context.origin}${path}&page=token%2C1`;
    expect(
      canvasNextPath(
        `<${context.origin}${path}>; rel="current", <${link}>; rel="next"`,
        path,
        context.origin,
      ),
    ).toBe(`${path}&page=token%2C1`);
    for (const unsafe of [
      link.replace(context.origin, "https://other.example.invalid"),
      link.replace(id, "22"),
      link + "&access_token=x",
      link + "&as_user_id=22",
      link.replace("=submission", "=observed_users"),
      link + "&include%5B%5D=observed_users",
      link.replace("per_page=50", "per_page=5000"),
      link + "#fragment",
    ])
      expect(() => canvasNextPath(`<${unsafe}>; rel="next"`, path, context.origin)).toThrow(
        /unsafe/,
      );
    const otherContext = canvasAnnouncementsPath("43");
    expect(() =>
      canvasNextPath(
        `<${context.origin}${otherContext}>; rel="next"`,
        canvasAnnouncementsPath("42"),
        context.origin,
      ),
    ).toThrow(/out-of-scope/);
    expect(isCanvasApiPath(canvasCoursesPath, context.origin)).toBe(true);
    expect(isCanvasApiPath(`${canvasCoursesPath}\x00`, context.origin)).toBe(false);
    expect(isCanvasApiPath("/api/v1/users/self/profile", context.origin)).toBe(false);
    expect(isCanvasApiPath("/api/v1/courses/1/users", context.origin)).toBe(false);
    expect(isCanvasApiPath("//other.example.invalid" + canvasCoursesPath, context.origin)).toBe(
      false,
    );
  });
});
