import { describe, expect, it } from "vitest";
import { AppSettingsSchema, type CourseId } from "@hayzen/contracts";
import { computeCgpaSummary } from "./cgpa.js";
import {
  auditNoticePage,
  buildPeopleSoftPostback,
  findFluidTargetPath,
  findPeopleSoftAction,
  findConcordiaAuditGenerateAction,
  hasCollapsedPeopleSoftAuditSections,
  hasConcordiaAuditCareerSelector,
  isPeopleSoftNotAuthorized,
  isPeopleSoftSessionExpired,
  isUpcomingPeopleSoftTerm,
  matchesPeopleSoftComponentBase,
  parsePeopleSoftAcademicRequirements,
  parseConcordiaAcademicProgram,
  parsePeopleSoftAcademicProgram,
  parseConcordiaAuditCareer,
  parsePeopleSoftClassSchedule,
  parsePeopleSoftCourseHistory,
  parsePeopleSoftDate,
  parsePeopleSoftExamSchedule,
  parsePeopleSoftForm,
  parsePeopleSoftHoldsPage,
  parsePeopleSoftPostedGrades,
  parsePeopleSoftStudentCenterHolds,
  parsePeopleSoftTerm,
  parsePeopleSoftTermGrades,
  parsePeopleSoftTermOptions,
  parseSheridanProgramGrades,
  parseTmuAdvisementReport,
  parseSheridanCourseHistory,
  sheridanRegistrations,
  rankPeopleSoftTerms,
} from "./peoplesoft.js";
import {
  auditEntryUrl,
  getUniversity,
  isSisHomeUrl,
  registerUniversity,
  sisEntryUrl,
} from "./universities.js";
import { isPlatformSignInCompleteUrl, isSsoBouncePath, isSsoLogoutUrl } from "./sso.js";

// Synthetic fixtures shaped like uoCampus (PeopleSoft 9.2) server HTML: single-quoted attributes,
// field ids `FIELD$row`, layout tables, `<br />\r` inside cells. No real student data.

const ORIGIN = "https://www.uocampus.uottawa.ca";
const BASE = "/psc/csprpr9www/EMPLOYEE/SA/c/";
const span = (id: string, text: string) =>
  `<DIV    id='win0div${id}'><span  class='PSEDITBOX_DISPONLY' id='${id}' >${text}</span>\n</DIV>`;
const statusIcon = (id: string, alt: string) =>
  `<DIV    id='win0div${id}'><div  style="min-width:20px; " >\n<!-- Begin HTML Area Name Undisclosed -->\n<img src="/cs/x.gif" alt="${alt}">\n<!-- End HTML Area -->\n</div>\n</DIV>`;

const form = (
  component: string,
  inner: string,
  state = "3",
) => `<html><head><title>Page</title></head><body>
<form id='${component}' name='win0' method='post' action="${ORIGIN}${BASE}SA_LEARNER_SERVICES.${component}.GBL"  autocomplete='off' class='PSForm'>
<input type='hidden' name='ICType' id='ICType' value='Panel' />
<input type='hidden' name='ICStateNum' id='ICStateNum' value='${state}' />
<input type='hidden' name='ICAction' id='ICAction' value='None' />
<input type='hidden' name='ICSID' id='ICSID' value='c2lk&amp;=' />
<input type='hidden' name='__proto__' value='x' />
<table role='presentation'><tr><td>${inner}</td></tr></table>
</form></body></html>`;

it.each(["12345", "12345AB"])("reads Sheridan Fluid sections for TEST %s", (number) => {
  const html = `${span("TERM_VAL_TBL_DESCR", "Winter 2027")}<div id="win6divSSR_SBJCT_LVL1_row$1">
    ${span("DERIVED_SSR_FL_SSR_SCRTAB_DTLS$1", `TEST  ${number}   EXAMPLE CLASS`)}
    ${span("DERIVED_SSR_FL_SSR_DRV_STAT$392$$1", "Enrolled")}
    ${span("DERIVED_SSR_FL_SSR_SBJ_CAT_NBR$355$$0", "Laboratory - Section X01")}
    ${span("DERIVED_SSR_FL_SSR_DAYS1$0", "Days: Friday")}
    ${span("DERIVED_SSR_FL_SSR_DAYSTIMES1$0", "Times: 13:00 to 14:00")}
    ${span("DERIVED_SSR_FL_SSR_ST_END_DT1$0", "04/01/2027 - 23/04/2027")}
  </div>`;
  const { courses, term } = parsePeopleSoftClassSchedule(html, (code) => code as CourseId);
  expect(term?.label).toBe("Winter 2027");
  expect(courses).toMatchObject([
    {
      courseCode: `TEST ${number}`,
      title: "EXAMPLE CLASS",
      meetings: [
        {
          section: "X01",
          kind: "Lab",
          day: "Fri",
          startTime: "13:00",
          endTime: "14:00",
          startDate: "2027-01-04",
          endDate: "2027-04-23",
        },
      ],
    },
  ]);
  expect(courses[0]?.meetings[0]).not.toHaveProperty("crn");
});

it("reads multi-slot Fluid schedules with kind-CRN labels and day-first dates", () => {
  const html = `${span("TERM_VAL_TBL_DESCR", "Winter 2027")}<div id="win0divSSR_SBJCT_LVL1_row$0">
    ${span("DERIVED_SSR_FL_SSR_SCRTAB_DTLS$0", "TEST 101 Intro to Testing")}
    ${span("DERIVED_SSR_FL_SSR_DRV_STAT$392$$0", "Enrolled")}
    ${span("DERIVED_SSR_FL_SSR_SBJ_CAT_NBR$355$$0", "Lecture - 4001")}
    ${span("DERIVED_SSR_FL_SSR_DAYS1$0", "Days: Tuesday")}
    ${span("DERIVED_SSR_FL_SSR_DAYSTIMES1$0", "Times: 10:45 to 12:30")}
    ${span("DERIVED_SSR_FL_SSR_DRV_ROOM1$0", "North Bldg - N101")}
    ${span("DERIVED_SSR_FL_SSR_ST_END_DT1$0", "11/01/2027 - 23/04/2027")}
    ${span("DERIVED_SSR_FL_SSR_DAYS2$0", "Days: Thursday")}
    ${span("DERIVED_SSR_FL_SSR_DAYSTIMES2$0", "Times: 08:00 to 09:45")}
    ${span("DERIVED_SSR_FL_SSR_DRV_ROOM2$0", "South Bldg - S202")}
    ${span("DERIVED_SSR_FL_SSR_ST_END_DT2$0", "11/01/2027 - 23/04/2027")}
  </div><div id="win0divSSR_SBJCT_LVL1_row$1">
    ${span("DERIVED_SSR_FL_SSR_SCRTAB_DTLS$1", "TEST 202 Systems Lab")}
    ${span("DERIVED_SSR_FL_SSR_DRV_STAT$392$$1", "Enrolled")}
    ${span("DERIVED_SSR_FL_SSR_SBJ_CAT_NBR$355$$1", "Computer Lab - 4002")}
    ${span("DERIVED_SSR_FL_SSR_DAYS1$1", "Days: Friday")}
    ${span("DERIVED_SSR_FL_SSR_DAYSTIMES1$1", "Times: 13:00 to 14:45")}
    ${span("DERIVED_SSR_FL_SSR_DRV_ROOM1$1", "West Bldg - W303")}
    ${span("DERIVED_SSR_FL_SSR_ST_END_DT1$1", "04/01/2027 - 12/04/2027")}
  </div>`;
  const { courses, term } = parsePeopleSoftClassSchedule(html, (code) => code as CourseId);
  expect(term?.label).toBe("Winter 2027");
  expect(courses).toMatchObject([
    {
      courseCode: "TEST 101",
      title: "Intro to Testing",
      meetings: [
        {
          id: "mtg_4001_Tue_1045_0",
          crn: "4001",
          kind: "Lecture",
          day: "Tue",
          startTime: "10:45",
          endTime: "12:30",
          location: "North Bldg - N101",
          startDate: "2027-01-11",
          endDate: "2027-04-23",
        },
        {
          id: "mtg_4001_Thu_0800_0_2",
          crn: "4001",
          kind: "Lecture",
          day: "Thu",
          startTime: "08:00",
          endTime: "09:45",
          location: "South Bldg - S202",
          startDate: "2027-01-11",
          endDate: "2027-04-23",
        },
      ],
    },
    {
      courseCode: "TEST 202",
      title: "Systems Lab",
      meetings: [
        {
          id: "mtg_4002_Fri_1300_1",
          crn: "4002",
          kind: "Lab",
          day: "Fri",
          startTime: "13:00",
          endTime: "14:45",
          location: "West Bldg - W303",
          startDate: "2027-01-04",
          endDate: "2027-04-12",
        },
      ],
    },
  ]);
  expect(courses[0]?.meetings[0]).not.toHaveProperty("section");
});

it("reads Fluid lectures and labs and skips unannounced meeting times", () => {
  const component = (row: number, label: string, days: string, times: string) => `<tr>
    <td><a id="DERIVED_SSR_FL_SSR_SBJ_CAT_NBR$355$$${row}">${label}</a></td>
    <td>${span(`DERIVED_SSR_FL_SSR_ST_END_DT1$${row}`, "2027/01/04 - 2027/04/09")}</td>
    <td>${span(`DERIVED_SSR_FL_SSR_DAYS1$${row}`, days)}${span(`DERIVED_SSR_FL_SSR_DAYSTIMES1$${row}`, times)}</td>
    <td>${span(`DERIVED_SSR_FL_SSR_DRV_ROOM1$${row}`, "Example Hall Rm 12")}</td></tr>`;
  const html = `<div id="win0divSSR_SBJCT_LVL1_row$1">
    <h2><a id="DERIVED_SSR_FL_SSR_SCRTAB_DTLS$1">EXAMPLE 2000B   INTRO TO EXAMPLES</a></h2>
    ${span("DERIVED_SSR_FL_SSR_DRV_STAT$392$$1", "Enrolled")}
    <table><tbody>
    ${component(1, "Section 003 LEC 10001", "Days: Monday, Wednesday", "Times: 10:30AM to 11:30AM")}
    ${component(2, "Section 005 LAB 10002", "Days: Tuesday", "Times: 2:30PM to 4:30PM")}
    ${component(3, "Section 007 TUT 10003", "Schedule: To be Announced", "")}
    </tbody></table></div>`;
  const { courses } = parsePeopleSoftClassSchedule(html, (code) => code as CourseId);
  expect(courses).toMatchObject([
    {
      courseCode: "EXAMPLE 2000B",
      title: "INTRO TO EXAMPLES",
      status: "Enrolled",
      meetings: [
        {
          kind: "Lecture",
          day: "Mon",
          startTime: "10:30",
          endTime: "11:30",
          section: "003",
          crn: "10001",
          location: "Example Hall Rm 12",
          startDate: "2027-01-04",
          endDate: "2027-04-09",
        },
        { kind: "Lecture", day: "Wed" },
        { kind: "Lab", day: "Tue", startTime: "14:30", endTime: "16:30", crn: "10002" },
      ],
    },
  ]);
});

it("reads Western posted grade rows and skips grades that have not been posted", () => {
  const row = (index: number, grade: string, repeatCode = "&nbsp;") =>
    `<tr>${Object.entries({
      SUBJECT: "EXAMPLE",
      CATALOG_NBR: "2000A",
      CLASS_SECTION: "001",
      DESCR: "EXAMPLE COURSE",
      UNT_TAKEN: "0.50",
      CRSE_GRADE_OFF: grade,
      REPEAT_CODE: repeatCode,
    })
      .map(([field, value]) => `<td>${span(`WSA_ENROLMNT_${field}$${index}`, value)}</td>`)
      .join("")}</tr>`;
  const table = `<table>${row(0, "087")}${row(1, "&nbsp;")}</table>`;
  const terms = `<select id="DERIVED_AA3_DERIVED_STERM">
    <option value="example-old">2025 Fall/Winter</option>
    <option selected="selected" value="example-current">2026 Fall/Winter</option>
    </select>`;
  const rules = {
    gradePoints: { F: 40 },
    failingGrades: ["F"],
    zeroPointGrades: [],
    percentGrades: { passMark: 50, averageFloor: 40 },
  };
  expect(parsePeopleSoftPostedGrades(table, rules)).toBeNull();
  expect(parsePeopleSoftPostedGrades(terms + table, rules)).toEqual([
    {
      termCode: "20269",
      termLabel: "2026 Fall/Winter",
      courseCode: "EXAMPLE 2000A",
      title: "EXAMPLE COURSE",
      section: "001",
      finalGrade: "87",
      attemptedCredits: 0.5,
      earnedCredits: 0.5,
      gpaHours: 0.5,
      qualityPoints: 43.5,
    },
  ]);
  const special = parsePeopleSoftPostedGrades(
    `${terms}<table>${row(0, "SPC")}${row(1, "INC")}${row(2, "WDN")}${row(3, "RNC")}${row(4, "091", "RNC")}</table>`,
    rules,
  )!;
  expect(
    special.map((c) => [c.finalGrade, c.repeatCode, c.attemptedCredits, c.earnedCredits]),
  ).toEqual([
    ["SPC", undefined, 0.5, 0],
    ["INC", undefined, 0.5, 0],
    ["WDN", undefined, 0, 0],
    ["RNC", undefined, 0.5, 0],
    ["91", "RNC", 0.5, 0],
  ]);
  expect(computeCgpaSummary(special, "western")).toMatchObject({
    cumulativeGpa: null,
    totalGpaHours: 0,
    totalEarnedCredits: 0,
  });
});

it("tells a term that is still ahead from one that has started", () => {
  const upcoming = (label: string, today: string) =>
    isUpcomingPeopleSoftTerm(parsePeopleSoftTerm(label)!, new Date(`${today}T12:00:00`));
  expect(upcoming("Winter 2027", "2026-12-31")).toBe(true);
  expect(upcoming("Winter 2027", "2027-01-01")).toBe(false);
  expect(upcoming("Fall 2026", "2026-12-31")).toBe(false);
  expect(upcoming("Spring 2026", "2026-12-31")).toBe(false);
});

it("reads a term from View My Grades and scores it by Waterloo's rules", () => {
  const uni = getUniversity("waterloo");
  const rules = {
    ...uni,
    failingGrades: uni.failingGrades ?? [],
    zeroPointGrades: uni.zeroPointGrades ?? [],
  };
  const row = (code: string, grade: string, n: number, units = "0.50") => `<tr>
    <td><DIV id='win0divCLS_LINK$${n}'>${
      n === 0
        ? `<span class='PSHYPERLINK'><a id='CLS_LINK$0' href='#'>${code}</a></span>`
        : `<span class='PSHYPERLINKDISABLED' id='CLS_LINK$span$${n}'>${code}</span>`
    }</DIV></td>
    <td>${span(`CLASS_TBL_VW_DESCR$${n}`, n === 0 ? "Example Course" : "&nbsp;")}</td>
    <td>${span(`STDNT_ENRL_SSV1_UNT_TAKEN$${n}`, units)}</td>
    <td>${span(`STDNT_ENRL_SSV1_CRSE_GRADE_OFF$${n}`, grade)}</td></tr>`;
  const rows = [
    ["CS 135", "85"],
    ["SYN 101", "28"],
    ["SYN 102W", "B+"],
    ["SYN 103W", "F"],
    ["SYN 104", "AEG"],
    ["SYN 105", "WD"],
    ["SYN 106", "&nbsp;"],
    ["PD 11", "CR"],
    ["WKRPT 200", "80"],
    ["SYN 101", "60"],
  ].map(([code, grade], n) => row(code!, grade!, n));
  const table = `<table>${rows.join("")}${row("SYN 107", "CR", 10, "&nbsp;")}</table>`;
  const heading = span(
    "DERIVED_REGFRM1_SSR_STDNTKEY_DESCR$5$",
    "Spring 2026 | Undergraduate | University of Waterloo",
  );
  expect(parsePeopleSoftTermGrades(table, rules)).toBeNull();
  const { term, grades } = parsePeopleSoftTermGrades(heading + table, rules)!;
  expect(term.code).toBe("20265");
  expect(grades[0]).toEqual({
    termCode: "20265",
    termLabel: "Spring/Summer 2026",
    courseCode: "CS 135",
    title: "Example Course",
    finalGrade: "85",
    attemptedCredits: 0.5,
    earnedCredits: 0.5,
    gpaHours: 0.5,
    qualityPoints: 42.5,
  });
  expect(
    grades.map((g) => [g.courseCode, g.finalGrade, g.earnedCredits, g.gpaHours, g.qualityPoints]),
  ).toEqual([
    ["CS 135", "85", 0.5, 0.5, 42.5],
    ["SYN 101", "28", 0, 0.5, 16],
    ["SYN 102W", "B+", 0.5, 0.5, 39],
    ["SYN 103W", "F", 0, 0.5, 19],
    ["SYN 104", "AEG", 0.5, 0, 0],
    ["SYN 105", "WD", 0, 0, 0],
    ["PD 11", "CR", 0, 0, 0],
    ["WKRPT 200", "80", 0, 0, 0],
    ["SYN 101", "60", 0.5, 0.5, 30],
    ["SYN 107", "CR", 0, 0, 0],
  ]);
  // Two topics with one code: the store keeps rows apart by term, code and section.
  expect(grades.filter((g) => g.courseCode === "SYN 101").map((g) => g.section)).toEqual([
    undefined,
    "2",
  ]);
  expect(computeCgpaSummary(grades, "waterloo")).toMatchObject({
    cumulativeGpa: 58.6,
    totalEarnedCredits: 2,
  });
  // A work-term report has a percentage, but no average even when it is the only grade.
  const report = grades.filter((g) => g.courseCode === "WKRPT 200");
  expect(computeCgpaSummary(report, "waterloo").cumulativeGpa).toBeNull();
  // Non-finite units never leak Infinity into credits or quality points.
  const inf = parsePeopleSoftTermGrades(
    heading + `<table>${row("SYN 108", "85", 0, "Infinity")}</table>`,
    rules,
  )!;
  expect(inf.grades[0]).toMatchObject({ attemptedCredits: 0, earnedCredits: 0, qualityPoints: 0 });
});

it("distinguishes Western's empty Holds grid from active and incomplete lists", () => {
  const page = (hold: string, department: string, count = "1 row") => `<div id="PT_MAIN">
    <h1><span id="PANEL_TITLElbl">Holds</span></h1>
    <div id="win0divSCC_HOLD_VW_FL1rowcnt$0">${count}</div>
    <div id="win0divSCC_HOLD_VW_FL1$grid$0">
      <table><tr><td><a id="HOLD1$0">${hold}</a></td>
      <td>${span("SCC_HOLD_VW_FL_DESCR3$56$$0", department)}</td></tr></table>
    </div></div>`;
  expect(parsePeopleSoftHoldsPage(page("Select Hold", "&nbsp;"))).toEqual([]);
  expect(parsePeopleSoftHoldsPage(page("Select Hold", "&nbsp;", "2 rows"))).toBeNull();
  expect(parsePeopleSoftHoldsPage(page("Select Hold", "Example Department"))).toBeNull();
  expect(parsePeopleSoftHoldsPage(page("Example Hold", "Example Department"))).toMatchObject([
    { holdType: "Example Hold", originator: "Example Department", blocksRegistration: false },
  ]);
  expect(parsePeopleSoftHoldsPage("<title>Holds</title>")).toBeNull();
});

const termGrid = (labelField: string, labels: string[]) =>
  form(
    "SSR_SSENRL_LIST",
    labels
      .map(
        (
          l,
          i,
        ) => `<tr><td><input class='PSRADIOBUTTON' type='radio' name='SSR_DUMMY_RECV1$sels$0' id='SSR_DUMMY_RECV1$sels$${i}$$0' tabindex='9${i}' value='${i}' title="Select this row"/></td>
<td>${span(`${labelField}$${i}`, l)}</td><td>${span(`CAREER$${i}`, "Undergraduate")}</td></tr>`,
      )
      .join("\n") +
      `<input type='button' name='DERIVED_SSS_SCT_SSR_PB_GO' id='DERIVED_SSS_SCT_SSR_PB_GO' tabindex='241' value='Continue'  class='PSPUSHBUTTON' onclick="submitAction_win0(document.win0,this.id,event);" />`,
  );

const meetingRow = (
  r: number,
  m: {
    nbr?: string;
    sec?: string;
    comp?: string;
    sched: string;
    loc: string;
    instr: string;
    dates: string;
  },
) => `<tr>
<td>${span(`DERIVED_CLS_DTL_CLASS_NBR$${r}`, m.nbr ?? "&nbsp;")}</td>
<td>${span(`MTG_SECTION$${r}`, m.sec ?? "&nbsp;")}</td>
<td>${span(`MTG_COMP$${r}`, m.comp ?? "&nbsp;")}</td>
<td>${span(`MTG_SCHED$${r}`, m.sched)}</td>
<td>${span(`MTG_LOC$${r}`, m.loc)}</td>
<td>${span(`DERIVED_CLS_DTL_SSR_INSTR_LONG$${r}`, m.instr)}</td>
<td>${span(`MTG_DATES$${r}`, m.dates)}</td></tr>`;

const course = (k: number, title: string, status: string, rows: string) => `
<DIV    id='win0divDERIVED_REGFRM1_DESCR20$${k}'><table cellpadding='2' cellspacing='0' cols='1'  class='PSGROUPBOXWBO'  width='583'>
<tr><td class='PAGROUPDIVIDER'  align='left'>${title}</td></tr>
<tr><td><table class='PSLEVEL1GRIDNBO'><tr><td>${span(`STATUS$${k}`, status)}</td><td>${span(`DERIVED_REGFRM1_UNT_TAKEN$${k}`, "3.00")}</td></tr></table>
<table class='PSLEVEL3GRID'>${rows}</table></td></tr></table></DIV>`;

const SCHEDULE = form(
  "SSR_SSENRL_LIST",
  `${span("DERIVED_REGFRM1_SSR_STDNTKEY_DESCR$11$", "2026 Fall Term | Undergraduate | University of Ottawa")}
${course(
  0,
  "ABC 1001 - INTRODUCTION TO EXAMPLES",
  "Enrolled",
  meetingRow(0, {
    nbr: "1111",
    sec: "A00",
    comp: "Lecture",
    sched: "MoWe 10:00AM - 11:20AM",
    loc: "1 Example St (EXM) 101",
    instr: "Pat Example<br />\rSam Sample",
    dates: "09/09/2026 - 12/09/2026",
  }) +
    meetingRow(1, {
      sched: "Fr 1:00PM - 2:20PM",
      loc: "1 Example St (EXM) 101",
      instr: "Pat Example",
      dates: "09/09/2026 - 12/09/2026",
    }) +
    meetingRow(2, {
      nbr: "1112",
      sec: "A01",
      comp: "Discussion",
      sched: "Th 7:00PM - 8:20PM",
      loc: "TBA",
      instr: "Staff",
      dates: "09/09/2026 - 12/09/2026",
    }) +
    meetingRow(3, {
      nbr: "1113",
      sec: "A02",
      comp: "Laboratory",
      sched: "TBA",
      loc: "TBA",
      instr: "Staff",
      dates: "09/09/2026 - 12/09/2026",
    }),
)}
${course(
  1,
  "XYZ 2002 - DROPPED THING",
  "Dropped",
  meetingRow(4, {
    nbr: "2222",
    sec: "B00",
    comp: "Lecture",
    sched: "Tu 8:30AM - 9:50AM",
    loc: "2 Sample Ave (SMP) 5",
    instr: "Lee Example",
    dates: "09/09/2026 - 12/09/2026",
  }),
)}`,
  "4",
);

const examRow = (
  r: number,
  cls: string,
  desc: string,
  type: string,
  date: string,
  time: string,
  room: string,
) => `<tr>
<td>${span(`CLASS_NAME$${r}`, cls)}</td><td>${span(`DERIVED_REGFRM1_DESCR45$${r}`, desc)}</td>
<td>${span(`EXAM_TYPE1$${r}`, type)}</td><td>${span(`UO_SSEXMSCH1_VW_EXAM_DT$${r}`, date)}</td>
<td>${span(`DERIVED_REGFRM1_SSR_MTG_SCHED_LONG$${r}`, time)}</td><td>${span(`DERIVED_REGFRM1_SSR_MTG_LOC_LONG$${r}`, room)}</td></tr>`;

const EXAMS = form(
  "SSR_SSENRL_EXAM_L",
  `${span("DERIVED_REGFRM1_SSR_STDNTKEY_DESCR$11$", "2026 Fall Term | University of Ottawa")}
<table>
${examRow(0, "ABC 1001-A00<br />\r (1111)", "INTRODUCTION TO EXAMPLES (Lecture)", "Mid-term", "10/21/2026", "5:30PM - 6:50PM", "N/A")}
${examRow(1, "ABC 1001-A00<br />\r (1111)", "INTRODUCTION TO EXAMPLES (Lecture)", "Final", "12/14/2026", "9:00AM - 12:00PM", "1 Example St (EXM) 1")}
${examRow(2, "ABC 1001-A00<br />\r (1111)", "INTRODUCTION TO EXAMPLES (Lecture)", "Final", "12/14/2026", "9:00AM - 12:00PM", "1 Example St (EXM) 2")}
${examRow(3, "XYZ 2002-B00<br />\r (2222)", "OTHER EXAMPLE (Lecture)", "Final", "12/19/2026", "2:00PM - 4:00PM", "2 Sample Ave (GYM) A<br />\r2 Sample Ave (GYM) B")}
${examRow(4, "XYZ 2002-B00<br />\r (2222)", "OTHER EXAMPLE (Lecture)", "Final", "not a date", "2:00PM - 4:00PM", "N/A")}
</table>`,
);

const historyRow = (
  r: number,
  code: string,
  title: string,
  term: string,
  grade: string,
  units: string,
  status: string,
  repeat = "&nbsp;",
) => `<tr>
<td>${span(`CRSE_NAME$${r}`, code)}</td>
<td><DIV    id='win0divCRSE_LINK$${r}'><span id='CRSE_LINK$span$${r}' class='PSHYPERLINK'><a name='CRSE_LINK$${r}' id='CRSE_LINK$${r}' href="javascript:submitAction_win0(document.win0,'CRSE_LINK$${r}');" class='PSHYPERLINK' >${title}</a></span></DIV></td>
<td>${span(`CRSE_TERM$${r}`, term)}</td>
<td><DIV    id='win0divDERIVED_SSS_HST_SSR_GRADE_LONG$${r}'><div  style="min-width:39px; " >
<!-- Begin HTML Area Name Undisclosed -->
<div class="ps_box-edit psc_disabled"><div class="ps_box-label"><span class="ps-label">${grade}</span></div></div>
<!-- End HTML Area -->
</div>
</DIV></td>
<td>${span(`CRSE_UNITS$${r}`, units)}</td>
<td>${statusIcon(`CRSE_STATUS$${r}`, status)}</td>
<td>${span(`DERIVED_SSS_HST_DESCR45$${r}`, repeat)}</td></tr>`;

const HISTORY = form(
  "SSS_MY_CRSEHIST",
  `<table>
${historyRow(0, "ABC 1001", "INTRODUCTION TO EXAMPLES", "2027 Winter Term", "", "3.00", "In Progress")}
${historyRow(1, "ABC 1002", "MORE EXAMPLES", "2025 Fall Term", "A+", "3.00", "Taken")}
${historyRow(2, "ABC 1003", "FAILED THEN PASSED", "2025 Fall Term", "F", "3.00", "Taken", "R - Repeat - Prior attempt")}
${historyRow(3, "ABC 1003", "FAILED THEN PASSED", "2026 Winter Term", "C", "3.00", "Taken", "P - Repeat - 2nd attempt")}
${historyRow(4, "ABC 1004", "INCOMPLETE ONE", "2026 Winter Term", "EIN", "3.00", "Taken")}
${historyRow(5, "ABC 1005", "BARELY FAILED", "2026 Spring/Summer Term", "E", "3.00", "Taken")}
${historyRow(6, "ABC 1006", "PASS OR FAIL", "2026 Spring/Summer Term", "S", "", "Taken")}
${historyRow(7, "ABC 1007", "LOWEST PASS", "2026 Spring/Summer Term", "D", "3.00", "Taken")}
</table>`,
);

const studentCenter = (holdsBox: string) =>
  form(
    "SSS_STUDENT_CENTER",
    `<DIV    id='win0divDERIVED_SSS_SCL_LS_PORT_HOLDS_LINKGP'><a class='PSHYPERLINK PTCOLLAPSE_ARROW' name='DERIVED_SSS_SCL_LS_PORT_HOLDS_LINK' id='DERIVED_SSS_SCL_LS_PORT_HOLDS_LINK' href="javascript:submitAction_win0(document.win0,'DERIVED_SSS_SCL_LS_PORT_HOLDS_LINK');"><img src='/cs/p.png' alt='Holds Collapsible section' /></a>&nbsp;Holds&nbsp;</DIV>
<table border='0' id='ACE_DERIVED_SSS_SCL_LS_PORT_HOLDS_LINK'><tr><td class='PSLEVEL1GRIDCOLUMNHDR'>Description</td></tr>${holdsBox}</table>
<DIV    id='win0divDERIVED_SSS_SCL_LS_PORT_TODO_LINK'><a id='DERIVED_SSS_SCL_LS_PORT_TODO_LINK'>To Do List</a></DIV>
${span("DERIVED_SSS_SCL_DESCR2$95$", "No To Do's.")}`,
  );

const section = (box: 1 | 3, n: number, title: string, expanded: boolean) =>
  `<DIV    id='win0divDERIVED_SAA_DPR_GROUPBOX${box}GP$${n}'><a class='PSHYPERLINK ${expanded ? "PTCOLLAPSE_ARROW" : "PTEXPAND_ARROW"}' title='${expanded ? "Collapse" : "Expand"} section ${title}' name='DERIVED_SAA_DPR_GROUPBOX${box}$${n}' id='DERIVED_SAA_DPR_GROUPBOX${box}$${n}' href="javascript:submitAction_win0(document.win0,'DERIVED_SAA_DPR_GROUPBOX${box}$${n}');"><img alt='${title} Collapsible section' /></a>&nbsp;${title}&nbsp;</DIV>`;
const status = (satisfied: boolean, text: string) =>
  `<DIV    id='win0divDERIVED_SAA_DPR_SAA_DESCRLONG_01$1'><div>\n<!-- Begin HTML Area Name Undisclosed -->\n<p><span class=PSLONGEDITBOX><strong>${satisfied ? "Satisfied" : "Not Satisfied"}: &nbsp;&nbsp;</strong>${text}</span></p>\n<!-- End HTML Area -->\n</div></DIV>`;
const units = (req: number, taken: number) =>
  `<span class=PSLONGEDITBOX><ul><LI>Units:  ${req.toFixed(2)} required, ${taken.toFixed(2)} taken, ${(req - taken).toFixed(2)} needed</ul></span>`;
const reqCourse = (r: number, code: string, u: string, alt = "") =>
  `<tr><td><DIV    id='win0divCRSE_NAME$${r}'><span id='CRSE_NAME$span$${r}'  class='PSHYPERLINKDISABLED' >${code}</span></DIV></td>
<td>${span(`CRSE_UNITS$${r}`, u)}</td><td>${alt ? statusIcon(`CRSE_STAT$${r}`, alt) : `<DIV id='win0divCRSE_STAT$${r}'></DIV>`}</td></tr>`;

const REQUIREMENTS = form(
  "SAA_SS_DPR_ADB",
  `<input type='button' name='DERIVED_SAA_DPR_SSS_EXPAND_ALL' id='DERIVED_SAA_DPR_SSS_EXPAND_ALL' value='Expand All' class='PSPUSHBUTTON' onclick="submitAction_win0(document.win0,this.id,event);" />
${span("SAA_ADB_REPORT_SAA_RPT_DTTM_STAMP", "11/21/2026  4:11AM")}
${section(1, 0, "Disclaimers (#90001)", true)}
${section(1, 1, "Major - Examples - Compulsory Courses (#90002)", true)}
${status(false, "Satisfy the following requirements.")}${units(18, 9)}
${section(3, 0, "1000-level (Major - Examples)", true)}
${status(true, "Satisfy the requirement at the 1000 level")}${units(6, 6)}
<table>${reqCourse(1, "ABC 1002", "3.00", "Taken")}${reqCourse(2, "ABC 1003", "3.00", "Taken")}</table>
${section(3, 1, "2000-level (Major - Examples)", true)}
${status(false, "Satisfy the requirement at the 2000 level")}${units(6, 3)}
<table>${reqCourse(3, "ABC 2001", "3.00", "In Progress")}${reqCourse(4, "ABC 2002", "3.00")}</table>
${section(3, 2, "3000-level (Major - Examples)", true)}
${status(false, "Satisfy the requirement at the 3000 level")}${units(6, 0)}
<table>${reqCourse(5, "ABC 3001", "3.00", "Not Taken")}${reqCourse(6, "XYZ 3002", "3,00", "Planned")}${reqCourse(7, "XYZ 3003", "3.00", "Incomplete")}${reqCourse(8, "XYZ 3###", "3.00")}${reqCourse(9, "XYZ 3XX", "3.00")}</table>
${section(1, 2, "Elective Courses (#90003)", true)}
${status(true, "Satisfy the following requirements.")}${units(6, 6)}
${section(3, 3, "Elective Courses", true)}
${status(true, "Satisfy the requirements at any level")}${units(6, 6)}
${section(1, 3, "Advisement Report Summary (#90004)", true)}
${section(3, 4, "Total Units Summary - 120 units", true)}
${status(false, "You must complete the required units in order to complete your degree.")}${units(120, 45)}`,
);

describe("PeopleSoft terms and postbacks", () => {
  it("parses term labels into sortable uOttawa-style codes", () => {
    expect(parsePeopleSoftTerm("2026 Fall Term")).toEqual({
      season: "fall",
      year: 2026,
      code: "20269",
      label: "Fall 2026",
    });
    expect(parsePeopleSoftTerm("2027 Winter Term")?.code).toBe("20271");
    expect(parsePeopleSoftTerm("2026 Spring/Summer Term")).toMatchObject({
      code: "20265",
      label: "Spring/Summer 2026",
    });
    expect(parsePeopleSoftTerm("Session d'automne 2026")?.code).toBe("20269");
    expect(parsePeopleSoftTerm("Hiver 2027")?.code).toBe("20271");
    expect(parsePeopleSoftTerm("Undergraduate")).toBeNull();
    expect(parsePeopleSoftTerm("Spring 2027")?.label).toBe("Spring/Summer 2027");
  });

  it("keeps Spring and Summer apart when the school runs both", () => {
    const term = (raw: string) => parsePeopleSoftTerm(raw, true);
    expect(term("Spring 2027")).toMatchObject({ code: "20274", label: "Spring 2027" });
    expect(term("2027 Summer Term")).toMatchObject({ code: "20275", label: "Summer 2027" });
    expect(term("Spring/Summer 2027")?.label).toBe("Spring/Summer 2027");
    const listed = ["Fall 2027", "Summer 2027", "Spring 2027"].map((raw) => ({ term: term(raw) }));
    const first = (today: string) =>
      rankPeopleSoftTerms(listed, new Date(`${today}T12:00:00`))[0]?.term?.label;
    expect(first("2027-05-20")).toBe("Spring 2027");
    expect(first("2027-07-05")).toBe("Summer 2027");
  });

  it("reads the term grid and ranks the current term first, then upcoming, then past", () => {
    const html = termGrid("TERM_CAR", [
      "2026 Spring/Summer Term",
      "2027 Winter Term",
      "2026 Fall Term",
      "Mystery",
    ]);
    const options = parsePeopleSoftTermOptions(html);
    expect(options.map((o) => [o.radioName, o.value, o.label])).toEqual([
      ["SSR_DUMMY_RECV1$sels$0", "0", "2026 Spring/Summer Term"],
      ["SSR_DUMMY_RECV1$sels$0", "1", "2027 Winter Term"],
      ["SSR_DUMMY_RECV1$sels$0", "2", "2026 Fall Term"],
      ["SSR_DUMMY_RECV1$sels$0", "3", "Mystery"],
    ]);
    const at = (iso: string) => rankPeopleSoftTerms(options, new Date(iso)).map((o) => o.label);
    expect(at("2026-12-12T12:00:00")).toEqual([
      "2026 Fall Term",
      "2027 Winter Term",
      "2026 Spring/Summer Term",
      "Mystery",
    ]);
    // Between terms nothing is current: the next term comes first.
    expect(at("2026-08-31T12:00:00")[0]).toBe("2026 Spring/Summer Term");
    expect(at("2027-06-01T12:00:00")[0]).toBe("2027 Winter Term");
    // Exam grids label their terms with TERM_VAL.
    expect(parsePeopleSoftTermOptions(termGrid("TERM_VAL", ["2026 Fall Term"]))[0]?.label).toBe(
      "2026 Fall Term",
    );
  });

  it("keeps Concordia's second term grid from reusing the first grid's row labels", () => {
    const grid =
      termGrid("TERM_CAR", ["Fall 2026", "Winter 2027"]) + span("TERM_DESCR$1", "Winter 2027");
    const other = termGrid("TERM_CAR1", ["Previous terms", ""]).replaceAll(
      "SSR_DUMMY_RECV1",
      "SSR_DUMMY_RECV2",
    );
    const terms = parsePeopleSoftTermOptions(grid + other);
    const ranked = rankPeopleSoftTerms(terms, new Date("2026-12-15T12:00:00"));
    expect(ranked.map((t) => t.label)).toEqual(["Fall 2026", "Winter 2027", "Previous terms"]);
    expect(ranked[1]).toMatchObject({ radioName: "SSR_DUMMY_RECV1$sels$0", value: "1" });
  });

  it("posts the page's own hidden state back with the chosen action", () => {
    const html = termGrid("TERM_CAR", ["2026 Fall Term"]);
    const parsed = parsePeopleSoftForm(html)!;
    expect(parsed.action).toBe(`${ORIGIN}${BASE}SA_LEARNER_SERVICES.SSR_SSENRL_LIST.GBL`);
    expect(parsed.hiddenFields.ICSID).toBe("c2lk&=");
    expect(Object.hasOwn(parsed.hiddenFields, "__proto__")).toBe(false);
    const action = findPeopleSoftAction(html, "SSR_PB_GO");
    expect(action).toBe("DERIVED_SSS_SCT_SSR_PB_GO");
    const body = new URLSearchParams(
      buildPeopleSoftPostback(parsed, action!, { SSR_DUMMY_RECV1$sels$0: "0" }),
    );
    expect(body.get("ICAction")).toBe("DERIVED_SSS_SCT_SSR_PB_GO");
    expect(body.get("ICStateNum")).toBe("3");
    expect(body.get("SSR_DUMMY_RECV1$sels$0")).toBe("0");
    expect(findPeopleSoftAction(html, "_EXPAND_ALL")).toBeNull();
  });

  it("parses PeopleSoft dates without guessing day-first unless it must", () => {
    expect(parsePeopleSoftDate("09/09/2026")).toBe("2026-09-09");
    expect(parsePeopleSoftDate("12/14/2026")).toBe("2026-12-14");
    expect(parsePeopleSoftDate("25/12/2026")).toBe("2026-12-25");
    expect(parsePeopleSoftDate("2026/12/14")).toBe("2026-12-14");
    expect(parsePeopleSoftDate("02/30/2026")).toBeUndefined();
    // Only a class schedule can tell which order this is.
    expect(parsePeopleSoftDate("10-12-2026")).toBeUndefined();
  });

  it("tells a sign-in page or timeout from a real component", () => {
    expect(isPeopleSoftSessionExpired(SCHEDULE)).toBe(false);
    expect(isPeopleSoftSessionExpired(REQUIREMENTS)).toBe(false);
    expect(
      isPeopleSoftSessionExpired(
        `<form name="login"><input type="text" name="userid" /><input type="password" name="pwd" /></form>`,
      ),
    ).toBe(true);
    expect(isPeopleSoftSessionExpired(`<p>Your session has timed out.</p>`)).toBe(true);
    expect(isPeopleSoftNotAuthorized(`<span>You are not authorized for this page.</span>`)).toBe(
      true,
    );
    expect(isPeopleSoftNotAuthorized(SCHEDULE)).toBe(false);
  });
});

describe("PeopleSoft class schedule", () => {
  it("builds meetings per day, continues blank class rows and skips dropped classes and TBA slots", () => {
    const { term, courses } = parsePeopleSoftClassSchedule(
      SCHEDULE,
      (code) => `course_${code.replace(" ", "")}` as CourseId,
    );
    expect(term?.label).toBe("Fall 2026");
    expect(courses.map((c) => [c.courseCode, c.status])).toEqual([["ABC 1001", "Enrolled"]]);
    const meetings = courses[0]!.meetings;
    expect(
      meetings.map((m) => `${m.id} ${m.kind} ${m.section} ${m.day} ${m.startTime}-${m.endTime}`),
    ).toEqual([
      "mtg_1111_Mon_1000 Lecture A00 Mon 10:00-11:20",
      "mtg_1111_Wed_1000 Lecture A00 Wed 10:00-11:20",
      "mtg_1111_Fri_1300 Lecture A00 Fri 13:00-14:20",
      "mtg_1112_Thu_1900 Tutorial A01 Thu 19:00-20:20",
    ]);
    expect(meetings[0]).toMatchObject({
      courseId: "course_ABC1001",
      crn: "1111",
      instructor: "Pat Example, Sam Sample",
      location: "1 Example St (EXM) 101",
      startDate: "2026-09-09",
      endDate: "2026-12-09",
    });
    expect(meetings[3]!.location).toBeUndefined();
    expect(meetings[3]!.instructor).toBeUndefined();
  });
});

describe("Waterloo class schedule", () => {
  /** The course on a Quest page that has one class per [days, dates] pair. */
  const questCourse = (term: string, ...classes: Array<readonly [days: string, dates: string]>) => {
    const rows = classes.map(([days, dates], r) =>
      meetingRow(r, {
        nbr: `${1111 + r}`,
        sec: "001",
        comp: "LEC",
        sched: `${days} 1:00PM - 2:20PM`,
        loc: "EXM 101",
        instr: "Pat Example",
        dates,
      }),
    );
    const header = span("DERIVED_REGFRM1_SSR_STDNTKEY_DESCR$11$", `${term} | Undergraduate`);
    const page = course(0, "COMMST 10 - Interpersonal Example", "Enrolled", rows.join(""));
    return parsePeopleSoftClassSchedule(
      form("SSR_SSENRL_LIST", header + page),
      (code) => code as CourseId,
    ).courses[0]!;
  };

  it.each([
    ["MW", ["Mon", "Wed"]],
    ["TTh", ["Tue", "Thu"]],
    ["MTWThF", ["Mon", "Tue", "Wed", "Thu", "Fri"]],
    ["SU", ["Sat", "Sun"]],
    ["MX", []],
    ["TBA", []],
  ])("reads the days in %s", (days, expected) => {
    const c = questCourse("Fall 2026", [days, "09/09/2026 - 12/08/2026"]);
    expect(c).toMatchObject({ courseCode: "COMMST 10", title: "Interpersonal Example" });
    expect(c.meetings.map((m) => m.day)).toEqual(expected);
  });

  it.each([
    ["Winter 2027", "01/04/2027 - 04/05/2027", "2027-01-04", "2027-04-05"],
    ["Winter 2027", "04/01/2027 - 05/04/2027", "2027-01-04", "2027-04-05"],
    ["Winter 2027", "2027/01/04 - 2027/04/05", "2027-01-04", "2027-04-05"],
    ["Winter 2027", "04.01.2027 - 05.04.2027", "2027-01-04", "2027-04-05"],
    ["Winter 2027", "01-04-2027 - 04-05-2027", "2027-01-04", "2027-04-05"],
    ["Winter 2027", "05/02/2027 - 05/02/2027", "2027-02-05", "2027-02-05"],
    ["Fall 2026", "09/02/2026 - 12/08/2026", "2026-09-02", "2026-12-08"],
    ["Fall 2026", "09/09/2026 - 08/12/2026", "2026-09-09", "2026-12-08"],
    ["Fall 2026", "09/09/2026 - 12/09/2026", "2026-09-09", "2026-12-09"],
    ["Fall 2026", "08/10/2026 - 08/12/2026", "2026-10-08", "2026-12-08"],
    ["Spring 2024", "06/07/2024 - 30/07/2024", "2024-07-06", "2024-07-30"],
  ])("reads %s classes dated %s", (term, dates, startDate, endDate) => {
    expect(questCourse(term, ["MW", dates]).meetings[0]).toMatchObject({ startDate, endDate });
  });

  it("keeps month-first dates when one class on the page starts in August", () => {
    const usual = ["MW", "09/09/2026 - 12/09/2026"] as const;
    const c = questCourse("Fall 2026", usual, ["F", "08/10/2026 - 08/12/2026"]);
    expect(c.meetings[0]).toMatchObject({ startDate: "2026-09-09", endDate: "2026-12-09" });
  });

  it("reads a Laurier course whose number ends in two letters", () => {
    const page = form("SSR_SSENRL_LIST", course(0, "BUS 495RW - Example", "Enrolled", ""));
    expect(parsePeopleSoftClassSchedule(page, (code) => code as CourseId).courses).toMatchObject([
      { courseCode: "BUS 495RW", title: "Example" },
    ]);
  });

  it("reads a one-day class in the date order of the rest of the page", () => {
    // In Winter this can be February 4 or April 2.
    const oneDay = ["Th", "04/02/2027 - 04/02/2027"] as const;
    const dayFirst = questCourse("Winter 2027", oneDay, ["M", "04/01/2027 - 05/04/2027"], oneDay);
    expect(dayFirst.meetings[0]!.startDate).toBe("2027-02-04");
    const monthFirst = questCourse("Winter 2027", ["M", "01/04/2027 - 04/05/2027"], oneDay);
    expect(monthFirst.meetings[1]!.startDate).toBe("2027-04-02");
  });
});

describe("PeopleSoft exam schedule", () => {
  it("merges split rooms, keeps midterms, and reads section and class number", () => {
    const exams = parsePeopleSoftExamSchedule(EXAMS, {
      sourceId: "src_x" as never,
      courseIdLookup: (c) => (c === "ABC 1001" ? ("course_abc" as CourseId) : undefined),
    });
    expect(
      exams.map(
        (e) =>
          `${e.courseCode}-${e.section} ${e.examType} ${e.date} ${e.startTime} ${e.delivery} ${e.location ?? "-"}`,
      ),
    ).toEqual([
      "ABC 1001-A00 Midterm 2026-10-21 17:30 tba -",
      "ABC 1001-A00 Final 2026-12-14 09:00 in_person 1 Example St (EXM) 1, 1 Example St (EXM) 2",
      "XYZ 2002-B00 Final 2026-12-19 14:00 in_person 2 Sample Ave (GYM) A, 2 Sample Ave (GYM) B",
    ]);
    expect(exams[1]).toMatchObject({
      id: "exam_20269_ABC1001A00_2026-12-14_0900",
      courseId: "course_abc",
      crn: "1111",
      termCode: "20269",
      title: "INTRODUCTION TO EXAMPLES",
      sourceIds: ["src_x"],
    });
    expect(exams[2]!.courseId).toBeUndefined();
  });
});

describe("PeopleSoft exam schedule edge cases", () => {
  it("does not crash on an over-long section and merges its split rooms", () => {
    const long = "A".repeat(30);
    const html = form(
      "SSR_SSENRL_EXAM_L",
      `<table>${examRow(0, `BLG 10A-${long}<br />\r (1111)`, "X (Lecture)", "Final", "12/14/2026", "9:00AM - 12:00PM", "Room 1")}
${examRow(1, `BLG 10A-${long}<br />\r (1111)`, "X (Lecture)", "Final", "12/14/2026", "9:00AM - 12:00PM", "Room 2")}</table>`,
    );
    const exams = parsePeopleSoftExamSchedule(html);
    expect(exams).toHaveLength(1);
    expect(exams[0]!.section).toHaveLength(24);
    expect(exams[0]!.location).toBe("Room 1, Room 2");
  });
});

describe("PeopleSoft course history", () => {
  const uo = getUniversity("uottawa");
  const rules = {
    gradePoints: uo.gradePoints,
    failingGrades: uo.failingGrades!,
    zeroPointGrades: uo.zeroPointGrades!,
  };

  it("drops prior repeat attempts from GPA and credit, counts EIN at 0, and skips courses in progress", () => {
    const rows = parsePeopleSoftCourseHistory(HISTORY, rules);
    expect(
      rows.map(
        (r) =>
          `${r.courseCode} ${r.termCode} ${r.finalGrade} ${r.gpaHours}/${r.qualityPoints}/${r.earnedCredits}`,
      ),
    ).toEqual([
      "ABC 1002 20259 A+ 3/30/3",
      "ABC 1003 20259 F 0/0/0",
      "ABC 1003 20261 C 3/12/3",
      "ABC 1004 20261 EIN 3/0/0",
      "ABC 1005 20265 E 3/3/0",
      "ABC 1006 20265 S 0/0/0",
      "ABC 1007 20265 D 3/6/3",
    ]);
    expect(rows[0]).toMatchObject({
      termLabel: "Fall 2025",
      title: "MORE EXAMPLES",
      attemptedCredits: 3,
    });
    const cgpa = computeCgpaSummary(rows, "uottawa");
    expect(cgpa.cumulativeGpa).toBe(3.4); // (30 + 12 + 0 + 3 + 6) points / 15 hours
    expect(cgpa.totalEarnedCredits).toBe(9);
  });

  it("ignores TMU's commented-out copy of each grade", () => {
    const tmu = getUniversity("tmu");
    const grade = (text: string) =>
      `<!-- OLD START <div><div><span>${text}</span></div></div> OLD END -->\n<div class="ps_box-edit"><span>${text}</span></div>`;
    const html = form(
      "SSS_MY_CRSEHIST",
      [
        historyRow(0, "ABC 101", "EXAMPLE ONE", "Fall 2026", grade("A+"), "1.00", "Taken"),
        historyRow(1, "ABC 102", "EXAMPLE TWO", "Fall 2026", grade("PSD"), "1.00", "Taken"),
      ].join(""),
    );
    const rows = parsePeopleSoftCourseHistory(html, {
      gradePoints: tmu.gradePoints,
      failingGrades: tmu.failingGrades ?? [],
      zeroPointGrades: tmu.zeroPointGrades ?? [],
      creditGrades: tmu.creditGrades ?? [],
    });
    expect(
      rows.map((r) => `${r.courseCode} ${r.finalGrade} ${r.gpaHours}/${r.earnedCredits}`),
    ).toEqual(["ABC 101 A+ 1/1", "ABC 102 PSD 0/1"]);
    const cgpa = computeCgpaSummary(rows, "tmu");
    expect(cgpa.cumulativeGpa).toBe(4.33);
    expect(cgpa.totalEarnedCredits).toBe(2);
  });

  it("gives S units credit when the grade carries units", () => {
    const html = form(
      "SSS_MY_CRSEHIST",
      historyRow(0, "ABC 1006", "PASS OR FAIL", "2026 Winter Term", "S", "3.00", "Taken"),
    );
    expect(parsePeopleSoftCourseHistory(html, rules)[0]).toMatchObject({
      gpaHours: 0,
      earnedCredits: 3,
    });
  });

  it("gives credit for TMU's pass, transfer and challenge designations but not its failures", () => {
    const tmu = getUniversity("tmu");
    const grades = ["A+", "PSD", "CHG", "CRT", "AEG", "CRD", "CRV", "FLD", "NCR", "INC", "F-S"];
    const html = form(
      "SSS_MY_CRSEHIST",
      grades
        .map((g, i) => historyRow(i, `SYN ${101 + i}`, "EXAMPLE", "Fall 2026", g, "1.00", "Taken"))
        .join(""),
    );
    const rows = parsePeopleSoftCourseHistory(html, {
      gradePoints: tmu.gradePoints,
      failingGrades: tmu.failingGrades ?? [],
      zeroPointGrades: tmu.zeroPointGrades ?? [],
      creditGrades: tmu.creditGrades ?? [],
    });
    expect(rows.filter((r) => r.earnedCredits === 1).map((r) => r.finalGrade)).toEqual(
      grades.slice(0, 7),
    );
    expect(rows.filter((r) => r.gpaHours > 0).map((r) => r.finalGrade)).toEqual(["A+", "F-S"]);
  });
});

describe("PeopleSoft Student Center holds", () => {
  it("returns [] for No Holds, the listed holds otherwise, and null when the box is missing", () => {
    expect(
      parsePeopleSoftStudentCenterHolds(
        studentCenter(`<tr><td>${span("DERIVED_SSS_SCL_DESCR1$94$", "No Holds.")}</td></tr>`),
      ),
    ).toEqual([]);
    const holds = parsePeopleSoftStudentCenterHolds(
      studentCenter(
        `<tr><td><span class='PSEDITBOX_DISPONLY'>Library Fine</span></td></tr><tr><td><span class='PSEDITBOX_DISPONLY'>Tuition Balance</span></td></tr>
<tr><td><a class='PSHYPERLINK'>details</a></td></tr>`,
      ),
    );
    expect(holds?.map((h) => h.holdType)).toEqual(["Library Fine", "Tuition Balance"]);
    expect(holds?.[0]?.id).toBe("ps_hold_0_library_fine");
    expect(parsePeopleSoftStudentCenterHolds(SCHEDULE)).toBeNull();
  });

  it("keeps existing holds (null) when the box cannot be read rather than clearing them", () => {
    // A box with only navigation links has no hold rows to trust.
    expect(
      parsePeopleSoftStudentCenterHolds(
        studentCenter(`<tr><td><a class='PSHYPERLINK'>details</a></td></tr>`),
      ),
    ).toBeNull();
    const link = `<a id='DERIVED_SSS_SCL_LS_PORT_HOLDS_LINK'>Holds</a>`;
    const todo = `<DIV id='win0divDERIVED_SSS_SCL_LS_PORT_TODO_LINK'><a id='DERIVED_SSS_SCL_LS_PORT_TODO_LINK'>To Do List</a></DIV>`;
    const hold = `<span class='PSEDITBOX_DISPONLY'>Library Fine</span>`;
    // Older layout without the grid table: the Holds-to-To Do cut works only in that order.
    expect(
      parsePeopleSoftStudentCenterHolds(form("SSS_STUDENT_CENTER", `${link}${hold}${todo}`))?.map(
        (h) => h.holdType,
      ),
    ).toEqual(["Library Fine"]);
    expect(
      parsePeopleSoftStudentCenterHolds(form("SSS_STUDENT_CENTER", `${todo}${hold}${link}`)),
    ).toBeNull();
    expect(
      parsePeopleSoftStudentCenterHolds(form("SSS_STUDENT_CENTER", `${link}${hold}`)),
    ).toBeNull();
  });
});

describe("Concordia My Academics program", () => {
  const card = (entries: string[]) =>
    `<div id="win0divDERIVED_SSSACAD_SSR_GROUP5"><span class="PSTEXT">Example layout label</span><span class="PSTEXT">My Program</span><table id="ACE_DERIVED_SSSACAD_SSR_GROUP5"><tbody><tr><td>${entries.map((entry, i) => `<span id="#ICSetFieldSSS_MY_ACAD.TREECNTRLFIELD1.S${i + 1}">${entry}</span>`).join("")}</td></tr></tbody></table></div>`;
  const institution = "Institution - Concordia University";
  const continuing = [
    "Career - Continuing Education",
    "Program - Example non-degree program",
    "Independent Study Pl - Example plan",
  ];
  const undergraduate = [
    "Career - Undergraduate",
    "Program - Bachelor of Example Studies",
    "Option - Example option",
    "Extended Credit Prog - Example extended program",
  ];
  const graduate = ["Career - Graduate", "Program - Master of Example Studies"];

  it("reads the sole degree-bearing career in raw Classic markup with a layout label before its heading", () => {
    for (const entries of [
      [...continuing, ...undergraduate],
      [...undergraduate, ...continuing],
    ]) {
      expect(parseConcordiaAcademicProgram(card([institution, ...entries]))).toEqual({
        program: "Bachelor of Example Studies",
        level: "Undergraduate",
      });
    }
    expect(parseConcordiaAcademicProgram(card([institution, ...graduate, ...continuing]))).toEqual({
      program: "Master of Example Studies",
      level: "Graduate",
    });
  });

  it("fails closed for ambiguous, unknown, missing, and malformed degree information", () => {
    for (const entries of [
      [...undergraduate, ...graduate],
      continuing,
      [...undergraduate, "Career - Unknown career", "Program - Example"],
      ["Career - Undergraduate", "Program -"],
      [...undergraduate, ...undergraduate],
      ["Program - Example orphan"],
      [...undergraduate, "Program - Another Example"],
      [...undergraduate, "Program -"],
      [...undergraduate, "Career -"],
    ]) {
      expect(parseConcordiaAcademicProgram(card([institution, ...entries]))).toBeNull();
    }
    expect(parseConcordiaAcademicProgram(card(undergraduate))).toBeNull();
    expect(
      parseConcordiaAcademicProgram(card(["Institution - Example University", ...undergraduate])),
    ).toBeNull();
    expect(
      parseConcordiaAcademicProgram(
        card([institution, ...undergraduate]).replace("My Program", "Different Page"),
      ),
    ).toBeNull();
  });

  it("reads UCalgary-style advisement status tags wrapped in font elements", () => {
    const html =
      section(1, 0, "Example Requirement Group", false) +
      '<div id="win0divDERIVED_SAA_DPR_SAA_DESCRLONG_01$4"><div><p><span class="PSLONGEDITBOX"><strong><font color="red">Not Satisfied: &nbsp;&nbsp;</font></strong>Complete remaining courses</span></p></div></div>' +
      section(3, 13, "Example Subrequirement", false) +
      '<div id="win0divDERIVED_SAA_DPR_SAA_DESCRLONG_03$13"><div><p><span class="PSLONGEDITBOX"><strong><font color="green">Satisfied: &nbsp;&nbsp;</font></strong>Done</span></p></div></div>' +
      '<div id="win0divDERIVED_SAA_DPR_SAA_DESCRLONG_04$34$$13"><div><span class="PSLONGEDITBOX"><ul><li>Units: 3.00 required, 3.00 taken, 0.00 needed</li></ul></span></div></div>' +
      section(3, 14, "Example Remaining Subrequirement", false) +
      '<div id="win0divDERIVED_SAA_DPR_SAA_DESCRLONG_03$14"><div><p><span class="PSLONGEDITBOX"><strong><font color="red">Not Satisfied: &nbsp;&nbsp;</font></strong></span></p></div></div>' +
      '<div id="win0divDERIVED_SAA_DPR_SAA_DESCRLONG_04$34$$14"><div><span class="PSLONGEDITBOX"><ul><li>Units: 6.00 required, 3.00 taken, 3.00 needed</li></ul></span></div></div>';
    const audit = parsePeopleSoftAcademicRequirements(html, "src_audit" as never);
    expect(audit.requirements).toMatchObject([
      {
        title: "Example Requirement Group · Example Subrequirement",
        status: "complete",
        requiredCredits: 3,
        earnedCredits: 3,
      },
      {
        title: "Example Requirement Group · Example Remaining Subrequirement",
        status: "incomplete",
        requiredCredits: 6,
        earnedCredits: 3,
      },
    ]);
  });

  it("does not read bold text without a colon as a status", () => {
    const audit = parsePeopleSoftAcademicRequirements(
      section(1, 0, "Example Requirement Group", false) +
        "<p>Shows <strong>Satisfied</strong> once grades post.</p>" +
        "<p><strong>Not Satisfied: &nbsp;</strong>Complete remaining courses</p>",
      "src_audit" as never,
    );
    expect(audit.requirements).toMatchObject([{ status: "incomplete" }]);
  });

  it("reads UCalgary My Academics program from (Major) prefix", () => {
    const ucalgary =
      '<span id="app_label">My Academics</span><div id="win0divDERIVED_SSSACAD_HTMLAREA1">' +
      '<span id="#ICSetFieldSSS_MY_ACAD.TREECNTRLFIELD1.S1">Institution - Example University</span>' +
      '<span id="#ICSetFieldSSS_MY_ACAD.TREECNTRLFIELD1.S2">Career - Undergraduate Programs</span>' +
      '<span id="#ICSetFieldSSS_MY_ACAD.TREECNTRLFIELD1.S3">Program - Example Faculty Bachelor</span>' +
      '<span id="#ICSetFieldSSS_MY_ACAD.TREECNTRLFIELD1.S4">(Degree Stream) - Example Stream</span>' +
      '<span id="#ICSetFieldSSS_MY_ACAD.TREECNTRLFIELD1.S5">(Major) - Example Engineering</span>' +
      "</div>";
    expect(parsePeopleSoftAcademicProgram(ucalgary)).toEqual({
      program: "Example Engineering",
      level: "Undergraduate Programs",
      college: "Example Faculty Bachelor",
    });
  });

  it("leaves the Western program parser intact", () => {
    const western =
      '<span id="app_label">Academic Program</span><div id="win0divDERIVED_SSSACAD_HTMLAREA1"><span id="#ICSetFieldSSS_MY_ACAD.TREECNTRLFIELD1.S1">Career - Undergraduate (Year 2)</span><span id="#ICSetFieldSSS_MY_ACAD.TREECNTRLFIELD1.S2">Program - Example Faculty</span><span id="#ICSetFieldSSS_MY_ACAD.TREECNTRLFIELD1.S3">Degree/M - Example Degree</span></div>';
    expect(parsePeopleSoftAcademicProgram(western)).toEqual({
      program: "Example Degree",
      level: "Undergraduate (Year 2)",
      college: "Example Faculty",
    });
    expect(parseConcordiaAcademicProgram(western)).toBeNull();
  });

  it("does not accept partial, denied, or inactive copies of My Program", () => {
    const html = card([institution, ...undergraduate, ...graduate]);
    const single = card([institution, ...undergraduate]);
    expect(parseConcordiaAcademicProgram(`<form name="win0">${single}</form>`)).toEqual({
      program: "Bachelor of Example Studies",
      level: "Undergraduate",
    });
    expect(parseConcordiaAcademicProgram(`<form name="win0">${single}`)).toBeNull();
    expect(parseConcordiaAcademicProgram(`<form name="other">${single}</form>`)).toBeNull();
    expect(
      parseConcordiaAcademicProgram(html.slice(0, html.indexOf("Career - Graduate"))),
    ).toBeNull();
    expect(
      parseConcordiaAcademicProgram("You are not authorized for this page" + single),
    ).toBeNull();
    expect(
      parseConcordiaAcademicProgram(`<script>const sample = '${single}';</script>`),
    ).toBeNull();
    expect(parseConcordiaAcademicProgram(`<!--${single}-->`)).toBeNull();
  });

  it("rejects a program when the second career label is malformed", () => {
    expect(
      parseConcordiaAcademicProgram(
        card([
          institution,
          "Career - Undergraduate",
          "Career: Continuing Education",
          "Program - Example non-degree program",
        ]),
      ),
    ).toBeNull();
  });
});

describe("PeopleSoft academic requirements", () => {
  it("selects an unambiguous Concordia degree-bearing career, not continuing education", () => {
    const selector = `<select id="DERIVED_SAA_DPR_SSR_STDNT_INSTCAR$63$" name="DERIVED_SAA_DPR_SSR_STDNT_INSTCAR$63$" onchange="submitAction_win0(document.win0,this.name,event)">
      <option value="1">1 - Concordia University &gt; Undergraduate</option>
      <option value="2">2 - Concordia University &gt; Continuing Education</option>
      <option value="" selected>You must select a career to continue...</option>
    </select><input type="button" id="DERIVED_SAA_DPR_SSS_PB_CHANGE" value="Generate" disabled>`;
    expect(parseConcordiaAuditCareer(selector)).toEqual({
      field: "DERIVED_SAA_DPR_SSR_STDNT_INSTCAR$63$",
      value: "1",
      selectAction: "DERIVED_SAA_DPR_SSR_STDNT_INSTCAR$63$",
      alreadySelected: false,
    });
    expect(hasConcordiaAuditCareerSelector(selector)).toBe(true);
    expect(findConcordiaAuditGenerateAction(selector)).toBeNull();
    const enabled = selector.replace(" disabled", "");
    expect(findConcordiaAuditGenerateAction(enabled)).toBe("DERIVED_SAA_DPR_SSS_PB_CHANGE");
    const selected = enabled
      .replace('value="1">', 'value="1" selected>')
      .replace('value="" selected', 'value=""');
    expect(parseConcordiaAuditCareer(selected)).toMatchObject({
      alreadySelected: true,
      selectAction: null,
    });
    expect(
      parseConcordiaAuditCareer(selected.replace("Continuing Education", "Graduate")),
    ).toBeNull();
    expect(
      parseConcordiaAuditCareer(selected.replace("Continuing Education", "Independent")),
    ).toBeNull();
    expect(
      findConcordiaAuditGenerateAction(
        '<button id="DERIVED_SAA_DPR_SSS_PB_CHANGE">Generate Report</button>',
      ),
    ).toBe("DERIVED_SAA_DPR_SSS_PB_CHANGE");
    expect(
      findConcordiaAuditGenerateAction(
        '<a id="DERIVED_SAA_DPR_SSS_PB_CHANGE" aria-disabled="true">Generate</a>',
      ),
    ).toBeNull();
    expect(
      parseConcordiaAuditCareer(selector.replace("Continuing Education", "Graduate")),
    ).toBeNull();
    expect(
      parseConcordiaAuditCareer(selector.replace("Undergraduate", "Continuing Education")),
    ).toBeNull();
    expect(
      findConcordiaAuditGenerateAction(
        enabled + '<input type="button" id="DERIVED_SAA_DPR_SSS_PB_CHANGE$0" value="Generate">',
      ),
    ).toBeNull();
  });

  it("accepts Concordia's actual nonempty career prompt without accepting unknown careers", () => {
    const selector = `<select id="DERIVED_SAA_DPR_SSR_STDNT_INSTCAR$63$" name="DERIVED_SAA_DPR_SSR_STDNT_INSTCAR$63$" onchange="addchg_win0(this);submitAction_win0(this.form,this.id);">
      <option value="CONCUUGRD">1 - Concordia University &gt; Undergraduate</option>
      <option value="CONCUCCCE">2 - Concordia University &gt; Continuing Education</option>
      <option value="CONCUYMSC" selected>You must select a career to continue…</option>
    </select>`;
    expect(parseConcordiaAuditCareer(selector)).toMatchObject({
      value: "CONCUUGRD",
      alreadySelected: false,
      selectAction: "DERIVED_SAA_DPR_SSR_STDNT_INSTCAR$63$",
    });
    const selected = selector
      .replace('value="CONCUUGRD">', 'value="CONCUUGRD" selected>')
      .replace('value="CONCUYMSC" selected', 'value="CONCUYMSC"');
    expect(parseConcordiaAuditCareer(selected)).toMatchObject({
      value: "CONCUUGRD",
      alreadySelected: true,
    });
    expect(
      parseConcordiaAuditCareer(selector.replace("continue…", "continue&hellip;")),
    ).not.toBeNull();
    expect(
      parseConcordiaAuditCareer(
        selector.replace("You must select a career to continue…", "Other career"),
      ),
    ).toBeNull();
    expect(
      parseConcordiaAuditCareer(selected.replace("Continuing Education", "Graduate")),
    ).toBeNull();
  });

  it("retains Concordia credit-only sections without inventing an aggregate degree total", () => {
    const html = form(
      "SAA_SS_DPR_ADB",
      section(1, 0, "Example degree", true) +
        section(3, 0, "Example completed elective", true) +
        units(9, 9) +
        section(3, 1, "Example outstanding elective (6 credits)", true) +
        units(6, 0) +
        reqCourse(1, "SYN 1234", "3.00", "Not Taken") +
        section(3, 2, "Example ambiguous text", true) +
        "<li>Units: 9 required, 3 taken, 2 needed</li>" +
        section(3, 3, "Example nested status", true) +
        "<p><strong><span>Not&nbsp;Satisfied:</span></strong> Complete <em>this course</em></p>" +
        units(3, 0),
    );
    const audit = parsePeopleSoftAcademicRequirements(html, "src_audit" as never, {
      inferStatusFromCreditProgress: true,
    });
    expect(audit.requiredCredits).toBeUndefined();
    expect(audit.earnedCredits).toBeUndefined();
    expect(
      audit.requirements.map((r) => [r.title, r.status, r.requiredCredits, r.earnedCredits]),
    ).toEqual([
      ["Example degree · Example completed elective", "complete", 9, 9],
      ["Example degree · Example outstanding elective (6 credits)", "incomplete", 6, 0],
      ["Example degree · Example ambiguous text", "incomplete", undefined, undefined],
      ["Example degree · Example nested status", "incomplete", 3, 0],
    ]);
    expect(audit.requirements[1]!.remainingCourses).toEqual(["SYN 1234"]);
    expect(audit.requirements[2]!.summary).toContain("could not be verified");
    expect(audit.requirements[3]!.summary).toBe("Complete this course");
    const existing = parsePeopleSoftAcademicRequirements(html, "src_audit" as never);
    expect(existing.requirements).toEqual([]);
  });

  it("reads only the Concordia report and keeps requirements past the first 60", () => {
    const body = Array.from(
      { length: 61 },
      (_, i) => section(1, i, "Requirement " + i, true) + units(3, i === 60 ? 0 : 3),
    ).join("");
    const report = parsePeopleSoftAcademicRequirements(
      section(1, 80, "Outside the report", true) + units(9, 9) + form("SAA_SS_DPR_ADB", body),
      undefined,
      { inferStatusFromCreditProgress: true },
    );
    expect(report.requirements[0]?.title).toBe("Requirement 0");
    expect(report.requirements).toHaveLength(61);
    expect(report.requirements[60]).toMatchObject({
      title: "Requirement 60",
      status: "incomplete",
    });
  });

  it("does not infer completion from credits when a pending course has an unfamiliar code or a grade condition remains", () => {
    const report = parsePeopleSoftAcademicRequirements(
      section(1, 0, "Examples", true) +
        section(3, 0, "Transfer", true) +
        units(3, 3) +
        reqCourse(1, "Transfer credit", "3.00", "In Progress") +
        section(3, 1, "Writing", true) +
        units(3, 3) +
        "<p>Minimum grade of C required</p>",
      undefined,
      { inferStatusFromCreditProgress: true },
    );
    expect(report.requirements.map((r) => r.status)).toEqual(["in_progress", "incomplete"]);
    expect(report.requirements[0]?.remainingCourses).toEqual([]);
  });

  it("never treats enrolled units or an additional unmet constraint as completed credit-only requirements", () => {
    const html = form(
      "SAA_SS_DPR_ADB",
      section(1, 0, "Example degree", true) +
        section(3, 0, "Current enrollment covers the balance", true) +
        units(6, 3) +
        reqCourse(1, "SYN 201", "3.00", "In Progress") +
        section(3, 1, "Current enrollment included in taken", true) +
        units(6, 6) +
        reqCourse(2, "SYN 202", "3.00", "In Progress") +
        section(3, 2, "Non-unit constraint", true) +
        units(6, 6) +
        "<li>GPA: minimum 2.0 required, 1.0 taken</li>" +
        section(3, 3, "Negative status in a div", true) +
        units(6, 6) +
        "<div>Not Satisfied - Minimum GPA not met</div>" +
        section(3, 4, "Negative status in a span", true) +
        units(6, 6) +
        "<span>Status: Not Satisfied</span>" +
        section(3, 5, "Legend", true) +
        "<p>Shows <strong>Satisfied</strong><span> once grades post.</span></p>" +
        units(6, 0) +
        section(3, 6, "Four-number units unsupported", true) +
        "<p>Not Satisfied: Example</p><li>Units: 9 required, 1 taken, 3 in progress, 5 needed</li>" +
        section(3, 7, "Major Core Total Credits", true) +
        units(45, 18) +
        section(3, 8, "Total Credits", true) +
        "<p>Not Satisfied: Example</p><li>Units: 90 required, 30 taken, 20 needed</li>",
    );
    const audit = parsePeopleSoftAcademicRequirements(html, undefined, {
      inferStatusFromCreditProgress: true,
    });
    expect(audit.requirements.map((r) => r.status)).toEqual([
      "in_progress",
      "in_progress",
      "incomplete",
      "incomplete",
      "incomplete",
      "incomplete",
      "incomplete",
      "incomplete",
      "incomplete",
    ]);
    expect(audit.requirements[6]?.requiredCredits).toBeUndefined();
    expect(audit.requirements[8]?.requiredCredits).toBeUndefined();
    expect(audit.earnedCredits).toBeUndefined();
    expect(audit.requiredCredits).toBeUndefined();
  });

  it("never upgrades a requirement from course-grid status or a contradictory section status", () => {
    const html = form(
      "SAA_SS_DPR_ADB",
      section(1, 0, "Example degree", true) +
        section(3, 0, "Outstanding credits", true) +
        units(6, 3) +
        reqCourse(1, "SYN 101", "3.00", "Taken") +
        "<td>Satisfied</td>" +
        section(3, 1, "Current enrollment and unmet GPA", true) +
        units(6, 6) +
        "<li>GPA: minimum 2.0 required, 1.0 taken</li>" +
        reqCourse(2, "SYN 102", "3.00", "In Progress") +
        "<td>Satisfied</td><div>Satisfied: row status</div>" +
        section(3, 2, "Contradictory section label", true) +
        "<p><strong>Satisfied:</strong> section label</p>" +
        units(6, 3) +
        section(3, 3, "Writing skills", true) +
        "<p><strong>Satisfied:</strong> Complete writing test</p>",
    );
    const audit = parsePeopleSoftAcademicRequirements(html, undefined, {
      inferStatusFromCreditProgress: true,
    });
    expect(audit.requirements.map((r) => r.status)).toEqual([
      "incomplete",
      "incomplete",
      "incomplete",
      "complete",
    ]);
    expect(audit.requirements[0]?.requiredCredits).toBe(6);
    expect(audit.requirements[0]?.earnedCredits).toBe(3);
    expect(audit.requirements[2]?.summary).toContain("status conflicts");
    expect(audit.requirements[3]?.summary).toBe("Complete writing test");
  });

  it("never resolves conflicting credit lines by accepting the last or first convenient value", () => {
    const html = form(
      "SAA_SS_DPR_ADB",
      section(1, 0, "Example", true) +
        section(3, 0, "Conflicting lines", true) +
        units(6, 6) +
        units(6, 3) +
        units(6, 6) +
        section(3, 1, "Complete repeated lines", true) +
        units(6, 6) +
        units(6, 6) +
        section(3, 2, "Invalid before valid", true) +
        "<li>Units: 6 required, 3 taken, 0 needed</li>" +
        units(6, 6) +
        section(3, 3, "Conflicting explicit status", true) +
        "<p>Satisfied: Example</p>" +
        units(6, 6) +
        units(6, 3),
    );
    const audit = parsePeopleSoftAcademicRequirements(html, undefined, {
      inferStatusFromCreditProgress: true,
    });
    expect(audit.requirements.map((r) => r.status)).toEqual([
      "incomplete",
      "complete",
      "incomplete",
      "incomplete",
    ]);
    expect(audit.requirements.map((r) => r.earnedCredits)).toEqual([
      undefined,
      6,
      undefined,
      undefined,
    ]);
    expect(audit.requirements[0]?.summary).toContain("could not be verified");
  });

  it("considers every pagination range and ignores non-report content after the form", () => {
    const html =
      form(
        "SAA_SS_DPR_ADB",
        section(1, 0, "Example", true) +
          section(3, 0, "Multiple ranges", true) +
          units(6, 0) +
          "<span>1-1 OF 1</span><span>1-1 OF 3</span>" +
          reqCourse(1, "SYN 101", "3.00", "Not Taken") +
          section(3, 1, "Completed", true) +
          units(6, 6) +
          "<script>const ignored = '<li>GPA: not satisfied</li><li>Units: 6 required, 0 taken, 6 needed</li> 1-10 OF 100';</script><style>/* <li>Minimum: not satisfied</li> */</style>",
      ) + "<p>Not Satisfied: report legend after the form</p>";
    const audit = parsePeopleSoftAcademicRequirements(html, undefined, {
      inferStatusFromCreditProgress: true,
    });
    expect(audit.requirements[0]?.summary).toContain("listed courses may be incomplete");
    expect(audit.requirements[1]?.status).toBe("complete");
  });

  it("notes potentially incomplete course options without treating client-side pagination as omitted rows", () => {
    const html = form(
      "SAA_SS_DPR_ADB",
      section(1, 0, "Example", true) +
        units(6, 0) +
        "<span>1-1 OF 2</span>" +
        reqCourse(1, "SYN 101", "3.00", "Not Taken"),
    );
    const parse = (text: string) =>
      parsePeopleSoftAcademicRequirements(text, undefined, { inferStatusFromCreditProgress: true })
        .requirements[0];
    expect(parse(html)?.summary).toContain("listed courses may be incomplete");
    expect(
      parse(html.replace("</form>", reqCourse(2, "SYN 102", "3.00", "Not Taken") + "</form>"))
        ?.summary,
    ).not.toContain("listed courses may be incomplete");
    expect(hasCollapsedPeopleSoftAuditSections(section(3, 0, "Example", false))).toBe(true);
    expect(hasCollapsedPeopleSoftAuditSections(section(3, 0, "Example", true))).toBe(false);
  });

  it("lists leaf requirements under their group with units and the courses still open", () => {
    const audit = parsePeopleSoftAcademicRequirements(REQUIREMENTS, "src_audit" as never);
    expect(audit.runDate).toBe("2026-11-21");
    expect(audit).toMatchObject({ earnedCredits: 45, requiredCredits: 120, sourceId: "src_audit" });
    expect(
      audit.requirements.map((r) => [
        r.title,
        r.status,
        r.earnedCredits,
        r.requiredCredits,
        r.remainingCourses,
      ]),
    ).toEqual([
      ["Major - Examples - Compulsory Courses · 1000-level", "complete", 6, 6, []],
      ["Major - Examples - Compulsory Courses · 2000-level", "in_progress", 3, 6, ["ABC 2002"]],
      [
        "Major - Examples - Compulsory Courses · 3000-level",
        "incomplete",
        0,
        6,
        ["ABC 3001", "XYZ 3002", "XYZ 3003"],
      ],
      ["Elective Courses", "complete", 6, 6, []],
      ["Advisement Report Summary · Total Units Summary - 120 units", "incomplete", 45, 120, []],
    ]);
    expect(audit.requirements[1]!.summary).toBe("Satisfy the requirement at the 2000 level");
  });

  it("reads academic requirements with double-quoted attributes, including apostrophes", () => {
    const single = parsePeopleSoftAcademicRequirements(REQUIREMENTS, "src_audit" as never);
    const double = REQUIREMENTS.replace(
      /\b(id|name|title|class|type|value|action)=\s*'([^']*)'/g,
      (_all, name: string, value: string) => name + '="' + value + '"',
    );
    expect(double).toContain('id="CRSE_NAME$span$1"');
    expect(parsePeopleSoftAcademicRequirements(double, "src_audit" as never)).toEqual(single);

    const reordered = double.replaceAll(
      /(title="[^"]*") (name="DERIVED_SAA_DPR_GROUPBOX[^"]*")/g,
      '$2 class="section" $1',
    );
    expect(reordered).not.toBe(double);
    expect(parsePeopleSoftAcademicRequirements(reordered, "src_audit" as never)).toEqual(single);

    const apostrophe = double.replaceAll("Elective Courses", "Students' Elective Courses");
    expect(
      parsePeopleSoftAcademicRequirements(apostrophe).requirements.some((r) =>
        r.title.includes("Students' Elective Courses"),
      ),
    ).toBe(true);
  });
});

describe("TMU advisement report", () => {
  const labelCell = (text: string) =>
    `<td class='PAGROUPBOXLABELINVISIBLE' align='left'>${text}</td>`;
  /** PeopleSoft's group box around every 06 line, with a label that a browser does not show. */
  const box06 = (inner: string, labels = labelCell("Example label")) =>
    `<div id='win0divDERIVED_SAA_DPR_SAA_DESCRLONG_06$9'><table class='PABACKGROUNDINVISIBLE'><tr>${labels}</tr><tr><td><div id='win0divDERIVED_SAA_DPR_SAA_DESCRLONG_06$9$$1'><div><p><span class=PSLONGEDITBOX>${inner}</span></p></div></div></td></tr></table></div>`;
  const counts = (req: number, taken: number, kind = "Courses") =>
    box06(`<ul><li>${kind}:  ${req} required, ${taken} taken, ${req - taken} needed</ul>`);
  const heading = (n: number, title: string) =>
    `<div id='win0divDERIVED_SAA_DPR_GROUPBOX2$${n}'><table><tr><td class='PAGROUPDIVIDER' align='left'>${title}</td></tr></table></div>`;
  const line = (inner: string, id?: string) =>
    !id
      ? box06(`<!-- Area -->${inner}`)
      : `<div id='win0divDERIVED_SAA_DPR_SAA_DESCRLONG_${id}'><div><!-- Area --><p><span class=PSLONGEDITBOX>${inner}</span></p></div></div>`;
  const st = (met: boolean, text: string, id?: string) =>
    line(`<strong>${met ? "Satisfied" : "Not Satisfied"}: &nbsp;</strong>${text}`, id);
  const row = (r: number, alt = "") => reqCourse(r, `SYN ${100 + r}`, "1.00", alt);
  const many = (from: number, count: number, alt = "Taken") =>
    Array.from({ length: count }, (_, i) => row(from + i, alt)).join("");
  const pager = (n: number, text: string) =>
    `<select id='SAA_ACRSE_VW$hpage$${n}'><option selected>${text}</option></select>`;
  const viewAll = (n: number, text = "View All") =>
    `<a id='SAA_ACRSE_VW$hviewall$${n}' href="javascript:void(0)">${text}</a>`;
  const grid = (n: number, inner: string) =>
    `<div id='win0divDERIVED_SAA_DPR_GROUPBOX4$${n}'><table><tr><td class='PSGROUPBOXLABEL'>The following courses were used to satisfy this requirement:</td></tr></table></div>` +
    `<table id='SAA_ACRSE_VW$scroll$${n}'><tr><td><table>${inner}</table></td></tr></table>`;
  const raw = (inner: string) => form("SAA_SS_DPR_ADB", inner);
  const parse = (inner: string) => parseTmuAdvisementReport(raw(inner), "src_audit" as never);
  const program = (inner: string, met = true) =>
    section(1, 0, "Example Program", true) + st(met, "Everything", "01$0") + inner;
  const outcome = (inner: string) =>
    parse(inner)?.requirements.map((r) => [r.title.replace("Example Program · ", ""), r.status]) ??
    null;
  /** One level 3 requirement, number 3, in a program. */
  const year = (met: boolean, inner: string) =>
    program(section(3, 3, "Year 1", true) + st(met, "First year", "05$3") + inner, met);

  it("reads course counts as courses, never as credits", () => {
    const audit = parse(
      program(
        section(3, 0, "Required Courses", true) +
          st(false, "Complete the listed courses") +
          counts(10, 4) +
          grid(0, row(0, "Taken") + row(1)) +
          section(3, 1, "Electives", true) +
          st(true, "Complete one course") +
          counts(1, 1),
        false,
      ),
    );
    expect(audit?.sourceId).toBe("src_audit");
    expect(audit?.requirements).toEqual([
      {
        title: "Example Program · Required Courses",
        status: "incomplete",
        requiredCourses: 10,
        earnedCourses: 4,
        summary: "Complete the listed courses",
        remainingCourses: ["SYN 101"],
      },
      {
        title: "Example Program · Electives",
        status: "complete",
        requiredCourses: 1,
        earnedCourses: 1,
        summary: "Complete one course. May include courses still in progress.",
        remainingCourses: [],
      },
    ]);
    expect(audit?.earnedCredits).toBeUndefined();
    expect(audit?.requiredCredits).toBeUndefined();
  });

  it("never calls a requirement complete while it rests on courses still in progress", () => {
    const one = (met: boolean, rows: string) =>
      parse(year(met, counts(2, met ? 2 : 1) + grid(3, rows)))?.requirements[0];
    const note = "First year. Includes courses still in progress.";
    const enrolled = row(0, "Taken") + row(1, "In Progress");
    expect(one(true, enrolled)).toMatchObject({ status: "in_progress", summary: note });
    // TMU already counts enrolled courses as taken, so what is still needed is not on the way.
    expect(one(false, enrolled)).toMatchObject({ status: "incomplete", summary: note });
    expect(one(true, many(0, 2))).toMatchObject({ status: "complete", summary: "First year" });
  });

  it("is complete only when the status and every count agree", () => {
    for (const unmet of [counts(5, 3), counts(5, 5) + counts(6, 3, "Units")]) {
      const [found] = parse(year(true, unmet))!.requirements;
      expect(found?.status).toBe("in_progress");
      expect(found?.summary).toContain("counts do not match");
    }
    expect(outcome(year(true, counts(5, 5)))).toEqual([["Year 1", "complete"]]);
  });

  it("says a met course count without a course list may rest on courses in progress", () => {
    const note = "First year. May include courses still in progress.";
    const one = (met: boolean, inner: string) => parse(year(met, inner))?.requirements[0];
    expect(one(true, counts(5, 5))).toMatchObject({ status: "complete", summary: note });
    expect(one(true, counts(1, 1) + grid(3, row(0, "Taken")))?.summary).toBe("First year");
    expect(one(true, "")?.summary).toBe("First year");
    expect(one(false, counts(5, 3))?.summary).toBe("First year");
  });

  it("says a met unit count without a course list may rest on courses in progress", () => {
    const [found] = parse(year(true, counts(5, 5, "Units")))!.requirements;
    expect(found).toMatchObject({
      status: "complete",
      summary: "First year. May include courses still in progress.",
    });
  });

  it.each([
    ["in a list", "<ul><li>Satisfied: Part 1</li><li>Not Satisfied - Part 2</li></ul>"],
    ["after a break", "<strong>Satisfied:</strong> Part 1<br><em>Not Satisfied</em> Part 2"],
    ["in other words", "<strong>Satisfied:</strong> Part 1<br>Incomplete"],
    ["before a dash", "<ul><li>Satisfied: Part 1</li><li>Incomplete - Part 2</li></ul>"],
    ["on the same line", "<strong>Satisfied:</strong> Part 1. Not Satisfied - Part 2"],
  ])("never calls a requirement complete with an unmet part %s", (_name, inner) => {
    expect(parse(year(true, line(inner)))).toBeNull();
    expect(parse(program(section(3, 3, "Year 1", true) + line(inner, "05$3")))).toBeNull();
  });

  it("stays quick on nested and unclosed tags", () => {
    const started = performance.now();
    for (const part of [
      "<div id='win0divCRSE_STAT$1'>",
      "<span id='CRSE_NAME$span$1'>",
      "<a id='SAA_ACRSE_VW$hviewall$1'>",
      "<span id='SAA_ACRSE_VW$hpage$1'>",
    ])
      expect(parse(year(true, grid(3, part.repeat(20_000))))).toBeNull();
    const courses = Array.from(
      { length: 6_000 },
      (_, i) => `<span id='CRSE_NAME$span$${i}'>x</span><div id='win0divCRSE_STAT$${i}'>`,
    ).join("");
    expect(parse(year(true, grid(3, courses)))).toBeNull();
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  it("is not changed by PeopleSoft's hidden navigation around the report", () => {
    const navigation =
      "<table id='ACE_DERIVED_SSTSNAV_SSTS_MAIN_GOTO'><tr><td><label>go to ...</label><select id='DERIVED_SSTSNAV_SSTS_MAIN_GOTO$27$'><option>Example Billing</option><option></option></select><a id='DERIVED_SSTSNAV_GO'><img alt='Go' title='Go'></a></td></tr></table>" +
      "<div id='PSTAB'><table><tr><td class='PT_CP_PAGETABTD'><a href='/x'><span>Fin<abbr class='PTUNDERLINE'>d</abbr></span></a></td></tr></table></div>" +
      "<div id='win0divDERIVED_SSTSNAV_SSS_FOOTER_LINKS'><div><img alt='Go to top icon'><a href='#'>Go to top</a></div></div>";
    const report = year(false, counts(2, 1) + grid(3, pager(3, "1-2 of 2") + many(0, 2)));
    const plain = parse(report);
    expect(plain?.requirements).toHaveLength(1);
    expect(parse(navigation + report + navigation)).toEqual(plain);
  });

  it("leaves out information groups, whatever they list or explain", () => {
    expect(
      outcome(
        section(1, 0, "Information for Students", true) +
          heading(0, "EXAMPLE RULES") +
          line("A section marked Not Satisfied: needs more courses. Incomplete courses differ.") +
          section(3, 0, "Incomplete courses", true) +
          grid(0, row(0, "Incomplete")) +
          section(1, 1, "EXAMPLE UNUSED COURSES", true) +
          heading(1, "EXAMPLE NOTE") +
          line("These courses do not count. <b>Satisfied:</b> means done.") +
          row(1, "In Progress") +
          section(1, 2, "Example Program", true) +
          st(false, "Complete the program", "01$2") +
          section(3, 1, "Notes", true),
      ),
    ).toEqual([["Example Program", "incomplete"]]);
  });

  it("takes a status only from status lines, not from text about statuses", () => {
    expect(
      outcome(
        year(
          true,
          "<p>A part marked Not Satisfied: needs more courses. Choose 1-2 of 5 options.</p>" +
            line("Anything marked Not Satisfied: needs more courses.") +
            counts(1, 1) +
            grid(3, row(0, "Taken")),
        ),
      ),
    ).toEqual([["Year 1", "complete"]]);
  });

  it("does not let a met heading hide an unmet line below it", () => {
    const [cgpa] = parse(
      program(heading(0, "EXAMPLE AVERAGE") + st(true, "Heading") + st(false, "Average not met")),
    )!.requirements;
    expect(cgpa).toMatchObject({ status: "incomplete", summary: "Average not met" });
  });

  /** A program whose only level 3 section has one CGPA line (06) and nothing else. */
  const average = (inner: string, met = true) =>
    program(
      heading(0, "EXAMPLE AVERAGE") +
        st(met, "Part text", "03$0") +
        section(3, 0, "Minimum average", true) +
        line(inner),
      met,
    );

  it.each(["•", "• ", "&bull; ", "&#8226;", "&middot;&nbsp;", "- ", "\uf0b7 ", "<li>• "])(
    "reads a status after the bullet %j",
    (bullet) => {
      const met = parse(average(`${bullet}Satisfied: Example average must be 1.11 or more`));
      expect(met?.requirements).toMatchObject([
        { status: "complete", summary: "Example average must be 1.11 or more" },
      ]);
      const unmet = `${bullet}Not Satisfied: Average too low`;
      for (const inner of [average(unmet), average(unmet, false), year(true, line(unmet))])
        expect(parse(inner)?.requirements).toMatchObject([
          { status: "incomplete", summary: "Average too low" },
        ]);
    },
  );

  it.each([
    ["inside bold text", "<b>• Not&nbsp;Satisfied:</b> Average too low"],
    ["before bold text", "•<strong>Not Satisfied:</strong> Average too low"],
    ["in bold, after a met one", "Satisfied: First <b>• Not Satisfied</b> Average too low"],
    ["in the next list item", "<ul><li>Satisfied: First<li>Not Satisfied: Average too low</ul>"],
    ["after an inline bullet", "• Satisfied: First • Not Satisfied: Average too low"],
    ["straight after a met one", "Satisfied: First Not Satisfied: Average too low"],
  ])("never hides an unmet status %s", (_name, inner) => {
    for (const report of [average(inner), year(true, line(inner))]) {
      const found = parse(report)?.requirements;
      expect(found?.map((r) => r.status)).toEqual(["incomplete"]);
      expect(found?.[0]?.summary).toContain("Average too low");
    }
  });

  it("leaves the group box's hidden label out of a line, whatever it says", () => {
    const shape = (label: string, second = "Satisfied: Example average must be 1.11 or more") =>
      parse(
        ["First notice", "Second notice", "Third notice"]
          .map(
            (title, i) =>
              section(1, i, title, true) +
              line("About this report", `01$${i}`) +
              heading(i, `${title} rules`) +
              line("About the rules", `03$${i}`) +
              section(3, i, `${title} courses`, true) +
              line("About the courses", `05$${i}`) +
              (i === 1 ? grid(i, row(90, "In Progress")) : ""),
          )
          .join("") +
          section(1, 3, "Example Program", true) +
          st(false, "Everything", "01$3") +
          heading(3, "AVERAGE") +
          st(true, "Average part", "03$3") +
          section(3, 3, "Minimum average", true) +
          box06(second, labelCell(label)) +
          heading(4, "COURSES") +
          st(false, "Course part", "03$4") +
          section(3, 4, "Year 1", true) +
          st(true, "First year", "05$4") +
          box06("<ul><li>Courses: 2 required, 2 taken, 0 needed</ul>", labelCell(label)) +
          grid(4, many(0, 2)) +
          section(3, 5, "Year 2", true) +
          st(false, "Second year", "05$5") +
          box06("<ul><li>Courses: 3 required, 1 taken, 2 needed</ul>", labelCell(label)),
      );
    const plain = shape("Example label");
    expect(plain?.requirements).toMatchObject([
      {
        title: "Example Program · AVERAGE · Minimum average",
        status: "complete",
        summary: "Example average must be 1.11 or more",
      },
      { title: "Example Program · COURSES · Year 1", status: "complete", requiredCourses: 2 },
      { title: "Example Program · COURSES · Year 2", status: "incomplete", earnedCourses: 1 },
    ]);
    for (const label of ["Changed words", "", "&nbsp;", "<span>Part 7:</span>"])
      expect(shape(label)).toEqual(plain);
    expect(shape("Example label", "Not Satisfied: Too low")?.requirements[0]).toMatchObject({
      status: "incomplete",
      summary: "Too low",
    });
  });

  it.each([
    ["an unmet status", labelCell("Not Satisfied")],
    ["an unmet status after a word", labelCell("Example Not Satisfied: Text")],
    ["a met status", labelCell("Satisfied:")],
    ["another status", labelCell("• Incomplete")],
    ["a count", labelCell("Courses: 5 required, 3 taken, 2 needed")],
    ["a count it cannot read", labelCell("Units: five")],
    ["an image", labelCell("Example <img src='x.gif'>")],
    ["another table", labelCell("Example <table><tr><td>Text</td></tr></table>")],
    ["a second label", labelCell("Example") + labelCell("Example")],
    ["no end", "<td class='PAGROUPBOXLABELINVISIBLE'>Example"],
    ["text before it", "<td>Text</td>" + labelCell("Example")],
  ])("reads nothing when a requirement's hidden label has %s", (_name, labels) => {
    for (const text of ["Satisfied: Text", "Not Satisfied: Text"])
      expect(parse(year(true, box06(text, labels)))).toBeNull();
    expect(
      parse(year(true, box06("<ul><li>Courses: 1 required, 1 taken, 0 needed</ul>", labels))),
    ).toBeNull();
  });

  it("leaves out an information group that lists what each status means", () => {
    const legend = line(
      "How to read this:<ul><li>Satisfied: done<li>Not Satisfied: needs more<li>Incomplete: open</ul>",
    );
    expect(
      outcome(
        section(1, 0, "Information", true) +
          legend +
          section(1, 1, "Example Program", true) +
          st(true, "Everything", "01$1"),
      ),
    ).toEqual([["Example Program", "complete"]]);
  });

  it("reads requirements under plain headings", () => {
    expect(
      outcome(
        program(
          heading(0, "First Year") +
            st(true, "Complete first year", "03$0") +
            heading(1, "Second Year") +
            st(false, "Complete second year", "03$1") +
            section(3, 0, "Table A", true) +
            st(false, "Choose from Table A", "05$0") +
            counts(2, 0) +
            section(1, 1, "Example Minor", true) +
            st(false, "Complete the minor", "01$1"),
          false,
        ),
      ),
    ).toEqual([
      ["First Year", "complete"],
      ["Second Year · Table A", "incomplete"],
      ["Example Minor", "incomplete"],
    ]);
  });

  it("keeps an unmet parent when every part of it is met", () => {
    const parts = (second: boolean) =>
      program(
        heading(0, "Part A") + st(true, "Done") + heading(1, "Part B") + st(second, "Part B text"),
        false,
      );
    expect(outcome(parts(true))).toEqual([
      ["Example Program", "incomplete"],
      ["Part A", "complete"],
      ["Part B", "complete"],
    ]);
    expect(outcome(parts(false))).toEqual([
      ["Part A", "complete"],
      ["Part B", "incomplete"],
    ]);
  });

  it("keeps a requirement that comes before a heading without a status", () => {
    expect(
      outcome(
        program(
          heading(0, "Part A") +
            st(true, "Done") +
            heading(1, "Part B") +
            section(3, 0, "Table A", true) +
            st(false, "Choose"),
          false,
        ),
      ),
    ).toEqual([
      ["Part A", "complete"],
      ["Part B · Table A", "incomplete"],
    ]);
  });

  it("reads attributes written without quotes", () => {
    const loose = "<a href=/help?topic=1&x=2 target=>Help</a>";
    expect(outcome(year(true, loose))).toEqual([["Year 1", "complete"]]);
  });

  it("reads a list's total from its own pager, wherever the pager is", () => {
    const eleven = many(0, 11);
    const full = pager(3, "1-11 of 11");
    for (const inner of [
      grid(3, full + viewAll(3, "View 10") + eleven),
      grid(3, eleven + full),
      grid(3, full + eleven + full),
      full + grid(3, eleven),
    ])
      expect(outcome(year(true, inner))).toEqual([["Year 1", "complete"]]);
  });

  it.each([
    ["a pager with a higher total", pager(3, "1-10 of 11")],
    ["a total with other spacing", pager(3, "1-10&nbsp;of&nbsp;11")],
    ["a total split across tags", pager(3, "1-10 <b>of</b> 11")],
    ["a leftover View All link", viewAll(3)],
    ["a View All link without text", viewAll(3, "<img src='x.gif'>")],
  ])("never calls a requirement complete when its list is cut off: %s", (_name, control) => {
    const [cut] = parse(year(true, grid(3, control + many(0, 10))))!.requirements;
    expect(cut?.status).toBe("in_progress");
    expect(cut?.summary).toContain("may be incomplete; check MyServiceHub");
  });

  it("lists what it knows of an unmet requirement's cut-off list", () => {
    const [cut] = parse(
      year(false, grid(3, pager(3, "1-10 of 11") + many(0, 10, ""))),
    )!.requirements;
    expect(cut?.remainingCourses).toHaveLength(10);
    expect(cut?.summary).toBe(
      "First year. The listed courses may be incomplete; check MyServiceHub for all of them.",
    );
  });

  it("gives a course list to the requirement with the same number", () => {
    expect(
      outcome(
        program(
          section(3, 6, "Year 1", true) +
            st(true, "First year") +
            section(3, 7, "Year 2", true) +
            st(true, "Second year") +
            grid(6, row(0, "In Progress")) +
            grid(7, pager(7, "1-1 of 1") + row(1, "Taken")),
        ),
      ),
    ).toEqual([
      ["Year 1", "in_progress"],
      ["Year 2", "complete"],
    ]);
  });

  const icon = (attrs: string) =>
    grid(3, row(0).replace("</DIV></td></tr>", `<img src='x.gif' ${attrs}></DIV></td></tr>`));
  it.each([
    ["a status without its colon", year(true, line("<em>Not Satisfied</em> Text"))],
    ["a status in other words", year(true, line("<strong>Incomplete:</strong> Text"))],
    ["an unmet word it does not know", year(true, line("<strong>Unsatisfied:</strong> Text"))],
    ["a status with an extra word", year(true, line("Not yet satisfied: Text"))],
    ["a bulleted status in other words", year(true, line("• Incomplete: Text"))],
    ["a bulleted bold status", year(true, "<b>• Not Satisfied:</b> Text")],
    [
      "a later list item with another status",
      year(true, line("<ul><li>Satisfied: A<li>Incomplete: B</ul>")),
    ],
    [
      "an unmet list item after an explanation",
      year(true, line("Parts:<ul><li>Not Satisfied: B</ul>")),
    ],
    ["a word before the only status", average("Example Satisfied: Text")],
    [
      "a shown label before the only status",
      program(section(3, 0, "Average", true) + box06("Satisfied: Text", "<td>Example</td>")),
    ],
    ["a bold status without its colon after the label", year(true, line("<b>Incomplete</b> Text"))],
    ["a bullet and a word before the only status", average("• Example Satisfied: Text")],
    ["a number before the only status", average("1. Satisfied: Text")],
    ["a status given as an image", year(true, line("<img src='x.gif' alt='Not Satisfied'>"))],
    ["a status image without a name", year(true, line("<img src='x.gif'>"))],
    ["a status outside the status lines", year(true, "<strong>Not Satisfied:</strong> Text")],
    [
      "a requirement with counts but no status",
      program(section(3, 0, "Year 1", true) + "<p>Courses: 5 required, 3 taken, 2 needed</p>"),
    ],
    ["counts it cannot read", year(true, counts(5, 5).replace("5 taken", "five taken"))],
    [
      "a program with only an unknown status",
      program("") + section(1, 1, "Example Minor", true) + line("<b>Incomplete:</b> Text", "01$1"),
    ],
    ["a pager it cannot read", year(true, grid(3, pager(3, "1 to 10 of 11") + many(0, 10)))],
    ["a total outside a pager", year(true, grid(3, "<span>1 to 10 of 11</span>" + many(0, 10)))],
    ["a course status only in an image title", year(true, icon("title='In Progress'"))],
    ["an unknown course status", year(true, icon("alt='Enrolled'"))],
    ["a course status that contradicts itself", year(true, icon("alt='Taken' title='Enrolled'"))],
    [
      "a status line that never closes",
      year(true, "") +
        st(true, "Text").replace(/<\/div>$/, "") +
        section(3, 4, "Year 2", true) +
        st(false, "Second year"),
    ],
    [
      "a list that swallows the next requirement",
      year(true, grid(3, row(0, "Taken") + section(3, 4, "Year 2", true) + st(false, "Second"))),
    ],
    ["a course outside any list", year(true, row(0, "In Progress"))],
    [
      "unused courses inside a program",
      year(true, section(3, 4, "Courses not used", true) + grid(4, row(0, "In Progress"))),
    ],
    [
      "a heading without a known id",
      year(true, "<table><tr><td class='PAGROUPDIVIDER'>Courses not used</td></tr></table>"),
    ],
    [
      "a level 3 status under a level 2 heading",
      program(heading(0, "Part") + st(true, "", "05$0")),
    ],
  ])("reads nothing from a report with %s", (_name, inner) => {
    expect(parse(inner)).toBeNull();
  });

  it("reads past comments the way a browser does", () => {
    expect(
      outcome(
        year(true, "<!-- old --!><!-->" + st(false, "Shown to the student") + "<!-- <script> -->"),
      ),
    ).toEqual([["Year 1", "incomplete"]]);
    expect(
      outcome(year(true, `<!-- <strong>Not Satisfied:</strong>Old copy${counts(9, 1)} -->`)),
    ).toEqual([["Year 1", "complete"]]);
  });

  it("reads a report from a window numbered other than 0", () => {
    const report = raw(year(true, grid(3, row(0, "In Progress")))).replaceAll("win0", "win18");
    expect(parseTmuAdvisementReport(report)?.requirements.map((r) => r.status)).toEqual([
      "in_progress",
    ]);
  });

  it("keeps every requirement of a long report and reads nothing from a cut-off one", () => {
    const body = Array.from(
      { length: 70 },
      (_, i) => section(1, i, `Requirement ${i}`, true) + st(false, "Open", `01$${i}`),
    ).join("");
    expect(parse(body)?.requirements).toHaveLength(70);
    expect(parseTmuAdvisementReport(raw(body).replace("</form>", ""))).toBeNull();
  });
});

describe("audit notice page", () => {
  const notice = {
    button: "EXAMPLE_BUTTON",
    buttonLabel: "View Example Report",
    area: "win0divEXAMPLE_AREA",
    text: "Read the Example guide first.\nI UNDERSTAND THE LIMITS OF THIS REPORT.",
    links: [{ label: "Example guide", url: "https://example.edu/guide/" }],
    pageText: ["Example Report Title"],
  };
  /** PeopleSoft's own navigation: in the HTML of every page, but hidden in a browser. */
  const GO = "DERIVED_SSTSNAV_GO";
  const GO_TO = "DERIVED_SSTSNAV_SSTS_MAIN_GOTO$27$";
  const menu =
    `<table id='ACE_DERIVED_SSTSNAV_SSTS_MAIN_GOTO'><tr><td><label id='${GO_TO}_LBL' for='${GO_TO}'>go to ...</label>` +
    `<select name='${GO_TO}' id='${GO_TO}' class='PSDROPDOWNLIST'><option value='A'>Example Billing</option><option value='B'>Example Home</option><option value='' selected='selected'>&nbsp;</option></select></td>` +
    `<td><div id='win0div${GO}'><a name='${GO}' id='${GO}' onclick='x()' href="javascript:submitAction_win0(document.win0,'${GO}');"><img src='go.gif' id='${GO}$IMG' alt='Go' title='Go'></a></div></td></tr></table>`;
  const tabs =
    "<div id='PSTAB'><table><tr>" +
    `<td class='PT_CP_PAGETABTD'><a onclick='x()' role='tab' href='/psc/demo/EMPLOYEE/SA/c/EXAMPLE_MENU.EXAMPLE_FIND.GBL?Page=EXAMPLE_FIND&amp;Action=U' tabindex='1' accesskey='d'><span>Fin<abbr class='PTUNDERLINE'>d</abbr></span></a></td>` +
    `<td class='PT_CP_PAGETABTD selectedtab'><a onclick='x()' role='tab' href='/psc/demo_18/EMPLOYEE/SA/c/EXAMPLE_MENU.EXAMPLE_BASKET.GBL?Page=EXAMPLE_BASKET&amp;Action=A' tabindex='2' aria-selected='true' style='x'><span>Example Basket</span></a></td>` +
    "</tr></table></div>";
  const crumbs =
    "<div id='pt_fakeBC'><ul><li id='pthnavbccref_PT_FAKE_EXAMPLE_REPORT_GBL'><a id='pthnavbccrefanc_EXAMPLE_REPORT_GBL' class='abnanchor' href='https://sis.example.edu/psc/demo/EMPLOYEE/SA/c/EXAMPLE_MENU.EXAMPLE_REPORT.GBL'>Example Report Title</a></li></ul></div>";
  const footer =
    "<div id='win0divDERIVED_SSTSNAV_SSS_FOOTER_LINKS'><div><img src='top.gif' alt='Go to top icon'><a class='PSHYPERLINK' href='#'><span>Go to top</span></a></div></div>";
  const button = (attrs = "", label = notice.buttonLabel) =>
    `<a id="EXAMPLE_BUTTON" class="PSHYPERLINK" href="javascript:void(0)" ${attrs}><span>${label}</span></a>`;
  const guide = (href = "https://example.edu/guide", label = "Example guide") =>
    `<a href="${href}"><u>${label}</u></a>`;
  const area = (inner: string) => `<div id='win0divEXAMPLE_AREA'>${inner}</div>`;
  const body = `<p>Read the ${guide()} first.</p><p>I understand the limits<br>of this report.</p>`;
  const text = `<h1>Example&nbsp;Report Title</h1>${area(body)}`;
  const person = (name = "Synthetic Person") =>
    `<span id='DERIVED_SSTSNAV_PERSON_NAME'>${name}</span>`;
  const wrap = (inner: string, after = "", title = "") =>
    `<!DOCTYPE html><html><head><style>p{}</style><script>var a = "<b>";</script>${title ? `<title>${title}</title>` : ""}</head><body><form name='win0' method='post' action="/SAA_SS_DPR_ADB.GBL"><input type='hidden' name='ICSID' value='abc'><input type='hidden' name='ICStateNum' value='1'>${crumbs}${person()}${menu}${tabs}${inner}${footer}</form>${after}</body></html>`;
  const page = (inner: string, after?: string) => auditNoticePage(wrap(inner, after), notice);

  it("accepts only the agreed wording, whatever the layout or kind of button", () => {
    expect(page(text + button())).toBe("same");
    expect(
      page(`${text}<input type='button' id='EXAMPLE_BUTTON' value='View Example Report'>`),
    ).toBe("same");
    expect(page(text)).toBeNull();
    expect(page(text + button("disabled"))).toBeNull();
  });

  it("ignores PeopleSoft's own script console and empty anchors, in any window", () => {
    const own = (copy = "Copy") =>
      "<a id='ICFirstAnchor_win0'></a><a id='ptcphelppopupclosediv'></a>" +
      [
        ["COPYCONSOLE", copy],
        ["CLEARCONSOLE", "Clear"],
        ["HIDECONSOLE", "Hide"],
        ["CLOSECONSOLE", "Close"],
      ]
        .map(([id, value]) => `<input type='button' id='${id}' value='${value}'>`)
        .join("");
    expect(page(own() + text + button())).toBe("same");
    expect(page(own("I also agree") + text + button())).toBe("changed");
    const other = wrap(own() + text + button()).replaceAll("win0", "win6");
    expect(auditNoticePage(other, notice)).toBe("same");
  });

  it("ignores the student's name and PeopleSoft's own hidden help and images", () => {
    const hidden =
      "<div id='HelppopupDiv_win0'>t<table><tr><td id='HelppopupTitle_win0'>Help</td><td><a id='ptcphelppopupclosediv'><img src='x.gif' alt='Close' title='Close'></a></td></tr></table><div id='HelpdivpopupFrame_win0'>test</div></div>" +
      "<img id='processing' src='x.gif' alt='Processing... please wait' title='Processing... please wait'><img src='x.gif' alt=''>";
    const inner = hidden + text + button("title='Next set of data'");
    const after = "<div id='win0MOdivpopupFrame'>test</div>";
    const full = wrap(inner, after, "Example Report Title");
    expect(auditNoticePage(full, notice)).toBe("same");
    expect(auditNoticePage(full.replaceAll("win0", "win11"), notice)).toBe("same");
  });

  it.each<[string, string, string?, string?]>([
    ["words after it", `${text}<p>I also agree to something else.</p>${button()}`],
    ["words before it", `<p>No longer:</p>${text}${button()}`],
    ["another button label", text + button("", "Pay Now")],
    ["no notice at all", `<h1>Example Report Title</h1>${button()}`],
    ["part of the notice missing", text.replace("the limits", "") + button()],
    ["the notice twice", text + text + button()],
    ["a second copy of the button", text + button() + button()],
    ["another button", text + button() + "<input type='submit' value='I also agree'>"],
    ["a box to tick", text + button() + "<input type='checkbox' id='EXAMPLE_BOX'>"],
    ["words in another alphabet", `${text}<p>Я согласен</p>${button()}`],
    ["words in the button's title", text + button("title='I also agree to pay'")],
    ["words in the button's aria-label", text + button("aria-label=Pay")],
    ["words in an image", `${text}<img src='x.gif' alt='I also agree'>${button()}`],
    ["an unnamed image in the notice", area(`${body}<img src='x.gif'>`) + button()],
    ["an image on the button", text + button("", "View Example Report<img src='x.gif'>")],
    ["the notice outside its usual place", body + button()],
    ["a link to another page", text.replace("example.edu/guide", "example.edu/pay") + button()],
    ["a link to another site", text.replace("example.edu", "example.com") + button()],
    ["a second name", `${person()}${text}${button()}`],
    ["a help box with other words", `<div id='HelpdivpopupFrame_win0'>Pay</div>${text}${button()}`],
    ["another page title", text + button(), "", "Pay Now"],
    ["an empty list", `${text}<select id='X'></select>${button()}`],
    ["an empty text box", `${text}<textarea name='X'></textarea>${button()}`],
    ["an empty button", `${text}<button id='X'></button>${button()}`],
    ["an empty link", `${text}<a id='X' href='#'></a>${button()}`],
    ["a frame", `${text}<iframe src='/x'></iframe>${button()}`],
    [
      "an unknown hidden field",
      `${text}<input type='hidden' name='CONSENT_FLAG' value='Y'>${button()}`,
    ],
    [
      "a hidden field under two names",
      `${text}<input type='hidden' data-name='CONSENT_FLAG' name='ICType' value='Y'>${button()}`,
    ],
    [
      "words after an odd comment end",
      `${text}<!-- x --!><p>I also agree</p><!-- y -->${button()}`,
    ],
    ["words after an empty comment", `${text}<!--><p>I also agree</p><!-- y -->${button()}`],
    ["a comment that hides a script tag", `${text}<!--<script>--><p>I also agree</p>${button()}`],
    ["another form inside", `${text}${button()}<form name='x'></form><p>I also agree</p>`],
    ["a tag that never ends", `${text}${button()}<p title="I also agree`],
    ["words between loose brackets", `${text}< I ALSO AGREE TO PAY $500 >${button()}`],
    [
      "words after a comment start inside an attribute",
      `${text}<div class="<!--"><p>I also agree</p></div><p class="-->"></p>${button()}`,
    ],
    ["words in a tag named like a script", `${text}<script-x>I also agree</script-x>${button()}`],
    [
      "a box to tick with the id of a console button",
      `${text}<input type='checkbox' id='COPYCONSOLE' value='Copy'>${button()}`,
    ],
    [
      "a box to tick in place of the button",
      `${text}<input type='checkbox' id='EXAMPLE_BUTTON' value='View Example Report'>`,
    ],
    [
      "words after a comment start in its title",
      text + button(),
      "<p>I also agree</p>--></title>",
      "Example Report Title<!--",
    ],
    [
      "words between brackets in the button's label",
      `${text}<input type='button' id='EXAMPLE_BUTTON' value='View Example Report < AND PAY >'>`,
    ],
    ["words between brackets in a title", text + button("title='< I ALSO AGREE >'")],
    [
      "words between script tags inside attributes",
      `${text}<p class="<script>"></p><p>I also agree</p><p class="</script>"></p>${button()}`,
    ],
    ["a link with brackets in its address", text.replace("/guide", "/guide<x>") + button()],
    [
      "words after a script start inside a comment",
      `${text}<!--!><script>--><p>I also agree</p></script>${button()}`,
    ],
    [
      "words in a tag whose name has a no-break space",
      `${text}<script\u00a0x>I also agree</script>${button()}`,
    ],
  ])("refuses the page with %s", (_name, inner, after = "", title = "") => {
    expect(auditNoticePage(wrap(inner, after, title), notice)).toBe("changed");
  });

  // A browser shows the words here. Reading `<!--` as a comment would hide them.
  it.each([
    ["a script that holds a longer end tag", "<script>'</script-x><!--'</script>"],
    ["a style that holds a longer end tag", "<style></style.x><!--</style>"],
    ["an end tag inside a script's attribute", '<script class="</script>"><!--</script>'],
    ["a bracket inside a script's end tag", '<script></script class="><!--">'],
    ["a script inside a script's comment", "<script><!--<script></script><!--</script>"],
    ["an end tag without a name", "</ <!-- >"],
    ["a declaration", "<!x <!-- >"],
    ["a question mark tag", "<?x <!-- >"],
  ])("refuses the page with words after %s", (_name, before) => {
    expect(page(`${text}${before}<p>I also agree</p>-->${button()}`)).toBe("changed");
  });

  const whole = wrap(text + button(), "", "Example Report Title");

  it("accepts PeopleSoft's own navigation, in any window, and does not need it", () => {
    expect(auditNoticePage(whole, notice)).toBe("same");
    expect(auditNoticePage(whole.replaceAll("win0", "win18"), notice)).toBe("same");
    for (const part of [menu, tabs, crumbs, footer])
      expect(auditNoticePage(whole.replace(part, ""), notice)).toBe("same");
  });

  const option = "<option value='A'>Example Billing</option>";
  const last = "</tr></table></div><h1>";
  const swap = (from: string, to: string) => {
    const changed = whole.replace(from, () => to);
    expect(changed).not.toBe(whole);
    return auditNoticePage(changed, notice);
  };

  it.each<[string, string, string]>([
    ["a renamed menu item", "Example Billing", "Example Payments"],
    ["a new menu item", option, `${option}<option value='C'>Example Extra</option>`],
    ["a removed menu item", option, ""],
    ["an unclosed menu item", "Example Billing</option>", "Example Billing"],
    ["a renamed menu", "go to ...", "Jump to"],
    ["a renamed tab", "<span>Example Basket", "<span>Example Cart"],
    ["a new tab", last, `<td><a href='/x'><span>Example Extra</span></a></td>${last}`],
    ["a tab to another page", "EXAMPLE_MENU.EXAMPLE_BASKET.GBL", "EXAMPLE_MENU.EXAMPLE_X.GBL"],
    ["a tip on a tab", "<a onclick='x()' role='tab'", "<a title='Example tip' role='tab'"],
    ["a renamed image", "alt='Go' title='Go'", "alt='Open' title='Open this page'"],
    ["a renamed footer link", "Go to top</span>", "Back to top</span>"],
    ["a renamed breadcrumb", "'>Example Report Title</a>", "'>Example Report</a>"],
    ["another breadcrumb", "</li></ul>", "</li><li><a href='/x'>Example Home</a></li></ul>"],
  ])("accepts the navigation with %s", (_name, from, to) => {
    expect(swap(from, to)).toBe("same");
  });

  const inTabs = "<div id='PSTAB'>";
  it.each<[string, string, string]>([
    ["a name that holds other elements", "Synthetic Person", "<b>I also agree</b>"],
    ["loose words beside the tabs", inTabs, `${inTabs}I also agree`],
    ["loose words in a paragraph", inTabs, `${inTabs}<p>I also agree</p>`],
    ["loose words in the menu", "<select name=", "I also agree<select name="],
    ["loose words before the options", option, `I also agree${option}`],
    ["loose words between the options", option, `${option}I also agree`],
    ["loose words in the footer", "<div><img src='top.gif'", "<div>I also agree<img src='top.gif'"],
    ["loose words in the breadcrumb", "</li></ul>", "</li><li>I also agree</li></ul>"],
    ["a tip outside a link", inTabs, `${inTabs}<div title='I also agree'></div>`],
    ["loose words after a link inside a link", inTabs, `${inTabs}<a>x<a>y</a>I also agree</a>`],
    [
      "a link spread over two cells",
      inTabs,
      `${inTabs}<table><tr><td><a>x</td><td>I also agree</a></td></tr></table>`,
    ],
    ["a link that never ends", last, `<td><a href='/x'>I also agree</td>${last}`],
    ["an option outside the menu", inTabs, `${inTabs}<option>I also agree</option>`],
    ["a group of options", option, `<optgroup label='I also agree'>${option}</optgroup>`],
    ["a menu that never ends", "</select>", ""],
    ["a box to tick", inTabs, `${inTabs}<input type='checkbox'>`],
    ["a box to tick in a label", "go to ...", "<input type='checkbox'>I also agree"],
    ["an unknown hidden field", inTabs, `${inTabs}<input type='hidden' name='CONSENT_FLAG'>`],
    ["a text box", inTabs, `${inTabs}<textarea></textarea>`],
    ["a button", inTabs, `${inTabs}<button>Pay</button>`],
    ["a frame", inTabs, `${inTabs}<iframe src='/x'></iframe>`],
    ["an embedded object", inTabs, `${inTabs}<object data='/x'></object>`],
    ["a noscript part", inTabs, `${inTabs}<noscript>Pay</noscript>`],
    ["a form", inTabs, `${inTabs}<form></form>`],
    ["a second copy of the button", inTabs, `${inTabs}${button()}`],
    ["a container that never ends", last, "</tr></table><h1>"],
    ["the tabs under another id", "'PSTAB'", "'X'"],
    ["the tabs in another element", inTabs, "<span id='PSTAB'></span><div>"],
    ["the menu under another id", "'ACE_DERIVED_SSTSNAV_SSTS_MAIN_GOTO'", "'X'"],
    ["the footer under another id", "'win0divDERIVED_SSTSNAV_SSS_FOOTER_LINKS'", "'X'"],
    ["the breadcrumb under another id", "'pt_fakeBC'", "'X'"],
  ])("refuses the navigation with %s", (_name, from, to) => {
    expect(swap(from, to)).toBe("changed");
  });

  it("keeps the notice and its button word for word, apart from any navigation", () => {
    expect(swap("I understand the limits", "I accept the limits")).toBe("changed");
    expect(swap("https://example.edu/guide", "https://example.edu/pay")).toBe("changed");
    expect(swap("View Example Report", "View Example Bill")).toBe("changed");
    expect(swap(text, `<div id='PSTAB'>${text}</div>`)).toBe("changed");
    const bare = whole.replace(tabs, "");
    for (const part of [area(body), button()])
      expect(
        auditNoticePage(
          bare.replace(part, () => `<div id='PSTAB'>${part}</div>`),
          notice,
        ),
      ).toBe("changed");
  });

  it.each([
    ["menu", menu],
    ["tabs", tabs],
    ["breadcrumb", crumbs],
    ["footer", footer],
  ])("refuses the %s a second time, in the notice, or outside its container", (_name, part) => {
    const moved = (from: string, to: string) =>
      auditNoticePage(
        whole.replace(part, "").replace(from, () => to),
        notice,
      );
    const bare = part.replace(/ id='(?:ACE_|PSTAB|pt_fakeBC|win0div)[^']*'/g, "");
    expect(swap("<h1>", `${part}<h1>`)).toBe("changed");
    expect(moved("<h1>", `${part}<h1>`)).toBe("same");
    expect(moved("<h1>", `${bare}<h1>`)).toBe("changed");
    expect(moved(body, body + part)).toBe("changed");
    const empty = part.replace(/^(<\w+ id='[^']*'>)[^]*(<\/\w+>)$/, "$1$2");
    expect(swap("<h1>", `${empty}<h1>`)).toBe("changed");
  });

  it("accepts any page of a site whose address is the link's own text", () => {
    const own = {
      ...notice,
      text: "See www.example.edu/dates now.",
      links: [{ label: "www.example.edu/dates", url: "https://www.example.edu/dates" }],
    };
    const at = (href: string) =>
      auditNoticePage(
        wrap(area(`See ${guide(href, "www.example.edu/dates")} now.`) + button()),
        own,
      );
    expect(at("http://www.example.edu/dates/2026-2027/")).toBe("same");
    expect(at("https://www.example.com/dates")).toBe("changed");
    expect(at("javascript:void(0)")).toBe("changed");
  });

  it("refuses words after a comment start inside the doctype", () => {
    const html = wrap(text + button());
    const withDoctype = (doctype: string) =>
      auditNoticePage(html.replace("<!DOCTYPE html>", doctype), notice);
    expect(withDoctype("<!DOCTYPE html <!-- ><p>I also agree</p>-->>")).toBe("changed");
    expect(withDoctype("")).toBe("same");
  });

  it("is not changed by brackets inside a script or an attribute that is not shown", () => {
    const script = "<script>if (a<b && c>d) x('<p>');</script>";
    expect(page(script + text + button("onclick='if (a<b && c>d) x()'"))).toBe("same");
  });

  it("stays quick on nested and unclosed tags", () => {
    const started = performance.now();
    expect(page(text + button(), "<title>".repeat(20_000))).toBe("changed");
    const links = `<a href="https://example.edu/guide">`.repeat(20_000);
    const nested = `${links}Example guide${"</a>".repeat(20_000)}`;
    expect(page(area(body.replace(guide(), nested)) + button())).toBe("changed");
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  it("refuses words outside the form", () => {
    expect(page(text + button(), "<p>By continuing I also agree to pay.</p>")).toBe("changed");
  });
});

describe("PeopleSoft manifest validation", () => {
  it("rejects component names that could leave the component base", () => {
    const uo = getUniversity("uottawa");
    const sis = uo.sis!;
    if (sis.driver !== "peoplesoft_cs") throw new Error("expected PeopleSoft");
    for (const bad of ["../../logout", "a/b.GBL", "?cmd=logout", ""]) {
      expect(() =>
        registerUniversity({ ...uo, id: "test-ps-bad", sis: { ...sis, courseHistory: bad } }),
      ).toThrow(/component name/);
    }
    const { studentCenter: _omit, ...withoutCenter } = sis;
    expect(() =>
      registerUniversity({ ...uo, id: "test-ps-bad", sis: withoutCenter as never }),
    ).toThrow(/component name/);
    expect(() =>
      registerUniversity({ ...uo, id: "test-ps-bad", sis: { ...sis, origin: `${sis.origin}/` } }),
    ).toThrow(/bare origin/);
    expect(getUniversity("test-ps-bad" as never).id).toBe("carleton");
  });
});

describe("uOttawa manifest", () => {
  it("signs in through uoCampus and treats its SAML landing script as a hop, never logout", () => {
    const uo = getUniversity("uottawa");
    expect(sisEntryUrl(uo)).toBe(`${ORIGIN}${BASE}SA_LEARNER_SERVICES.SSS_STUDENT_CENTER.GBL`);
    expect(
      isSisHomeUrl(`${ORIGIN}${BASE}SA_LEARNER_SERVICES.SSS_STUDENT_CENTER.GBL`, "uottawa"),
    ).toBe(true);
    expect(isSisHomeUrl(`${ORIGIN}/psp/csprpr9www/?cmd=login`, "uottawa")).toBe(false);
    expect(isSisHomeUrl(`${ORIGIN}${BASE}X.GBL?cmd=logout`, "uottawa")).toBe(false);
    expect(
      isPlatformSignInCompleteUrl(
        `${ORIGIN}${BASE}SA_LEARNER_SERVICES.SSS_STUDENT_CENTER.GBL`,
        "uottawa",
        "banner_sis",
      ),
    ).toBe(true);
    expect(
      isSsoBouncePath(
        `${ORIGIN}/psc/csprpr9www/EMPLOYEE/SA/s/WEBLIB_PTBR.ISCRIPT1.FieldFormula.IScript_StartPage`,
      ),
    ).toBe(true);
    expect(isSsoLogoutUrl(`${ORIGIN}/psp/csprpr9www/EMPLOYEE/SA/?cmd=logout`)).toBe(true);
    // PeopleSoft's own sign-in form is a bounce on every slot, including the degree audit.
    expect(isSsoBouncePath(`${ORIGIN}/psp/csprpr9www/?cmd=login&languageCd=ENG`)).toBe(true);
    const ar = `${ORIGIN}${BASE}SA_LEARNER_SERVICES.SAA_SS_DPR_ADB.GBL`;
    expect(isPlatformSignInCompleteUrl(ar, "uottawa", "uachieve_audit")).toBe(true);
    expect(
      isPlatformSignInCompleteUrl(
        `${ORIGIN}/psp/csprpr9www/?cmd=login`,
        "uottawa",
        "uachieve_audit",
      ),
    ).toBe(false);
    expect(
      isPlatformSignInCompleteUrl(
        `${ORIGIN}/psc/csprpr9www/EMPLOYEE/SA/s/WEBLIB_PTBR.ISCRIPT1.FieldFormula.IScript_StartPage`,
        "uottawa",
        "uachieve_audit",
      ),
    ).toBe(false);
    // Carleton keeps its Banner behaviour.
    expect(sisEntryUrl(getUniversity("carleton"))).toBe(
      "https://ssoman.carleton.ca/ssomanager/c/SSB",
    );
  });
});

it("launches Sheridan SSO through myStudentCentre and waits for campus Fluid", () => {
  const uni = getUniversity("sheridan");
  const entry = "https://mystudentcentre.sheridancollege.ca/";
  const campus = "https://campus.sheridancollege.ca";
  const home = campus + "/psp/SHCOCP1D/EMPLOYEE/SA/c/NUI_FRAMEWORK.PT_LANDINGPAGE.GBL";
  expect(sisEntryUrl(uni)).toBe(entry);
  expect(uni.sis?.origin).toBe(campus);
  expect(isSisHomeUrl(entry, "sheridan")).toBe(false);
  expect(isSisHomeUrl(home, "sheridan")).toBe(true);
  expect(isSisHomeUrl(home.replace("/psp/", "/psc/"), "sheridan")).toBe(true);
  expect(isSisHomeUrl(home + "?cmd=login", "sheridan")).toBe(false);
  expect(isSisHomeUrl(home.replace(campus, "https://example.org"), "sheridan")).toBe(false);
  const sis = uni.sis;
  if (sis?.driver !== "peoplesoft_cs") throw new Error("expected PeopleSoft");
  expect(() => registerUniversity(uni)).not.toThrow();
  expect(() =>
    registerUniversity({ ...uni, sis: { ...sis, ssoEntryUrl: entry + "?next=x" } }),
  ).toThrow(/ssoEntryUrl/);
});

it("uses Sheridan program GPA and preserves zero without inferring credits from a term", () => {
  const html =
    "Program Cumulative GPA" +
    span("STATS_ENRL", "3.21") +
    span("STATS_TERM", "2.33") +
    span("DERIVED_SSS_GRD_SN_SSS_UNIT_DISP", "0.00") +
    span("DERIVED_SSS_GRD_SN_SSS_UNIT_DISP2", "3.80");
  const profile = parseSheridanProgramGrades(html);
  expect(profile).toMatchObject({ cumulativeGpa: 3.21, professionalGpa: 0, breadthGpa: 3.8 });
  expect(profile?.totalEarnedCredits).toBeUndefined();
  expect(parseSheridanProgramGrades(html.replace("3.21", "4.50"))).toBeNull();
  expect(parseSheridanProgramGrades(span("STATS_TERM", "3.33"))).toBeNull();
});

it("scores Sheridan history once per course and ignores cart and ongoing classes", () => {
  const row = (n: number, code: string, status: string, grade: string) =>
    span(`SSR_CLASS_BTN$${n}`, code) +
    span(`DERIVED_SSS_HST_SSR_CLASSNAME_LONG$83$$${n}`, "Sample class") +
    span(`DERIVED_SSR_FL_SS_MESSAGE_LONG$${n}`, n === 0 ? "Fall 2024" : "Winter 2025") +
    span(`DERIVED_SSS_HST_CRSE_GRADE_OFF$${n}`, grade) +
    span(`DERIVED_SSS_HST_UNT_TAKEN$${n}`, "3.00") +
    statusIcon(`DERIVED_SSS_HST_SSR_STATUS_LONG$${n}`, status);
  const uni = getUniversity("sheridan");
  expect(
    sheridanRegistrations(
      row(1, "TEST 10102AB", "In Progress", "") +
        row(2, "TEST 10103", "In Cart", "") +
        row(3, "TEST 10104", "Taken", "F"),
    ),
  ).toEqual([{ term: "Winter 2025", code: "TEST 10102AB", name: "Sample class" }]);
  const courses = parseSheridanCourseHistory(
    row(0, "TEST 10101", "Taken", "60") +
      row(1, "TEST 10101", "Taken", "90") +
      row(2, "TEST 10102AB", "In Progress", "") +
      row(3, "TEST 10103", "In Cart", "") +
      row(4, "TEST 10104", "Taken", "F") +
      row(5, "TEST 10105", "Taken", "S") +
      row(6, "TEST 10106", "Transfer", ""),
    {
      gradePoints: uni.gradePoints,
      failingGrades: uni.failingGrades!,
      zeroPointGrades: uni.zeroPointGrades!,
    },
  );
  expect(courses).toHaveLength(5);
  expect(courses[0]).toMatchObject({ repeatCode: "E", earnedCredits: 0, gpaHours: 0 });
  expect(courses[1]).toMatchObject({
    title: "Sample class",
    finalGrade: "90",
    earnedCredits: 3,
    qualityPoints: 12,
  });
  expect(computeCgpaSummary(courses, "sheridan")).toMatchObject({
    totalEarnedCredits: 9,
    totalGpaHours: 6,
    cumulativeGpa: 2,
  });
});

describe("Fluid Academic Progress", () => {
  it("restores a truncated Elective at the end of a semester heading", () => {
    const html =
      span("DERIVED_SAA_FL_SAA_DESCR80$0", "Semester A Electiv") +
      span("DERIVED_SAA_FL_DESCR$0", "Not Satisfied");
    for (const report of [html, html.replace("Electiv", "Elective")]) {
      expect(parsePeopleSoftAcademicRequirements(report).requirements).toMatchObject([
        { title: "Semester A Elective", status: "incomplete" },
      ]);
    }
  });
  const headings =
    span("DERIVED_SAA_FL_SAA_DESCR80$span$0", "Semester A") +
    span("DERIVED_SAA_FL_SAA_DESCR80$0", "Semester A") +
    span("DERIVED_SAA_FL_SAA_DESCR80$span$1", "Semester B");
  const first = span("DERIVED_SAA_FL_DESCR$0", "Satisfied");
  const second = span("DERIVED_SAA_FL_DESCR$1", "Not Satisfied");
  it("reads official program percentages without treating them as credits or GPA", () => {
    const program =
      span("DERIVED_SAA_FL_SAA_DESCR80$3", "DEMO - Sample Program") +
      span("DERIVED_SAA_FL_SAA_DESCR1$3", "Units Completed 50%") +
      span("DERIVED_SAA_FL_SAA_DESCR2$3", "Courses Completed 40%");
    const audit = parsePeopleSoftAcademicRequirements(program + headings + first + second);
    expect(audit).toMatchObject({
      program: "DEMO - Sample Program",
      unitsCompletedPercent: 50,
      coursesCompletedPercent: 40,
    });
    expect(audit.earnedCredits).toBeUndefined();
    expect(audit.overallGpa).toBeUndefined();
  });
  it("uses Sheridan SSO but reads the detailed report from the campus origin", () => {
    const uni = getUniversity("sheridan");
    expect(auditEntryUrl(uni)).toBe("https://mystudentcentre.sheridancollege.ca/");
    expect(uni.audit).toMatchObject({
      origin: "https://campus.sheridancollege.ca",
      academicRequirements: "SAA_STUDENT_FL.SAA_ACAD_PROG_FL.GBL?Page=SAA_ACAD_PROG_FL",
    });
    expect(
      isPlatformSignInCompleteUrl(
        "https://campus.sheridancollege.ca/psp/SHCOCP1D/EMPLOYEE/SA/c/NUI_FRAMEWORK.PT_LANDINGPAGE.GBL",
        "sheridan",
        "uachieve_audit",
      ),
    ).toBe(true);
    expect(isPlatformSignInCompleteUrl(auditEntryUrl(uni)!, "sheridan", "uachieve_audit")).toBe(
      false,
    );
  });
  it("pairs semester headings with explicit statuses by row, ignoring duplicate wrappers", () => {
    expect(parsePeopleSoftAcademicRequirements(headings + second + first).requirements).toEqual([
      { title: "Semester A", status: "complete", remainingCourses: [] },
      { title: "Semester B", status: "incomplete", remainingCourses: [] },
    ]);
  });
  it("does not infer a status from a heading, an unmatched row or unknown text", () => {
    for (const html of [
      headings,
      headings + first + span("DERIVED_SAA_FL_DESCR$2", "Satisfied"),
      headings + first + span("DERIVED_SAA_FL_DESCR$1", "Unknown"),
    ])
      expect(parsePeopleSoftAcademicRequirements(html).requirements).toEqual([]);
  });
});

describe("TMU manifest", () => {
  const TMU = "https://sis.torontomu.ca/psc/csprd/EMPLOYEE/SA/c/";

  it("enters MyServiceHub at the Student Center and treats the CAS SAML hop as sign-in", () => {
    const tmu = getUniversity("tmu");
    // Sign-in starts where the portal starts it: CAS, with the launch script as the service.
    const launch =
      "https://sis.torontomu.ca/psp/csprd/EMPLOYEE/SA/s/WEBLIB_RYERSON.FUNCLIB_01.FieldFormula.IScript_LaunchPage";
    expect(sisEntryUrl(tmu)).toBe(
      `https://cas.torontomu.ca/login?service=${encodeURIComponent(launch)}`,
    );
    // The launch script is a hop, the Fluid home page it redirects to is the landing.
    expect(isSsoBouncePath(`${launch}?ticket=ST-1-x`)).toBe(true);
    expect(isSisHomeUrl(`${launch}?ticket=ST-1-x`, "tmu")).toBe(false);
    expect(isSisHomeUrl(`${TMU}NUI_FRAMEWORK.PT_LANDINGPAGE.GBL?Blackboard=true`, "tmu")).toBe(
      true,
    );
    expect(
      isSisHomeUrl(
        `${TMU}SA_LEARNER_SERVICES.SSS_STUDENT_CENTER.GBL?cmd=login&errorCode=999`,
        "tmu",
      ),
    ).toBe(false);
    const sis = tmu.sis!;
    if (sis.driver !== "peoplesoft_cs") throw new Error("expected PeopleSoft");
    for (const bad of [
      "https://example.com/login?service=x",
      "http://cas.torontomu.ca/login?service=x",
      "https://cas.torontomu.ca/logout",
      `${TMU}X.GBL?cmd=logout`,
    ]) {
      expect(() =>
        registerUniversity({ ...tmu, id: "test-ps-entry", sis: { ...sis, ssoEntryUrl: bad } }),
      ).toThrow(/ssoEntryUrl/);
    }
    expect(getUniversity("test-ps-entry" as never).id).toBe("carleton");
    expect(() => registerUniversity(tmu)).not.toThrow();
    expect(isSisHomeUrl(`${TMU}SA_LEARNER_SERVICES.SSR_SSENRL_LIST.GBL`, "tmu")).toBe(true);
    expect(
      isPlatformSignInCompleteUrl(
        `${TMU}SA_LEARNER_SERVICES.SSS_STUDENT_CENTER.GBL`,
        "tmu",
        "banner_sis",
      ),
    ).toBe(true);
    // The Fluid home page MyServiceHub opens in a pop-up is on the same component base.
    expect(isSisHomeUrl(`${TMU}NUI_FRAMEWORK.PT_LANDINGPAGE.GBL`, "tmu")).toBe(true);
    expect(isSisHomeUrl("https://sis.torontomu.ca/saml/sp", "tmu")).toBe(false);
    expect(isSisHomeUrl("https://my.torontomu.ca/uPortal/f/myservicehub/", "tmu")).toBe(false);
    expect(isPlatformSignInCompleteUrl("https://cas.torontomu.ca/login", "tmu", "banner_sis")).toBe(
      false,
    );
  });

  it("reads three-digit course numbers and four-letter subjects from a MyServiceHub schedule", () => {
    const html = form(
      "SSR_SSENRL_LIST",
      `${span("DERIVED_REGFRM1_SSR_STDNTKEY_DESCR$11$", "Winter 2027 | Undergraduate | Toronto Met U")}
${course(
  0,
  "SYN 101 - Synthetic Fundamentals",
  "Enrolled",
  meetingRow(0, {
    nbr: "3001",
    sec: "011",
    comp: "Lecture",
    sched: "Tu 10:00AM - 12:00PM",
    loc: "EXM01 Theatre",
    instr: "Pat Example",
    dates: "01/11/2027 - 04/23/2027",
  }) +
    meetingRow(1, {
      nbr: "3002",
      sec: "012",
      comp: "Laboratory",
      sched: "TBA",
      loc: "TBA",
      instr: "Staff",
      dates: "01/11/2027 - 04/23/2027",
    }),
)}
${course(
  1,
  "SYNT 801 - Principles of Examples",
  "Enrolled",
  meetingRow(2, {
    nbr: "3003",
    sec: "021",
    comp: "Lecture",
    sched: "MoTh 2:00PM - 3:00PM",
    loc: "EXM 204",
    instr: "Sam Sample",
    dates: "01/11/2027 - 04/23/2027",
  }),
)}`,
    );
    const { term, courses } = parsePeopleSoftClassSchedule(
      html,
      (code) => `course_${code.replace(" ", "")}` as CourseId,
    );
    expect(term).toMatchObject({ label: "Winter 2027", code: "20271" });
    expect(courses.map((c) => [c.courseCode, c.title])).toEqual([
      ["SYN 101", "Synthetic Fundamentals"],
      ["SYNT 801", "Principles of Examples"],
    ]);
    expect(
      courses.flatMap((c) => c.meetings).map((m) => `${m.id} ${m.section} ${m.day} ${m.startTime}`),
    ).toEqual([
      "mtg_3001_Tue_1000 011 Tue 10:00",
      "mtg_3003_Mon_1400 021 Mon 14:00",
      "mtg_3003_Thu_1400 021 Thu 14:00",
    ]);
    expect(courses[0]!.meetings[0]).toMatchObject({
      courseId: "course_SYN101",
      location: "EXM01 Theatre",
      startDate: "2027-01-11",
      endDate: "2027-04-23",
    });
  });
});

describe("parsePeopleSoftClassSchedule on hostile input", () => {
  it("stays linear on many unclosed group headers", { timeout: 2_000 }, () => {
    const html = '<td class="PAGROUPDIVIDER">'.repeat(100_000);
    expect(parsePeopleSoftClassSchedule(html, (code) => code as CourseId).courses).toEqual([]);
  });

  it("stays linear on many unclosed date cells", { timeout: 2_000 }, () => {
    const cells = Array.from({ length: 8_000 }, (_, n) => `<span id='MTG_DATES$${n}'>`).join("");
    const html = `<td class='PAGROUPDIVIDER'>ABC 1001 - Example</td>${cells}`;
    expect(parsePeopleSoftClassSchedule(html, (code) => code as CourseId).courses).toHaveLength(1);
  });

  it("stays linear on many unclosed Fluid date cells", { timeout: 2_000 }, () => {
    const cells = Array.from(
      { length: 4_000 },
      (_, n) => `<span id="DERIVED_SSR_FL_SSR_ST_END_DT${n % 40}$${Math.floor(n / 40)}">04/01/2027`,
    ).join("");
    expect(parsePeopleSoftClassSchedule(cells, (code) => code as CourseId).courses).toEqual([]);
  });

  it("stays linear on many unclosed td tags", { timeout: 2_000 }, () => {
    const html = "<td".repeat(100_000);
    expect(parsePeopleSoftClassSchedule(html, (code) => code as CourseId).courses).toEqual([]);
  });

  it("credits non-GPA pass and credit designations on posted grades", () => {
    const western = getUniversity("western");
    const html = `<form name="win0">
      <select id="DERIVED_AA3_DERIVED_STERM"><option value="a" selected="selected">2025 Fall/Winter</option></select>
      <span id="WSA_ENROLMNT_SUBJECT$0">EXAMPLE</span><span id="WSA_ENROLMNT_CATALOG_NBR$0">1000A</span>
      <span id="WSA_ENROLMNT_CRSE_GRADE_OFF$0">P</span><span id="WSA_ENROLMNT_UNT_TAKEN$0">0.50</span>
      <span id="WSA_ENROLMNT_SUBJECT$1">EXAMPLE</span><span id="WSA_ENROLMNT_CATALOG_NBR$1">1001B</span>
      <span id="WSA_ENROLMNT_CRSE_GRADE_OFF$1">CR</span><span id="WSA_ENROLMNT_UNT_TAKEN$1">0.50</span>
      <span id="WSA_ENROLMNT_SUBJECT$2">EXAMPLE</span><span id="WSA_ENROLMNT_CATALOG_NBR$2">1002</span>
      <span id="WSA_ENROLMNT_CRSE_GRADE_OFF$2">082</span><span id="WSA_ENROLMNT_UNT_TAKEN$2">1.00</span>
    </form>`;
    const rows = parsePeopleSoftPostedGrades(html, {
      gradePoints: western.gradePoints,
      failingGrades: western.failingGrades ?? ["F"],
      zeroPointGrades: western.zeroPointGrades ?? [],
      creditGrades: western.creditGrades ?? [],
      percentGrades: western.percentGrades,
    });
    expect(rows?.map((r) => [r.finalGrade, r.earnedCredits, r.gpaHours])).toEqual([
      ["P", 0.5, 0],
      ["CR", 0.5, 0],
      ["82", 1, 1],
    ]);
  });
});

describe("PeopleSoft Fluid multi-window and Academic Records", () => {
  it("recognizes PeopleSoft (40,20) component authorization errors and dynamic window suffixes", () => {
    expect(
      isPeopleSoftNotAuthorized(
        "<div>You are not authorized to access this component. (40,20)</div>",
      ),
    ).toBe(true);
    expect(
      matchesPeopleSoftComponentBase(
        "/psc/ps_9/EMPLOYEE/SA/c/SSR_STUDENT_FL.SSR_MD_SP_FL.GBL",
        "/psc/ps/EMPLOYEE/SA/c/",
      ),
    ).toBe(true);
    expect(
      matchesPeopleSoftComponentBase(
        "/psc/ps_19/EMPLOYEE/SA/c/SSR_STUDENT_ACAD_REC_FL.SSR_MD_ACAD_REC_FL.GBL",
        "/psc/ps/EMPLOYEE/SA/c/",
      ),
    ).toBe(true);
    expect(
      matchesPeopleSoftComponentBase(
        "/psc/ps_newwin/EMPLOYEE/SA/c/SSR_STUDENT_FL.SSR_COMPONENT_FL.GBL",
        "/psc/ps/EMPLOYEE/SA/c/",
      ),
    ).toBe(true);
    expect(
      matchesPeopleSoftComponentBase(
        "/psc/ps_evil/EMPLOYEE/SA/c/SSR_STUDENT_FL.SSR_MD_SP_FL.GBL",
        "/psc/ps/EMPLOYEE/SA/c/",
      ),
    ).toBe(false);
    expect(
      matchesPeopleSoftComponentBase(
        "/psp/ps/EMPLOYEE/SA/c/SSR_STUDENT_FL.SSR_MD_SP_FL.GBL",
        "/psc/ps/EMPLOYEE/SA/c/",
      ),
    ).toBe(false);
  });

  it("extracts Fluid detail targets and Fluid clickable term picker rows", () => {
    const shell = `<iframe src="https://studenterp.example.invalid/psc/ps_19/EMPLOYEE/SA/c/SSR_STUDENT_FL.SSR_COMPONENT_FL.GBL?Page=SSR_CRSE_HIST_FL&amp;NavColl=true"></iframe>`;
    expect(findFluidTargetPath(shell, "SSR_CRSE_HIST_FL")).toBe(
      "/psc/ps_19/EMPLOYEE/SA/c/SSR_STUDENT_FL.SSR_COMPONENT_FL.GBL?Page=SSR_CRSE_HIST_FL&NavColl=true",
    );

    const picker = `<form name="win0">
      <tr id="SSR_CSTRMPRV_VW$0_row_0"><td>Winter 2026</td></tr>
      <tr id="SSR_CSTRMPRV_VW$0_row_1"><td>Fall 2025</td></tr>
    </form>`;
    expect(parsePeopleSoftTermOptions(picker)).toEqual([
      {
        radioName: "",
        value: "0",
        action: "SSR_CSTRMPRV_VW$0_row_0",
        label: "Winter 2026",
        term: { season: "winter", year: 2026, code: "20261", label: "Winter 2026" },
      },
      {
        radioName: "",
        value: "1",
        action: "SSR_CSTRMPRV_VW$0_row_1",
        label: "Fall 2025",
        term: { season: "fall", year: 2025, code: "20259", label: "Fall 2025" },
      },
    ]);
  });

  it("parses Fluid Course History ps_grid-flex tables with Seneca grading rules", () => {
    const html = `<table class="ps_grid-flex" id="SSR_CRSE_HIST$scroll$0">
      <thead><tr><th>Course</th><th>Description</th><th>Term</th><th>Grade</th><th>Units</th><th>Status</th></tr></thead>
      <tbody>
        <tr class="ps_grid-row"><td>IPC144</td><td>Intro to C</td><td>Fall 2025</td><td>A+</td><td>3.00</td><td>Taken</td></tr>
        <tr class="ps_grid-row"><td>ULI101</td><td>Intro to UNIX</td><td>Fall 2025</td><td>B+</td><td>3.00</td><td>Taken</td></tr>
        <tr class="ps_grid-row"><td>COM101</td><td>Communicating Across Contexts</td><td>Fall 2025</td><td>DNC</td><td>3.00</td><td>Taken</td></tr>
        <tr class="ps_grid-row"><td>MAT101</td><td>Applied Math</td><td>Fall 2025</td><td>DNA</td><td>3.00</td><td>Taken</td></tr>
        <tr class="ps_grid-row"><td>WTP100</td><td>Work Term Prep</td><td>Fall 2025</td><td>SAT</td><td>1.00</td><td>Taken</td></tr>
        <tr class="ps_grid-row"><td>OOP244</td><td>Object Oriented Programming</td><td>Winter 2026</td><td></td><td>3.00</td><td>In Progress</td></tr>
      </tbody>
    </table>`;
    const rows = parsePeopleSoftCourseHistory(html, {
      gradePoints: { "A+": 4, A: 4, "B+": 3.5, B: 3, "C+": 2.5, C: 2, "D+": 1.5, D: 1, F: 0 },
      failingGrades: ["F", "DNA", "DNC", "UN"],
      zeroPointGrades: ["DNA"],
      creditGrades: ["SAT"],
    });
    expect(rows).toHaveLength(5);
    expect(
      rows.map((r) => [r.courseCode, r.finalGrade, r.earnedCredits, r.gpaHours, r.qualityPoints]),
    ).toEqual([
      ["IPC 144", "A+", 3, 3, 12],
      ["ULI 101", "B+", 3, 3, 10.5],
      ["COM 101", "DNC", 0, 0, 0],
      ["MAT 101", "DNA", 0, 3, 0],
      ["WTP 100", "SAT", 1, 0, 0],
    ]);
  });

  it("parses Fluid class schedules with compact course codes and abbreviated days", () => {
    const html = `<div id="win0divSSR_SBJCT_LVL1_row$0">
      <h2><a id="DERIVED_SSR_FL_SSR_SCRTAB_DTLS$0">IPC144 - Intro to Programming</a></h2>
      ${span("DERIVED_SSR_FL_SSR_DRV_STAT$392$$0", "Enrolled")}
      <table><tbody><tr>
        <td><a id="DERIVED_SSR_FL_SSR_SBJ_CAT_NBR$355$$0">Section NAA LEC 2412</a></td>
        <td>${span("DERIVED_SSR_FL_SSR_ST_END_DT1$0", "2026/01/05 - 2026/04/17")}</td>
        <td>${span("DERIVED_SSR_FL_SSR_DAYS1$0", "MoWe")}${span("DERIVED_SSR_FL_SSR_DAYSTIMES1$0", "9:50AM - 11:35AM")}</td>
        <td>${span("DERIVED_SSR_FL_SSR_DRV_ROOM1$0", "Newnham B2050")}</td>
      </tr></tbody></table>
    </div>`;
    const parsed = parsePeopleSoftClassSchedule(
      html,
      (c) => `course_${c.replace(" ", "")}` as CourseId,
    );
    expect(parsed.courses).toHaveLength(1);
    expect(parsed.courses[0]).toMatchObject({
      courseCode: "IPC 144",
      title: "Intro to Programming",
    });
    expect(
      parsed.courses[0]!.meetings.map((m) => [m.day, m.startTime, m.endTime, m.location]),
    ).toEqual([
      ["Mon", "09:50", "11:35", "Newnham B2050"],
      ["Wed", "09:50", "11:35", "Newnham B2050"],
    ]);
  });

  it(
    "stays linear in findFluidTargetPath on hostile HTML and excludes Fluid repeat prior attempts",
    { timeout: 2_000 },
    () => {
      const hostile = "/psc/a".repeat(25_000);
      expect(findFluidTargetPath(hostile, "SSR_CRSE_HIST_FL")).toBeNull();

      const dupHtml = `<div>
        <span id="SSR_CRSE_HIST_FL_CRSE_NAME$0">IPC144</span>
        <span id="DERIVED_SSR_FL_SSR_CRSE_DESCR$0">IPC144</span>
        <span id="SSR_CRSE_INFO_V_SSR_TERM_DESCR$0">Fall 2025</span>
        <span id="SSR_CRSE_INFO_V_CRSE_GRADE_OFF$0">A</span>
        <span id="SSR_CRSE_INFO_V_UNT_TAKEN$0">3.00</span>
      </div>`;
      const rules = {
        gradePoints: { "A+": 4, A: 4, F: 0 },
        failingGrades: ["F"],
        zeroPointGrades: [],
      };
      expect(parsePeopleSoftCourseHistory(dupHtml, rules)).toHaveLength(1);

      const gridHtml = `<table class="ps_grid-flex">
        <tr><th>Course</th><th>Description</th><th>Term</th><th>Grade</th><th>Units</th><th>Repeat</th></tr>
        <tr><td>IPC144</td><td>Intro to C</td><td>Fall 2024</td><td>F</td><td>3.00</td><td>R - Prior attempt</td></tr>
        <tr><td>IPC144</td><td>Intro to C</td><td>Winter 2025</td><td>A</td><td>3.00</td><td></td></tr>
      </table>`;
      const gridRows = parsePeopleSoftCourseHistory(gridHtml, rules);
      expect(gridRows.map((r) => [r.finalGrade, r.earnedCredits, r.gpaHours])).toEqual([
        ["F", 0, 0],
        ["A", 3, 3],
      ]);
    },
  );
});

describe("TMU audit notice", () => {
  const { audit } = getUniversity("tmu");
  const notice = audit?.driver === "peoplesoft_cs" ? audit.notice : undefined;

  it("fits in the student's saved agreement", () => {
    const agreement = {
      universityId: "tmu" as const,
      text: notice!.text,
      acceptedAt: "2026-12-30T12:00:00.000Z",
    };
    expect(AppSettingsSchema.parse({ acceptedAuditNotice: agreement }).acceptedAuditNotice).toEqual(
      agreement,
    );
  });

  it("tells the student what to read first, with its links", () => {
    expect(notice!.text).toContain("BEFORE PROCEEDING");
    expect(notice!.links).toHaveLength(2);
    for (const { label } of notice!.links!) expect(notice!.text).toContain(label);
  });
});
