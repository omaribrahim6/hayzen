import { getUniversity } from "@hayzen/core";
import type { ExamEvent } from "@hayzen/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PortalFetchResult, SemesterStore } from "../interfaces.js";
import { createSqliteSemesterStore } from "../store/sqlite-store.js";
import { cleanupTempDirs, makeTempDir } from "../test-support.js";
import {
  syncPeopleSoftAudit,
  syncPeopleSoftSis,
  type PeopleSoftSyncContext,
} from "./peoplesoft-sync.js";

// Synthetic McMaster pages; no real student data.
const base = "/psc/prcsprd/EMPLOYEE/SA/c/";
const examComponent = "MCM_CUSTOM_MENU.MCM_DTB_PTT.GBL";
const result = (html: string, status = 200): PortalFetchResult => ({
  status,
  html,
  finalUrl: "https://csprd.mcmaster.ca/",
  redirectedToSso: false,
});
const form = (component: string, inner: string, state = 1) =>
  "<form name='win0' action='https://csprd.mcmaster.ca" +
  base +
  component +
  "'><input type='hidden' name='ICStateNum' value='" +
  state +
  "' /><input type='hidden' name='ICAction' value='None' />" +
  inner +
  "</form>";
const landing = (events: string[], state = 1) =>
  form(
    examComponent,
    "<p>Example exam policy.</p>" +
      events
        .map(
          (label, n) =>
            "<a id='MCM_DTB_PTTLIST_DESCR254$" +
            n +
            "' href=\"javascript:submitAction_win0(document.win0,'MCM_DTB_PTTLIST_DESCR254$" +
            n +
            "');\">" +
            label +
            "</a>",
        )
        .join(""),
    state,
  );
const field = (name: string, value: string) =>
  "<td><span id='MCM_DTB_PTTDTL_" + name + "$0'>" + value + "</span></td>";
const details = (code: string, date: string, time = "9:00am") =>
  form(
    examComponent,
    "<table id='MCM_DTB_PTTDTL$scroll$0'><tr>" +
      field("SD_TEXT254_1", code) +
      field("SSR_DESCR254_1", "Example Course") +
      field("SD_TEXT254_2", date) +
      field("SD_TEXT254_3", time) +
      field("SD_TEXT254_4", "Example Hall 101") +
      field("SD_TEXT254_5", "2 hours and 30 minutes") +
      "</tr></table>",
  );
const timetable = [
  '<table><tr><td class="PAGROUPDIVIDER">EXAMPLE 2XX3 - Example Course</td></tr></table>',
  '<span id="DERIVED_REGFRM1_SSR_STDNTKEY_DESCR$0">Winter 2028</span>',
  '<span id="MTG_SECTION$0">C01</span>',
  '<span id="MTG_SCHED$0">TTh 10:00AM - 11:20AM</span>',
  '<span id="MTG_DATES$0">01/06/2028 - 04/06/2028</span>',
].join("");

const events = ["March 2028 Midterm Exams", "April 2028 Final Exams"];
const first = details("EXAMPLE 2XX3", "Thursday March 2, 2028");
const second = details("MATH 1XX3", "Tuesday April 18, 2028", "2:00pm");

afterEach(() => {
  cleanupTempDirs();
});

function setup(
  options: {
    events?: readonly string[];
    responses?: Record<string, PortalFetchResult>;
    store?: SemesterStore;
  } = {},
) {
  const uni = getUniversity("mcmaster");
  let state = 0;
  const requests: string[] = [];
  const fetchPortalPage = vi.fn<PeopleSoftSyncContext["fetchPortalPage"]>(async (_id, opts) => {
    const component = opts.path.slice(base.length);
    if (component === examComponent) {
      if (opts.method !== "POST") {
        state++;
        requests.push("GET exams " + state);
        return result(landing([...(options.events ?? events)], state));
      }
      const body = new URLSearchParams(opts.body);
      expect(body.get("ICStateNum")).toBe(String(state));
      const action = body.get("ICAction") ?? "";
      requests.push("POST " + action);
      return options.responses?.[action] ?? result(action.endsWith("$0") ? first : second);
    }
    if (component === "SA_LEARNER_SERVICES.SSR_SSENRL_LIST.GBL") return result(timetable);
    if (component === "SA_LEARNER_SERVICES.SAA_SS_DPR_ADB.GBL") {
      if (opts.method !== "POST") {
        requests.push("GET audit");
        return result(
          form(
            component,
            '<input type="button" id="DERIVED_SAA_DPR_SSS_EXPAND_ALL" value="Expand All">',
            7,
          ),
        );
      }
      const body = new URLSearchParams(opts.body);
      requests.push("POST " + body.get("ICAction"));
      return result(
        '<a title="Collapse section Example Requirements" name="DERIVED_SAA_DPR_GROUPBOX1$0"></a>' +
          "<div><strong>Not Satisfied:</strong> Complete the example courses</div>" +
          "<ul><li>Units: 6.00 required, 3.00 taken, 3.00 needed</li></ul>" +
          '<span id="CRSE_NAME$span$0">EXAMPLE 2XX3</span>',
      );
    }
    return result("<html></html>");
  });
  const applySisSync = vi.fn<SemesterStore["applySisSync"]>().mockResolvedValue({
    meetingsSynced: 1,
    examsSynced: 0,
    transcriptCoursesSynced: 0,
  });
  const saveConnection = vi.fn<SemesterStore["saveConnection"]>();
  const applyAuditSync = vi.fn<SemesterStore["applyAuditSync"]>();
  const emit = vi.fn<PeopleSoftSyncContext["emit"]>();
  const ctx: PeopleSoftSyncContext = {
    store:
      options.store ??
      ({ applySisSync, saveConnection, applyAuditSync } as unknown as SemesterStore),
    fetchPortalPage,
    universityId: uni.id,
    uni,
    syncedAt: "2028-02-10T12:00:00Z",
    emit,
    lookupCourseId: () => undefined,
    normCode: (code) => code.replace(/\s/g, ""),
  };
  const sis = uni.sis;
  const audit = uni.audit;
  if (sis?.driver !== "peoplesoft_cs" || audit?.driver !== "peoplesoft_cs")
    throw new Error("Expected McMaster PeopleSoft configuration");
  return {
    ctx,
    requests,
    applySisSync,
    saveConnection,
    applyAuditSync,
    emit,
    sync: () => syncPeopleSoftSis(ctx, sis, undefined),
    syncAudit: () => syncPeopleSoftAudit(ctx, audit, undefined),
  };
}

describe("McMaster exam and audit sync", () => {
  it("opens every exam event with fresh page state and combines the exams", async () => {
    const t = setup();
    await t.sync();
    expect(t.requests).toEqual([
      "GET exams 1",
      "POST MCM_DTB_PTTLIST_DESCR254$0",
      "GET exams 2",
      "POST MCM_DTB_PTTLIST_DESCR254$1",
    ]);
    const saved = t.applySisSync.mock.calls[0]![0];
    expect(
      saved.exams.map((e: ExamEvent) => [e.courseCode, e.examType, e.date, e.startTime, e.endTime]),
    ).toEqual([
      ["EXAMPLE 2XX3", "Midterm", "2028-03-02", "09:00", "11:30"],
      ["MATH 1XX3", "Final", "2028-04-18", "14:00", "16:30"],
    ]);
    expect(saved.sources.find((s) => s.kind === "banner_exam")?.url).toBe(
      "https://csprd.mcmaster.ca" + base + examComponent,
    );
  });

  const failures: Array<
    [
      string,
      { events?: string[]; responses?: Record<string, PortalFetchResult> },
      string | undefined,
    ]
  > = [
    ["no event links", { events: [] }, undefined],
    [
      "an event that returns the landing page",
      { responses: { MCM_DTB_PTTLIST_DESCR254$1: result(landing(events)) } },
      "did not return an exam table",
    ],
    [
      "an event with an HTTP error",
      { responses: { MCM_DTB_PTTLIST_DESCR254$1: result("", 500) } },
      "HTTP 500",
    ],
    [
      "an unreadable exam row",
      { responses: { MCM_DTB_PTTLIST_DESCR254$1: result(details("MATH 1XX3", "TBA")) } },
      "could not be read",
    ],
    [
      "a row missing its course field",
      {
        responses: {
          MCM_DTB_PTTLIST_DESCR254$1: result(
            second.replace(field("SD_TEXT254_1", "MATH 1XX3"), ""),
          ),
        },
      },
      "could not be read",
    ],
    [
      "an empty detail grid after a populated event",
      {
        responses: {
          MCM_DTB_PTTLIST_DESCR254$1: result("<table id='MCM_DTB_PTTDTL$scroll$0'></table>"),
        },
      },
      "empty exam table",
    ],
    [
      "conflicting lengths for the same exam across events",
      {
        responses: {
          MCM_DTB_PTTLIST_DESCR254$1: result(first.replace("2 hours and 30 minutes", "1 hour")),
        },
      },
      "conflicting",
    ],
  ];

  it.each(failures)(
    "keeps previously saved exams when there is %s",
    async (_name, options, error) => {
      const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
      try {
        await setup({ store }).sync();
        const before = (await store.getSemester()).exams;
        expect(before.map((e) => e.courseCode).sort()).toEqual(["EXAMPLE 2XX3", "MATH 1XX3"]);

        const next = setup({ ...options, store });
        await next.sync();
        expect((await store.getSemester()).exams).toEqual(before);
        if (error) {
          expect(next.emit).toHaveBeenCalledWith(
            expect.objectContaining({ phase: "error", message: expect.stringContaining(error) }),
          );
        } else {
          expect(next.requests).toEqual(["GET exams 1"]);
          expect(next.emit).toHaveBeenCalledWith(
            expect.objectContaining({
              phase: "done",
              message: expect.stringContaining("listed no exam events"),
            }),
          );
        }
      } finally {
        await store.close();
      }
    },
  );

  it("reports an expired session when opening an exam event", async () => {
    const t = setup({
      responses: { MCM_DTB_PTTLIST_DESCR254$0: { ...result(""), redirectedToSso: true } },
    });
    await t.sync();
    expect(t.applySisSync).not.toHaveBeenCalled();
    expect(t.saveConnection).toHaveBeenCalledWith(
      expect.objectContaining({ state: "needs_reauth" }),
    );
  });

  it("expands and saves the McMaster advisement report", async () => {
    const t = setup();
    await t.syncAudit();
    expect(t.requests).toEqual(["GET audit", "POST DERIVED_SAA_DPR_SSS_EXPAND_ALL"]);
    expect(t.applyAuditSync).toHaveBeenCalledWith(
      expect.objectContaining({
        degreeAudit: expect.objectContaining({
          requirements: [
            expect.objectContaining({
              title: "Example Requirements",
              status: "incomplete",
              remainingCourses: ["EXAMPLE 2XX3"],
            }),
          ],
        }),
      }),
    );
  });
});
