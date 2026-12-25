import { describe, expect, it } from "vitest";
import type { ClassMeeting, CourseId, ExamEvent, ExamId, MeetingId } from "@hayzen/contracts";
import { cleanAssessmentTitle, cleanCourseTitle, tidyTitle } from "./clean.js";
import {
  classifyDateWindow,
  classifyTermRelativeToDate,
  detectCourseCode,
  extractCompanionShellInfo,
  extractCourseCode,
  extractFiveDigitCourseCode,
  extractLevelLetterCourseCode,
  extractRegisteredCourseCodes,
  extractWaterlooCourseCode,
  extractWesternCourseCode,
  isLikelyAcademicCourse,
  parseAcademicTerm,
  pickCurrentSemesterOrgUnit,
  selectCurrentTermCourseGroups,
  selectCurrentTermCourses,
  type EnrollmentCandidate,
} from "./courses.js";

const DEC_5_2026 = new Date("2026-12-05T14:00:00-05:00");

function makeEnrollment(
  overrides: Partial<EnrollmentCandidate> & { orgId: string },
): EnrollmentCandidate {
  return {
    code: "CS 101",
    name: "Intro to Computer Science",
    term: "Fall 2026",
    canAccess: true,
    isActive: true,
    orgUnitTypeId: 3,
    ...overrides,
  };
}

describe("course code & academic term extraction", () => {
  it("extracts course codes across university formats while rejecting term/club false positives", () => {
    expect(extractCourseCode("Merged COMP 3005 A:B Database Systems (LEC) Fall 2026 [34469]")).toBe(
      "COMP 3005",
    );
    expect(extractCourseCode("CS 101 - Introduction to Computing (Fall 2026)")).toBe("CS 101");
    expect(extractCourseCode("PHYS 201A Classical Mechanics")).toBe("PHYS 201A");
    expect(extractCourseCode("202630-MATH-1004-B")).toBe("MATH 1004");
    expect(extractCourseCode("COMP3005A_202630")).toBe("COMP 3005");
    expect(extractCourseCode("EECS2030 Fall 2026")).toBe("EECS 2030");
    expect(extractCourseCode("PHIL 2001 Symbolic Logic")).toBe("PHIL 2001");

    expect(extractCourseCode("Academic Integrity Training 2026")).toBeNull();
    expect(extractCourseCode("Engineering Student Society Club")).toBeNull();
    expect(extractCourseCode("WHMIS 2026 Safety Module")).toBeNull();
    expect(extractCourseCode("Fall 2026 Orientation")).toBeNull();
    expect(extractCourseCode("CLUB_ROBOTICS_2026")).toBeNull();
  });

  it("keeps numbered COMM courses while leaving COMM community shells out", () => {
    const isCourse = (rawCode: string, name: string) =>
      isLikelyAcademicCourse(makeEnrollment({ orgId: "1", code: rawCode, rawCode, name }));
    for (const code of ["COMM 1001", "COMM-1001", "COMM_1001A_202630", "COMM 101"]) {
      expect(isCourse(code, "Foundations in Communication"), code).toBe(true);
    }
    for (const code of ["COMM_HUB", "COMM 2026", "COMM-2026-HUB", "COMM_202630", "COMM"]) {
      expect(isCourse(code, "Student Community"), code).toBe(false);
    }
  });

  it("reads U of T codes from every campus, not the section that follows them", () => {
    expect(
      [
        "CSC148H1 S LEC0101",
        "CSC207H1Y LEC5101",
        "ECO101H5 F LEC0201",
        "CSC148H5 Y All Sections",
        "ENV100Y5 Y LEC9999",
        "CSC108H1S 20241 (All Sections)",
        "CSCB09H3 S 20261",
      ].map(extractCourseCode),
    ).toEqual(["CSC148H1", "CSC207H1", "ECO101H5", "CSC148H5", "ENV100Y5", "CSC108H1", "CSCB09H3"]);
  });

  it("still drops a section letter after a four-digit course number at every other school", () => {
    expect(
      [
        "COMP 3005C",
        "COMP-3005E Database Systems",
        "SYSC_2310G_202630",
        "ITI 1120T",
        "COMP3005U",
        "COMP3005C_202630",
        "COMP 3005 - Using IEEE 2026C Standard",
      ].map(extractCourseCode),
    ).toEqual([
      "COMP 3005",
      "COMP 3005",
      "SYSC 2310",
      "ITI 1120",
      "COMP 3005",
      "COMP 3005",
      "COMP 3005",
    ]);
  });

  it("keeps the level letter in Ontario Tech codes", () => {
    expect(
      [
        "CSCI 1060U-001 Programming Workshop I",
        "202609 - Crosslisted - CSCI-2000U/MATH-2000U - 41235.202609.XLIST",
        "CSCI1060U",
        "PHY 1010U Physics I",
        "CSCI 5010G Machine Learning",
        "EDUC 1000C Continuing Studies",
        "CSCI-1060",
      ].map(extractLevelLetterCourseCode),
    ).toEqual([
      "CSCI 1060U",
      "CSCI 2000U",
      "CSCI 1060U",
      "PHY 1010U",
      "CSCI 5010G",
      "EDUC 1000C",
      null,
    ]);
    expect(parseAcademicTerm("Spring/Summer 2026")?.label).toBe("Summer 2026");
  });

  it("extracts Sheridan 5-digit course codes, keeps COMM courses, and ignores PeopleSoft 5-digit term codes", () => {
    expect(
      [
        "INFO16611 - Information Systems",
        "SYST19866_1261_34567",
        "PROG 10004D Programming Fundamentals",
        "CULT10001G Popular Culture",
        "COMM 19999 Essential Communication Skills",
        "INFO16611L1 - Lab",
        "INFO16611T2 - Tutorial",
        "PROG10004DL1 - Lab",
        "SYST19866A1 - Section A1",
        "PROG10004DA1 - Section A1",
        "CULT10001GB - Section B",
        "PROG 20261 Mobile Web Application Development",
        "PROG20261_1269_12345",
        "PROG 20261L1",
        "CADD 20229 Technical Drawing",
        "info16611",
      ].map(extractFiveDigitCourseCode),
    ).toEqual([
      "INFO 16611",
      "SYST 19866",
      "PROG 10004D",
      "CULT 10001G",
      "COMM 19999",
      "INFO 16611",
      "INFO 16611",
      "PROG 10004D",
      "SYST 19866",
      "PROG 10004D",
      "CULT 10001G",
      "PROG 20261",
      "PROG 20261",
      "PROG 20261",
      "CADD 20229",
      "INFO 16611",
    ]);

    expect(extractCompanionShellInfo("INFO16611L1 - Lab")).toEqual({ kind: "Lab", section: "L1" });
    expect(extractCompanionShellInfo("PROG10004DL1")).toEqual({ kind: "Lab", section: "L1" });
    expect(extractCompanionShellInfo("PROG10004D L1")).toEqual({ kind: "Lab", section: "L1" });
    expect(extractCompanionShellInfo("CULT 10001G - LAB 1")).toEqual({
      kind: "Lab",
      section: "LAB1",
    });

    for (const nonCourse of [
      "Orientation II 20269",
      "Part III 20269",
      "BIO 20269",
      "STUDENT INFO 20269",
      "INFO 20269",
      "LAB 20269",
      "Student Info 2026",
    ]) {
      expect(detectCourseCode([nonCourse], true)).toBeNull();
    }

    expect(cleanCourseTitle("INFO16611 - Information Systems Fall 2026", "INFO 16611")).toBe(
      "Information Systems",
    );
    expect(cleanCourseTitle("INFO16611 - Information Systems Fall 2026")).toBe(
      "Information Systems",
    );
    expect(cleanCourseTitle("PROG 10004D - Programming Fundamentals")).toBe(
      "Programming Fundamentals",
    );
    expect(cleanAssessmentTitle("SYST19866 - Lab 2_Place to Upload Solution")).toBe("Lab 2");

    for (const rawCode of [
      "COMM 19999",
      "COMM 19999D",
      "COMM 19999G",
      "COMM 19999L1",
      "COMM 19999DL1",
      "COMM 19999A1",
      "COMM 19999A1B",
      "COMM 19999_1261",
      "COMM.19999",
    ]) {
      expect(
        isLikelyAcademicCourse(
          makeEnrollment({
            orgId: "7001",
            code: "COMM 19999",
            rawCode,
            name: "Essential Communication Skills",
            rawName: `${rawCode} Essential Communication Skills Fall 2026`,
          }),
          true,
        ),
      ).toBe(true);
    }
    expect(
      isLikelyAcademicCourse(
        makeEnrollment({
          orgId: "7002",
          code: "COMM_HUB",
          rawCode: "COMM_HUB",
          name: "Student Community Hub",
          rawName: "Student Community Hub",
        }),
        true,
      ),
    ).toBe(false);
  });

  it("reads five digits as a course code only at a school that sets fiveDigitCourseCodes", () => {
    for (const name of [
      "OSAP 20269 Portal",
      "BIO_20269",
      "INFO 20269 Announcements",
      "COMM 19999",
    ]) {
      const shell = makeEnrollment({ orgId: "1", code: name, name, rawName: name, rawCode: name });
      expect(detectCourseCode([name])).toBeNull();
      expect(isLikelyAcademicCourse(shell)).toBe(false);
      expect(selectCurrentTermCourses([shell])).toEqual([]);
    }
    expect(detectCourseCode(["COMP 3005 Databases 34567"], true)).toBe("COMP 3005");
  });

  it("extracts and cleans Guelph asterisk course codes while keeping non-course shells out", () => {
    expect(
      [
        "BIOL*1080*0101 (F26) Biological Concepts of Health",
        "CIS*2500*DE01 (W26) Intermediate Programming",
        "HK*2810*0101 Human Physiology I",
        "HK*2010*0101 Applied Human Kinetics",
        "SOC*1100*0101 (F26) Sociology",
        "COOP*1100*DE01 Introduction to Co-operative Education",
        "CVAOA*1000*0101 Clinical Studies",
        "F26_CHEM*1040*0101",
      ].map(extractCourseCode),
    ).toEqual([
      "BIOL*1080",
      "CIS*2500",
      "HK*2810",
      "HK*2010",
      "SOC*1100",
      "COOP*1100",
      "CVAOA*1000",
      "CHEM*1040",
    ]);

    for (const nonCourse of [
      "FALL*2026 Orientation",
      "CLUB*2026 Robotics",
      "WHMIS*2026 Safety Training",
      "SOC*2026 Student Society",
      "COOP*2026",
      "FY*2026 Welcome",
      "SOC_2026 Student Society",
      "COOP_INFO_2026",
      "FY2026 Welcome",
    ]) {
      expect(extractCourseCode(nonCourse), nonCourse).toBeNull();
    }
    for (const rawCode of ["CLUB*2026", "TEST*2026", "DEMO*2026", "SOC*2026"]) {
      expect(
        isLikelyAcademicCourse(
          makeEnrollment({
            orgId: "9001",
            code: rawCode,
            rawCode,
            name: "Sociology Society 2026",
            rawName: "Sociology Society 2026",
            startDate: "2026-09-01T00:00:00Z",
            endDate: "2026-12-20T00:00:00Z",
            semesterId: "sem_f26",
          }),
        ),
        rawCode,
      ).toBe(false);
    }

    expect(extractCompanionShellInfo("BIOL*1080*L01 - Biological Concepts of Health")).toEqual({
      kind: "Lab",
      section: "L01",
    });
    expect(extractCompanionShellInfo("BIOL*1080*0101 Biological Concepts of Health")).toBeNull();
    expect(extractCompanionShellInfo("CIS*2500*DE01 Intermediate Programming")).toBeNull();

    expect(
      cleanCourseTitle("BIOL*1080*0101 (F26) Biological Concepts of Health", "BIOL*1080"),
    ).toBe("Biological Concepts of Health");
    expect(cleanCourseTitle("CIS*2500*DE01 (W26) Intermediate Programming", "CIS*2500")).toBe(
      "Intermediate Programming",
    );
    expect(
      cleanCourseTitle("(F26) BIOL*1080*0101 Biological Concepts of Health", "BIOL*1080"),
    ).toBe("Biological Concepts of Health");
    expect(cleanCourseTitle("HK*2810*0101 Human Physiology I - F26", "HK*2810")).toBe(
      "Human Physiology I",
    );
    expect(cleanCourseTitle("BIOL*1080 - Biological Concepts of Health (F2026)")).toBe(
      "Biological Concepts of Health",
    );
    expect(cleanCourseTitle("In 2026 Modern History")).toBe("In 2026 Modern History");
    expect(cleanAssessmentTitle("BIOL*1080 - Lab 1_Place to Upload Solution")).toBe("Lab 1");
    expect(cleanAssessmentTitle("BIOL*1080*0101 (F26) - Lab 2")).toBe("Lab 2");
    expect(cleanAssessmentTitle("HK*2810*0101: Assignment 2")).toBe("Assignment 2");
  });

  it("extracts Western course codes including SOC and 2000-level courses while filtering years", () => {
    expect(
      [
        "SOC 1025B Introduction to Sociology",
        "COMPSCI 1026A Computer Science Fundamentals I",
        "ECON 2050 Principles of Economics",
        "HIST 2010 Modern History",
        "info_2000a",
        "FALL 2026 Orientation",
        "SOC 2026 Student Society",
      ].map(extractWesternCourseCode),
    ).toEqual(["SOC 1025B", "COMPSCI 1026A", "ECON 2050", "HIST 2010", "INFO 2000A", null, null]);
    expect(
      isLikelyAcademicCourse(
        makeEnrollment({
          orgId: "8001",
          code: "SOC 1025B",
          catalogCode: "SOC 1025B",
          rawCode: "SOC_1025B_001_FW26",
          name: "Introduction to Sociology",
          rawName: "SOC 1025B Introduction to Sociology",
        }),
      ),
    ).toBe(true);
  });

  it("reads Waterloo's course codes from LEARN org codes that end in a term number", () => {
    expect(
      [
        "PD1_081_online_1271",
        "SOC101_lect_001_1269",
        "ARABIC101R_lect_001_1275",
        "ECE6601PD_lect_001_1269",
        "LAB2_2026",
      ].map(extractWaterlooCourseCode),
    ).toEqual(["PD 1", "SOC 101", "ARABIC 101R", "ECE 6601PD", null]);
    // These names hold no title, so they stay as LEARN writes them.
    for (const name of ["CS 135 (001) - Fall 2026", "CS 135 Online - Fall 2026"]) {
      expect(cleanCourseTitle(name, "CS 135")).toBe(name);
    }
  });

  it("reads a U of T Fall-Winter session as running into the next year", () => {
    expect(parseAcademicTerm("2026 Fall-Winter")).toEqual({
      season: "full_year",
      year: 2026,
      endYear: 2027,
      label: "2026-2027",
    });
    expect(parseAcademicTerm("2026 Winter")?.label).toBe("Winter 2026");
  });

  it("parses English, French, shorthand, Banner, and full-year term labels", () => {
    expect(parseAcademicTerm("COMP 2401 Fall 2026")).toMatchObject({
      season: "fall",
      year: 2026,
      label: "Fall 2026",
    });
    expect(parseAcademicTerm("MAT 1320 Automne 2026")).toMatchObject({
      season: "fall",
      year: 2026,
      label: "Fall 2026",
    });
    expect(parseAcademicTerm("MATH 1004_W26")).toMatchObject({
      season: "winter",
      year: 2026,
      label: "Winter 2026",
    });
    expect(parseAcademicTerm("202630-ECOR-1041")).toMatchObject({
      season: "fall",
      year: 2026,
      termCode: "202630",
    });
    // uOttawa: PeopleSoft term code ending the name, or season letter + full year.
    expect(parseAcademicTerm("BIO1130  A00  Biology II  [ LEC ]  20269")).toMatchObject({
      season: "fall",
      year: 2026,
      label: "Fall 2026",
    });
    expect(parseAcademicTerm("BIO1130 A00 Biology II [ LEC ] 20271")).toMatchObject({
      season: "winter",
      year: 2027,
    });
    expect(parseAcademicTerm("BIO1130 A00 Biology II 20265")).toMatchObject({
      season: "summer",
      year: 2026,
    });
    expect(parseAcademicTerm("MAT1341 - Linear Algebra - W2027")).toMatchObject({
      season: "winter",
      year: 2027,
      label: "Winter 2027",
    });
    // Full-year courses written with season letters stay full-year.
    for (const name of [
      "CSI4900 - Honours Project - F2026/W2027",
      "CSI4900 - Honours Project - F2026-W2027",
      "CSI4900 F2026-27",
    ]) {
      expect(parseAcademicTerm(name)).toMatchObject({
        season: "full_year",
        year: 2026,
        endYear: 2027,
      });
    }
    // A season-letter code in the middle of a name is not a term.
    expect(parseAcademicTerm("FA2020 Drawing Studio")).toBeNull();
    // A five-digit number that is not the last token is not a term.
    expect(parseAcademicTerm("BIO 1130 section 20269 notes")).toBeNull();
    expect(parseAcademicTerm("HIST 2000 Fall/Winter 2026-2027")).toMatchObject({
      season: "full_year",
      year: 2026,
      endYear: 2027,
    });
  });

  it("classifies terms and Access date windows accurately on 2026-12-05", () => {
    expect(classifyTermRelativeToDate(parseAcademicTerm("Fall 2026")!, DEC_5_2026)).toBe("current");
    expect(classifyTermRelativeToDate(parseAcademicTerm("Winter 2026")!, DEC_5_2026)).toBe("past");
    expect(classifyTermRelativeToDate(parseAcademicTerm("Summer 2026")!, DEC_5_2026)).toBe("past");
    expect(classifyTermRelativeToDate(parseAcademicTerm("Fall 2025")!, DEC_5_2026)).toBe("past");
    expect(classifyTermRelativeToDate(parseAcademicTerm("Winter 2027")!, DEC_5_2026)).toBe(
      "future",
    );
    expect(classifyTermRelativeToDate(parseAcademicTerm("2026-2027")!, DEC_5_2026)).toBe("current");

    // Current Fall window
    expect(classifyDateWindow("2026-09-01T04:00:00Z", "2026-12-22T04:59:00Z", DEC_5_2026)).toBe(
      "current",
    );
    // Recently ended classes still inside final-exam grace window
    expect(classifyDateWindow("2026-09-01T04:00:00Z", "2026-12-02T04:59:00Z", DEC_5_2026)).toBe(
      "current",
    );
    // Old Fall 2025 course left with EndDate = null
    expect(classifyDateWindow("2025-09-01T04:00:00Z", undefined, DEC_5_2026)).toBe("past");
    // Evergreen multi-year orientation shell
    expect(classifyDateWindow("2024-09-01T00:00:00Z", "2030-12-31T00:00:00Z", DEC_5_2026)).toBe(
      "evergreen",
    );
    // Pre-enrolled Winter 2027 course (>14 days ahead)
    expect(classifyDateWindow("2027-01-06T05:00:00Z", "2027-04-30T04:00:00Z", DEC_5_2026)).toBe(
      "future",
    );
  });
});

describe("current-term course selection", () => {
  it("filters out old terms, future pre-enrollments, non-course shells, and deduplicates retakes", () => {
    const enrollments: EnrollmentCandidate[] = [
      // Current Fall 2026 courses
      makeEnrollment({
        orgId: "4001",
        code: "CS 201",
        name: "Data Structures",
        rawName: "CS 201 A Data Structures Fall 2026",
        term: "Fall 2026",
        startDate: "2026-09-01T04:00:00Z",
        endDate: "2026-12-22T04:59:00Z",
      }),
      makeEnrollment({
        orgId: "4002",
        code: "MATH 210",
        name: "Linear Algebra",
        rawName: "MATH 210 B Linear Algebra Fall 2026",
        term: "Fall 2026",
        startDate: "2026-09-01T04:00:00Z",
        endDate: "2026-12-22T04:59:00Z",
      }),
      // Retake: current attempt in Fall 2026
      makeEnrollment({
        orgId: "4003",
        code: "PHYS 105",
        name: "Mechanics",
        rawName: "PHYS 105 A Mechanics Fall 2026",
        term: "Fall 2026",
        startDate: "2026-09-01T04:00:00Z",
        endDate: "2026-12-22T04:59:00Z",
      }),
      // Retake: OLD attempt from Fall 2025 with EndDate left null
      makeEnrollment({
        orgId: "2003",
        code: "PHYS 105",
        name: "Mechanics",
        rawName: "PHYS 105 B Mechanics Fall 2025",
        term: "Fall 2025",
        startDate: "2025-09-01T04:00:00Z",
      }),
      // Past Winter 2026 & Summer 2026 courses
      makeEnrollment({
        orgId: "3101",
        code: "CS 102",
        name: "Discrete Math",
        rawName: "CS 102 Winter 2026",
        term: "Winter 2026",
        startDate: "2026-01-05T05:00:00Z",
        endDate: "2026-04-30T04:00:00Z",
      }),
      makeEnrollment({
        orgId: "3501",
        code: "STAT 200",
        name: "Probability",
        rawName: "STAT 200 Summer 2026",
        term: "Summer 2026",
        startDate: "2026-05-04T04:00:00Z",
        endDate: "2026-08-20T04:00:00Z",
      }),
      // Pre-enrolled future Winter 2027 course
      makeEnrollment({
        orgId: "5001",
        code: "CS 301",
        name: "Algorithms",
        rawName: "CS 301 Winter 2027",
        term: "Winter 2027",
        startDate: "2027-01-06T05:00:00Z",
        endDate: "2027-04-30T04:00:00Z",
      }),
      // Non-course shells: club, orientation, evergreen training, inactive, non-type-3, no gradebook
      makeEnrollment({
        orgId: "9001",
        code: "CLUB_ENG",
        rawCode: "CLUB_ENG",
        name: "Engineering Student Society Club",
        rawName: "Engineering Student Society Club",
        term: "Current Semester",
      }),
      makeEnrollment({
        orgId: "9002",
        code: "ORIENT_2026",
        rawCode: "ORIENT_2026",
        name: "Undergraduate Orientation 2026",
        rawName: "Undergraduate Orientation 2026",
        term: "Current Semester",
        startDate: "2024-09-01T00:00:00Z",
        endDate: "2030-12-31T00:00:00Z",
      }),
      makeEnrollment({
        orgId: "9003",
        code: "WHMIS_TRN",
        rawCode: "TRN_WHMIS",
        name: "WHMIS Lab Safety Training",
        rawName: "WHMIS Lab Safety Training",
        term: "Current Semester",
        startDate: "2026-09-01T04:00:00Z",
        endDate: "2026-12-22T04:59:00Z",
      }),
      makeEnrollment({
        orgId: "9004",
        code: "HIST 100",
        rawName: "HIST 100 World History Fall 2026",
        isActive: false,
        startDate: "2026-09-01T04:00:00Z",
        endDate: "2026-12-22T04:59:00Z",
      }),
      makeEnrollment({
        orgId: "9005",
        code: "ECON 101",
        rawName: "ECON 101 Microeconomics Fall 2026",
        orgUnitTypeId: 2,
        startDate: "2026-09-01T04:00:00Z",
        endDate: "2026-12-22T04:59:00Z",
      }),
      makeEnrollment({
        orgId: "9006",
        code: "ART 110",
        rawName: "ART 110 Studio Noticeboard Fall 2026",
        hasGradebook: false,
        startDate: "2026-09-01T04:00:00Z",
        endDate: "2026-12-22T04:59:00Z",
      }),
    ];

    const selected = selectCurrentTermCourses(enrollments, { now: DEC_5_2026 });
    expect(selected.map((c) => c.orgId).sort()).toEqual(["4001", "4002", "4003"]);
    expect(selected.filter((c) => c.code === "PHYS 105")).toHaveLength(1);
    expect(isLikelyAcademicCourse(enrollments.find((e) => e.orgId === "9001")!)).toBe(false);
    expect(isLikelyAcademicCourse(enrollments.find((e) => e.orgId === "9003")!)).toBe(false);
  });

  it("cross-checks against authoritative Banner SIS timetable and excludes dropped courses", () => {
    const meetings: ClassMeeting[] = [
      {
        id: "m1" as MeetingId,
        courseId: "c1" as CourseId,
        courseCode: "CS 201",
        kind: "Lecture",
        day: "Mon",
        startTime: "10:00",
        endTime: "11:20",
        startDate: "2026-09-08",
        endDate: "2026-12-08",
      },
    ];
    const exams: ExamEvent[] = [
      {
        id: "ex1" as ExamId,
        courseCode: "MATH 210",
        title: "Linear Algebra Final",
        examType: "Final",
        date: "2026-12-16",
        startTime: "14:00",
        endTime: "17:00",
        delivery: "in_person",
        alternate: false,
        sourceIds: [],
      },
    ];

    const registered = extractRegisteredCourseCodes({ meetings, exams, now: DEC_5_2026 });
    expect([
      ...extractRegisteredCourseCodes({ meetings, exams, now: new Date("2027-01-01T17:00Z") }),
    ]).toEqual([]);
    expect([...registered].sort()).toEqual(["CS201", "MATH210"]);

    const enrollments: EnrollmentCandidate[] = [
      makeEnrollment({
        orgId: "4001",
        code: "CS 201",
        rawName: "CS 201 Fall 2026",
        startDate: "2026-09-01T04:00:00Z",
        endDate: "2026-12-22T04:59:00Z",
      }),
      makeEnrollment({
        orgId: "4002",
        code: "MATH 210",
        rawName: "MATH 210 Fall 2026",
        startDate: "2026-09-01T04:00:00Z",
        endDate: "2026-12-22T04:59:00Z",
      }),
      // Dropped course that still lingers in Brightspace
      makeEnrollment({
        orgId: "4099",
        code: "BIOL 101",
        rawName: "BIOL 101 Fall 2026",
        startDate: "2026-09-01T04:00:00Z",
        endDate: "2026-12-22T04:59:00Z",
      }),
      // Old retake of CS 201 from Fall 2025
      makeEnrollment({
        orgId: "2001",
        code: "CS 201",
        rawName: "CS 201 Fall 2025",
        term: "Fall 2025",
        startDate: "2025-09-01T04:00:00Z",
        endDate: "2025-12-20T04:59:00Z",
      }),
    ];

    const selected = selectCurrentTermCourses(enrollments, {
      now: DEC_5_2026,
      registeredCourseCodes: registered,
    });
    expect(selected.map((c) => c.orgId).sort()).toEqual(["4001", "4002"]);
  });

  it("ignores stale Banner meetings from a past term and falls back cleanly to Brightspace", () => {
    const staleMeetings: ClassMeeting[] = [
      {
        id: "m_old" as MeetingId,
        courseId: "c_old" as CourseId,
        courseCode: "OLD 100",
        kind: "Lecture",
        day: "Mon",
        startTime: "10:00",
        endTime: "11:20",
        startDate: "2026-01-06",
        endDate: "2026-04-10",
      },
    ];
    const registered = extractRegisteredCourseCodes({ meetings: staleMeetings, now: DEC_5_2026 });
    expect(registered.size).toBe(0);
  });

  it("picks the current parent Semester org unit (orgUnitTypeId=5) and filters by semesterId", () => {
    const semesters = [
      {
        orgId: "501",
        name: "Fall 2025",
        startDate: "2025-09-01T00:00:00Z",
        endDate: "2025-12-23T00:00:00Z",
        isActive: true,
      },
      {
        orgId: "502",
        name: "Fall 2026",
        startDate: "2026-09-01T00:00:00Z",
        endDate: "2026-12-23T00:00:00Z",
        isActive: true,
      },
      {
        orgId: "503",
        name: "Winter 2027",
        startDate: "2027-01-06T00:00:00Z",
        endDate: "2027-04-30T00:00:00Z",
        isActive: true,
      },
    ];
    const active = pickCurrentSemesterOrgUnit(semesters, DEC_5_2026);
    expect(active?.orgId).toBe("502");

    const enrollments = [
      makeEnrollment({
        orgId: "10",
        code: "CHEM 101",
        name: "Chemistry",
        term: "Current Semester",
        semesterId: "502",
      }),
      makeEnrollment({
        orgId: "11",
        code: "CHEM 101",
        name: "Chemistry",
        term: "Current Semester",
        semesterId: "501",
      }),
      makeEnrollment({
        orgId: "12",
        code: "CHEM 201",
        name: "Organic Chem",
        term: "Current Semester",
        semesterId: "503",
      }),
    ];

    const selected = selectCurrentTermCourses(enrollments, { now: DEC_5_2026, semesters });
    expect(selected.map((e) => e.orgId)).toEqual(["10"]);
  });

  it("extracts glued lab shells like SYSC2310L4E (34477.202630) and groups them under parent SYSC 2310", () => {
    expect(extractCourseCode("SYSC2310L4E Intro to Digital Systems")).toBe("SYSC 2310");
    expect(extractCourseCode("COMP3005L01 Database Management Systems")).toBe("COMP 3005");
    expect(extractCourseCode("ECOR1031T2 Programming and Data Management")).toBe("ECOR 1031");
    expect(extractCompanionShellInfo("SYSC2310L4E Intro to Digital Systems")).toEqual({
      kind: "Lab",
      section: "L4E",
    });
    expect(cleanCourseTitle("SYSC2310L4E Intro to Digital Systems", "SYSC 2310")).toBe(
      "Intro to Digital Systems",
    );

    const enrollments: EnrollmentCandidate[] = [
      makeEnrollment({
        orgId: "9001",
        code: "SYSC 2310",
        name: "Intro to Digital Systems",
        rawName: "SYSC2310L4E Intro to Digital Systems",
        rawCode: "34477.202630",
        term: "Fall 2026",
        startDate: "2026-09-01T04:00:00Z",
        endDate: "2026-12-22T04:59:00Z",
      }),
      makeEnrollment({
        orgId: "9002",
        code: "SYSC 2310",
        name: "Intro to Digital Systems",
        rawName: "SYSC2310A Intro to Digital Systems (LEC) Fall 2026",
        rawCode: "34476.202630",
        term: "Fall 2026",
        startDate: "2026-09-01T04:00:00Z",
        endDate: "2026-12-22T04:59:00Z",
      }),
    ];

    const groups = selectCurrentTermCourseGroups(enrollments, { now: DEC_5_2026 });
    expect(groups).toHaveLength(1);
    expect(groups[0]!.primary.orgId).toBe("9002");
    expect(groups[0]!.companions.map((c) => c.orgId)).toEqual(["9001"]);
  });
});

describe("term ownership across New Year", () => {
  const fall = makeEnrollment({ orgId: "1", semesterId: "f" });
  const winter = makeEnrollment({
    orgId: "2",
    code: "CS 201",
    term: "Winter 2027",
    semesterId: "w",
  });
  const annual = makeEnrollment({ orgId: "3", code: "CS 301", term: "2026-2027", semesterId: "a" });
  for (const day of [
    "2026-12-15",
    "2026-12-22",
    "2026-12-31",
    "2027-01-01",
    "2027-01-05",
    "2027-01-19",
  ]) {
    it(day, () => {
      const now = new Date(day + "T17:00:00Z");
      const owner = day.startsWith("2026") ? fall : winter;
      for (const semesters of [
        [],
        [
          { orgId: "f", name: fall.term },
          { orgId: "w", name: winter.term },
        ],
      ]) {
        for (const registeredCourseCodes of [[], [fall.code], [winter.code], [annual.code]]) {
          for (const shell of [fall, { ...fall, endDate: "2026-12-31" }]) {
            const selected = selectCurrentTermCourses([shell, winter, annual], {
              now,
              semesters,
              registeredCourseCodes,
            });
            expect(selected.map((c) => c.orgId).sort()).toEqual([owner.orgId, "3"]);
          }
        }
      }
    });
  }
  it("uses buffered winter when no fall offering exists", () => {
    expect(selectCurrentTermCourses([winter], { now: new Date("2026-12-31T17:00Z") })).toEqual([
      winter,
    ]);
  });
});

it.each(["Été 2026", "Session d'été 2026", "2026 Été"])("recognizes %s", (term) => {
  expect(parseAcademicTerm(term)?.label).toBe("Summer 2026");
});
it("removes French summer tags from course and activity titles", () => {
  expect(cleanCourseTitle("BIO 1130 Biologie cellulaire (Été 2026)")).toBe("Biologie cellulaire");
  expect(tidyTitle("Devoir 1 Été 2026")).toBe("Devoir 1");
});

it("uses the buffered offering even when the empty in-session parent semester is listed", () => {
  const winter = makeEnrollment({
    orgId: "2",
    code: "CS 201",
    term: "Winter 2027",
    semesterId: "w",
  });
  expect(
    selectCurrentTermCourses([winter], {
      now: new Date("2026-12-31T17:00Z"),
      semesters: [
        { orgId: "f", name: "Fall 2026" },
        { orgId: "w", name: "Winter 2027" },
      ],
      registeredCourseCodes: [winter.code],
    }),
  ).toEqual([winter]);
});

it("keeps this term's courses that the timetable does not list, such as online ones", () => {
  const listed = makeEnrollment({ orgId: "1" });
  const online = makeEnrollment({ orgId: "2", code: "FR 151" });
  const winter = makeEnrollment({ orgId: "3", code: "CS 201", term: "Winter 2027" });
  const selected = selectCurrentTermCourses([listed, online, winter], {
    now: DEC_5_2026,
    registeredCourseCodes: [listed.code],
    timetableOmitsOnlineCourses: true,
  });
  expect(selected).toEqual([listed, online]);
});

it("does not attach an ended Fall companion to a Winter retake", () => {
  const winter = makeEnrollment({ orgId: "2", code: "CS 201", term: "Winter 2027" });
  const fallLab = makeEnrollment({
    orgId: "3",
    code: "CS 201",
    rawName: "CS201L4E Fall 2026",
    term: "Fall 2026",
  });
  expect(
    selectCurrentTermCourseGroups([winter, fallLab], { now: new Date("2027-01-05T17:00Z") }),
  ).toEqual([{ primary: winter, companions: [] }]);
});

it("keeps a Spring course while its term is running, through June", () => {
  const spring = makeEnrollment({ orgId: "4", code: "CS 201", term: "Spring 2027" });
  const summer = makeEnrollment({ orgId: "5", code: "CS 305", term: "Summer 2027" });
  for (const day of ["2027-02-10", "2027-05-06", "2027-05-28", "2027-06-20"]) {
    const now = new Date(day + "T17:00Z");
    expect(classifyTermRelativeToDate(parseAcademicTerm("Spring 2027")!, now)).toBe("current");
    expect(selectCurrentTermCourses([spring, summer], { now })).toContainEqual(spring);
  }
});
