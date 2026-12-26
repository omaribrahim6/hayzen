import type { Assessment, AssessmentId, CourseId, SourceId } from "@hayzen/contracts";
import { describe, expect, it } from "vitest";
import {
  activityIdentity,
  categoryNamesItem,
  findCrossShellDuplicate,
  findUnlistedDuplicate,
  mergeActivityDuplicates,
  type ActivityCandidate,
} from "./activity-dedup.js";

const due = (instant: string) => ({ instant, tz: "America/Toronto", dateOnly: false });

function candidate(
  activity: ActivityCandidate["activity"],
  id: string,
  rawTitle: string,
  extra: Partial<Assessment> = {},
  gradeItemIds: string[] = [],
): ActivityCandidate {
  return {
    activity,
    gradeItemIds,
    assessment: {
      id: `asmt_${id}` as AssessmentId,
      courseId: "course_x" as CourseId,
      title: rawTitle,
      rawTitle,
      kind: "Assignment",
      weight: null,
      score: null,
      state: "upcoming",
      sourceIds: [`src_${id}` as SourceId],
      ...extra,
    },
  };
}

describe("activityIdentity", () => {
  it("ignores hand-in wording, quiz format words, codes and term tags", () => {
    const base = activityIdentity("Assignment 1");
    expect(base).toBe("assignment 1");
    expect(activityIdentity("Assignment 1 - Submit your show your work PDF")).toBe(base);
    expect(activityIdentity("Assignment 1 (Multiple Choice)")).toBe(base);
    expect(activityIdentity("SYSC 2310 - A1 Quiz F26")).toBe(base);
    expect(activityIdentity("SYSC 2310 Assignment 1")).toBe(base);
    expect(activityIdentity("SYSC2310_Assignment 1")).toBe(base);
    expect(activityIdentity("Assignment No. 1 - Paper Work")).toBe(base);
    expect(activityIdentity("Assignment 1 (Work on Paper)")).toBe(base);
    expect(activityIdentity("Assignment 1 - Scanned Rough Work")).toBe(base);
    expect(activityIdentity("Assn #01 Written Solutions")).toBe(base);
    expect(activityIdentity("Term Paper 1")).toBe("term paper 1");
    expect(activityIdentity("Paper 1")).toBe("paper 1");
  });

  it("ignores a three-digit course code but keeps a numbered lab or quiz", () => {
    expect(activityIdentity("CPS 109 - Lab 1")).toBe("lab 1");
    expect(activityIdentity("CECN801: Assignment 2")).toBe("assignment 2");
    expect(activityIdentity("SYST19866 - Lab 2_Place to Upload Solution")).toBe("lab 2");
    expect(activityIdentity("PROG 10004D: Assignment 1")).toBe("assignment 1");
    expect(activityIdentity("BIOL*1080 - Lab 1_Place to Upload Solution")).toBe("lab 1");
    expect(activityIdentity("BIOL*1080*0101 (F26) - Lab 2")).toBe("lab 2");
    expect(activityIdentity("HK*2810*0101: Assignment 2")).toBe("assignment 2");
    expect(activityIdentity("Lab 101 - Safety")).toBe("lab 101 safety");
    expect(activityIdentity("Quiz 100: Loops")).not.toBe(activityIdentity("Quiz 200: Loops"));
  });

  it("keeps words that name a different piece of work", () => {
    expect(activityIdentity("Lab 1 Prelab")).not.toBe(activityIdentity("Lab 1 Report"));
    expect(activityIdentity("Assignment 1 Part A")).not.toBe(
      activityIdentity("Assignment 1 Part B"),
    );
    expect(activityIdentity("Assignment 2")).not.toBe(activityIdentity("Assignment 1"));
    expect(activityIdentity("Quiz 1")).not.toBe(activityIdentity("Assignment 1 Quiz"));
    expect(activityIdentity("Quiz 1")).toBe("quiz 1");
  });
});

describe("mergeActivityDuplicates", () => {
  it("folds a show-your-work dropbox and its graded quiz into one graded item", () => {
    const { assessments, absorbed } = mergeActivityDuplicates([
      candidate("dropbox", "drop", "Assignment 1 - Submit show your work PDF", {
        title: "Assignment 1",
        due: due("2026-10-20T03:59:00.000Z"),
        url: "https://lms.example/drop",
        submissionTracked: true,
        state: "submitted",
        submittedAt: "2026-10-19T20:00:00.000Z",
      }),
      candidate(
        "quiz",
        "quiz",
        "Assignment 1",
        {
          due: due("2026-10-20T03:59:00.000Z"),
          url: "https://lms.example/quiz",
          score: 85,
          state: "graded",
          displayedGrade: "85 %",
          weight: 5,
        },
        ["900"],
      ),
    ]);
    expect(assessments).toHaveLength(1);
    expect(assessments[0]).toMatchObject({
      id: "asmt_drop",
      title: "Assignment 1",
      url: "https://lms.example/drop",
      score: 85,
      state: "graded",
      displayedGrade: "85 %",
      weight: 5,
      sourceIds: ["src_drop", "src_quiz"],
    });
    expect(absorbed).toEqual([{ id: "asmt_quiz", into: "asmt_drop" }]);
  });

  it("stays upcoming until every part is handed in", () => {
    const { assessments } = mergeActivityDuplicates([
      candidate("dropbox", "drop", "Assignment 3 PDF upload", {
        due: due("2026-11-10T04:59:00.000Z"),
        submissionTracked: true,
      }),
      candidate("quiz", "quiz", "Assignment 3 MC", {
        due: due("2026-11-10T04:59:00.000Z"),
        submissionTracked: true,
        state: "submitted",
        submittedAt: "2026-11-09T12:00:00.000Z",
      }),
    ]);
    expect(assessments).toHaveLength(1);
    expect(assessments[0]!.state).toBe("upcoming");
    expect(assessments[0]!.submittedAt).toBeUndefined();
  });

  it("attaches a grade-only gradebook entry to its dropbox when the names differ", () => {
    const { assessments } = mergeActivityDuplicates([
      candidate("dropbox", "drop", "Final Project - Upload here (PDF)", { title: "Final Project" }),
      candidate("grade", "grade", "Final Project", { score: 72, state: "graded", weight: 20 }, [
        "41",
      ]),
    ]);
    expect(assessments).toHaveLength(1);
    expect(assessments[0]).toMatchObject({
      id: "asmt_drop",
      score: 72,
      state: "graded",
      weight: 20,
    });
  });

  it("keeps items apart when each has its own gradebook entry", () => {
    const { assessments } = mergeActivityDuplicates([
      candidate(
        "dropbox",
        "drop",
        "Assignment 1 written",
        { due: due("2026-10-20T03:59:00.000Z") },
        ["900"],
      ),
      candidate("quiz", "quiz", "Assignment 1 MC", { due: due("2026-10-20T03:59:00.000Z") }, [
        "901",
      ]),
    ]);
    expect(assessments).toHaveLength(2);
  });

  it("keeps same-named work apart when the due dates are days apart", () => {
    const { assessments } = mergeActivityDuplicates([
      candidate("dropbox", "drop", "Assignment 1", { due: due("2026-10-20T03:59:00.000Z") }),
      candidate("quiz", "quiz", "Assignment 1 quiz", { due: due("2026-10-27T03:59:00.000Z") }),
    ]);
    expect(assessments).toHaveLength(2);
  });

  it("never merges two dropboxes or two quizzes, even with the same name", () => {
    const { assessments } = mergeActivityDuplicates([
      candidate("dropbox", "d1", "Lab Report", { due: due("2026-10-01T03:59:00.000Z") }),
      candidate("dropbox", "d2", "Lab Report", { due: due("2026-10-01T15:59:00.000Z") }),
      candidate("quiz", "q1", "Quiz 1", { due: due("2026-10-01T03:59:00.000Z") }),
      candidate("quiz", "q2", "Quiz 1", { due: due("2026-10-01T03:59:00.000Z") }),
    ]);
    expect(assessments.map((a) => a.id)).toEqual(["asmt_d1", "asmt_d2", "asmt_q1", "asmt_q2"]);
  });

  it("folds a bare show-your-work dropbox into a quiz with a topic subtitle and keeps the descriptive title", () => {
    const { assessments, absorbed } = mergeActivityDuplicates([
      candidate("dropbox", "drop1", "Assignment 1_Place to Upload Your Complete Solution", {
        title: "Assignment 1",
        due: due("2026-09-25T03:59:00.000Z"),
        submissionTracked: true,
        state: "submitted",
        submittedAt: "2026-09-24T20:10:00.000Z",
      }),
      candidate(
        "quiz",
        "quiz1",
        "Assignment 1: Number Systems and Radix Complement",
        {
          due: due("2026-09-25T03:59:00.000Z"),
          score: 100,
          state: "graded",
          displayedGrade: "100 %",
          weight: 5,
        },
        ["501"],
      ),
    ]);
    expect(assessments).toHaveLength(1);
    expect(assessments[0]).toMatchObject({
      id: "asmt_drop1",
      title: "Assignment 1: Number Systems and Radix Complement",
      rawTitle: "Assignment 1: Number Systems and Radix Complement",
      score: 100,
      state: "graded",
      displayedGrade: "100 %",
      weight: 5,
      sourceIds: ["src_drop1", "src_quiz1"],
    });
    expect(absorbed).toEqual([{ id: "asmt_quiz1", into: "asmt_drop1" }]);
  });

  it("folds a full numbered series (A0 quiz-only, A1-A5 dropbox + subtitled quiz or hidden-quiz grade)", () => {
    const { assessments } = mergeActivityDuplicates([
      candidate(
        "quiz",
        "q0",
        "Assignment 0: Course Setup",
        { score: 100, state: "graded", due: due("2026-09-18T03:59:00.000Z") },
        ["500"],
      ),
      candidate("dropbox", "d1", "Assignment 1", {
        state: "submitted",
        due: due("2026-09-25T03:59:00.000Z"),
      }),
      candidate(
        "quiz",
        "q1",
        "Assignment 1: Number Systems and Radix Complement",
        { score: 100, state: "graded", due: due("2026-09-25T03:59:00.000Z") },
        ["501"],
      ),
      candidate("dropbox", "d2", "Assignment 2 - Paper Work", {
        title: "Assignment 2",
        state: "submitted",
        due: due("2026-10-02T03:59:00.000Z"),
      }),
      candidate(
        "grade",
        "g2",
        "Assignment 2: Boolean Algebra and Logic Gates",
        { score: 100, state: "graded" },
        ["502"],
      ),
      candidate("dropbox", "d4", "Assignment 4", {
        state: "submitted",
        due: due("2026-10-16T03:59:00.000Z"),
      }),
      candidate(
        "quiz",
        "q4",
        "Assignment 4: Machine Code and Assembly",
        { score: 100, state: "graded", due: due("2026-10-17T03:59:00.000Z") },
        ["504"],
      ),
    ]);
    expect(assessments.map((a) => [a.title, a.score, a.state])).toEqual([
      ["Assignment 0: Course Setup", 100, "graded"],
      ["Assignment 1: Number Systems and Radix Complement", 100, "graded"],
      ["Assignment 2: Boolean Algebra and Logic Gates", 100, "graded"],
      ["Assignment 4: Machine Code and Assembly", 100, "graded"],
    ]);
  });

  it("folds partial subtitles, 3-way dropbox/quiz/grade triples, shared GradeItemId, and unnumbered subtitles", () => {
    const { assessments } = mergeActivityDuplicates([
      candidate("dropbox", "d1", "Assignment 1: Number Systems - Upload Work", {
        title: "Assignment 1",
        due: due("2026-09-25T03:59:00.000Z"),
        state: "submitted",
      }),
      candidate("quiz", "q1", "Assignment 1: Number Systems and Radix Complement", {
        due: due("2026-09-25T03:59:00.000Z"),
        state: "submitted",
      }),
      candidate("grade", "g1", "A1", { score: 95, state: "graded" }, ["601"]),
      candidate(
        "dropbox",
        "d_shared",
        "Upload Paper Work",
        { state: "submitted", due: due("2026-10-01T03:59:00.000Z") },
        ["700"],
      ),
      candidate(
        "quiz",
        "q_shared",
        "Digital Circuits Assessment",
        { score: 88, state: "graded", due: due("2026-10-01T03:59:00.000Z") },
        ["700"],
      ),
      candidate("dropbox", "d_proj", "Final Project - Upload PDF", {
        title: "Final Project",
        state: "submitted",
      }),
      candidate("grade", "g_proj", "Final Project: Compiler Design", {
        score: 92,
        state: "graded",
      }),
    ]);
    expect(assessments.map((a) => [a.title, a.score])).toEqual([
      ["Assignment 1: Number Systems and Radix Complement", 95],
      ["Digital Circuits Assessment", 88],
      ["Final Project: Compiler Design", 92],
    ]);
  });

  it("folds a quiz whose due fell back to a later EndDate when closesAt or submittedAt align", () => {
    const { assessments } = mergeActivityDuplicates([
      candidate("dropbox", "d1", "Assignment 1", {
        due: due("2026-09-25T03:59:00.000Z"),
        closesAt: due("2026-09-29T03:59:00.000Z"),
        state: "submitted",
        submittedAt: "2026-09-24T20:15:00.000Z",
      }),
      {
        ...candidate(
          "quiz",
          "q1",
          "Assignment 1: Number Systems",
          {
            due: due("2026-09-29T03:59:00.000Z"),
            closesAt: due("2026-09-29T03:59:00.000Z"),
            score: 100,
            state: "graded",
          },
          ["801"],
        ),
        dueFromEndDate: true,
      },
      candidate("dropbox", "d2", "Assignment 2", {
        due: due("2026-10-02T03:59:00.000Z"),
        state: "submitted",
        submittedAt: "2026-10-01T19:10:00.000Z",
      }),
      {
        ...candidate(
          "quiz",
          "q2",
          "Assignment 2: Logic Gates",
          {
            due: due("2026-12-15T04:59:00.000Z"),
            closesAt: due("2026-12-15T04:59:00.000Z"),
            submittedAt: "2026-10-01T19:00:00.000Z",
            score: 100,
            state: "graded",
          },
          ["802"],
        ),
        dueFromEndDate: true,
      },
    ]);
    expect(assessments.map((a) => [a.title, a.score, a.due?.instant])).toEqual([
      ["Assignment 1: Number Systems", 100, "2026-09-25T03:59:00.000Z"],
      ["Assignment 2: Logic Gates", 100, "2026-10-02T03:59:00.000Z"],
    ]);
  });

  it("never false-positives on sub-deliverables, parts, variants, ambiguous stems, or conflicting subtitles", () => {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ["Lab 1", "Lab 1 Prelab"],
      ["Lab 1", "Lab 1 Pre-Lab: Circuits"],
      ["Lab 1", "Lab 1 Report"],
      ["Lab 1", "Lab 1 Code"],
      ["Lab 1", "Lab 1 Final Report"],
      ["Assignment 1", "Assignment 1 Part A"],
      ["Assignment 1", "Assignment 1 Part 2: Memory"],
      ["Assignment 1", "Assignment 1 A"],
      ["Assignment 1", "Assignment 1 - 2"],
      ["Assignment 1", "Assignment 1 II"],
      ["Assignment 1", "Assignment 1 Bonus: Extra Credit"],
      ["Assignment 1", "Assignment 1 Practice: Number Systems"],
      ["Assignment 1", "Assignment 1 Draft"],
      ["Assignment 1", "Assignment 1 Peer Review"],
      ["Assignment 1", "Assignment 1 Review"],
      ["Assignment 1", "Assignment 1 Makeup"],
      ["Assignment 1", "Assignment 1 Resubmission"],
      ["Assignment 1", "Assignment 1A"],
      ["Assignment 1A", "Assignment 1B"],
      ["Assignment 1", "Assignment 10: Caching"],
      ["Assignment 1: Boolean Algebra", "Assignment 1: Number Systems"],
      ["Midterm", "Midterm 1: Digital Logic"],
      ["Final", "Final Exam"],
    ];
    for (const [dropTitle, quizTitle] of cases) {
      const { assessments } = mergeActivityDuplicates([
        candidate("dropbox", "d", dropTitle, { due: due("2026-10-10T03:59:00.000Z") }),
        candidate("quiz", "q", quizTitle, { due: due("2026-10-10T03:59:00.000Z") }),
      ]);
      expect(assessments, `${dropTitle} vs ${quizTitle}`).toHaveLength(2);
    }
  });

  it("refuses to guess when two quizzes share a stem, while ignoring a separate practice quiz", () => {
    const ambiguous = mergeActivityDuplicates([
      candidate("dropbox", "d", "Assignment 1", { due: due("2026-10-10T03:59:00.000Z") }),
      candidate("quiz", "q1", "Assignment 1: Number Systems", {
        due: due("2026-10-10T03:59:00.000Z"),
      }),
      candidate("quiz", "q2", "Assignment 1: Logic Gates", {
        due: due("2026-10-10T03:59:00.000Z"),
      }),
    ]);
    expect(ambiguous.assessments).toHaveLength(3);

    const withPractice = mergeActivityDuplicates([
      candidate("dropbox", "d", "Assignment 1", {
        due: due("2026-10-10T03:59:00.000Z"),
        state: "submitted",
      }),
      candidate(
        "quiz",
        "q1",
        "Assignment 1: Number Systems and Radix Complement",
        { due: due("2026-10-10T03:59:00.000Z"), score: 100, state: "graded" },
        ["901"],
      ),
      candidate("quiz", "qp", "Assignment 1 Practice", {
        due: due("2026-10-10T03:59:00.000Z"),
      }),
    ]);
    expect(withPractice.assessments.map((a) => [a.title, a.score])).toEqual([
      ["Assignment 1: Number Systems and Radix Complement", 100],
      ["Assignment 1 Practice", null],
    ]);
  });

  it("matches cross-shell and unlisted duplicates without collapsing same-activity items", () => {
    const listedDrop = candidate("dropbox", "bs_900_drop_11", "Assignment 1", {
      id: "asmt_bs_900_drop_11" as AssessmentId,
      due: due("2026-09-25T03:59:00.000Z"),
      state: "submitted",
      sourceIds: ["src_bs_900_asmt_11" as SourceId],
    }).assessment;
    const listedQuiz = candidate(
      "quiz",
      "bs_900_quiz_21",
      "Assignment 1: Number Systems and Radix Complement",
      {
        id: "asmt_bs_900_quiz_21" as AssessmentId,
        due: due("2026-09-25T03:59:00.000Z"),
        score: 100,
        state: "graded",
        sourceIds: ["src_bs_900_quiz_21" as SourceId, "src_bs_900_grade_501" as SourceId],
      },
    ).assessment;
    const secondDrop = candidate("dropbox", "bs_900_drop_99", "Assignment 1", {
      id: "asmt_bs_900_drop_99" as AssessmentId,
      due: due("2026-09-25T03:59:00.000Z"),
      sourceIds: ["src_bs_900_asmt_99" as SourceId],
    }).assessment;

    expect(findCrossShellDuplicate([listedDrop], listedQuiz)).toBe(0);
    expect(findUnlistedDuplicate([listedQuiz], listedDrop)).toBe("asmt_bs_900_quiz_21");
    expect(findUnlistedDuplicate([listedDrop], secondDrop)).toBeNull();
  });

  it("folds numbered quizzes with subtitles, enforces timing on shared grade items, and preserves EndDate fallback across shells and unlisted rows", () => {
    expect(activityIdentity("Quiz 1: Loops")).toBe("quiz 1 loops");
    const quizPair = mergeActivityDuplicates([
      candidate("dropbox", "q1d", "Quiz 1", {
        due: due("2026-10-01T23:59:00-04:00"),
        state: "submitted",
      }),
      candidate("quiz", "q1q", "Quiz 1: Loops", {
        due: due("2026-10-01T23:59:00-04:00"),
        score: 90,
        state: "graded",
      }),
    ]);
    expect(quizPair.assessments).toHaveLength(1);
    expect(quizPair.assessments[0]).toMatchObject({ title: "Quiz 1: Loops", score: 90 });

    const monthsApart = mergeActivityDuplicates([
      candidate("dropbox", "g1d", "Assignment 1", { due: due("2026-09-15T23:59:00-04:00") }, [
        "999",
      ]),
      candidate("quiz", "g1q", "Assignment 1", { due: due("2026-11-15T23:59:00-05:00") }, ["999"]),
    ]);
    expect(monthsApart.assessments).toHaveLength(2);

    const endDateQuiz = candidate("quiz", "endq", "Assignment 1: Number Systems", {
      id: "asmt_bs_900_quiz_301" as AssessmentId,
      due: due("2026-12-15T23:59:00-05:00"),
      closesAt: due("2026-12-15T23:59:00-05:00"),
      submittedAt: "2026-10-01T21:10:00Z",
      score: 100,
      state: "graded",
      sourceIds: ["src_bs_900_quiz_301" as SourceId],
    }).assessment;
    const submittedDrop = candidate("dropbox", "endd", "Assignment 1", {
      id: "asmt_bs_900_drop_301" as AssessmentId,
      due: due("2026-10-01T23:59:00-04:00"),
      submittedAt: "2026-10-01T21:15:00Z",
      state: "submitted",
      sourceIds: ["src_bs_900_asmt_301" as SourceId],
    }).assessment;
    expect(findCrossShellDuplicate([submittedDrop], endDateQuiz)).toBe(0);
    expect(findUnlistedDuplicate([endDateQuiz], submittedDrop)).toBe("asmt_bs_900_quiz_301");
  });
});

describe("categoryNamesItem", () => {
  it("accepts a category that wraps one piece of work", () => {
    expect(categoryNamesItem("Lab 6", "Lab 6 - autograder")).toBe(true);
    expect(categoryNamesItem("Lab 3", "Lab Quiz 3")).toBe(true);
    expect(categoryNamesItem("Midterm", "Midterm-Nov8")).toBe(true);
  });

  it("rejects a pool that has one item so far, and other work", () => {
    expect(categoryNamesItem("Quizzes", "Quiz 1")).toBe(false);
    expect(categoryNamesItem("Quiz", "Quiz 1")).toBe(false);
    expect(categoryNamesItem("Lab 1", "Lab 10")).toBe(false);
    expect(categoryNamesItem("", "Lab 1")).toBe(false);
  });
});
