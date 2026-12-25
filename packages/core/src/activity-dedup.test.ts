import type { Assessment, AssessmentId, CourseId, SourceId } from "@hayzen/contracts";
import { describe, expect, it } from "vitest";
import {
  activityIdentity,
  categoryNamesItem,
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
    expect(activityIdentity("Assn #01 Written Solutions")).toBe(base);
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
