import type { TranscriptCourse } from "@hayzen/contracts";
import { describe, expect, it } from "vitest";
import { parseCanvasCourses } from "./canvas.js";
import { computeCgpaSummary, isFailingGrade, simulateCgpa } from "./cgpa.js";
import { findCourseByCode, selectCurrentTermCourses } from "./courses.js";
import { parsePeopleSoftCourseHistory } from "./peoplesoft.js";
import {
  auditEntryUrl,
  getUniversity,
  hasSeparateSpringSummer,
  isBrightspaceHomeUrl,
  isPeopleSoftHomeUrl,
  isSessionLmsHomeUrl,
  isSisHomeUrl,
  listUniversitySummaries,
  lmsHomeUrl,
  registerUniversity,
  sisEntryUrl,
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

it("offers USask Canvas coursework with Saskatchewan deadlines and percentage grades", () => {
  const usask = getUniversity("usask");
  expect(lmsHomeUrl(usask)).toBe("https://canvas.usask.ca/courses");
  expect(usask.lms).toMatchObject({ driver: "canvas_lms", timeZone: "America/Regina" });
  expect(isSessionLmsHomeUrl("https://canvas.usask.ca/login", usask)).toBe(false);
  expect(listUniversitySummaries()).toContainEqual(
    expect.objectContaining({
      id: "usask",
      name: "University of Saskatchewan",
      drivers: ["canvas_lms"],
      gpaMaximum: 100,
      capabilities: expect.objectContaining({
        lms: true,
        timetable: false,
        officialGrades: false,
        degreeAudit: false,
      }),
    }),
  );
  expect(universityLetterGrade(85, usask.id)).toBeNull();
  expect(isFailingGrade("49", usask)).toBe(true);
  expect(isFailingGrade("50", usask)).toBe(false);
});

it("offers UW Seattle through Canvas with its numeric 4.0 scale and quarters", () => {
  const uw = getUniversity("washington");
  expect(uw.id).toBe("washington");
  if (uw.lms?.driver !== "canvas_lms") throw new Error("UW runs Canvas");
  expect(() => registerUniversity(uw)).not.toThrow();
  expect(isSessionLmsHomeUrl("https://canvas.uw.edu/?login_success=1", uw)).toBe(true);
  expect(isSessionLmsHomeUrl("https://canvas.uw.edu/login/saml", uw)).toBe(false);
  expect(listUniversitySummaries().find((u) => u.id === "washington")).toMatchObject({
    drivers: ["canvas_lms"],
    gpaMaximum: 4,
    capabilities: { lms: true, timetable: false, officialGrades: false, degreeAudit: false },
  });

  // 4.0 to 0.7 in steps of 0.1, and 0.0. No letters, and nothing between.
  const grades = Object.keys(uw.gradePoints);
  expect(grades).toHaveLength(35);
  expect([grades[0], grades[33], grades[34]]).toEqual(["4.0", "0.7", "0.0"]);
  expect(grades.every((g) => uw.gradePoints[g] === Number(g))).toBe(true);
  expect(universityLetterGrade(95, uw.id)).toBeNull();

  // (3.7 × 5 + 2.4 × 5 + 0.7 × 3 + 0.0 × 2) / 15 = 2.17. The 0.0 counts in the GPA but earns no credit.
  const planned = [
    [5, "3.7"],
    [5, "2.4"],
    [3, "0.7"],
    [2, "0.0"],
    [3, "0.6"],
    [3, "NS"],
    [3, "CR"],
  ] as const;
  expect(
    simulateCgpa(
      [],
      planned.map(([credits, expectedGrade]) => ({ credits, expectedGrade })),
      uw.id,
    ),
  ).toMatchObject({
    projectedGpa: 2.17,
    projectedTotalCredits: 13,
    unmappedGrades: ["0.6", "NS", "CR"],
  });

  // Numerically equal forms ("4", "3", "0", "3.70") match the table without rounding invalid ones ("3.75").
  expect(
    simulateCgpa(
      [],
      [
        { credits: 5, expectedGrade: "4" },
        { credits: 5, expectedGrade: "3.70" },
        { credits: 3, expectedGrade: "3" },
        { credits: 2, expectedGrade: "0" },
        { credits: 3, expectedGrade: "3.75" },
      ],
      uw.id,
    ),
  ).toMatchObject({
    projectedGpa: 3.17,
    projectedTotalCredits: 13,
    unmappedGrades: ["3.75"],
  });
  expect(isFailingGrade("0", uw)).toBe(true);
  expect(isFailingGrade("0.00", uw)).toBe(true);

  // Spring quarter is over by late July, unlike at a school whose Spring runs May to August.
  expect(["2027-04-10", "2027-07-20"].map((day) => running(uw, "Spring 2027", day))).toEqual([
    true,
    false,
  ]);
  expect(running(uw, "Autumn 2026", "2026-10-10")).toBe(true);

  const courses = parseCanvasCourses(
    [
      "MATH 126 A",
      "CSE 142 B",
      "E E 215 A",
      "Q SCI 381 A",
      "L ARCH 300 A",
      "INFO 200 A",
      "POL S 202 A",
      "FRENCH 101 A",
      "EDC&I 201 A",
    ].map((course_code, i) => ({
      id: i + 1,
      course_code,
      name: "Synthetic Course",
      term: { name: "Winter 2027" },
    })),
    { ...uw.lms, universityId: uw.id },
  );
  expect(courses.map((c) => c.course.code)).toEqual([
    "MATH 126",
    "CSE 142",
    "E E 215",
    "Q SCI 381",
    "L ARCH 300",
    "INFO 200",
    "POL S 202",
    "FRENCH 101",
    "EDC&I 201",
  ]);
  expect(
    findCourseByCode(
      courses.map((c) => c.course),
      "INFO 200",
    )?.code,
  ).toBe("INFO 200");
  expect(
    findCourseByCode(
      courses.map((c) => c.course),
      "L ARCH 300",
    )?.code,
  ).toBe("L ARCH 300");
  expect(
    findCourseByCode(
      courses.map((c) => c.course),
      "E E 215",
    )?.code,
  ).toBe("E E 215");
  expect(courses[0]?.tz).toBe("America/Los_Angeles");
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

it("offers Seneca Polytechnic through Blackboard Ultra and Fluid PeopleSoft Student Home", () => {
  const seneca = getUniversity("seneca");
  expect(seneca.id).toBe("seneca");
  expect(() => registerUniversity(seneca)).not.toThrow();
  expect(lmsHomeUrl(seneca)).toBe("https://learn.senecapolytechnic.ca/ultra/");
  expect(isSessionLmsHomeUrl("https://learn.senecapolytechnic.ca/ultra/course", seneca)).toBe(true);
  expect(
    isSessionLmsHomeUrl(
      "https://learn.senecapolytechnic.ca/auth-saml/saml/login?apId=_1910_1",
      seneca,
    ),
  ).toBe(false);
  expect(listUniversitySummaries().find((u) => u.id === "seneca")).toMatchObject({
    drivers: ["blackboard_lms", "peoplesoft_cs"],
    gpaMaximum: 4,
    capabilities: {
      lms: true,
      timetable: true,
      officialGrades: true,
      degreeAudit: false,
      singleSso: true,
    },
  });
  expect(seneca.sis).toMatchObject({
    driver: "peoplesoft_cs",
    classSchedule: "SSR_STUDENT_FL.SSR_COMPONENT_FL.GBL?Page=SSR_VW_CLASS_FL&NavColl=true",
    courseHistory: "SSR_STUDENT_ACAD_REC_FL.SSR_CRSE_HIST_FL.GBL?Page=SSR_CRSE_HIST_FL",
  });
  expect(universityLetterGrade(92, "seneca")).toBe("A+");
  expect(universityLetterGrade(84, "seneca")).toBe("A");
  expect(universityLetterGrade(76, "seneca")).toBe("B+");
  expect(universityLetterGrade(49.9, "seneca")).toBe("F");
  // A+ and A both equal 4.0; DNA counts as 0.0; DNC and SAT stay out of the GPA.
  expect(
    simulateCgpa(
      [],
      [
        { credits: 3, expectedGrade: "A+" },
        { credits: 3, expectedGrade: "A" },
        { credits: 3, expectedGrade: "B+" },
        { credits: 3, expectedGrade: "DNA" },
        { credits: 3, expectedGrade: "DNC" },
        { credits: 1, expectedGrade: "SAT" },
      ],
      "seneca",
    ),
  ).toMatchObject({
    gpaScale: 4,
    projectedGpa: 2.88, // (12 + 12 + 10.5 + 0) / 12
    projectedTotalCredits: 9,
    unmappedGrades: ["DNC", "SAT"],
  });
});

it("offers UCalgary D2L, PeopleSoft Student Centre and Academic Requirements", () => {
  const school = listUniversitySummaries().find((u) => u.id === "ucalgary");
  expect(school).toMatchObject({
    name: "University of Calgary",
    drivers: ["brightspace_d2l", "peoplesoft_cs", "peoplesoft_cs"],
    capabilities: {
      lms: true,
      timetable: true,
      exams: true,
      officialGrades: true,
      degreeAudit: true,
      singleSso: true,
    },
  });
  const uni = getUniversity("ucalgary");
  expect(hasSeparateSpringSummer(uni)).toBe(true);
  expect(hasSeparateSpringSummer(getUniversity("waterloo"))).toBe(false);
  expect(hasSeparateSpringSummer(getUniversity("uottawa"))).toBe(false);
  expect(() => registerUniversity(uni)).not.toThrow();
  expect(lmsHomeUrl(uni)).toBe("https://d2l.ucalgary.ca/d2l/home");
  expect(isBrightspaceHomeUrl("https://d2l.ucalgary.ca/d2l/home/123", uni.id)).toBe(true);
  expect(isBrightspaceHomeUrl("https://d2l.ucalgary.ca/d2l/login", uni.id)).toBe(false);
  expect(sisEntryUrl(uni)).toBe(
    "https://csprd.my.ucalgary.ca/psc/csprd/EMPLOYEE/SA/c/SA_LEARNER_SERVICES.SSS_STUDENT_CENTER.GBL",
  );
  expect(
    isSisHomeUrl(
      "https://csprd.my.ucalgary.ca/psc/csprd/EMPLOYEE/SA/c/SA_LEARNER_SERVICES.SSR_SSENRL_LIST.GBL",
      uni.id,
    ),
  ).toBe(true);
  expect(
    isSisHomeUrl(
      "https://csprd.my.ucalgary.ca/psp/csprd/EMPLOYEE/SA/c/SA_LEARNER_SERVICES.SSS_STUDENT_CENTER.GBL",
      uni.id,
    ),
  ).toBe(true);
  expect(
    isSisHomeUrl(
      "https://csprd.my.ucalgary.ca/psp/csprd/?cmd=login&languageCd=ENG&MFA=yes",
      uni.id,
    ),
  ).toBe(false);
  expect(isSisHomeUrl("https://csprd.my.ucalgary.ca/psp/csprd/?cmd=login", uni.id)).toBe(false);
  expect(auditEntryUrl(uni)).toBe(
    "https://csprd.my.ucalgary.ca/psc/csprd/EMPLOYEE/SA/c/SA_LEARNER_SERVICES.SAA_SS_DPR_ADB.GBL",
  );
  expect(
    isPeopleSoftHomeUrl(
      "https://csprd.my.ucalgary.ca/psc/csprd/EMPLOYEE/SA/c/SA_LEARNER_SERVICES.SAA_SS_DPR_ADB.GBL",
      "https://csprd.my.ucalgary.ca",
      "/psc/csprd/EMPLOYEE/SA/c/",
    ),
  ).toBe(true);
  expect(universityLetterGrade(85, uni.id)).toBeNull();
  const grades = ["A+", "B-", "D+", "CG", "CR"].map(taken);
  expect(computeCgpaSummary(grades, uni.id).cumulativeGpa).toBeCloseTo(8 / 3, 2);
});
