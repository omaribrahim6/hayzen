import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Assessment, AssessmentId, CourseId, MaterialId } from "@hayzen/contracts";
import { evaluateCourseGrades } from "@hayzen/core";
import type { SemesterStore } from "../interfaces.js";
import { createSqliteSemesterStore } from "../store/sqlite-store.js";
import {
  enrollmentToCourse,
  parseBrightspaceGradebook,
  parseCourseBrightspacePayload,
} from "./parser.js";

const course = enrollmentToCourse(
  { orgId: "900", code: "SYNT 1001", name: "Synthetic", term: "Fall 2026", canAccess: true },
  0,
  "carleton",
);
const NUMERIC = 1;
const CATEGORY = 9;
const row = (id: number, name: string, points: number | null, type = NUMERIC) => ({
  GradeObjectType: type,
  GradeObjectIdentifier: String(id),
  GradeObjectName: name,
  PointsNumerator: points,
  PointsDenominator: 10,
  DisplayedGrade: points === null ? "" : `${points * 10} %`,
});
const quiz = (active = true) => ({
  QuizId: 5,
  Name: "Quiz 1",
  GradeItemId: 30,
  IsActive: active,
  DueDate: "2026-10-01T03:59:00Z",
});
/** One category per lab, each holding the item that is graded, beside a pool of quizzes. */
const gradebook = parseBrightspaceGradebook({ GradingSystem: "Weighted" }, [
  { Id: 101, Name: "Lab 1", Weight: 1, Grades: [{ Id: 11, Name: "Lab 1 - autograder" }] },
  { Id: 102, Name: "Lab 2", Weight: 1, Grades: [{ Id: 12, Name: "Lab 2 - autograder" }] },
  { Id: 103, Name: "Lab 3", Weight: 1, Grades: [{ Id: 13, Name: "Lab 3" }] },
  { Id: 104, Name: "Quizzes", Weight: 10, Grades: [{ Id: 30, Name: "Quiz 1" }] },
]);
const categoryRows = [
  row(101, "Lab 1", null, CATEGORY),
  row(102, "Lab 2", null, CATEGORY),
  row(103, "Lab 3", null, CATEGORY),
  row(104, "Quizzes", null, CATEGORY),
];
const grades = [
  ...categoryRows,
  row(11, "Lab 1 - autograder", 9),
  row(13, "Lab 3", 7),
  row(30, "Quiz 1", 8),
];

const parse = (gradesRaw: unknown[] = grades, quizzesRaw: unknown[] = [quiz()]) =>
  parseCourseBrightspacePayload({
    course,
    universityId: "carleton",
    timezone: "America/Toronto",
    observedAt: "2026-12-01T18:00:00.000Z",
    gradesRaw,
    quizzesRaw,
    gradebook,
  });

const id = (key: string) => `asmt_bs_900_${key}` as AssessmentId;
/** A category row as earlier versions stored it: an ungraded assessment named after the category. */
const categoryItem = (n: number, title: string, extra: Partial<Assessment> = {}): Assessment => ({
  id: id(`grade_${n}`),
  courseId: course.id as CourseId,
  title,
  rawTitle: title,
  kind: "Lab",
  weight: null,
  score: null,
  state: "upcoming",
  sourceIds: [`src_bs_900_grade_${n}` as never],
  brightspaceKey: `900:grade:${n}`,
  ...extra,
});

describe("gradebook totals", () => {
  it("lists the graded work, never the category and final rows that total it", () => {
    const { assessments } = parse([
      ...grades,
      row(1, "Final Calculated Grade", null, 7),
      row(2, "Final Adjusted Grade", null, 8),
    ]);
    expect(assessments.map((a) => [a.title, a.score])).toEqual([
      ["Quiz 1", 80],
      ["Lab 1 - autograder", 90],
      ["Lab 3", 70],
    ]);
  });
});

describe("stored rows a sync replaces", () => {
  let dir: string;
  let store: SemesterStore;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "hayzen-gradebook-rows-"));
    store = createSqliteSemesterStore({ dataDir: dir });
  });
  afterEach(async () => {
    await store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const save = (parsed = parse(), assessments: readonly Assessment[] = parsed.assessments) =>
    store.applyBrightspaceSync({
      universityId: "carleton",
      courses: [{ ...course, ...(parsed.grading ? { grading: parsed.grading } : {}) }],
      assessments,
      sources: parsed.sources,
      proposedChanges: [],
      retiredAssessments: parsed.absorbed,
      syncedAt: "2026-12-01T18:00:00.000Z",
    });
  /** What earlier versions left behind: category rows, and nothing retired. */
  const saveOld = (extra: readonly Assessment[], parsed = parse()) =>
    save({ ...parsed, absorbed: [] }, [...parsed.assessments, ...extra]);
  const stored = async () => (await store.getSemester()).assessments;
  const storedCourse = async () =>
    (await store.getSemester()).courses.find((c) => c.id === course.id)!;

  const lab = (n: number, assessmentId?: AssessmentId) => ({
    title: `Lab ${n}`,
    ...(assessmentId ? { assessmentId } : {}),
  });
  const confirmOutline = async (labs: ReturnType<typeof lab>[]) => {
    await store.upsertMaterial(
      {
        id: "mat_outline" as MaterialId,
        courseId: course.id,
        title: "Course outline",
        modulePath: "",
        fileName: "outline.md",
        mimeType: "text/markdown",
        byteSize: 10,
        sha256: "a".repeat(64),
        pageCount: 1,
        sourceKind: "local_import",
        downloadState: "indexed",
        createdAt: "2026-09-10T12:00:00.000Z",
        updatedAt: "2026-09-10T12:00:00.000Z",
      },
      [{ pageNumber: 1, textContent: "Labs 40%, final 60%" }],
    );
    const change = await store.proposeChange({
      courseId: course.id,
      entityType: "course",
      entityId: course.id,
      entityTitle: "Outline",
      field: "syllabus",
      oldValue: null,
      newValue: {
        schemaVersion: 1,
        materialId: "mat_outline",
        contentHash: "a".repeat(64),
        consolidatedAt: "2026-09-10T12:00:00.000Z",
        facts: [{ topic: "Grades", detail: "Labs 40%, final 60%", page: 1 }],
        plan: {
          components: [
            { name: "Labs", weight: 40, items: labs },
            { name: "Final exam", weight: 60, items: [{ title: "Final exam" }] },
          ],
          minimums: [],
        },
      },
      oldDisplay: "None",
      newDisplay: "Labs 40%, final 60%",
      reason: "Outline",
      proposedBy: "ai_assistant",
      sourceIds: [],
    });
    await store.approveChange(change.id);
    return change;
  };
  const labLinks = async () =>
    (await storedCourse()).syllabus!.plan!.components[0]!.items.map((i) => i.assessmentId);

  it("counts the real lab grades in an outline that was linked to the category rows", async () => {
    await saveOld([
      categoryItem(101, "Lab 1", { notes: "Redo the loop" }),
      categoryItem(102, "Lab 2"),
      categoryItem(103, "Lab 3"),
    ]);
    const change = await confirmOutline([lab(1, id("grade_101")), lab(3, id("grade_103"))]);
    const standing = async () =>
      evaluateCourseGrades(await storedCourse(), await stored()).summary.currentPercent;
    expect(await standing()).toBeNull();

    await save();

    expect((await stored()).map((a) => a.title).sort()).toEqual([
      "Lab 1 - autograder",
      "Lab 3",
      "Quiz 1",
    ]);
    expect((await stored()).find((a) => a.id === id("grade_11"))?.notes).toBe("Redo the loop");
    expect(await labLinks()).toEqual([id("grade_11"), id("grade_13")]);
    expect(await standing()).toBeCloseTo(80);
    // The approval still undoes, since the record of it moved with the outline.
    expect((await store.undoChange(change.id)).change.status).toBe("undone");
  });

  it("restores relinked assessment IDs when undoing a revised outline after retirement", async () => {
    await saveOld([
      categoryItem(101, "Lab 1"),
      categoryItem(102, "Lab 2"),
      categoryItem(103, "Lab 3"),
    ]);
    const first = await confirmOutline([lab(1, id("grade_101")), lab(3, id("grade_103"))]);
    const prevSyllabus = (await storedCourse()).syllabus!;
    await store.upsertMaterial({
      id: "mat_outline_v2" as MaterialId,
      courseId: course.id,
      sourceKind: "local_import",
      title: "Outline v2",
      fileName: "outline-v2.pdf",
      mimeType: "application/pdf",
      byteSize: 100,
      pageCount: 1,
      modulePath: "",
      sha256: "b".repeat(64),
      downloadState: "indexed",
      createdAt: "2026-09-12T12:00:00.000Z",
      updatedAt: "2026-09-12T12:00:00.000Z",
    });
    const second = await store.proposeChange({
      courseId: course.id,
      entityType: "course",
      entityId: course.id,
      entityTitle: "Outline",
      field: "syllabus",
      oldValue: prevSyllabus,
      newValue: {
        ...prevSyllabus,
        materialId: "mat_outline_v2",
        contentHash: "b".repeat(64),
        consolidatedAt: "2026-09-12T12:00:00.000Z",
        facts: [{ topic: "Grades", detail: "Labs 40%, final 60% (rev 2)", page: 1 }],
      },
      oldDisplay: "Labs 40%, final 60%",
      newDisplay: "Labs 40%, final 60% (rev 2)",
      reason: "Revised outline",
      proposedBy: "ai_assistant",
      sourceIds: [],
    });
    await store.approveChange(second.id);

    // Brightspace sync retires grade_101 -> grade_11 and grade_103 -> grade_13.
    await save();
    expect(await labLinks()).toEqual([id("grade_11"), id("grade_13")]);

    // Undoing the revision restores S1 with the relinked IDs, not the deleted grade_101/grade_103.
    await store.undoChange(second.id);
    expect(await labLinks()).toEqual([id("grade_11"), id("grade_13")]);
    expect(
      evaluateCourseGrades(await storedCourse(), await stored()).summary.currentPercent,
    ).toBeCloseTo(80);

    // Undoing the first outline right after still succeeds and clears the syllabus cleanly.
    await store.undoChange(first.id);
    expect((await storedCourse()).syllabus).toBeUndefined();
  });

  it("links a lab to its grade when the grade is released after the outline was confirmed", async () => {
    await save();
    await confirmOutline([lab(1, id("grade_11")), lab(2)]);
    await save(parse([...grades, row(12, "Lab 2 - autograder", 6)]));
    expect(await labLinks()).toEqual([id("grade_11"), id("grade_12")]);
  });

  it("never links a category that pools several items to the first one in it", async () => {
    await save();
    await confirmOutline([lab(1, id("grade_11")), { title: "Quizzes" }]);
    await save();
    expect(await labLinks()).toEqual([id("grade_11"), undefined]);
  });

  it("removes an untouched category row but keeps one the student filled in", async () => {
    await saveOld([
      categoryItem(102, "Lab 2"),
      categoryItem(104, "Quizzes", { score: 88, state: "graded" }),
    ]);
    await save();
    const ids = (await stored()).map((a) => a.id);
    expect(ids).not.toContain(id("grade_102"));
    expect((await stored()).find((a) => a.id === id("grade_104"))?.score).toBe(88);
  });

  it.each([
    ["Brightspace marks it inactive", [quiz(false)]],
    ["Brightspace stops listing it", []],
  ])("keeps one row for a quiz when %s, and when it returns", async (_when, hidden) => {
    await save();
    await store.updateAssessment({ id: id("quiz_5"), notes: "Review question 4" });
    const quizzes = async () => (await stored()).filter((a) => a.title === "Quiz 1");

    await save(parse(grades, hidden));
    expect(await quizzes()).toMatchObject([
      { id: id("grade_30"), score: 80, notes: "Review question 4", due: { date: "2026-09-30" } },
    ]);

    await save();
    expect(await quizzes()).toMatchObject([
      { id: id("quiz_5"), score: 80, notes: "Review question 4" },
    ]);
  });

  it("merges a quiz that an earlier version already stored twice", async () => {
    const hidden = parse(grades, []);
    await saveOld(hidden.assessments.filter((a) => a.title === "Quiz 1"));
    expect((await stored()).filter((a) => a.title === "Quiz 1")).toHaveLength(2);
    await save();
    expect((await stored()).filter((a) => a.title === "Quiz 1")).toHaveLength(1);
  });

  it("leaves a stored item alone when nothing listed carries its grade", async () => {
    await save();
    await save(parse([row(11, "Lab 1 - autograder", 9)], []));
    expect((await stored()).map((a) => a.title).sort()).toEqual([
      "Lab 1 - autograder",
      "Lab 3",
      "Quiz 1",
    ]);
  });

  it("repairs previously stored duplicate dropbox and subtitled quiz rows, including when the dropbox disappears", async () => {
    const dueIso = "2026-09-25T03:59:00.000Z";
    const oldDrop: Assessment = {
      id: id("drop_101"),
      courseId: course.id as CourseId,
      title: "Assignment 1",
      rawTitle: "Assignment 1_Place to Upload Your Complete Solution",
      kind: "Assignment",
      due: { instant: dueIso, tz: "America/Toronto", dateOnly: false },
      weight: null,
      score: null,
      state: "submitted",
      submissionTracked: true,
      submittedAt: "2026-09-24T20:00:00.000Z",
      notes: "Scanned pages 1-3",
      sourceIds: ["src_bs_900_asmt_101" as never],
      brightspaceKey: "900:assignment:101",
    };
    const oldQuiz: Assessment = {
      id: id("quiz_201"),
      courseId: course.id as CourseId,
      title: "Assignment 1: Number Systems and Radix Complement",
      rawTitle: "Assignment 1: Number Systems and Radix Complement",
      kind: "Assignment",
      due: { instant: dueIso, tz: "America/Toronto", dateOnly: false },
      weight: 5,
      score: 100,
      displayedGrade: "100 %",
      state: "graded",
      sourceIds: ["src_bs_900_quiz_201" as never, "src_bs_900_grade_501" as never],
      brightspaceKey: "900:quiz:201",
    };
    // Earlier version stored both rows apart.
    await saveOld([oldDrop, oldQuiz], parse([], []));
    expect(await stored()).toHaveLength(2);

    // Case 1: next sync sees both -> collapses to one graded row with the descriptive title and preserves notes.
    const bothParsed = parseCourseBrightspacePayload({
      course,
      universityId: "carleton",
      timezone: "America/Toronto",
      observedAt: "2026-10-14T18:00:00.000Z",
      assignmentsRaw: [
        { Id: 101, Name: "Assignment 1_Place to Upload Your Complete Solution", DueDate: dueIso },
      ],
      quizzesRaw: [
        {
          QuizId: 201,
          Name: "Assignment 1: Number Systems and Radix Complement",
          IsActive: true,
          DueDate: dueIso,
          GradeItemId: 501,
        },
      ],
      gradesRaw: [row(501, "Assignment 1: Number Systems and Radix Complement", 10)],
    });
    await save(bothParsed);
    expect(await stored()).toMatchObject([
      {
        id: id("drop_101"),
        title: "Assignment 1: Number Systems and Radix Complement",
        score: 100,
        state: "graded",
        notes: "Scanned pages 1-3",
      },
    ]);

    // Case 2: old DB has an unlisted hidden dropbox while only the subtitled graded quiz is returned.
    await saveOld([oldDrop], parse([], []));
    const quizOnlyParsed = parseCourseBrightspacePayload({
      course,
      universityId: "carleton",
      timezone: "America/Toronto",
      observedAt: "2026-10-14T18:00:00.000Z",
      quizzesRaw: [
        {
          QuizId: 201,
          Name: "Assignment 1: Number Systems and Radix Complement",
          IsActive: true,
          DueDate: dueIso,
          GradeItemId: 501,
        },
      ],
      gradesRaw: [row(501, "Assignment 1: Number Systems and Radix Complement", 10)],
    });
    await save(quizOnlyParsed);
    const assignmentRows = (await stored()).filter((a) => a.title.startsWith("Assignment 1"));
    expect(assignmentRows).toMatchObject([
      {
        id: id("quiz_201"),
        title: "Assignment 1: Number Systems and Radix Complement",
        score: 100,
        state: "graded",
      },
    ]);
  });
});
