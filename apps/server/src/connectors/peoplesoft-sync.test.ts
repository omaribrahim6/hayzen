import { getUniversity } from "@hayzen/core";
import { describe, expect, it, vi } from "vitest";
import type { PortalFetchResult, SemesterStore } from "../interfaces.js";
import { syncPeopleSoftSis, type PeopleSoftSyncContext } from "./peoplesoft-sync.js";

const uni = getUniversity("western");
const byClass = "DERIVED_SSR_FL_SSR_VW_CLSCHD_OPT";
const result = (html: string): PortalFetchResult => ({
  status: 200,
  html,
  finalUrl: "https://student.uwo.ca/",
  redirectedToSso: false,
});

function westernContext(fetchPortalPage: PeopleSoftSyncContext["fetchPortalPage"]) {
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
  if (sis?.driver !== "peoplesoft_cs") throw new Error("Expected Western PeopleSoft manifest");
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
    const { ctx, sis, applySisSync } = westernContext(fetchPortalPage);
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
    const { ctx, sis, applySisSync } = westernContext(fetchPortalPage);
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
    const { ctx, sis, applySisSync, saveConnection } = westernContext(fetchPortalPage);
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
    const { ctx, sis, applySisSync, saveConnection } = westernContext(fetchPortalPage);
    await syncPeopleSoftSis(ctx, sis, undefined);
    expect(applySisSync).not.toHaveBeenCalled();
    expect(saveConnection).toHaveBeenCalledWith(expect.objectContaining({ state: "needs_reauth" }));
  });
});
