import { getUniversity } from "@hayzen/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PortalFetchResult, SemesterStore } from "../interfaces.js";
import { syncPeopleSoftSis, type PeopleSoftSyncContext } from "./peoplesoft-sync.js";

const byClass = "DERIVED_SSR_FL_SSR_VW_CLSCHD_OPT";
const result = (html: string): PortalFetchResult => ({
  status: 200,
  html,
  finalUrl: "https://student.uwo.ca/",
  redirectedToSso: false,
});

function syncContext(
  fetchPortalPage: PeopleSoftSyncContext["fetchPortalPage"],
  universityId = "western",
) {
  const uni = getUniversity(universityId);
  const applySisSync = vi.fn<SemesterStore["applySisSync"]>().mockResolvedValue({
    meetingsSynced: 1,
    examsSynced: 0,
    transcriptCoursesSynced: 0,
  });
  const saveConnection = vi.fn<SemesterStore["saveConnection"]>();
  const ctx: PeopleSoftSyncContext = {
    store: { applySisSync, saveConnection } as unknown as SemesterStore,
    fetchPortalPage,
    universityId: uni.id,
    uni,
    syncedAt: "2027-01-10T12:00:00Z",
    emit: vi.fn(),
    lookupCourseId: () => undefined,
    normCode: (code) => code.replace(/\s/g, ""),
  };
  const sis = uni.sis;
  if (sis?.driver !== "peoplesoft_cs") throw new Error("Expected a PeopleSoft manifest");
  return { ctx, sis, applySisSync, saveConnection };
}

const byClassPage = `<input type="radio" id="${byClass}" value="L" checked="checked">
<div id="win0divSSR_SBJCT_LVL1_row$0">
  <a id="DERIVED_SSR_FL_SSR_SCRTAB_DTLS$0">EXAMPLE 1001B Example Class</a>
  <span id="DERIVED_SSR_FL_SSR_DRV_STAT$392$$0">Enrolled</span>
  <a id="DERIVED_SSR_FL_SSR_SBJ_CAT_NBR$355$$0">Section 100 LEC 12345</a>
  <span id="DERIVED_SSR_FL_SSR_DAYS1$0">Days: Tuesday</span>
  <span id="DERIVED_SSR_FL_SSR_DAYSTIMES1$0">Times: 1:30PM to 2:30PM</span>
</div>`;

describe("Western timetable sync", () => {
  it("switches to By Class and saves meetings, posted grades, and the empty holds list", async () => {
    const fetchPortalPage = vi.fn<PeopleSoftSyncContext["fetchPortalPage"]>();
    const { ctx, sis, applySisSync } = syncContext(fetchPortalPage);
    const path =
      "/psc/heprdweb/EMPLOYEE/SA/c/SSR_STUDENT_FL.SSR_COMPONENT_FL.GBL?Page=SSR_VW_CLASS_FL&NavColl=true";
    const formPath = `${path}&ICAJAX=1&ICAGTarget=start`;
    fetchPortalPage
      .mockResolvedValueOnce(
        result(`<form name="win0" action="${sis.origin}${formPath}"><input type="hidden" name="ICStateNum" value="4">
        <input type="radio" id="${byClass}" value="L"></form>`),
      )
      .mockResolvedValueOnce(result(byClassPage))
      .mockResolvedValueOnce(
        result(`<select id="DERIVED_AA3_DERIVED_STERM"><option selected value="synthetic">2026 Fall/Winter</option></select>
        <span id="WSA_ENROLMNT_SUBJECT$0">EXAMPLE</span><span id="WSA_ENROLMNT_CATALOG_NBR$0">1001B</span>
        <span id="WSA_ENROLMNT_CRSE_GRADE_OFF$0">087</span><span id="WSA_ENROLMNT_UNT_TAKEN$0">0.50</span>`),
      )
      .mockResolvedValueOnce(
        result(`<span id="PANEL_TITLElbl">Holds</span>
        <div id="win0divSCC_HOLD_VW_FL1rowcnt$0">1 row</div><div id="win0divSCC_HOLD_VW_FL1$grid$0">
        <a id="HOLD1$0">Select Hold</a><span id="SCC_HOLD_VW_FL_DESCR3$56$$0">&nbsp;</span></div>`),
      )
      .mockResolvedValueOnce(
        result(`<span id="app_label">Academic Program</span>
        <div id="win0divDERIVED_SSSACAD_HTMLAREA1">
        <span id="#ICSetFieldSSS_MY_ACAD.TREECNTRLFIELD1.S2">Career - Undergraduate (Year 3)</span>
        <span id="#ICSetFieldSSS_MY_ACAD.TREECNTRLFIELD1.S3">Program - Example Faculty</span>
        <span id="#ICSetFieldSSS_MY_ACAD.TREECNTRLFIELD1.S4">Degree/M - Example Degree</span></div>`),
      )
      .mockResolvedValueOnce(
        result(`<select id="DERIVED_AA3_DERIVED_STERM"><option selected value="synthetic">2025 Fall/Winter</option></select>
        <span id="UWO_GRD_HIST_V2_EFFDT$0">2026/06/01</span><span id="UWO_GRD_HIST_V2_GRADE_REVIEW$0">EX</span>
        <span id="UWO_GRD_HIST_V2_CUR_GPA$0">79.50</span><span id="UWO_GRD_HIST_V2_CUM_GPA$0">81.25</span>`),
      );
    await syncPeopleSoftSis(ctx, sis, undefined);
    expect(fetchPortalPage).toHaveBeenCalledTimes(6);
    expect(fetchPortalPage.mock.calls[0]?.[1]).toMatchObject({
      entryUrl: expect.stringContaining("NUI_FRAMEWORK.PT_AGSTARTPAGE_NUI.GBL"),
      method: "GET",
      path,
    });
    expect(fetchPortalPage.mock.calls[1]?.[1]).toMatchObject({ method: "POST", path: formPath });
    expect(fetchPortalPage.mock.calls[3]?.[1]).toMatchObject({
      method: "GET",
      path: `${sis.componentBase}SCC_TASKS_FL.SCC_TASK_HOLDS_FL.GBL`,
    });
    const body = new URLSearchParams(fetchPortalPage.mock.calls[1]?.[1].body);
    expect(body.get("ICAction")).toBe(byClass);
    expect(body.get(byClass)).toBe("L");
    expect(body.get("ICStateNum")).toBe("4");
    expect(applySisSync).toHaveBeenCalledWith(
      expect.objectContaining({
        meetings: [
          expect.objectContaining({ courseCode: "EXAMPLE 1001B", day: "Tue", startTime: "13:30" }),
        ],
        transcript: [expect.objectContaining({ termLabel: "2026 Fall/Winter", finalGrade: "87" })],
        holds: [],
        holdsSynced: true,
        profile: {
          registrationWindows: [],
          program: "Example Degree",
          college: "Example Faculty",
          level: "Undergraduate (Year 3)",
          progression: {
            termLabel: "2025 Fall/Winter",
            effectiveDate: "2026-06-01",
            reviewCode: "EX",
            termAverage: 79.5,
            cumulativeAverage: 81.25,
          },
        },
      }),
    );
  });

  it("reads every listed grades session and never files stale rows under another one", async () => {
    const listed = {
      a: "2024 Fall/Winter",
      b: "2025 Summer",
      c: "2025 Fall/Winter",
      d: "2026 Fall/Winter",
    };
    const gradesPage = (selected: string, state: number, course: string) =>
      result(`<form name="win0" action="/psc/heprdweb/EMPLOYEE/SA/c/UWO_RECORDS_UP2.WSA_ES_GRADE_LIST.GBL">
        <input type="hidden" name="ICStateNum" value="${state}">
        <select id="DERIVED_AA3_DERIVED_STERM"><option value="">&nbsp;</option>${Object.entries(
          listed,
        )
          .map(
            ([v, l]) =>
              `<option value="${v}  1"${v === selected ? ' selected="selected"' : ""}>${l}</option>`,
          )
          .join("")}</select>
        <span id="WSA_ENROLMNT_SUBJECT$0">EXAMPLE</span><span id="WSA_ENROLMNT_CATALOG_NBR$0">${course}</span>
        <span id="WSA_ENROLMNT_CRSE_GRADE_OFF$0">080</span><span id="WSA_ENROLMNT_UNT_TAKEN$0">1.00</span></form>`);
    const posts: Array<Record<string, string>> = [];
    let state = 1;
    const fetchPortalPage = vi.fn<PeopleSoftSyncContext["fetchPortalPage"]>(
      async (_id, { path, method, body }) => {
        if (!path.includes("UWO_RECORDS_UP2")) return result(byClassPage);
        state++;
        if (method !== "POST") return gradesPage("d", state, "4000");
        const post = Object.fromEntries(new URLSearchParams(body));
        expect(post.ICStateNum).toBe(String(state - 1));
        posts.push(post);
        const session = post.DERIVED_AA3_DERIVED_STERM![0]!;
        // 2025 Summer changes the dropdown but still shows the previous session's rows.
        if (post.ICAction !== "DERIVED_AA2_DERIVED_LINK3")
          return gradesPage(session, state, "4000");
        return gradesPage(session, state, session === "c" ? "3000" : "1000");
      },
    );
    const { ctx, sis, applySisSync } = syncContext(fetchPortalPage);
    await syncPeopleSoftSis(ctx, sis, undefined);
    expect(posts.map((p) => [p.ICAction, p.DERIVED_AA3_DERIVED_STERM])).toEqual([
      ["DERIVED_AA2_DERIVED_LINK3", "a  1"],
      ["DERIVED_AA2_DERIVED_LINK3", "b  1"],
      ["DERIVED_AA2_DERIVED_LINK3", "c  1"],
    ]);
    const saved = applySisSync.mock.calls[0]![0];
    expect(saved.transcript.map((c) => [c.termLabel, c.courseCode])).toEqual([
      ["2026 Fall/Winter", "EXAMPLE 4000"],
      ["2024 Fall/Winter", "EXAMPLE 1000"],
      ["2025 Fall/Winter", "EXAMPLE 3000"],
    ]);
    expect(saved.sources.filter((s) => s.kind === "banner_grades")).toHaveLength(3);
    expect(ctx.emit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        phase: "done",
        message: expect.stringContaining(
          "Could not read grades for 2025 Summer (the page repeated another session's grades).",
        ),
      }),
    );
  });

  it("leaves stored data alone when the navigation shell contains no timetable", async () => {
    const fetchPortalPage = vi
      .fn<PeopleSoftSyncContext["fetchPortalPage"]>()
      .mockResolvedValue(result("<title>Course Registration</title>"));
    const { ctx, sis, applySisSync, saveConnection } = syncContext(fetchPortalPage);
    await syncPeopleSoftSis(ctx, sis, undefined);
    expect(applySisSync).not.toHaveBeenCalled();
    expect(saveConnection).toHaveBeenCalledWith(expect.objectContaining({ state: "error" }));
  });

  it("reports needs_reauth instead of connected if the session expires on a supplementary page", async () => {
    const fetchPortalPage = vi.fn<PeopleSoftSyncContext["fetchPortalPage"]>(
      async (_id, { path }) => {
        if (path.includes("UWO_RECORDS_UP2")) {
          return result(
            `<select id="DERIVED_AA3_DERIVED_STERM"><option selected value="synthetic">2026 Fall/Winter</option></select>
            <span id="WSA_ENROLMNT_SUBJECT$0">EXAMPLE</span><span id="WSA_ENROLMNT_CATALOG_NBR$0">1001B</span>
            <span id="WSA_ENROLMNT_CRSE_GRADE_OFF$0">087</span><span id="WSA_ENROLMNT_UNT_TAKEN$0">0.50</span>`,
          );
        }
        if (path.includes("SSS_MY_ACAD")) {
          return {
            html: "<html><title>Sign In</title></html>",
            status: 200,
            finalUrl: "https://student.uwo.ca/psc/heprdweb/EMPLOYEE/SA/?cmd=login",
            redirectedToSso: true,
          };
        }
        return result(byClassPage);
      },
    );
    const { ctx, sis, applySisSync, saveConnection } = syncContext(fetchPortalPage);
    await syncPeopleSoftSis(ctx, sis, undefined);
    expect(applySisSync).not.toHaveBeenCalled();
    expect(saveConnection).toHaveBeenCalledWith(expect.objectContaining({ state: "needs_reauth" }));
  });
});

describe("UCalgary Spring and Summer", () => {
  afterEach(() => void vi.useRealTimers());

  it("saves Spring as the current term and Summer as the next, with their own grades", async () => {
    vi.useFakeTimers({ now: new Date("2027-05-20T12:00:00"), toFake: ["Date"] });
    const terms = ["Summer 2027", "Spring 2027", "Winter 2027"];
    const header = (term: string) =>
      `<span id="DERIVED_REGFRM1_SSR_STDNTKEY_DESCR$5$">${term} | Undergraduate</span>`;
    const pages: Record<string, (term: string) => string> = {
      SSR_SSENRL_LIST: (term) => `${header(term)}
        <table><tr><td class="PAGROUPDIVIDER">SYN 101 - Example Course</td></tr></table>
        <span id="MTG_SCHED$0">TuTh 10:00AM - 11:15AM</span>`,
      SSR_SSENRL_GRADE: (term) => `${header(term)}
        <div id="win0divCLS_LINK$0"><a id="CLS_LINK$0">SYN 101</a></div>
        <span id="STDNT_ENRL_SSV1_CRSE_GRADE_OFF$0">A</span>`,
    };
    const fetchPortalPage = vi.fn<PeopleSoftSyncContext["fetchPortalPage"]>(async (_id, req) => {
      const page = Object.entries(pages).find(([name]) => req.path.includes(name))?.[1];
      if (!page) return result("");
      if (req.method === "POST") {
        const row = new URLSearchParams(req.body).get("SSR_DUMMY_RECV1$sels$0");
        return result(page(terms[Number(row)]!));
      }
      return result(
        `<form name="win0">${terms
          .map(
            (term, n) =>
              `<input type="radio" name="SSR_DUMMY_RECV1$sels$0" value="${n}"><span id="TERM_CAR$${n}">${term}</span>`,
          )
          .join("")}</form>`,
      );
    });
    const { ctx, sis, applySisSync } = syncContext(fetchPortalPage, "ucalgary");
    await syncPeopleSoftSis(ctx, sis, undefined);
    const saved = applySisSync.mock.calls[0]![0];
    // D2L calls these courses "Spring 2027". Any later label would archive them.
    expect(saved.termLabel).toBe("Spring 2027");
    expect(saved.nextTerm?.label).toBe("Summer 2027");
    expect(saved.transcript.map((c) => [c.termCode, c.termLabel])).toEqual([
      ["20274", "Spring 2027"],
      ["20271", "Winter 2027"],
    ]);
  });
});

describe("Waterloo grades sync", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-25T15:00:00Z") }));
  afterEach(() => vi.useRealTimers());

  const gradesPath = "/psc/SS/ACADEMIC/SA/c/UW_SS_MENU.UW_SSR_SSENRL_GRDE.GBL";
  const termList = (terms: readonly string[], state: number) =>
    result(`<form name="win0" action="${gradesPath}">
      <input type="hidden" name="ICStateNum" value="${state}">${terms
        .map(
          (term, n) =>
            `<input type="radio" name="SSR_DUMMY_RECV1$sels$0" value="${n}"><span id="TERM_CAR$${n}">${term}</span>`,
        )
        .join("")}
      <input type="button" id="UW_DRVD_SSS_SCT_SSR_PB_GO" value="Continue"></form>`);
  const termGrades = (term: string, posted = true) =>
    result(`<span id="DERIVED_REGFRM1_SSR_STDNTKEY_DESCR$5$">${term} | Undergraduate | University of Waterloo</span>
      <div id="win0divCLS_LINK$0"><span id="CLS_LINK$span$0">CS 135</span></div>
      <span id="STDNT_ENRL_SSV1_UNT_TAKEN$0">0.50</span>
      <span id="STDNT_ENRL_SSV1_CRSE_GRADE_OFF$0">${posted ? "85" : "&nbsp;"}</span>
      <div id="win0divCLS_LINK$1"><span id="CLS_LINK$span$1">PD 11</span></div>
      <span id="STDNT_ENRL_SSV1_UNT_TAKEN$1">0.50</span>
      <span id="STDNT_ENRL_SSV1_CRSE_GRADE_OFF$1">${posted ? "CR" : "&nbsp;"}</span>`);
  const timetable =
    result(`<table><tr><td class="PAGROUPDIVIDER">CS 135 - Example Course</td></tr></table>
    <span id="DERIVED_REGFRM1_SSR_STDNTKEY_DESCR$0">Fall 2026</span>
    <span id="MTG_SCHED$0">TTh 10:00AM - 11:20AM</span>
    <span id="MTG_DATES$0">09/09/2026 - 12/08/2026</span>`);
  const noHolds = result(`<a id="DERIVED_SSS_SCL_LS_PORT_HOLDS_LINK">Holds</a>
    <span id="DERIVED_SSS_SCL_DESCR1$94$">No Holds.</span>
    <a id="DERIVED_SSS_SCL_LS_PORT_TODO_LINK">To Do List</a>`);
  /** Quest with a working timetable. `answer` can replace the term list (no term) or one term's grades. */
  const quest = (
    answer: (term?: string) => PortalFetchResult | undefined,
    terms: readonly string[] = [
      "Winter 2027",
      "Fall 2026",
      "Spring 2026",
      "Winter 2026",
      "Fall 2025",
    ],
  ) => {
    const asked: string[] = [];
    let state = 0;
    const fetchPortalPage = vi.fn<PeopleSoftSyncContext["fetchPortalPage"]>(
      async (_id, { path, method, body }) => {
        if (path.includes("SSR_SSENRL_LIST")) return timetable;
        if (path.includes("SSS_STUDENT_CENTER")) return noHolds;
        if (method !== "POST") return answer() ?? termList(terms, ++state);
        const post = new URLSearchParams(body);
        // Quest accepts one postback from each term list.
        expect(post.get("ICStateNum")).toBe(String(state++));
        expect(post.get("ICAction")).toBe("UW_DRVD_SSS_SCT_SSR_PB_GO");
        const term = terms[Number(post.get("SSR_DUMMY_RECV1$sels$0"))]!;
        asked.push(term);
        return answer(term) ?? termGrades(term);
      },
    );
    return { ...syncContext(fetchPortalPage, "waterloo"), asked };
  };
  const problem = (error: string) => expect.objectContaining({ state: "error", error });

  it("saves every started term it can read, then names the others on the SIS row", async () => {
    const { ctx, sis, applySisSync, saveConnection, asked } = quest((term) => {
      // Never file one term's grades under another.
      if (term === "Spring 2026") return termGrades("Fall 2026");
      return term === "Fall 2025" ? { ...result(""), status: 500 } : undefined;
    });
    await syncPeopleSoftSis(ctx, sis, undefined);
    expect(asked).toEqual(["Fall 2026", "Spring 2026", "Winter 2026", "Fall 2025"]);
    const saved = applySisSync.mock.calls[0]![0];
    expect(
      saved.transcript.map((c) => [c.termLabel, c.courseCode, c.finalGrade, c.earnedCredits]),
    ).toEqual([
      ["Fall 2026", "CS 135", "85", 0.5],
      ["Fall 2026", "PD 11", "CR", 0],
      ["Winter 2026", "CS 135", "85", 0.5],
      ["Winter 2026", "PD 11", "CR", 0],
    ]);
    expect(
      saved.sources.filter((s) => s.kind === "banner_grades").map((s) => [s.id, s.url]),
    ).toEqual([
      ["src_ps_grades_20269", `https://quest.pecs.uwaterloo.ca${gradesPath}`],
      ["src_ps_grades_20261", `https://quest.pecs.uwaterloo.ca${gradesPath}`],
    ]);
    // Saving marks the row connected, so the problem has to be written after it.
    expect(saveConnection).toHaveBeenCalledAfter(applySisSync);
    expect(saveConnection).toHaveBeenCalledWith(
      problem(
        "Could not read grades for Spring 2026 (the page showed another term), Fall 2025 (HTTP 500).",
      ),
    );
  });

  it.each([
    ["HTTP 500", () => ({ ...result("Quest is down"), status: 500 })],
    ["not authorized", () => result("You are not authorized for this page.")],
    ["the grades page was unreadable", (term?: string) => (term ? result("New look") : undefined)],
    [
      "HTTP 503",
      (term?: string) => {
        // The running term opens, but nothing is posted yet.
        if (term === "Fall 2026") return termGrades(term, false);
        return term ? { ...result(""), status: 503 } : undefined;
      },
    ],
  ])("saves the timetable and holds when no grades can be read: %s", async (why, answer) => {
    const { ctx, sis, applySisSync, saveConnection } = quest(answer);
    const synced = await syncPeopleSoftSis(ctx, sis, undefined);
    expect(synced.meetingsSynced).toBe(1);
    expect(applySisSync).toHaveBeenCalledWith(
      expect.objectContaining({ transcript: [], holds: [], holdsSynced: true }),
    );
    expect(applySisSync.mock.calls[0]![0].meetings).toHaveLength(2);
    expect(saveConnection).toHaveBeenCalledWith(problem(`Could not read your grades (${why}).`));
  });

  it("does not keep the timetable waiting once Quest stops answering", async () => {
    const { ctx, sis, applySisSync, saveConnection, asked } = quest((term) =>
      term === "Spring 2026" ? { ...result(""), status: 0 } : undefined,
    );
    await syncPeopleSoftSis(ctx, sis, undefined);
    expect(asked).toEqual(["Fall 2026", "Spring 2026"]);
    const { transcript } = applySisSync.mock.calls[0]![0];
    expect(new Set(transcript.map((c) => c.termLabel))).toEqual(new Set(["Fall 2026"]));
    expect(saveConnection).toHaveBeenCalledWith(
      problem("Could not read grades for Spring 2026 (no answer), Winter 2026, Fall 2025."),
    );
  });

  it("reads the newest 40 terms and names the rest", async () => {
    const terms = Array.from(
      { length: 42 },
      (_, n) => `${["Fall", "Spring", "Winter"][n % 3]} ${2026 - Math.floor(n / 3)}`,
    );
    const { ctx, sis, saveConnection, asked } = quest(() => undefined, terms);
    await syncPeopleSoftSis(ctx, sis, undefined);
    expect(asked).toEqual(terms.slice(0, 40));
    // Another sync would not read them either, so this is a note and not a problem.
    expect(saveConnection).not.toHaveBeenCalled();
    expect(ctx.emit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        phase: "done",
        message: expect.stringContaining("Could not read grades for Spring 2013, Winter 2013."),
      }),
    );
  });

  it.each([
    [1, 0],
    [2, 0],
    [3, 2],
    [4, 2],
  ])(
    "saves what it read and asks to sign in again if the session ends at grades request %i",
    async (last, read) => {
      let request = 0;
      const { ctx, sis, applySisSync, saveConnection } = quest(() =>
        ++request === last ? { ...result(""), redirectedToSso: true } : undefined,
      );
      await syncPeopleSoftSis(ctx, sis, undefined);
      const { meetings, transcript, holdsSynced } = applySisSync.mock.calls[0]![0];
      expect([meetings.length, transcript.length, holdsSynced]).toEqual([2, read, false]);
      expect(saveConnection).toHaveBeenCalledAfter(applySisSync);
      expect(saveConnection).toHaveBeenCalledWith(
        expect.objectContaining({ state: "needs_reauth" }),
      );
    },
  );

  describe("when View My Grades opens on a remembered term", () => {
    const terms = ["Fall 2026", "Winter 2026"];
    const termPage = (term: string, posted: boolean) =>
      result(
        `<form name="win0" action="${gradesPath}">` +
          `<span id="DERIVED_REGFRM1_SSR_STDNTKEY_DESCR$11$">${term} | Undergraduate</span>` +
          '<input type="button" id="DERIVED_SSS_SCT_SSS_TERM_LINK">' +
          `<div id="win0divCLS_LINK$0"><a id="CLS_LINK$0">SYN 101</a></div>` +
          `<span id="CLASS_TBL_VW_DESCR$0">Example</span>` +
          `<span id="STDNT_ENRL_SSV1_UNT_TAKEN$0">3.00</span>` +
          `<span id="STDNT_ENRL_SSV1_CRSE_GRADE_OFF$0">${posted ? "A" : "&nbsp;"}</span>` +
          "</form>",
      );
    /** Syncs with `remembered` on screen first. Each Change Term takes the next answer, then repeats the last. */
    const sync = async (remembered: PortalFetchResult, ...changeTerm: PortalFetchResult[]) => {
      const { ctx, sis, applySisSync, saveConnection } = quest(() => undefined);
      const asked: string[] = [];
      const fetchPortalPage: PeopleSoftSyncContext["fetchPortalPage"] = async (_uni, req) => {
        if (req.path !== gradesPath) return result("");
        if (req.method === "GET") return remembered;
        const body = new URLSearchParams(req.body);
        if (body.get("ICAction") === "DERIVED_SSS_SCT_SSS_TERM_LINK")
          return changeTerm.length > 1 ? changeTerm.shift()! : changeTerm[0]!;
        const term = terms[Number(body.get("SSR_DUMMY_RECV1$sels$0"))]!;
        asked.push(term);
        return termPage(term, term === "Winter 2026");
      };
      await syncPeopleSoftSis({ ...ctx, fetchPortalPage }, sis, undefined);
      const { transcript } = applySisSync.mock.calls[0]![0];
      return { asked, saveConnection, transcript, emit: ctx.emit };
    };

    it("clicks Change Term to read every term", async () => {
      const { asked, transcript } = await sync(termPage("Fall 2026", false), termList(terms, 2));
      expect(asked).toEqual(terms);
      expect(transcript).toMatchObject([
        { termLabel: "Winter 2026", courseCode: "SYN 101", finalGrade: "A" },
      ]);
    });

    it("keeps the grades on screen when there is no other term to choose", async () => {
      const { transcript, saveConnection, emit } = await sync(
        termPage("Fall 2026", true),
        result("<p>No other terms</p>"),
      );
      expect(transcript).toMatchObject([{ termLabel: "Fall 2026", finalGrade: "A" }]);
      expect(saveConnection).not.toHaveBeenCalled();
      expect(emit).toHaveBeenLastCalledWith(
        expect.objectContaining({
          message: expect.stringContaining("other terms (Change Term listed none)"),
        }),
      );
    });

    it.each([
      ["an error", result('<form name="win0"><p>This page is no longer available.</p></form>')],
      ["the next term", termPage("Winter 2026", true)],
    ])("stops and says so once Change Term shows %s instead of the list", async (_page, answer) => {
      const { asked, saveConnection } = await sync(
        termPage("Fall 2026", false),
        termList(terms, 2),
        answer,
      );
      expect(asked).toEqual(["Fall 2026"]);
      expect(saveConnection).toHaveBeenCalledWith(
        problem("Could not read your grades (the grades page was unreadable)."),
      );
    });

    it("reports a failed Change Term, because the other terms were not read", async () => {
      const { saveConnection } = await sync(termPage("Fall 2026", true), {
        ...result(""),
        status: 500,
      });
      expect(saveConnection).toHaveBeenCalledWith(
        problem("Could not read your grades (HTTP 500)."),
      );
    });
  });
});
