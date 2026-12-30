import { describe, expect, it } from "vitest";
import type { CourseId } from "@hayzen/contracts";
import { computeCgpaSummary } from "./cgpa.js";
import {
  buildPeopleSoftPostback,
  findFluidTargetPath,
  findPeopleSoftAction,
  isPeopleSoftNotAuthorized,
  isPeopleSoftSessionExpired,
  isUpcomingPeopleSoftTerm,
  matchesPeopleSoftComponentBase,
  parsePeopleSoftAcademicRequirements,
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
  rankPeopleSoftTerms,
} from "./peoplesoft.js";
import { getUniversity, isSisHomeUrl, registerUniversity, sisEntryUrl } from "./universities.js";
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

describe("PeopleSoft academic requirements", () => {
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
