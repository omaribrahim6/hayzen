import { describe, expect, it } from "vitest";
import type { Assessment, AssessmentId, CourseId } from "@hayzen/contracts";
import {
  addCalendarDays,
  classifyUrgency,
  cleanAssessmentTitle,
  cleanCourseTitle,
  computeCgpaSummary,
  configuredProvidersForUniversity,
  createDemoSemester,
  createQuoteAnchor,
  diffCalendarDays,
  evaluateCourseGrades,
  getUniversity,
  inferAssessmentKind,
  isAssessmentMissed,
  isBrightspaceHomeUrl,
  isBrightspaceLoginUrl,
  isFailingGrade,
  isOldLmsTitle,
  isSessionLmsHomeUrl,
  isUntitledCourseName,
  KeyedLock,
  listUniversitySummaries,
  lmsHomeUrl,
  parseDueAt,
  registerUniversity,
  resolveEffectiveAssessmentState,
  resolveQuoteAnchor,
  selectToday,
  simulateCgpa,
  tidyTitle,
  universityLetterGrade,
  verifyCitations,
} from "./index.js";

describe("time & DST handling (America/Toronto)", () => {
  it("parses UTC instants into America/Toronto dates across DST spring-forward and fall-back", () => {
    // 2026-03-08 is spring-forward in America/Toronto (EST -05:00 -> EDT -04:00)
    expect(parseDueAt("2026-02-30T12:00:00Z")).toBeUndefined();
    expect(parseDueAt("2026-04-31T23:59:00-04:00")).toBeUndefined();
    const beforeDst = parseDueAt("2026-03-08T04:30:00Z"); // 23:30 EST Mar 7
    const afterDst = parseDueAt("2026-03-08T07:30:00Z"); // 03:30 EDT Mar 8
    expect(beforeDst?.date).toBe("2026-03-07");
    expect(beforeDst?.dateOnly).toBe(false);
    expect(afterDst?.date).toBe("2026-03-08");
    expect(diffCalendarDays("2026-03-07", "2026-03-08")).toBe(1);
    expect(addCalendarDays("2026-03-07", 2)).toBe("2026-03-09");
  });

  it("handles date-only DueAt without inventing a clock time", () => {
    const due = parseDueAt("2026-10-15");
    expect(due).toEqual({ date: "2026-10-15", tz: "America/Toronto", dateOnly: true });
  });
});

describe("Brightspace title cleaning", () => {
  it("strips term, section, and delivery noise from course names", () => {
    expect(
      cleanCourseTitle(
        "Merged COMP 3005 A:B Database Management Systems (LEC) Fall 2026 [34469]",
        "COMP 3005",
      ),
    ).toBe("Database Management Systems");
    expect(
      cleanCourseTitle(
        "Crosslist COMP4900E:COMP5900D [11111:22222] Synthetic Algorithms (OTH) Fall 2026",
        "COMP 4900",
      ),
    ).toBe("Synthetic Algorithms");
  });

  it("tells a title an older version saved from one the student typed", () => {
    const lms = "Crosslist COMP4900E:COMP5900D [11111:22222] Synthetic Algorithms (OTH) Fall 2026";
    const isOld = (saved: string) =>
      isOldLmsTitle(saved, lms, cleanCourseTitle(lms, "COMP 4900"), "COMP 4900E");
    // What Hayzen 2.2.0 saved for this course.
    expect(isOld("Crosslist COMP4900E:COMP5900D [11111:22222] Synthetic Algorithms (OTH)")).toBe(
      true,
    );
    expect(isOld("Synthetic Algorithms")).toBe(false);
    expect(isOld("Algorithms")).toBe(false);
    expect(isOld("Synthetic Algorithms (Tuesdays)")).toBe(false);
    expect(isOld("Synthetic Algorithms [hard]")).toBe(false);
    expect(isOld("COMP 4900 Synthetic Algorithms")).toBe(false);
  });

  it("cleans boilerplate submission titles and infers kinds", () => {
    expect(cleanAssessmentTitle("Assignment 1_Place to Upload Your Complete Solution_F26")).toBe(
      "Assignment 1",
    );
    expect(cleanAssessmentTitle("ECOR 1031 - Lab3_Designing a decoder_F26")).toBe(
      "Lab 3: Designing a decoder",
    );
    expect(cleanAssessmentTitle("CPS 109 - Assignment 2")).toBe("Assignment 2");
    expect(cleanAssessmentTitle("LAB 101 - Safety")).toBe("LAB 101 - Safety");
    expect(inferAssessmentKind("Midterm 1 (Brightspace Quiz)")).toBe("Exam");
    expect(inferAssessmentKind("Weekly Quiz 5")).toBe("Quiz");
  });

  it("never mistakes words ending in term-like digits for a term tag", () => {
    for (const title of [
      "COMP 1405 HW25",
      "Deploy to AWS26",
      "Read PDF25",
      "Intro to OS25",
      "Chapter 3 Rainfall25",
    ]) {
      expect(tidyTitle(title)).toBe(title);
    }
    expect(tidyTitle("COMP 1405 Fall 2023")).toBe("COMP 1405");
    expect(tidyTitle("Assignment 1 (F23)")).toBe("Assignment 1");
  });

  it("keeps a closing bracket that is not part of a trailing annotation", () => {
    expect(cleanCourseTitle("[Sec A] Intro to CS]")).toBe("[Sec A] Intro to CS]");
    expect(cleanCourseTitle("Intro to CS [Sec A]")).toBe("Intro to CS");
  });

  it("cleans uOttawa Brightspace names: section, [ LEC ], term codes, edge commas and title case", () => {
    expect(
      cleanCourseTitle(
        "BIO1130  A00  Introduction To Organismal Biology Ii  [ LEC ]  20269",
        "BIO 1130",
      ),
    ).toBe("Introduction to Organismal Biology II");
    expect(cleanCourseTitle("MAT1341 - Introduction To Linear Algebra - W2027", "MAT 1341")).toBe(
      "Introduction to Linear Algebra",
    );
    expect(cleanCourseTitle("PSY1101E, Introduction to Psychology, Fall 2026", "PSY 1101")).toBe(
      "Introduction to Psychology",
    );
    // Words that only look like small words or numerals keep their case.
    expect(cleanCourseTitle("COMP 1405 A Topics In AI Part A", "COMP 1405")).toBe(
      "Topics in AI Part A",
    );
    expect(cleanCourseTitle("HIS 2101 Vikings And Visigoths", "HIS 2101")).toBe(
      "Vikings and Visigoths",
    );
    // Subtitles keep their capital; mixed edge punctuation goes in one pass.
    expect(cleanCourseTitle("COMP 3005 Database Systems: The Relational Model", "COMP 3005")).toBe(
      "Database Systems: The Relational Model",
    );
    expect(cleanCourseTitle("PHIL 2001 Ethics - On Duty And Virtue", "PHIL 2001")).toBe(
      "Ethics - On Duty and Virtue",
    );
    expect(cleanCourseTitle("PSY1101E - Introduction to Psychology, - Fall 2026", "PSY 1101")).toBe(
      "Introduction to Psychology",
    );
    // Full-year tags written with season letters go as a whole.
    for (const name of [
      "CSI4900 - Honours Project - F2026/W2027",
      "CSI4900 - Honours Project - F2026-W2027",
      "CSI4900 Honours Project F2026-27",
    ]) {
      expect(cleanCourseTitle(name, "CSI 4900")).toBe("Honours Project");
    }
    // A parenthesised season term goes with its parenthesis; a season before the title keeps the title.
    expect(
      cleanCourseTitle("COMP 1405 A Introduction to Computer Science I (Fall 2026)", "COMP 1405"),
    ).toBe("Introduction to Computer Science I");
    expect(cleanCourseTitle("COMP 2402 A Abstract Data Types (Winter 2027)", "COMP 2402")).toBe(
      "Abstract Data Types",
    );
    expect(cleanCourseTitle("COMP 2402 Fall 2026 Abstract Data Types", "COMP 2402")).toBe(
      "Abstract Data Types",
    );
  });

  it("tells a name that is only a code, section and term from one with a title", () => {
    for (const name of [
      "CS 135 - Fall 2026",
      "CS135 - Fall 2026",
      "CS 135 (001) - Fall 2026",
      "CS 135 Online - Fall 2026",
    ]) {
      expect(isUntitledCourseName(name, "CS 135")).toBe(true);
    }
    // A lab site keeps its label, and a name the student typed stays, even the bare code.
    for (const name of [
      "Designing Functional Programs",
      "CS 135",
      "CS 135 Online",
      "Fall 2026",
      "CS 135 - Racket",
      "CS 135 L1 - Fall 2026",
      "CS 135 - Fall 2026 (Lab L1)",
      "CS 1350 - Fall 2026",
      "Online - Fall 2026",
      "(001) - Fall 2026",
      "- Fall 2026",
      "Online CS 135 - Fall 2026",
      "FP",
    ]) {
      expect(isUntitledCourseName(name, "CS 135")).toBe(false);
    }
    expect(isUntitledCourseName("- Fall 2026", "")).toBe(false);
  });

  it("cleans long hostile course names in linear time", () => {
    const started = performance.now();
    cleanCourseTitle(`${"-".repeat(50_000)}X`);
    cleanCourseTitle(`ABC 1234 ${", ".repeat(25_000)}F2026`);
    expect(performance.now() - started).toBeLessThan(250);
  });
});

describe("deterministic grade simulator", () => {
  it("evaluates category drop-lowest and minimum-exam rules accurately", () => {
    const demo = createDemoSemester(new Date("2026-10-14T14:00:00-04:00"));
    const comp = demo.courses[0]!;
    const compAssessments = demo.assessments.filter((a) => a.courseId === comp.id);

    const res = evaluateCourseGrades(comp, compAssessments, 85);
    expect(res.categoryMode).toBe(true);
    expect(res.summary.complete).toBe(true);
    expect(res.examBlocked).toBe(false);
    expect(res.simulation.requiredOnOpen).not.toBeNull();

    // Failing the 50% final exam minimum blocks passing even with high weights elsewhere
    const blocked = evaluateCourseGrades(comp, compAssessments, 70, {
      asmt_demo_comp_a3: 100,
      asmt_demo_comp_a4: 100,
      asmt_demo_comp_proj: 100,
      asmt_demo_comp_final: 45,
    });
    expect(blocked.examBlocked).toBe(true);
    expect(universityLetterGrade(86, "carleton")).toBe("A");
    expect(universityLetterGrade(84.6, "uottawa", true)).toBe("A");
  });
});

describe("university grade scales", () => {
  it("uses uOttawa's official numeric values (Academic Regulation A-3.1)", () => {
    expect(getUniversity("uottawa").gradePoints).toEqual({
      "A+": 10,
      A: 9,
      "A-": 8,
      "B+": 7,
      B: 6,
      "C+": 5,
      C: 4,
      "D+": 3,
      D: 2,
      E: 1,
      F: 0,
    });
  });

  it("gives every letter a university awards a grade point, and no others", () => {
    for (const id of ["carleton", "uottawa"] as const) {
      const uni = getUniversity(id);
      const awarded = [...uni.letterGrades.map(([letter]) => letter), "F"].sort();
      expect(Object.keys(uni.gradePoints).sort()).toEqual(awarded);
      const points = uni.letterGrades.map(([letter]) => uni.gradePoints[letter]!);
      expect(points).toEqual([...points].sort((a, b) => b - a));
      expect(new Set(points).size).toBe(points.length);
      expect(points[0]).toBe(uni.gpaMaximum);
    }
  });

  it("uses Illinois's official grade points (Student Code § 3-103), where A+ and A tie", () => {
    const uiuc = getUniversity("uiuc");
    expect(uiuc.gradePoints).toEqual({
      "A+": 4,
      A: 4,
      "A-": 3.67,
      "B+": 3.33,
      B: 3,
      "B-": 2.67,
      "C+": 2.33,
      C: 2,
      "C-": 1.67,
      "D+": 1.33,
      D: 1,
      "D-": 0.67,
      F: 0,
    });
    const awarded = [...uiuc.letterGrades.map(([letter]) => letter), "F"].sort();
    expect(Object.keys(uiuc.gradePoints).sort()).toEqual(awarded);
    const sim = simulateCgpa(
      [],
      [
        { credits: 4, expectedGrade: "A+" },
        { credits: 3, expectedGrade: "B+" },
        { credits: 3, expectedGrade: "F" },
      ],
      "uiuc",
    );
    // (4 × 4 + 3.33 × 3 + 0 × 3) / 10
    expect(sim).toMatchObject({ projectedGpa: 2.6, gpaScale: 4, projectedTotalCredits: 7 });
  });

  it("uses TMU's 4.33 scale, rounds a final percentage, and counts F-S and FNA as zero", () => {
    const tmu = getUniversity("tmu");
    expect(tmu.id).toBe("tmu");
    expect(tmu.gradePoints).toEqual({
      "A+": 4.33,
      A: 4,
      "A-": 3.67,
      "B+": 3.33,
      B: 3,
      "B-": 2.67,
      "C+": 2.33,
      C: 2,
      "C-": 1.67,
      "D+": 1.33,
      D: 1,
      "D-": 0.67,
      F: 0,
    });
    const awarded = [...tmu.letterGrades.map(([letter]) => letter), "F"].sort();
    expect(Object.keys(tmu.gradePoints).sort()).toEqual(awarded);
    const points = tmu.letterGrades.map(([letter]) => tmu.gradePoints[letter]!);
    expect(points).toEqual([...points].sort((a, b) => b - a));
    expect(points[0]).toBe(tmu.gpaMaximum);

    expect(universityLetterGrade(90, "tmu")).toBe("A+");
    expect(universityLetterGrade(76.9, "tmu")).toBe("B");
    expect(universityLetterGrade(50, "tmu")).toBe("D-");
    expect(universityLetterGrade(49.4, "tmu", true)).toBe("F");
    // A final 49.5% rounds to 50% before it becomes a letter; a running grade does not round.
    expect(universityLetterGrade(49.5, "tmu", true)).toBe("D-");
    expect(universityLetterGrade(49.5, "tmu")).toBe("F");

    // (4.33 × 1 + 3 × 1 + 0 × 1 + 0 × 1) / 4, and only the two passes earn credit.
    const sim = simulateCgpa(
      [],
      [
        { credits: 1, expectedGrade: "A+" },
        { credits: 1, expectedGrade: "B" },
        { credits: 1, expectedGrade: "f-s" },
        { credits: 1, expectedGrade: "FNA" },
      ],
      "tmu",
    );
    expect(sim).toMatchObject({ projectedGpa: 1.83, gpaScale: 4.33, projectedTotalCredits: 2 });
    expect(sim.unmappedGrades).toEqual([]);
  });

  it("ships a TMU manifest that passes the checks for a registered one", () => {
    const tmu = getUniversity("tmu");
    expect(() => registerUniversity(tmu)).not.toThrow();
    expect(isBrightspaceHomeUrl("https://courses.torontomu.ca/d2l/home", "tmu")).toBe(true);
    expect(isBrightspaceHomeUrl("https://courses.torontomu.ca/d2l/login", "tmu")).toBe(false);
    expect(isBrightspaceHomeUrl("https://cas.torontomu.ca/d2l/home", "tmu")).toBe(false);
    expect(configuredProvidersForUniversity("tmu")).toEqual([
      "brightspace",
      "banner_sis",
      "uachieve_audit",
    ]);
    expect(listUniversitySummaries().find((u) => u.id === "tmu")).toMatchObject({
      drivers: ["brightspace_d2l", "peoplesoft_cs", "peoplesoft_cs"],
      gpaMaximum: 4.33,
      capabilities: {
        lms: true,
        timetable: true,
        exams: true,
        officialGrades: true,
        degreeAudit: true,
        singleSso: true,
      },
    });
  });

  it("uses Ontario Tech's 4.3 undergraduate scale (no C-, D+ or D-), counts FAL and WF as zero and leaves FALC out", () => {
    const otu = getUniversity("ontariotechu");
    expect(otu.id).toBe("ontariotechu");
    expect(otu.gradePoints).toEqual({
      "A+": 4.3,
      A: 4,
      "A-": 3.7,
      "B+": 3.3,
      B: 3,
      "B-": 2.7,
      "C+": 2.3,
      C: 2,
      D: 1,
      F: 0,
    });
    const awarded = [...otu.letterGrades.map(([letter]) => letter), "F"].sort();
    expect(Object.keys(otu.gradePoints).sort()).toEqual(awarded);
    const points = otu.letterGrades.map(([letter]) => otu.gradePoints[letter]!);
    expect(points).toEqual([...points].sort((a, b) => b - a));
    expect(new Set(points).size).toBe(points.length);
    expect(points[0]).toBe(otu.gpaMaximum);

    expect(universityLetterGrade(90, "ontariotechu")).toBe("A+");
    expect(universityLetterGrade(66.9, "ontariotechu")).toBe("C");
    expect(universityLetterGrade(60, "ontariotechu")).toBe("C");
    expect(universityLetterGrade(59.9, "ontariotechu")).toBe("D");
    expect(universityLetterGrade(50, "ontariotechu")).toBe("D");
    expect(universityLetterGrade(49.9, "ontariotechu")).toBe("F");

    expect(configuredProvidersForUniversity("ontariotechu")).toEqual(["brightspace"]);

    // (4.3 × 3 + 2 × 3 + 0 × 3 + 0 × 3) / 12 = 1.58; C- is not awarded and FALC is not in the GPA; only passing courses earn credit.
    const sim = simulateCgpa(
      [],
      [
        { credits: 3, expectedGrade: "A+" },
        { credits: 3, expectedGrade: "C" },
        { credits: 3, expectedGrade: "FAL" },
        { credits: 3, expectedGrade: "wf" },
        { credits: 3, expectedGrade: "C-" },
        { credits: 3, expectedGrade: "FALC" },
      ],
      "ontariotechu",
    );
    expect(sim).toMatchObject({ projectedGpa: 1.58, gpaScale: 4.3, projectedTotalCredits: 6 });
    expect(sim.unmappedGrades).toEqual(["C-", "FALC"]);
  });

  it("offers York Keele with eClass only and uses York's undergraduate grade scale", () => {
    const york = getUniversity("yorku");
    expect(listUniversitySummaries()).toContainEqual(
      expect.objectContaining({ id: "yorku", drivers: ["moodle_lms"] }),
    );
    expect(lmsHomeUrl(york)).toBe("https://eclass.yorku.ca/my/");
    expect([90, 80, 75, 50, 49, 40, 39].map((p) => universityLetterGrade(p, york.id))).toEqual([
      "A+",
      "A",
      "B+",
      "D",
      "E",
      "E",
      "F",
    ]);
    const grades = ["A+", "E"].map((expectedGrade) => ({ credits: 3, expectedGrade }));
    expect(simulateCgpa([], grades, york.id)).toMatchObject({
      projectedGpa: 5,
      gpaScale: 9,
      projectedTotalCredits: 3,
    });
  });

  it("offers Concordia Moodle and Student Centre with separate sign-ins", () => {
    const uni = getUniversity("concordia");
    expect(() => registerUniversity(uni)).not.toThrow();
    expect(listUniversitySummaries().find((u) => u.id === uni.id)).toMatchObject({
      drivers: ["moodle_lms", "peoplesoft_cs", "peoplesoft_cs"],
      capabilities: {
        lms: true,
        timetable: true,
        exams: true,
        officialGrades: true,
        degreeAudit: true,
        singleSso: false,
      },
    });
    expect(configuredProvidersForUniversity(uni.id)).toEqual([
      "brightspace",
      "banner_sis",
      "uachieve_audit",
    ]);
    expect(uni.audit).toMatchObject({
      driver: "peoplesoft_cs",
      origin: "https://campus.concordia.ca",
      academicRequirements: "SA_LEARNER_SERVICES.SAA_SS_DPR_ADB.GBL",
    });
    expect(uni.lms).toMatchObject({ driver: "moodle_lms", timeZone: "America/Toronto" });
    expect(uni.sis).toMatchObject({ academicProgram: "SA_LEARNER_SERVICES.SSS_MY_ACAD.GBL" });
    expect(lmsHomeUrl(uni)).toBe("https://moodle.concordia.ca/moodle/my/");
    expect(isSessionLmsHomeUrl(lmsHomeUrl(uni), uni)).toBe(true);
    expect(isSessionLmsHomeUrl("https://moodle.concordia.ca/my/", uni)).toBe(false);
    const login = "https://moodle.concordia.ca/moodle/login/index.php";
    expect(isSessionLmsHomeUrl(login, uni)).toBe(false);
  });

  it("uses Concordia's undergraduate points without inferring letters from percentages", () => {
    const uni = getUniversity("concordia");
    expect(universityLetterGrade(100, uni.id)).toBeNull();
    expect(universityLetterGrade(49, uni.id, true)).toBeNull();
    const grades = ["A+", "A", "A-", "B+", "B", "B-", "C+", "C", "C-", "D+", "D", "D-", "F"];
    expect(grades.map((g) => uni.gradePoints[g])).toEqual([
      4.3, 4, 3.7, 3.3, 3, 2.7, 2.3, 2, 1.7, 1.3, 1, 0.7, 0,
    ]);
    const failures = ["F", "FNS", "R", "NR"];
    const excluded = ["NS", "NC", "NCS", "NCR"];
    for (const grade of [...failures, ...excluded]) expect(isFailingGrade(grade, uni)).toBe(true);
    const planned = ["A+", "D-", ...failures, ...excluded].map((expectedGrade) => ({
      credits: 3,
      expectedGrade,
    }));
    expect(simulateCgpa([], planned, uni.id)).toMatchObject({
      gpaScale: 4.3,
      projectedGpa: 0.83,
      projectedTotalCredits: 6,
      unmappedGrades: excluded,
    });
  });

  it("uses Sheridan College's 4.0 scale (no B-, C- or D-), rounds final percentages, counts FNE and TM as zero, and ships a valid SLATE manifest", () => {
    const sheridan = getUniversity("sheridan");
    expect(sheridan.id).toBe("sheridan");
    expect(() => registerUniversity(sheridan)).not.toThrow();
    expect(sheridan.gradePoints).toEqual({
      "A+": 4,
      A: 3.8,
      "A-": 3.6,
      "B+": 3.3,
      B: 3,
      "C+": 2.5,
      C: 2,
      "D+": 1.5,
      D: 1,
      F: 0,
    });
    const awarded = [...sheridan.letterGrades.map(([letter]) => letter), "F"].sort();
    expect(Object.keys(sheridan.gradePoints).sort()).toEqual(awarded);
    const points = sheridan.letterGrades.map(([letter]) => sheridan.gradePoints[letter]!);
    expect(points).toEqual([...points].sort((a, b) => b - a));
    expect(new Set(points).size).toBe(points.length);
    expect(points[0]).toBe(sheridan.gpaMaximum);

    expect(universityLetterGrade(90, "sheridan")).toBe("A+");
    expect(universityLetterGrade(89.9, "sheridan")).toBe("A");
    expect(universityLetterGrade(85, "sheridan")).toBe("A");
    expect(universityLetterGrade(84.9, "sheridan")).toBe("A-");
    expect(universityLetterGrade(80, "sheridan")).toBe("A-");
    expect(universityLetterGrade(79.9, "sheridan")).toBe("B+");
    expect(universityLetterGrade(75, "sheridan")).toBe("B+");
    expect(universityLetterGrade(74.9, "sheridan")).toBe("B");
    expect(universityLetterGrade(70, "sheridan")).toBe("B");
    expect(universityLetterGrade(69.9, "sheridan")).toBe("C+");
    expect(universityLetterGrade(65, "sheridan")).toBe("C+");
    expect(universityLetterGrade(64.9, "sheridan")).toBe("C");
    expect(universityLetterGrade(60, "sheridan")).toBe("C");
    expect(universityLetterGrade(59.9, "sheridan")).toBe("D+");
    expect(universityLetterGrade(55, "sheridan")).toBe("D+");
    expect(universityLetterGrade(54.9, "sheridan")).toBe("D");
    expect(universityLetterGrade(50, "sheridan")).toBe("D");
    expect(universityLetterGrade(49.9, "sheridan")).toBe("F");
    expect(universityLetterGrade(49.4, "sheridan", true)).toBe("F");
    expect(universityLetterGrade(49.5, "sheridan", true)).toBe("D");
    expect(universityLetterGrade(49.5, "sheridan")).toBe("F");
    expect(universityLetterGrade(84.5, "sheridan", true)).toBe("A");

    expect(isBrightspaceHomeUrl("https://slate.sheridancollege.ca/d2l/home", "sheridan")).toBe(
      true,
    );
    expect(isBrightspaceHomeUrl("https://slate.sheridancollege.ca/d2l/login", "sheridan")).toBe(
      false,
    );
    expect(configuredProvidersForUniversity("sheridan")).toEqual([
      "brightspace",
      "banner_sis",
      "uachieve_audit",
    ]);
    expect(listUniversitySummaries().find((u) => u.id === "sheridan")).toMatchObject({
      drivers: ["brightspace_d2l", "peoplesoft_cs", "peoplesoft_cs"],
      gpaMaximum: 4,
      capabilities: {
        lms: true,
        timetable: true,
        exams: false,
        officialGrades: true,
        degreeAudit: true,
        singleSso: true,
      },
    });

    // (4 × 3 + 3.8 × 3 + 0 × 3 + 0 × 3) / 12 = 1.95; B-/C-/D- are not awarded and U stays out of the GPA; only passes earn credit.
    const sim = simulateCgpa(
      [],
      [
        { credits: 3, expectedGrade: "A+" },
        { credits: 3, expectedGrade: "A" },
        { credits: 3, expectedGrade: "fne" },
        { credits: 3, expectedGrade: "TM" },
        { credits: 3, expectedGrade: "B-" },
        { credits: 3, expectedGrade: "C-" },
        { credits: 3, expectedGrade: "D-" },
        { credits: 3, expectedGrade: "U" },
      ],
      "sheridan",
    );
    expect(sim).toMatchObject({ projectedGpa: 1.95, gpaScale: 4, projectedTotalCredits: 6 });
    expect(sim.unmappedGrades).toEqual(["B-", "C-", "D-", "U"]);
  });

  it("ships University of Guelph with CourseLink Brightspace and percentage grades", () => {
    const guelph = getUniversity("guelph");
    expect(guelph).toMatchObject({
      name: "University of Guelph",
      portalName: "WebAdvisor",
      gpaMaximum: 100,
      ssoIdpHost: "login.microsoftonline.com",
      failingGrades: ["F", "WF", "NCR"],
      creditGrades: ["OP", "CRD"],
      percentGrades: { passMark: 50 },
      lms: {
        driver: "brightspace_d2l",
        origin: "https://courselink.uoguelph.ca",
        ssoButtonPattern: "^\\s*Sign In\\s*$",
      },
    });
    expect(() => registerUniversity(guelph)).not.toThrow();
    expect(lmsHomeUrl(guelph)).toBe("https://courselink.uoguelph.ca/d2l/home");
    expect(isBrightspaceHomeUrl("https://courselink.uoguelph.ca/d2l/home", guelph.id)).toBe(true);
    expect(isBrightspaceHomeUrl("https://courselink.uoguelph.ca/d2l/login", guelph.id)).toBe(false);
    expect(
      isBrightspaceHomeUrl("https://courselink.uoguelph.ca/shared/login/login.html", guelph.id),
    ).toBe(false);
    expect(
      isBrightspaceLoginUrl("https://courselink.uoguelph.ca/shared/login/login.html", guelph.id),
    ).toBe(true);
    expect(universityLetterGrade(90, guelph.id)).toBeNull();
    expect(isFailingGrade("WF", guelph)).toBe(true);
    expect(isFailingGrade("NCR", guelph)).toBe(true);
    expect(isFailingGrade("49", guelph)).toBe(true);
    expect(isFailingGrade("50", guelph)).toBe(false);
    const sim = simulateCgpa(
      [],
      [
        { credits: 0.5, expectedGrade: "85" },
        { credits: 0.5, expectedGrade: "49" },
        { credits: 0.5, expectedGrade: "WF" },
        { credits: 0.5, expectedGrade: "OP" },
        { credits: 0.5, expectedGrade: "CRD" },
      ],
      guelph.id,
    );
    expect(sim).toMatchObject({ projectedGpa: 67, gpaScale: 100, projectedTotalCredits: 0.5 });
    expect(sim.unmappedGrades).toEqual(["WF", "OP", "CRD"]);
    expect(configuredProvidersForUniversity(guelph.id)).toEqual(["brightspace"]);
    expect(listUniversitySummaries().find((u) => u.id === guelph.id)).toMatchObject({
      drivers: ["brightspace_d2l"],
      capabilities: {
        lms: true,
        timetable: false,
        exams: false,
        officialGrades: false,
        degreeAudit: false,
        singleSso: false,
      },
    });
  });

  it("ships Bentley University with Brightspace and its undergraduate 4.0 scale", () => {
    const bentley = getUniversity("bentley");
    expect(bentley.id).toBe("bentley");
    expect(() => registerUniversity(bentley)).not.toThrow();
    expect(lmsHomeUrl(bentley)).toBe("https://brightspace.bentley.edu/d2l/home");
    expect(isBrightspaceHomeUrl("https://brightspace.bentley.edu/d2l/home", "bentley")).toBe(true);
    expect(isBrightspaceHomeUrl("https://brightspace.bentley.edu/d2l/login", "bentley")).toBe(
      false,
    );
    expect(configuredProvidersForUniversity("bentley")).toEqual(["brightspace"]);
    expect(listUniversitySummaries().find((u) => u.id === "bentley")).toMatchObject({
      drivers: ["brightspace_d2l"],
      gpaMaximum: 4,
      capabilities: {
        lms: true,
        timetable: false,
        exams: false,
        officialGrades: false,
        degreeAudit: false,
        singleSso: false,
      },
    });

    // Every band in the catalogue starts at its lower bound ("90 to less than 95"), so nothing rounds up.
    const bands: Array<[string, number, number]> = [
      ["A", 95, 4],
      ["A-", 90, 3.7],
      ["B+", 87, 3.3],
      ["B", 83, 3],
      ["B-", 80, 2.7],
      ["C+", 77, 2.3],
      ["C", 73, 2],
      ["C-", 70, 1.7],
      ["D+", 67, 1.3],
      ["D", 63, 1],
      ["D-", 60, 0.7],
      ["F", 0, 0],
    ];
    bands.forEach(([letter, min, points], i) => {
      expect(universityLetterGrade(min, "bentley")).toBe(letter);
      expect(bentley.gradePoints[letter]).toBe(points);
      const above = bands[i - 1];
      if (above) expect(universityLetterGrade(above[1] - 0.1, "bentley", true)).toBe(letter);
    });
    expect(Object.keys(bentley.gradePoints)).toHaveLength(bands.length);

    // The catalogue's own example: A-, B, C+ and F over 12 hours earn 27 quality points. P and U stay out of the GPA.
    const sim = simulateCgpa(
      [],
      ["A-", "B", "C+", "F", "P", "U"].map((expectedGrade) => ({ credits: 3, expectedGrade })),
      "bentley",
    );
    expect(sim).toMatchObject({ projectedGpa: 2.25, gpaScale: 4 });
    expect(sim.unmappedGrades).toEqual(["P", "U"]);
    expect(isFailingGrade("U", bentley)).toBe(true);
    expect(isFailingGrade("D-", bentley)).toBe(false);
  });

  it("offers Waterloo with LEARN and Quest, signing in on the university's ADFS host", () => {
    const waterloo = getUniversity("waterloo");
    expect(waterloo.id).toBe("waterloo");
    expect(() => registerUniversity(waterloo)).not.toThrow();
    expect(listUniversitySummaries().find((u) => u.id === "waterloo")).toMatchObject({
      drivers: ["brightspace_d2l", "peoplesoft_cs"],
      capabilities: {
        lms: true,
        timetable: true,
        exams: false,
        officialGrades: true,
        degreeAudit: false,
      },
    });
    expect(configuredProvidersForUniversity("waterloo")).toEqual(["brightspace", "banner_sis"]);
    expect(lmsHomeUrl(waterloo)).toBe("https://learn.uwaterloo.ca/d2l/home");
    expect(isBrightspaceHomeUrl(lmsHomeUrl(waterloo), "waterloo")).toBe(true);
    expect(isBrightspaceHomeUrl("https://learn.uwaterloo.ca/d2l/login", "waterloo")).toBe(false);
  });

  it("averages Waterloo's percentages by unit with a floor of 32", () => {
    const average = (...grades: Array<readonly [expectedGrade: string, credits: number]>) =>
      simulateCgpa(
        [],
        grades.map(([expectedGrade, credits]) => ({ expectedGrade, credits })),
        "waterloo",
      );
    // Waterloo's Faculty of Science works this example through and gets 78.82.
    expect(
      average(["85", 0.5], ["78", 0.5], ["91", 0.5], ["74", 0.5], ["68", 0.5], ["75", 0.25]),
    ).toMatchObject({ projectedGpa: 78.82, gpaScale: 100, projectedTotalCredits: 2.75 });
    // 50 earns credit and 49 does not, but both count at face value.
    expect(average(["50", 0.5], ["49", 0.5])).toMatchObject({
      projectedGpa: 49.5,
      projectedTotalCredits: 0.5,
    });
    expect(average(["100", 0.5]).projectedGpa).toBe(100);
    for (const grade of ["31.5", "31%", "0", "DNW", "FTC", "NMR", "WF"]) {
      expect(average([grade, 0.5]), grade).toMatchObject({
        projectedGpa: 32,
        projectedTotalCredits: 0,
      });
    }
    // CR and NCR stay out of every average.
    expect(average(["CR", 0.5], ["NCR", 0.5]).projectedGpa).toBeNull();
  });

  it("counts the letters of Laurier courses at Waterloo's percentages", () => {
    const waterloo = getUniversity("waterloo");
    const letters = "A+ A A- B+ B B- C+ C C- D+ D D- F+ F F-".split(" ");
    expect(letters.map((letter) => waterloo.gradePoints[letter])).toEqual([
      95, 89, 83, 78, 75, 72, 68, 65, 62, 58, 55, 52, 46, 38, 32,
    ]);
    expect(letters.filter((letter) => isFailingGrade(letter, waterloo))).toEqual(["F+", "F", "F-"]);
  });

  it("leaves PD courses, work terms and their reports out of Waterloo's average, and only there", () => {
    const planned = [
      { courseCode: "CS 135", credits: 0.5, expectedGrade: "80" },
      { courseCode: "pd 11", credits: 0.5, expectedGrade: "90" },
      { courseCode: "COOP 2", credits: 0.5, expectedGrade: "90" },
      { courseCode: "WKRPT 200", credits: 0.5, expectedGrade: "100" },
    ];
    expect(simulateCgpa([], planned, "waterloo")).toMatchObject({
      projectedGpa: 80,
      projectedTotalCredits: 0.5,
      uncountedCourses: ["pd 11", "COOP 2", "WKRPT 200"],
    });
    expect(simulateCgpa([], planned, "western")).toMatchObject({
      projectedGpa: 90,
      projectedTotalCredits: 2,
      uncountedCourses: [],
    });
  });

  it("projects a uOttawa CGPA from those values, and treats B- as not a uOttawa grade", () => {
    const sim = simulateCgpa(
      [],
      [
        { credits: 3, expectedGrade: "C+" },
        { credits: 3, expectedGrade: "E" },
        { credits: 3, expectedGrade: "B-" },
      ],
      "uottawa",
    );
    // (5 × 3 + 1 × 3) / 6
    expect(sim.projectedGpa).toBe(3);
    expect(sim.unmappedGrades).toEqual(["B-"]);
    // E carries a point at uOttawa but fails, so only the C+ earns credit.
    expect(sim.projectedTotalCredits).toBe(3);

    // EIN and ABS count in the CGPA at 0 points and earn nothing: (5 × 3 + 0 × 3 + 0 × 3) / 9
    const zero = simulateCgpa(
      [],
      [
        { credits: 3, expectedGrade: "C+" },
        { credits: 3, expectedGrade: "ein" },
        { credits: 3, expectedGrade: "ABS" },
      ],
      "uottawa",
    );
    expect(zero.projectedGpa).toBe(1.67);
    expect(zero.unmappedGrades).toEqual([]);
    expect(zero.projectedTotalCredits).toBe(3);

    const course = (courseCode: string, finalGrade: string) => ({
      termCode: "202609",
      termLabel: "Fall 2026",
      courseCode,
      title: courseCode,
      finalGrade,
      attemptedCredits: 3,
      earnedCredits: 3,
      gpaHours: 0,
      qualityPoints: 0,
    });
    // No GPA hours on the transcript, so the letter grades decide: (9 + 2) / 2
    expect(
      computeCgpaSummary([course("ITI 1120", "A"), course("MAT 1320", "D")], "uottawa")
        .cumulativeGpa,
    ).toBe(5.5);
  });
});

describe("citations, KeyedLock, and selectToday", () => {
  it("anchors quotes and recovers them even after surrounding text shifts", () => {
    const original = "Header\n\nProf moved Assignment 3 to Friday at 11:59 PM.\n\nFooter";
    const anchor = createQuoteAnchor(original, "Prof moved Assignment 3 to Friday at 11:59 PM.");
    expect(anchor).toBeDefined();

    const shifted = "Extra prefix added during re-parse\n\n" + original;
    const resolved = resolveQuoteAnchor(shifted, anchor!);
    expect(resolved).not.toBeNull();
    expect(shifted.slice(resolved!.start, resolved!.end)).toBe(anchor!.text);
  });

  it("verifies [S:id] citations strictly against turn-returned sources", () => {
    const check = verifyCitations(
      "Moved to Friday [S:src_1] and syllabus [S:src_fake].",
      new Set(["src_1"]),
    );
    expect(check.verifiedSourceIds).toEqual(["src_1"]);
    expect(check.invalidSourceIds).toEqual(["src_fake"]);
  });

  it("serializes same-key work in KeyedLock while running distinct keys concurrently", async () => {
    const lock = new KeyedLock();
    const order: string[] = [];
    await Promise.all([
      lock.run("course-1", async () => {
        order.push("a-start");
        await new Promise((r) => setTimeout(r, 15));
        order.push("a-end");
      }),
      lock.run("course-1", async () => {
        order.push("b-start");
        order.push("b-end");
      }),
    ]);
    expect(order).toEqual(["a-start", "a-end", "b-start", "b-end"]);
  });

  it("builds a complete TodaySnapshot from the demo semester", () => {
    const now = new Date("2026-10-14T14:00:00-04:00");
    const demo = createDemoSemester(now);
    const today = selectToday(demo, now);
    expect(today.pendingChanges.length).toBe(3);
    expect(today.urgentAssessments.length).toBeGreaterThan(0);
    expect(today.openTasks.length).toBe(3);
  });

  it("distinguishes missed vs actionable overdue and keeps missed items out of urgentAssessments", () => {
    const now = new Date("2026-12-05T14:00:00-05:00");
    const courseId = "course_synth_1" as CourseId;
    const base = {
      courseId,
      kind: "Lab" as const,
      weight: 5,
      score: null,
      state: "upcoming" as const,
      sourceIds: [],
    };

    // 1. Far past due (September lab in December) with no submission -> missed, never urgent
    const septLab: Assessment = {
      ...base,
      id: "asmt_sept_lab" as AssessmentId,
      title: "Lab 1",
      due: parseDueAt("2026-09-18T23:59:00-04:00"),
    };
    expect(isAssessmentMissed(septLab, now)).toBe(true);
    expect(resolveEffectiveAssessmentState(septLab, now)).toBe("missed");
    expect(classifyUrgency(septLab, now)).toMatchObject({ status: "missed", missed: true });

    // 2. Due yesterday, dropbox closed yesterday -> missed immediately (not overdue)
    const closedYesterday: Assessment = {
      ...base,
      id: "asmt_closed" as AssessmentId,
      title: "Lab 5",
      due: parseDueAt("2026-12-04T23:59:00-05:00"),
      closesAt: parseDueAt("2026-12-04T23:59:00-05:00"),
      submittable: false,
    };
    expect(isAssessmentMissed(closedYesterday, now)).toBe(true);
    expect(classifyUrgency(closedYesterday, now)).toMatchObject({ status: "missed", missed: true });

    // 3. Due 2 days ago, late dropbox still open until Dec 7 -> actionable overdue
    const lateOpen: Assessment = {
      ...base,
      id: "asmt_late_open" as AssessmentId,
      title: "Assignment 4",
      kind: "Assignment",
      due: parseDueAt("2026-12-03T23:59:00-05:00"),
      closesAt: parseDueAt("2026-12-07T23:59:00-05:00"),
      submittable: true,
    };
    expect(isAssessmentMissed(lateOpen, now)).toBe(false);
    expect(classifyUrgency(lateOpen, now)).toMatchObject({
      urgency: "overdue",
      status: "overdue",
      missed: false,
    });

    // 4. Due 2 days ago with no explicit closesAt (within default 14d late window) -> overdue
    const recentNoClose: Assessment = {
      ...base,
      id: "asmt_recent" as AssessmentId,
      title: "Assignment 5",
      kind: "Assignment",
      due: parseDueAt("2026-12-03T23:59:00-05:00"),
    };
    expect(isAssessmentMissed(recentNoClose, now)).toBe(false);
    expect(classifyUrgency(recentNoClose, now)).toMatchObject({
      urgency: "overdue",
      status: "overdue",
      missed: false,
    });

    // 5. selectToday keeps missed items out of urgentAssessments and puts them in missedAssessments
    const demo = createDemoSemester(now);
    const snapshot = selectToday(
      {
        ...demo,
        assessments: [septLab, closedYesterday, lateOpen, recentNoClose],
      },
      now,
    );
    expect(snapshot.urgentAssessments.map((u) => u.assessment.id).sort()).toEqual([
      "asmt_late_open",
      "asmt_recent",
    ]);
    expect(snapshot.missedAssessments.map((m) => m.assessment.id).sort()).toEqual([
      "asmt_closed",
      "asmt_sept_lab",
    ]);
  });

  it("leaves past work the LMS cannot see out of every to-do list instead of calling it missed", () => {
    const now = new Date("2026-12-05T14:00:00-05:00");
    const work = (id: string, extra: Partial<Assessment>): Assessment => ({
      id: id as AssessmentId,
      courseId: "course_synth_1" as CourseId,
      title: id,
      kind: "Assignment",
      weight: 5,
      score: null,
      state: "upcoming",
      submissionTracked: false,
      sourceIds: [],
      ...extra,
    });
    const september = parseDueAt("2026-09-18T23:59:00-04:00");
    const thisMorning = parseDueAt("2026-12-05T09:00:00-05:00");
    const tomorrow = parseDueAt("2026-12-06T23:59:00-05:00");
    const paperExam = work("paper_exam", { due: september, submittable: false });
    const labToday = work("lab_today", { due: thisMorning });
    const closedUndated = work("closed_undated", { closesAt: september, submittable: false });
    const undated = work("undated", {});
    const stillDue = work("still_due", { due: tomorrow });
    // The instructor marked this one missing by hand, so it is a fact.
    const flagged = work("flagged", { due: september, state: "missing" });

    for (const a of [paperExam, labToday, closedUndated]) {
      expect(isAssessmentMissed(a, now)).toBe(false);
      expect(classifyUrgency(a, now)).toMatchObject({ status: "past", missed: false });
    }
    expect(classifyUrgency(undated, now).status).toBe("no_date");
    expect(classifyUrgency(stillDue, now).status).toBe("due_soon");
    expect(classifyUrgency(flagged, now)).toMatchObject({ status: "missed", missed: true });

    const semester = {
      ...createDemoSemester(now),
      assessments: [paperExam, labToday, closedUndated, undated, stillDue, flagged],
    };
    const ids = (list: ReadonlyArray<{ assessment: Assessment }>) =>
      list.map((r) => r.assessment.id);
    const today = selectToday(semester, now);
    expect(ids(today.urgentAssessments)).toEqual(["still_due"]);
    expect(ids(today.upcomingAssessments)).toEqual(["undated"]);
    expect(ids(today.missedAssessments)).toEqual(["flagged"]);
  });
});
