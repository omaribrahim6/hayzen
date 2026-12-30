import { afterEach, describe, expect, it, vi } from "vitest";
import { getUniversity } from "@hayzen/core";
import type { BrightspaceBridge } from "../interfaces.js";
import { syncUniversityAll } from "../connectors/university-sync.js";
import { createSqliteSemesterStore } from "../store/sqlite-store.js";
import { cleanupTempDirs, makeTempDir } from "../test-support.js";
import { createBrightspaceService } from "./sync.js";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  cleanupTempDirs();
});

describe("McMaster full sync", () => {
  it.each([
    ["access dates", true],
    ["assignment dates", false],
    ["assignment dates with a winter shell still visible", false],
  ] as const)(
    "dates an unlabeled course from %s and saves the Mosaic timetable",
    async (scenario, dated) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-10-20T16:00:00Z"));
      const realSetTimeout = globalThis.setTimeout;
      vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms = 0) =>
        realSetTimeout(fn, ms <= 250 ? 0 : ms)) as typeof setTimeout);

      const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
      const schedule = [
        '<span id="DERIVED_REGFRM1_SSR_STDNTKEY_DESCR">2026 Fall Term | Undergraduate | McMaster University</span>',
        '<table><tr><td class="PAGROUPDIVIDER">COMPSCI 2XX3 - Example Course</td></tr></table>',
        '<span id="STATUS$0">Enrolled</span>',
        '<span id="DERIVED_CLS_DTL_CLASS_NBR$0">1001</span>',
        '<span id="MTG_SECTION$0">C01</span>',
        '<span id="MTG_COMP$0">Lecture</span>',
        '<span id="MTG_SCHED$0">MoWe 10:00AM - 11:20AM</span>',
        '<span id="MTG_DATES$0">09/08/2026 - 12/10/2026</span>',
      ].join("");
      const portalPage = (path: string, method?: string) => {
        if (path.includes("SSR_SSENRL_LIST")) return schedule;
        if (path.includes("MCM_DTB_PTT.GBL")) {
          if (method !== "POST")
            return '<form name="win0"><a id="MCM_DTB_PTTLIST_DESCR254$0">Fall 2026 Final Exams</a></form>';
          return [
            '<span id="MCM_DTB_PTTDTL_SD_TEXT254_1$0">COMPSCI 2XX3</span>',
            '<span id="MCM_DTB_PTTDTL_SD_TEXT254_2$0">December 15, 2026</span>',
            '<span id="MCM_DTB_PTTDTL_SD_TEXT254_3$0">2:00pm</span>',
            '<span id="MCM_DTB_PTTDTL_SD_TEXT254_5$0">90 minutes</span>',
          ].join("");
        }
        if (path.includes("SAA_SS_DPR_ADB"))
          return [
            '<a name="DERIVED_SAA_DPR_GROUPBOX1$0" title="Collapse section Core courses"></a>',
            "<strong>Not Satisfied:</strong> Example requirement",
            '<span id="CRSE_NAME$span$0">MATH 1XX3</span>',
          ].join("");
        return "<html></html>";
      };
      const bridge: BrightspaceBridge = {
        openSignInWindow: async () => undefined,
        checkSession: async () => true,
        beginSync: async () => undefined,
        endSync: async () => undefined,
        clearSession: async () => undefined,
        fetchJson: async (_uni, path) => {
          let data: unknown = [];
          if (path === "/d2l/api/versions/") {
            data = [
              { ProductCode: "lp", LatestVersion: "1.45" },
              { ProductCode: "le", LatestVersion: "1.75" },
            ];
          } else if (path.includes("/enrollments/myenrollments/")) {
            data = {
              PagingInfo: { HasMoreItems: false, Bookmark: "" },
              Items: [
                {
                  OrgUnit: { Id: 101, Name: "COMPSCI 2XX3:Example Course", Code: null },
                  Access: {
                    CanAccess: true,
                    IsActive: true,
                    StartDate: dated ? "2026-09-01T04:00:00Z" : null,
                    EndDate: dated ? "2026-12-31T04:59:00Z" : null,
                  },
                },
                ...(scenario.includes("winter")
                  ? [
                      {
                        OrgUnit: { Id: 102, Name: "MATH 1XX3:Winter Example", Code: null },
                        Access: { CanAccess: true, IsActive: true },
                      },
                    ]
                  : []),
              ],
            };
          } else if (path.includes("/dropbox/folders/")) {
            data = [
              {
                Id: 1,
                Name: "Example assignment",
                DueDate: path.includes("/102/") ? "2027-02-25T03:59:00Z" : "2026-10-25T03:59:00Z",
              },
            ];
          }
          return { status: 200, isJson: true, redirectedToSso: false, data };
        },
        fetchPortalPage: async (_uni, opts) => ({
          status: 200,
          html: portalPage(opts.path, opts.method),
          finalUrl: opts.expectedOrigin + opts.path,
          redirectedToSso: false,
        }),
      };
      try {
        const brightspace = createBrightspaceService({ store, bridge });
        const result = await syncUniversityAll({
          store,
          bridge,
          brightspace,
          universityId: getUniversity("mcmaster").id,
          onProgress: brightspace.emitProgress,
        });
        const sem = await store.getSemester();
        expect(sem.courses.map((c) => [c.code, c.name, c.term])).toEqual([
          ["COMPSCI 2XX3", "Example Course", "Fall 2026"],
        ]);
        expect(sem.meetings).toHaveLength(2);
        expect(sem.assessments.map((a) => a.courseId)).toEqual([sem.courses[0]!.id]);
        expect(sem.meetings.every((m) => m.courseId === sem.courses[0]!.id)).toBe(true);
        expect(sem.exams).toMatchObject([
          {
            courseId: sem.courses[0]!.id,
            examType: "Final",
            date: "2026-12-15",
            startTime: "14:00",
            endTime: "15:30",
          },
        ]);
        expect(sem.degreeAudit?.requirements).toMatchObject([
          { title: "Core courses", remainingCourses: ["MATH 1XX3"] },
        ]);
        expect(result.connections.find((c) => c.provider === "uachieve_audit")?.state).toBe(
          "connected",
        );
        expect(result.connections.find((c) => c.provider === "banner_sis")?.state).toBe(
          "connected",
        );
      } finally {
        await store.close();
      }
    },
    30_000,
  );
});
