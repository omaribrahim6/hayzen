import type { TranscriptCourse } from "@hayzen/contracts";
import { describe, expect, it } from "vitest";
import { computeCgpaSummary, simulateCgpa } from "./cgpa.js";
import { selectCurrentTermCourses } from "./courses.js";
import { parsePeopleSoftCourseHistory } from "./peoplesoft.js";
import {
  getUniversity,
  listUniversitySummaries,
  lmsHomeUrl,
  registerUniversity,
  springStartsInMay,
  universityLetterGrade,
  type UniversityProfile,
} from "./universities.js";

// A made-up school that averages percentages and runs Winter, Spring (May to August) and Fall.
const school: UniversityProfile = {
  ...getUniversity("uottawa"),
  id: "synthetic-percent",
  gpaMaximum: 100,
  letterGrades: [],
  gradePoints: { WF: 32 },
  failingGrades: ["WF"],
  zeroPointGrades: [],
  percentGrades: { passMark: 50 },
  semesters: ["Winter", "Spring", "Fall"],
};
registerUniversity(school);

const taken = (finalGrade: string): TranscriptCourse => ({
  termCode: "20269",
  termLabel: "Fall 2026",
  courseCode: "SYN 101",
  title: "Example",
  finalGrade,
  attemptedCredits: 0.5,
  earnedCredits: 0.5,
  gpaHours: 0,
  qualityPoints: 0,
});

const running = (uni: UniversityProfile, term: string, day: string): boolean =>
  selectCurrentTermCourses(
    [{ orgId: "1", code: "SYN 101", name: `SYN 101 ${term}`, term, canAccess: true }],
    { now: new Date(`${day}T17:00Z`), springStartsInMay: springStartsInMay(uni) },
  ).length === 1;

describe("percentage grades", () => {
  it("averages the numbers and the listed other grades, and leaves the rest out", () => {
    const transcript = ["85", "40", "WF", "87.5%", "CR", "101"].map(taken);
    expect(computeCgpaSummary(transcript, school.id)).toMatchObject({
      gpaScale: 100,
      cumulativeGpa: 61.13, // (85 + 40 + 32 + 87.5) / 4
    });
  });

  it("projects an average, with no credit below the pass mark", () => {
    const planned = ["50", "49.9", "WF", "A"].map((expectedGrade) => ({
      credits: 0.5,
      expectedGrade,
    }));
    expect(simulateCgpa([], planned, school.id)).toMatchObject({
      projectedGpa: 43.97, // (50 + 49.9 + 32) / 3
      projectedTotalCredits: 0.5,
      unmappedGrades: ["A"],
    });
  });

  it("reads numeric grades from a PeopleSoft course history", () => {
    const span = (id: string, text: string) => `<span id='${id}'>${text}</span>`;
    const html = ["85", "40", "WF", "CR"]
      .map(
        (grade, i) =>
          span(`CRSE_NAME$${i}`, `SYN ${101 + i}`) +
          span(`CRSE_TERM$${i}`, "Fall 2026") +
          span(`CRSE_GRADE$${i}`, grade) +
          span(`CRSE_UNITS$${i}`, "0.50"),
      )
      .join("");
    const rows = parsePeopleSoftCourseHistory(`<form>${html}</form>`, {
      gradePoints: school.gradePoints,
      failingGrades: school.failingGrades!,
      zeroPointGrades: [],
      percentGrades: school.percentGrades,
    });
    expect(
      rows.map((r) => `${r.finalGrade} ${r.gpaHours}/${r.qualityPoints}/${r.earnedCredits}`),
    ).toEqual(["85 0.5/42.5/0.5", "40 0.5/20/0", "WF 0.5/16/0", "CR 0/0/0.5"]);
  });

  it("gives no letter, and refuses a manifest that also sets letters or another scale", () => {
    expect(universityLetterGrade(85, school.id)).toBeNull();
    expect(universityLetterGrade(null, school.id)).toBeNull();
    expect(() => registerUniversity({ ...school, gpaMaximum: 4 })).toThrow(/percentGrades/);
    expect(() => registerUniversity({ ...school, letterGrades: [["A", 80]] })).toThrow(
      /percentGrades/,
    );
  });
});

it("offers Western through OWL Brightspace with undergraduate percentage projections", () => {
  const western = getUniversity("western");
  expect(listUniversitySummaries()).toContainEqual(
    expect.objectContaining({
      id: "western",
      drivers: ["brightspace_d2l", "peoplesoft_cs"],
      capabilities: expect.objectContaining({
        timetable: true,
        officialGrades: true,
        singleSso: false,
      }),
    }),
  );
  expect(lmsHomeUrl(western)).toBe("https://westernu.brightspace.com/d2l/home");
  expect(universityLetterGrade(85, western.id)).toBeNull();

  const planned = ["85", "50", "45", "25", "F"].map((expectedGrade) => ({
    credits: 0.5,
    expectedGrade,
  }));
  expect(simulateCgpa([], planned, western.id)).toMatchObject({
    gpaScale: 100,
    projectedGpa: 52,
    projectedTotalCredits: 1,
    unmappedGrades: [],
  });
});

it("runs Spring from May to August at a school that also has a Winter term", () => {
  const days = ["2027-02-10", "2027-04-10", "2027-05-10", "2027-07-20", "2027-08-20", "2027-10-01"];
  expect(days.filter((day) => running(school, "Spring 2027", day))).toEqual([
    "2027-05-10",
    "2027-07-20",
    "2027-08-20",
  ]);
  expect(running(school, "Winter 2027", "2027-02-10")).toBe(true);
});

it("leaves the grades and terms of the first seven schools as they were", () => {
  const marks = [100, 90, 85, 80, 77, 75, 73, 70, 67, 65, 63, 60, 57, 55, 53, 50, 40, 0];
  const ids = ["carleton", "uottawa", "uiuc", "tmu", "utoronto", "yorku", "ontariotechu"];
  const results = ids.map((id) => {
    const uni = getUniversity(id);
    expect(uni.id).toBe(id);
    // A bare number is not a grade at a school with letters.
    expect(simulateCgpa([], [{ credits: 1, expectedGrade: "85" }], id).unmappedGrades).toEqual([
      "85",
    ]);
    // Spring may start in January, and is over by late July.
    expect(["2027-02-10", "2027-07-20"].map((day) => running(uni, "Spring 2027", day))).toEqual([
      true,
      false,
    ]);
    const letters = marks.map((mark) => universityLetterGrade(mark, id));
    const points = Object.keys(uni.gradePoints).map(
      (g) => `${g}=${computeCgpaSummary([taken(g)], id).cumulativeGpa}`,
    );
    return `${id} /${uni.gpaMaximum}: ${letters.join(" ")} | ${points.join(" ")}`;
  });
  expect(results).toMatchInlineSnapshot(`
    [
      "carleton /12: A+ A+ A A- B+ B B B- C+ C C C- D+ D D D- F F | A+=12 A=11 A-=10 B+=9 B=8 B-=7 C+=6 C=5 C-=4 D+=3 D=2 D-=1 F=0",
      "uottawa /10: A+ A+ A A- B+ B+ B B C+ C+ C C D+ D+ D D E F | A+=10 A=9 A-=8 B+=7 B=6 C+=5 C=4 D+=3 D=2 E=1 F=0",
      "uiuc /4: A+ A- B B- C+ C C C- D+ D D D- F F F F F F | A+=4 A=4 A-=3.67 B+=3.33 B=3 B-=2.67 C+=2.33 C=2 C-=1.67 D+=1.33 D=1 D-=0.67 F=0",
      "tmu /4.33: A+ A+ A A- B+ B B B- C+ C C C- D+ D D D- F F | A+=4.33 A=4 A-=3.67 B+=3.33 B=3 B-=2.67 C+=2.33 C=2 C-=1.67 D+=1.33 D=1 D-=0.67 F=0",
      "utoronto /4: A+ A+ A A- B+ B B B- C+ C C C- D+ D D D- F F | A+=4 A=4 A-=3.7 B+=3.3 B=3 B-=2.7 C+=2.3 C=2 C-=1.7 D+=1.3 D=1 D-=0.7 F=0",
      "yorku /9: A+ A+ A A B+ B+ B B C+ C+ C C D+ D+ D D E F | A+=9 A=8 B+=7 B=6 C+=5 C=4 D+=3 D=2 E=1 F=0",
      "ontariotechu /4.3: A+ A+ A A- B+ B B B- C+ C C C D D D D F F | A+=4.3 A=4 A-=3.7 B+=3.3 B=3 B-=2.7 C+=2.3 C=2 D=1 F=0",
    ]
  `);
});
