import { describe, expect, it } from "vitest";
import type { CourseId } from "@hayzen/contracts";
import {
  brightspaceLoginEntryUrl,
  computeCgpaSummary,
  configuredProvidersForUniversity,
  extractMcMasterCourseCode,
  getUniversity,
  isBrightspaceHomeUrl,
  isFailingGrade,
  isSisHomeUrl,
  listUniversitySummaries,
  lmsHomeUrl,
  parsePeopleSoftClassSchedule,
  parsePeopleSoftCourseHistory,
  registerUniversity,
  sisEntryUrl,
  universityLetterGrade,
} from "./index.js";

// All page content below is synthetic.
const field = (id: string, value: string) => '<span id="' + id + '">' + value + "</span>";

describe("McMaster University", () => {
  it("offers Avenue to Learn and Mosaic, including exams and degree audit", () => {
    const mac = getUniversity("mcmaster");
    expect(mac.id).toBe("mcmaster");
    expect(() => registerUniversity(mac)).not.toThrow();
    expect(lmsHomeUrl(mac)).toBe("https://avenue.cllmcmaster.ca/d2l/home");
    expect(isBrightspaceHomeUrl("https://avenue.cllmcmaster.ca/d2l/home", "mcmaster")).toBe(true);
    expect(isBrightspaceHomeUrl("https://avenue.mcmaster.ca/d2l/home", "mcmaster")).toBe(false);
    expect(sisEntryUrl(mac)).toBe(
      "https://csprd.mcmaster.ca/psc/prcsprd/EMPLOYEE/SA/c/SA_LEARNER_SERVICES.SSS_STUDENT_CENTER.GBL",
    );
    expect(isSisHomeUrl(sisEntryUrl(mac)!, "mcmaster")).toBe(true);
    expect(isSisHomeUrl("https://csprd.mcmaster.ca/psp/prcsprd/?cmd=login", "mcmaster")).toBe(
      false,
    );
    expect(configuredProvidersForUniversity("mcmaster")).toEqual([
      "brightspace",
      "banner_sis",
      "uachieve_audit",
    ]);
    expect(mac.sis).toMatchObject({
      origin: "https://csprd.mcmaster.ca",
      componentBase: "/psc/prcsprd/EMPLOYEE/SA/c/",
      examSchedule: "MCM_CUSTOM_MENU.MCM_DTB_PTT.GBL",
    });
    expect(mac.audit).toEqual({
      driver: "peoplesoft_cs",
      origin: "https://csprd.mcmaster.ca",
      componentBase: "/psc/prcsprd/EMPLOYEE/SA/c/",
      academicRequirements: "SA_LEARNER_SERVICES.SAA_SS_DPR_ADB.GBL",
    });
    expect(listUniversitySummaries().find((u) => u.id === "mcmaster")).toMatchObject({
      drivers: ["brightspace_d2l", "peoplesoft_cs", "peoplesoft_cs"],
      gpaMaximum: 12,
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

  it("starts Avenue to Learn sign-in on McMaster's own login page", () => {
    expect(brightspaceLoginEntryUrl("https://avenue.cllmcmaster.ca/d2l/login", "mcmaster")).toBe(
      "https://avenue.mcmaster.ca/login.php",
    );
    expect(brightspaceLoginEntryUrl("https://avenue.cllmcmaster.ca/d2l/home", "mcmaster")).toBe(
      null,
    );
    expect(brightspaceLoginEntryUrl("https://example.com/d2l/login", "mcmaster")).toBe(null);
    expect(brightspaceLoginEntryUrl("https://uottawa.brightspace.com/d2l/login", "uottawa")).toBe(
      null,
    );

    const mac = getUniversity("mcmaster");
    for (const url of [
      "http://avenue.mcmaster.ca/login.php",
      "https://example.com/login.php",
      "https://mcmaster.ca.example.com/login.php",
      "https://avenue.mcmaster.ca/logout.php",
    ]) {
      expect(() =>
        registerUniversity({
          ...mac,
          id: "mcmaster-test",
          lms: {
            driver: "brightspace_d2l",
            origin: "https://avenue.cllmcmaster.ca",
            ssoEntryUrl: url,
          },
        }),
      ).toThrow();
    }
  });

  it("uses McMaster's undergraduate 12-point scale and the calendar's worked example", () => {
    const mac = getUniversity("mcmaster");
    const bands: Array<[string, number, number]> = [
      ["A+", 90, 12],
      ["A", 85, 11],
      ["A-", 80, 10],
      ["B+", 77, 9],
      ["B", 73, 8],
      ["B-", 70, 7],
      ["C+", 67, 6],
      ["C", 63, 5],
      ["C-", 60, 4],
      ["D+", 57, 3],
      ["D", 53, 2],
      ["D-", 50, 1],
    ];
    bands.forEach(([letter, min, points], i) => {
      expect(universityLetterGrade(min, "mcmaster")).toBe(letter);
      expect(mac.gradePoints[letter]).toBe(points);
      const below = i + 1 < bands.length ? bands[i + 1]![0] : "F";
      expect(universityLetterGrade(min - 0.1, "mcmaster")).toBe(below);
    });
    expect(universityLetterGrade(49, "mcmaster", true)).toBe("F");
    expect(mac.gradePoints.F).toBe(0);
    expect(isFailingGrade("F", mac)).toBe(true);
    expect(isFailingGrade("D-", mac)).toBe(false);

    const rows: Array<[string, string, string]> = [
      ["COMPSCI 1AA3", "A-", "6"],
      ["MATH 1A03", "C+", "3"],
      ["CHEM 1A03", "B", "6"],
      ["PHYSICS 1E03", "B+", "3"],
      ["COMPSCI 2ME3", "F", "6"],
      ["COMPSCI 4TB6", "COM", "6"],
      ["KINESIOL 1AA3", "T", "3"],
      ["ARTS&SC 1D03", "P", "3"],
      ["ENGLISH 1A03", "CR", "3"],
      ["HISTORY 1AA3A", "MT", "3"],
      ["HISTORY 1AA3B", "NC", "3"],
    ];
    const html = rows
      .map(
        ([code, grade, units], i) =>
          '<div id="row' +
          i +
          '">' +
          [
            field("CRSE_NAME$" + i, code),
            field("CRSE_LINK$" + i, "Example course"),
            field("CRSE_TERM$" + i, "2026 Fall Term"),
            field("CRSE_GRADE$" + i, grade),
            field("CRSE_UNITS$" + i, units),
            field("CRSE_STATUS$" + i, "Taken"),
          ].join("") +
          "</div>",
      )
      .join("");
    const transcript = parsePeopleSoftCourseHistory(html, {
      gradePoints: mac.gradePoints,
      failingGrades: mac.failingGrades ?? ["F"],
      zeroPointGrades: mac.zeroPointGrades ?? [],
      creditGrades: mac.creditGrades ?? [],
    });
    expect(transcript.map((c) => c.courseCode)).toEqual(rows.map((r) => r[0]));
    expect(transcript.map((c) => c.earnedCredits)).toEqual([6, 3, 6, 3, 0, 6, 3, 3, 3, 0, 0]);
    expect(transcript.map((c) => c.gpaHours)).toEqual([6, 3, 6, 3, 6, 0, 0, 0, 0, 0, 0]);
    expect(computeCgpaSummary(transcript, "mcmaster")).toMatchObject({
      gpaScale: 12,
      cumulativeGpa: 6.38,
      totalGpaHours: 24,
      totalQualityPoints: 153,
    });
  });

  it("reads McMaster course codes without changing other schools' numeric codes", () => {
    expect(extractMcMasterCourseCode("COMPSCI 2ME3 - Introduction to Software - Fall 2026")).toBe(
      "COMPSCI 2ME3",
    );
    expect(extractMcMasterCourseCode("CompSci 2XB3")).toBe("COMPSCI 2XB3");
    expect(extractMcMasterCourseCode("COMPSCI3S03_F26")).toBe("COMPSCI 3S03");
    expect(extractMcMasterCourseCode("Fall 2026 - KINESIOL 1AA3A")).toBe("KINESIOL 1AA3A");
    expect(extractMcMasterCourseCode("ARTS&SC 1D03")).toBe("ARTS&SC 1D03");
    expect(extractMcMasterCourseCode("Fall 2026 Student resources")).toBe(null);
    expect(extractMcMasterCourseCode("COMPSCI 4###")).toBe(null);

    const meeting = (i: number, header: string) =>
      '<table><tr><td class="PAGROUPDIVIDER">' +
      header +
      "</td></tr></table>" +
      field("STATUS$" + i, "Enrolled") +
      field("DERIVED_CLS_DTL_CLASS_NBR$" + i, String(1000 + i)) +
      field("MTG_SECTION$" + i, "C01") +
      field("MTG_COMP$" + i, "Lecture") +
      field("MTG_SCHED$" + i, "MoWe 10:00AM - 11:20AM") +
      field("MTG_LOC$" + i, "EXM 101") +
      field("MTG_DATES$" + i, "09/09/2026 - 12/09/2026");
    const html =
      field(
        "DERIVED_REGFRM1_SSR_STDNTKEY_DESCR$11",
        "2026 Spring/Summer Term | Undergraduate | McMaster University",
      ) +
      meeting(0, "COMPSCI 2ME3 - Example Software Course") +
      meeting(1, "MATH 1A03 - Example Calculus Course") +
      meeting(2, "ITALIAN 1A03 - Example Language Course") +
      meeting(3, "ABC 1001 - Numeric Example");
    const parsed = parsePeopleSoftClassSchedule(html, (code) => code as CourseId);
    expect(parsed.courses.map((c) => [c.courseCode, c.title])).toEqual([
      ["COMPSCI 2ME3", "Example Software Course"],
      ["MATH 1A03", "Example Calculus Course"],
      ["ITALIAN 1A03", "Example Language Course"],
      ["ABC 1001", "Numeric Example"],
    ]);
    expect(parsed.courses[0]!.meetings).toHaveLength(2);
  });
});
