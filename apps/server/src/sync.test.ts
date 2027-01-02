import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { getUniversity, registerUniversity } from "@hayzen/core";
import { createDemoSemester } from "@hayzen/core/demo";
import { moodleCoursesCall } from "@hayzen/core/moodle";
import {
  HayzenRpcError,
  SemesterViewSchema,
  type AppSettings,
  type ConnectionProvider,
  type RpcServerFrame,
  type SyncProgressEvent,
} from "@hayzen/contracts";
import { projectAcademicSnapshot } from "./backup/academic-snapshot.js";
import { createBrightspaceService } from "./brightspace/sync.js";
import { syncPeopleSoftAudit } from "./connectors/peoplesoft-sync.js";
import { syncUniversityAll } from "./connectors/university-sync.js";
import type {
  AiService,
  BrightspaceBridge,
  PortalFetchOptions,
  PortalFetchResult,
} from "./interfaces.js";
import { startRpcServer } from "./rpc/ws-server.js";
import { createDevFileSecretStore } from "./secrets/file-secret-store.js";
import { createSqliteSemesterStore } from "./store/sqlite-store.js";
import { HAYZEN_TOOLS } from "./tools/registry.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "hayzen-sync-test-"));
  tempDirs.push(dir);
  return dir;
}

const realSetTimeout = globalThis.setTimeout;
const sleep = (ms: number) => new Promise<void>((resolve) => realSetTimeout(resolve, ms));

// Every Brightspace read waits its turn behind the previous one. Only the tests about that spacing
// sit through it; they call `keepRequestSpacing()`.
let requestSpacing: { mockRestore: () => void };
const keepRequestSpacing = () => requestSpacing.mockRestore();

beforeEach(() => {
  requestSpacing = vi
    .spyOn(globalThis, "setTimeout")
    .mockImplementation(((fn: () => void, ms = 0) =>
      realSetTimeout(fn, ms <= 250 ? 0 : ms)) as typeof setTimeout);
});

afterEach(() => {
  requestSpacing.mockRestore();
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

const stubAi: AiService = {
  listProviders: async () => [],
  saveProvider: async () => {
    throw new Error("not used");
  },
  testProvider: async () => ({ ok: true, message: "ok" }),
  removeProvider: async () => {
    throw new Error("not used");
  },
  chatGptStatus: async () => ({ signedIn: false, inProgress: false }),
  chatGptSignIn: async () => ({ signedIn: false, inProgress: false }),
  chatGptSignOut: async () => ({ signedIn: false, inProgress: false }),
  async *streamChat() {
    // noop
  },
  cancelChat: () => false,
  isAnswering: () => false,
};

function makeWorkingBrightspaceJsonHandler(onCall?: (path: string) => void) {
  return async (_uni: string, path: string) => {
    onCall?.(path);
    if (path === "/d2l/api/versions/") {
      return {
        status: 200,
        isJson: true,
        redirectedToSso: false,
        data: [
          { ProductCode: "lp", LatestVersion: "1.45" },
          { ProductCode: "le", LatestVersion: "1.75" },
        ],
      };
    }
    if (path.includes("/enrollments/myenrollments/")) {
      const now = new Date();
      const nowYear = now.getFullYear();
      const month = now.getMonth();
      const season = month < 4 ? "Winter" : month < 8 ? "Summer" : "Fall";
      return {
        status: 200,
        isJson: true,
        redirectedToSso: false,
        data: {
          PagingInfo: { HasMoreItems: false, Bookmark: "" },
          Items: [
            {
              OrgUnit: {
                Id: 100001,
                Name: `SYNTH 1001 A Synthetic Course ${season} ${nowYear}`,
                Code: `SYNTH1001A_${nowYear}`,
              },
              Access: {
                IsActive: true,
                CanAccess: true,
                StartDate: new Date(now.getTime() - 20 * 86_400_000).toISOString(),
                EndDate: new Date(now.getTime() + 20 * 86_400_000).toISOString(),
              },
            },
          ],
        },
      };
    }
    return { status: 200, isJson: true, redirectedToSso: false, data: [] };
  };
}

describe("truthful multi-platform sync & single-SSO connect", () => {
  it("records audit failures truthfully and tags every progress event with platform", async () => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });
    let endSyncCount = 0;

    const bridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      beginSync: async () => undefined,
      endSync: async () => {
        endSyncCount += 1;
      },
      fetchJson: makeWorkingBrightspaceJsonHandler(),
      fetchPortalPage: async (_uni, opts: PortalFetchOptions): Promise<PortalFetchResult> => {
        if (opts.expectedOrigin === "https://central.carleton.ca") {
          return {
            status: 200,
            html: `<html><select name="term_in"><option value="202630">Fall 2026</option></select></html>`,
            finalUrl: `${opts.expectedOrigin}${opts.path}`,
            redirectedToSso: false,
          };
        }
        // Simulate Degree Audit SSO redirect failure
        return {
          status: 401,
          html: "",
          finalUrl: "https://cufed.carleton.ca/adfs/ls/",
          redirectedToSso: true,
        };
      },
      clearSession: async () => undefined,
    };

    try {
      const brightspace = createBrightspaceService({ store, bridge });
      const events: SyncProgressEvent[] = [];
      brightspace.subscribeProgress((e) => events.push(e));

      const result = await syncUniversityAll({
        store,
        bridge,
        brightspace,
        universityId: "carleton",
        onProgress: brightspace.emitProgress,
      });

      const byProvider = new Map(result.connections.map((c) => [c.provider, c]));
      expect(byProvider.get("brightspace")?.state).toBe("connected");
      expect(byProvider.get("brightspace")?.lastSuccessAt).toBeTruthy();
      expect(byProvider.get("banner_sis")?.state).toBe("connected");
      expect(byProvider.get("banner_sis")?.lastSuccessAt).toBeTruthy();
      // Audit failure MUST be recorded instead of staying "Not connected"
      expect(byProvider.get("uachieve_audit")?.state).toBe("needs_reauth");
      expect(byProvider.get("uachieve_audit")?.error).toMatch(/myAudit|degree audit/i);
      // No row left syncing
      expect(result.connections.every((c) => c.state !== "syncing")).toBe(true);
      // Every progress event names its platform
      expect(events.length).toBeGreaterThan(0);
      expect(events.every((e) => e.platform !== undefined)).toBe(true);
      expect(new Set(events.map((e) => e.platform))).toEqual(
        new Set(["brightspace", "banner_sis", "uachieve_audit"]),
      );
      expect(endSyncCount).toBeGreaterThan(0);
    } finally {
      await store.close();
    }
  }, 30_000);

  it("stops swallowing Brightspace errors while still recording truthful states for every platform", async () => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });

    const bridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      endSync: async () => undefined,
      fetchJson: async () => ({
        status: 503,
        data: null,
        isJson: false,
        redirectedToSso: false,
      }),
      fetchPortalPage: async (_uni, opts) => {
        if (opts.expectedOrigin === "https://carleton.uachieve.com") {
          throw new Error("Audit host unreachable");
        }
        return { status: 502, html: "", finalUrl: opts.entryUrl, redirectedToSso: false };
      },
      clearSession: async () => undefined,
    };

    try {
      const brightspace = createBrightspaceService({ store, bridge });
      await expect(
        syncUniversityAll({
          store,
          bridge,
          brightspace,
          universityId: "carleton",
          onProgress: brightspace.emitProgress,
        }),
      ).rejects.toThrow(/HTTP 503/);

      const sem = await store.getSemester();
      const byProvider = new Map(sem.connections.map((c) => [c.provider, c]));
      expect(byProvider.get("brightspace")?.state).toBe("error");
      expect(byProvider.get("brightspace")?.error).toMatch(/HTTP 503/);
      expect(byProvider.get("banner_sis")?.state).toBe("error");
      expect(byProvider.get("banner_sis")?.error).toMatch(/HTTP 502/);
      expect(byProvider.get("uachieve_audit")?.state).toBe("error");
      expect(byProvider.get("uachieve_audit")?.error).toMatch(/Audit host unreachable/);
      expect(sem.connections.every((c) => c.state !== "syncing")).toBe(true);
    } finally {
      await store.close();
    }
  });

  it("connects every platform from one sign-in, opening each portal once, and supports per-platform sign-in via brightspace.connect RPC", async () => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });
    const secrets = createDevFileSecretStore(dir);
    const openedPlatforms: Array<ConnectionProvider | undefined> = [];
    const portalPaths: string[] = [];
    let endSyncCalled = 0;

    const bridge: BrightspaceBridge = {
      openSignInWindow: async (_uni, platform) => {
        openedPlatforms.push(platform);
      },
      checkSession: async () => true,
      endSync: async () => {
        endSyncCalled += 1;
      },
      fetchJson: makeWorkingBrightspaceJsonHandler(),
      fetchPortalPage: async (_uni, opts) => {
        portalPaths.push(opts.path);
        return {
          status: 200,
          html: "<html><body>OK</body></html>",
          finalUrl: `${opts.expectedOrigin}${opts.path}`,
          redirectedToSso: false,
        };
      },
      clearSession: async () => undefined,
    };

    const brightspace = createBrightspaceService({ store, bridge });
    const rpc = await startRpcServer({
      version: "2.0.0-test",
      store,
      secrets,
      brightspace,
      bridge,
      ai: stubAi,
    });

    const callRpc = (method: string, params: Record<string, unknown>) =>
      new Promise<RpcServerFrame>((resolve, reject) => {
        const ws = new WebSocket(`${rpc.wsUrl}?token=${rpc.token}`, {
          headers: { Origin: "app://hayzen" },
        });
        ws.once("error", reject);
        ws.once("open", () => {
          ws.send(JSON.stringify({ type: "request", id: "req-1", method, params }));
        });
        ws.once("message", (data) => {
          ws.close();
          resolve(JSON.parse(String(data)) as RpcServerFrame);
        });
      });

    try {
      // 1. Signing in leaves the portals to the sync that follows it, which connects all of them
      const conn = await brightspace.connect("carleton");
      expect(conn.provider).toBe("brightspace");
      expect(conn.state).toBe("connected");
      expect(portalPaths).toEqual([]);

      await syncUniversityAll({ store, bridge, brightspace, universityId: "carleton" });
      const schedule = "/prod/bwskfshd.P_CrseSchdDetl";
      expect(portalPaths.filter((path) => path === schedule)).toHaveLength(1);
      expect(portalPaths.filter((path) => path.startsWith("/selfservice/"))).toHaveLength(1);
      expect(endSyncCalled).toBeGreaterThan(0);

      const sem = await store.getSemester();
      const byProvider = new Map(sem.connections.map((c) => [c.provider, c]));
      expect(byProvider.get("brightspace")?.state).toBe("connected");
      expect(byProvider.get("banner_sis")?.state).toBe("connected");
      expect(byProvider.get("uachieve_audit")?.state).toBe("connected");

      // 2. Per-platform sign-in via brightspace.connect({ universityId, platform: "banner_sis" }) checks that portal only
      portalPaths.length = 0;
      const sisResp = await callRpc("brightspace.connect", {
        universityId: "carleton",
        platform: "banner_sis",
      });
      expect(sisResp.type).toBe("response");
      if (sisResp.type === "response" && sisResp.ok) {
        expect((sisResp.result as { provider: string; state: string }).provider).toBe("banner_sis");
        expect((sisResp.result as { provider: string; state: string }).state).toBe("connected");
      }
      expect(openedPlatforms).toEqual(["brightspace", "banner_sis"]);
      expect(portalPaths).toEqual([schedule]);

      // 3. Invalid platform rejected cleanly with Invalid error code
      const badResp = await callRpc("brightspace.connect", {
        universityId: "carleton",
        platform: "invalid_platform",
      });
      expect(badResp.type).toBe("response");
      if (badResp.type === "response") {
        expect(badResp.ok).toBe(false);
        if (!badResp.ok) expect(badResp.error.code).toBe("Invalid");
      }
    } finally {
      await rpc.close();
      await store.close();
    }
  });

  it("caps per-course Brightspace D2L concurrency at 2", async () => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });
    let activeCourseFetches = 0;
    let peakCourseFetches = 0;
    const baseFetch = makeWorkingBrightspaceJsonHandler();

    const bridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      beginSync: async () => undefined,
      endSync: async () => undefined,
      fetchJson: async (uni, path) => {
        const isCourseCall = /\/d2l\/api\/le\/\d+\.\d+\/\d+\//.test(path);
        if (isCourseCall) {
          activeCourseFetches += 1;
          peakCourseFetches = Math.max(peakCourseFetches, activeCourseFetches);
          await sleep(20);
        }
        try {
          return await baseFetch(uni, path);
        } finally {
          if (isCourseCall) activeCourseFetches -= 1;
        }
      },
      clearSession: async () => undefined,
    };

    try {
      const brightspace = createBrightspaceService({ store, bridge });
      await brightspace.syncNow("carleton");
      expect(peakCourseFetches).toBeGreaterThan(0);
      expect(peakCourseFetches).toBeLessThanOrEqual(2);
    } finally {
      await store.close();
    }
  });

  it("merges companion Brightspace lab shells under parent course, syncs Banner captiontext timetable, and backfills course instructor", async () => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });
    const nowYear = new Date().getFullYear();
    const nowMonth = new Date().getMonth() + 1;
    const termSuffix = nowMonth <= 4 ? "10" : nowMonth <= 8 ? "20" : "30";
    const termSeason = nowMonth <= 4 ? "Winter" : nowMonth <= 8 ? "Summer" : "Fall";
    const activeTermCode = `${nowYear}${termSuffix}`;
    const startIso = new Date(Date.now() - 20 * 86_400_000).toISOString();
    const endIso = new Date(Date.now() + 20 * 86_400_000).toISOString();

    const bridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      beginSync: async () => undefined,
      endSync: async () => undefined,
      clearSession: async () => undefined,
      fetchJson: async (_uni, path) => {
        if (path === "/d2l/api/versions/") {
          return {
            status: 200,
            isJson: true,
            redirectedToSso: false,
            data: [
              { ProductCode: "lp", LatestVersion: "1.45" },
              { ProductCode: "le", LatestVersion: "1.74" },
            ],
          };
        }
        if (path.includes("/enrollments/myenrollments/")) {
          return {
            status: 200,
            isJson: true,
            redirectedToSso: false,
            data: {
              Items: [
                {
                  OrgUnit: {
                    Id: 77001,
                    Name: `SYSC2310A Intro to Digital Systems (LEC) ${termSeason} ${nowYear}`,
                    Code: `34476.${activeTermCode}`,
                    Type: { Id: 3 },
                  },
                  Access: { CanAccess: true, IsActive: true, StartDate: startIso, EndDate: endIso },
                },
                {
                  OrgUnit: {
                    Id: 77002,
                    Name: "SYSC2310L4E Intro to Digital Systems",
                    Code: `34477.${activeTermCode}`,
                    Type: { Id: 3 },
                  },
                  Access: { CanAccess: true, IsActive: true, StartDate: startIso, EndDate: endIso },
                },
              ],
              PagingInfo: { Bookmark: null, HasMoreItems: false },
            },
          };
        }
        if (path.includes("/77001/dropbox/folders/")) {
          return {
            status: 200,
            isJson: true,
            redirectedToSso: false,
            data: [{ Id: 11, Name: "Assignment 5", DueDate: endIso }],
          };
        }
        if (path.includes("/77002/dropbox/folders/")) {
          return {
            status: 200,
            isJson: true,
            redirectedToSso: false,
            data: [{ Id: 22, Name: "Lab 6", DueDate: endIso }],
          };
        }
        return { status: 200, isJson: true, redirectedToSso: false, data: [] };
      },
      fetchPortalPage: async (_uni, opts) => {
        if (opts.expectedOrigin === "https://central.carleton.ca") {
          if (opts.path.includes("bwskfshd.P_CrseSchdDetl") && opts.method === "GET") {
            return {
              status: 200,
              finalUrl: `${opts.expectedOrigin}${opts.path}`,
              redirectedToSso: false,
              html: `
                <form action="/prod/bwcklibs.P_StoreTerm" method="post">
                  <input type="hidden" name="calling_proc_name" value="bwskfshd.P_CrseSchdDetl" />
                  <select name="term_in">
                    <option value="${nowYear + 1}10">Winter ${nowYear + 1}</option>
                    <option value="${activeTermCode}">${termSeason} ${nowYear} (View only)</option>
                  </select>
                </form>
              `,
            };
          }
          if (opts.path.includes("bwcklibs.P_StoreTerm") && opts.method === "POST") {
            expect(opts.body).toContain(`term_in=${activeTermCode}`);
            expect(opts.body).toContain("calling_proc_name=bwskfshd.P_CrseSchdDetl");
            return {
              status: 200,
              finalUrl: `${opts.expectedOrigin}/prod/bwskfshd.P_CrseSchdDetl`,
              redirectedToSso: false,
              html: `
                <table class="plaintable"><tr><td>
                  <table class="datadisplaytable">
                    <caption class="captiontext">Intro to Digital Systems - SYSC 2310 - A</caption>
                    <tr><th class="ddlabel">Associated Term:</th><td class="dddefault">${termSeason} ${nowYear}</td></tr>
                    <tr><th class="ddlabel">CRN:</th><td class="dddefault">34476</td></tr>
                    <tr><th class="ddlabel">Assigned Instructor:</th><td class="dddefault">Dr. Grace Hopper (<abbr title="Primary">P</abbr>)</td></tr>
                  </table>
                  <table class="datadisplaytable">
                    <caption class="captiontext">Scheduled Meeting Times</caption>
                    <tr><th>Type</th><th>Time</th><th>Days</th><th>Where</th><th>Date Range</th><th>Schedule Type</th><th>Instructors</th></tr>
                    <tr><td>Class</td><td>2:35 pm - 3:55 pm</td><td>TR</td><td>ME 3275</td><td>Sep 09, ${nowYear} - Dec 08, ${nowYear}</td><td>Lecture</td><td>Dr. Grace Hopper (<abbr title="Primary">P</abbr>)</td></tr>
                  </table>
                </td></tr></table>
              `,
            };
          }
          return {
            status: 200,
            finalUrl: `${opts.expectedOrigin}${opts.path}`,
            redirectedToSso: false,
            html: "<html><body></body></html>",
          };
        }
        return {
          status: 200,
          finalUrl: `${opts.expectedOrigin}${opts.path}`,
          redirectedToSso: false,
          html: "<html><body></body></html>",
        };
      },
    };

    try {
      const brightspace = createBrightspaceService({ store, bridge });
      const res = await syncUniversityAll({ store, bridge, brightspace, universityId: "carleton" });
      expect(res.coursesSynced).toBe(1);
      expect(res.meetingsSynced).toBe(2);

      const sem = await store.getSemester();
      expect(sem.courses).toHaveLength(1);
      expect(sem.courses[0]!.code).toBe("SYSC 2310");
      expect(sem.courses[0]!.name).toBe("Intro to Digital Systems");
      expect(sem.courses[0]!.instructor).toBe("Dr. Grace Hopper");
      expect(sem.assessments.map((a) => a.title).sort()).toEqual(["Assignment 5", "Lab 6"]);
      expect(sem.assessments.every((a) => a.courseId === sem.courses[0]!.id)).toBe(true);
      expect(sem.meetings).toHaveLength(2);
      expect(sem.meetings.every((m) => m.courseId === sem.courses[0]!.id)).toBe(true);
    } finally {
      await store.close();
    }
  });

  it("learns submission status, feedback, instructor and unread counts from Brightspace and keeps the student's edits on resync", async () => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });
    const startIso = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const endIso = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const pastDue = new Date(Date.now() - 5 * 86_400_000).toISOString();
    const futureDue = new Date(Date.now() + 5 * 86_400_000).toISOString();
    const nowYear = new Date().getFullYear();
    const paths: string[] = [];
    let labCompleted = true;
    const ok = (data: unknown) => ({ status: 200, isJson: true, redirectedToSso: false, data });

    const bridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      beginSync: async () => undefined,
      endSync: async () => undefined,
      clearSession: async () => undefined,
      fetchJson: async (_uni, path) => {
        paths.push(path);
        if (path === "/d2l/api/versions/") {
          return ok([
            { ProductCode: "lp", LatestVersion: "1.64" },
            { ProductCode: "le", LatestVersion: "1.100" },
          ]);
        }
        if (path.includes("/enrollments/myenrollments/")) {
          return ok({
            Items: [
              {
                OrgUnit: {
                  Id: 500,
                  Name: `SYNTH 1001 A Synthetic Course Fall ${nowYear}`,
                  Code: `SYNTH1001A_${nowYear}`,
                  Type: { Id: 3 },
                },
                Access: { CanAccess: true, IsActive: true, StartDate: startIso, EndDate: endIso },
              },
            ],
            PagingInfo: { Bookmark: null, HasMoreItems: false },
          });
        }
        if (path.includes("/content/myItems/")) {
          expect(path).toContain("orgUnitIdsCSV=500");
          return ok({
            Objects: [
              {
                OrgUnitId: "500",
                ItemId: 1,
                ActivityType: 3,
                ItemName: "Lab 1 Report",
                DueDate: pastDue,
                DateCompleted: labCompleted ? pastDue : null,
                IsExempt: false,
              },
              {
                OrgUnitId: "500",
                ItemId: 2,
                ActivityType: 4,
                ItemName: "Quiz 1",
                DueDate: futureDue,
                DateCompleted: null,
                IsExempt: false,
              },
            ],
            Next: null,
          });
        }
        if (path.endsWith("/500/dropbox/folders/")) {
          return ok([
            { Id: 11, Name: "Lab 1 Report", DueDate: pastDue, GradeItemId: 901 },
            { Id: 12, Name: "Essay", DueDate: futureDue },
          ]);
        }
        if (path.endsWith("/500/quizzes/")) {
          return ok({
            Objects: [{ QuizId: 31, Name: "Quiz 1", DueDate: futureDue, IsActive: true }],
          });
        }
        if (path.endsWith("/500/grades/values/myGradeValues/")) {
          return ok([
            {
              GradeObjectIdentifier: "901",
              GradeObjectName: "Lab 1 (report)",
              GradeObjectType: 1,
              PointsNumerator: 8,
              PointsDenominator: 10,
              DisplayedGrade: "80 %",
              Comments: { Text: "Clear diagrams. Label your axes next time.", Html: "" },
            },
          ]);
        }
        if (path.endsWith("/500/updates/myUpdates")) {
          return ok({ UnreadAssignmentFeedback: 2, UnreadDiscussions: 5, UnattemptedQuizzes: 1 });
        }
        if (path.includes("/500/classlist/")) {
          expect(path).toContain("/classlist/paged/?roleId=109");
          return ok({
            Objects: [
              { RoleId: 109, DisplayName: "Ada Example", Email: "ada@example.edu" },
              { RoleId: 110, DisplayName: "A Classmate", Email: "classmate@example.edu" },
            ],
          });
        }
        return ok([]);
      },
    };

    try {
      const brightspace = createBrightspaceService({ store, bridge });
      await brightspace.syncNow("carleton");
      let sem = await store.getSemester();
      const byTitle = (t: string) => sem.assessments.find((a) => a.title === t)!;

      expect(paths.some((p) => p.includes("/classlist/") && !p.includes("roleId="))).toBe(false);
      expect(sem.courses[0]).toMatchObject({
        instructor: "Ada Example",
        email: "ada@example.edu",
        lmsUpdates: { unreadFeedback: 2, unreadDiscussions: 5, unattemptedQuizzes: 1 },
      });
      expect(JSON.stringify(sem)).not.toContain("classmate@example.edu");

      // Graded through its GradeItemId even though the gradebook names it differently.
      expect(byTitle("Lab 1 Report")).toMatchObject({
        state: "graded",
        score: 80,
        submissionTracked: true,
        submittedAt: new Date(pastDue).toISOString(),
        feedback: "Clear diagrams. Label your axes next time.",
      });
      expect(sem.assessments.filter((a) => a.title.startsWith("Lab 1"))).toHaveLength(1);
      expect(byTitle("Quiz 1")).toMatchObject({ state: "upcoming", submissionTracked: true });
      expect(byTitle("Quiz 1").url).toBe(
        "https://brightspace.carleton.ca/d2l/lms/quizzing/user/quiz_summary.d2l?qi=31&ou=500",
      );
      expect(byTitle("Essay").submissionTracked).toBeUndefined();
      expect(byTitle("Essay").url).toBe(
        "https://brightspace.carleton.ca/d2l/lms/dropbox/user/folder_submit_files.d2l?db=12&ou=500",
      );

      // The student marks the untracked essay handed in, renames the course and adds a note…
      await store.updateAssessment({
        id: byTitle("Essay").id,
        state: "submitted",
        notes: "Printed copy to TA",
      });
      await store.updateAssessment({ id: byTitle("Quiz 1").id, state: "submitted" });
      await store.updateCourse({ id: sem.courses[0]!.id, name: "My synthetic course" });

      // …and the next sync keeps all of it, except where Brightspace knows better.
      labCompleted = false;
      await brightspace.syncNow("carleton");
      sem = await store.getSemester();
      expect(byTitle("Essay")).toMatchObject({ state: "submitted", notes: "Printed copy to TA" });
      expect(byTitle("Quiz 1").state).toBe("upcoming");
      expect(byTitle("Lab 1 Report").state).toBe("graded");
      expect(sem.courses[0]!.name).toBe("My synthetic course");
    } finally {
      await store.close();
    }
  }, 30_000);

  it("reconciles stale connected rows to needs_reauth when cookies are absent and short-circuits shared-SSO portals on Unauthorized", async () => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });
    const now = new Date().toISOString();
    await store.saveConnection({
      provider: "brightspace",
      universityId: "carleton",
      state: "connected",
      lastSuccessAt: now,
      lastAttemptAt: now,
      courseCount: 4,
    });
    await store.saveConnection({
      provider: "banner_sis",
      universityId: "carleton",
      state: "connected",
      lastSuccessAt: now,
      lastAttemptAt: now,
      courseCount: 4,
    });
    await store.saveConnection({
      provider: "uachieve_audit",
      universityId: "carleton",
      state: "connected",
      lastSuccessAt: now,
      lastAttemptAt: now,
      courseCount: 1,
    });

    let portalCalls = 0;
    const bridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => false,
      hasSessionCookies: async () => false,
      beginSync: async () => undefined,
      endSync: async () => undefined,
      clearSession: async () => undefined,
      fetchJson: async () => ({ status: 401, data: null, isJson: false, redirectedToSso: true }),
      fetchPortalPage: async () => {
        portalCalls += 1;
        return { status: 401, html: "", finalUrl: "", redirectedToSso: true };
      },
    };

    try {
      const brightspace = createBrightspaceService({ store, bridge });
      // 1. Instant cookie-jar reconciliation replaces fake green badges with needs_reauth while keeping lastSuccessAt
      await brightspace.reconcileSessionState("carleton");
      const reconciled = await store.getSemester();
      for (const p of ["brightspace", "banner_sis", "uachieve_audit"] as const) {
        const c = reconciled.connections.find((x) => x.provider === p);
        expect(c?.state).toBe("needs_reauth");
        expect(c?.lastSuccessAt).toBe(now);
      }

      // 2. When Brightspace fails with Unauthorized on shared-SSO Carleton, Banner & uAchieve short-circuit without portal calls
      await expect(
        syncUniversityAll({ store, bridge, brightspace, universityId: "carleton" }),
      ).rejects.toThrow(/expired|sign in/i);
      expect(portalCalls).toBe(0);
    } finally {
      await store.close();
    }
  });

  it("keeps separate-login SIS and exam connections connected when only LMS cookies are missing", async () => {
    const now = new Date().toISOString();
    for (const [universityId, providers] of [
      ["concordia", ["brightspace", "banner_sis"] as const],
      ["western", ["brightspace", "banner_sis", "western_exams"] as const],
    ] as const) {
      const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
      const bridge: BrightspaceBridge = {
        openSignInWindow: async () => undefined,
        checkSession: async () => false,
        hasSessionCookies: async () => false,
        clearSession: async () => undefined,
        fetchJson: async () => ({ status: 401, data: null, isJson: false, redirectedToSso: true }),
      };
      try {
        await store.updateSettings({ universityId });
        for (const provider of providers) {
          await store.saveConnection({
            provider,
            universityId,
            state: "connected",
            lastSuccessAt: now,
            lastAttemptAt: now,
            courseCount: 1,
          });
        }
        const brightspace = createBrightspaceService({ store, bridge });
        await brightspace.reconcileSessionState(universityId);
        const byProvider = new Map(
          (await store.getSemester()).connections.map((c) => [c.provider, c.state]),
        );
        expect(byProvider.get("brightspace")).toBe("needs_reauth");
        expect(byProvider.get("banner_sis")).toBe("connected");
        if (universityId === "western") {
          expect(byProvider.get("western_exams")).toBe("connected");
        }
      } finally {
        await store.close();
      }
    }
  });

  it("serializes brightspace.syncNow RPC with university.syncAll and prevents disconnect races", async () => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });
    const secrets = createDevFileSecretStore(dir);
    let portalStarted!: () => void;
    const portalStartedPromise = new Promise<void>((r) => {
      portalStarted = r;
    });
    let releasePortal!: () => void;
    const portalGate = new Promise<void>((r) => {
      releasePortal = r;
    });
    let portalInFlight = false;
    let endSyncDuringPortal = false;

    let lmsStarted!: () => void;
    const lmsStartedPromise = new Promise<void>((r) => {
      lmsStarted = r;
    });
    let releaseLms!: () => void;
    const lmsGate = new Promise<void>((r) => {
      releaseLms = r;
    });
    let blockLms = false;

    const baseJson = makeWorkingBrightspaceJsonHandler();
    const bridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      beginSync: async () => undefined,
      endSync: async () => {
        if (portalInFlight) endSyncDuringPortal = true;
      },
      clearSession: async () => undefined,
      fetchJson: async (uni, path) => {
        if (blockLms && path.includes("/enrollments/myenrollments/")) {
          lmsStarted();
          await lmsGate;
        }
        return baseJson(uni, path);
      },
      fetchPortalPage: async (_uni, opts) => {
        if (opts.expectedOrigin === "https://central.carleton.ca" && !portalInFlight) {
          portalInFlight = true;
          portalStarted();
          await portalGate;
          portalInFlight = false;
        }
        return {
          status: 200,
          html: `<html><select name="term_in"><option value="202630">Fall 2026</option></select></html>`,
          finalUrl: `${opts.expectedOrigin}${opts.path}`,
          redirectedToSso: false,
        };
      },
    };
    const brightspace = createBrightspaceService({ store, bridge });
    const rpc = await startRpcServer({
      version: "2.0-test",
      dataDir: dir,
      store,
      secrets,
      brightspace,
      bridge,
      ai: stubAi,
    });
    const ws = new WebSocket(`${rpc.wsUrl}?token=${encodeURIComponent(rpc.token)}`);
    await new Promise<void>((r) => ws.once("open", () => r()));
    let seq = 0;
    const call = (method: string, params: unknown = {}) =>
      new Promise<RpcServerFrame>((resolve) => {
        const id = `req_${++seq}`;
        const onMsg = (raw: WebSocket.RawData) => {
          const frame = JSON.parse(raw.toString()) as RpcServerFrame;
          if (frame.type === "response" && frame.id === id) {
            ws.off("message", onMsg);
            resolve(frame);
          }
        };
        ws.on("message", onMsg);
        ws.send(JSON.stringify({ type: "request", id, method, params }));
      });
    try {
      // 1. Start university.syncAll and pause inside Phase 2 (Banner SIS)
      const syncAllP = call("university.syncAll", { universityId: "carleton" });
      await portalStartedPromise;
      const syncNowP = call("brightspace.syncNow", { universityId: "carleton" });
      await sleep(30);
      expect(endSyncDuringPortal).toBe(false);
      releasePortal();
      expect(await syncAllP).toMatchObject({ ok: true });
      expect(await syncNowP).toMatchObject({ ok: true });
      expect(endSyncDuringPortal).toBe(false);

      // 2. Start brightspace.syncNow, then disconnect while it is in flight
      blockLms = true;
      const slowSyncP = call("brightspace.syncNow", { universityId: "carleton" });
      await lmsStartedPromise;
      const disconnectP = call("brightspace.disconnect", {});
      await sleep(30);
      releaseLms();
      await Promise.all([slowSyncP, disconnectP]);
      expect((await store.getConnection()).state).toBe("disconnected");
    } finally {
      ws.close();
      await rpc.close();
      await store.close();
    }
  });

  it("keeps Banner data read before the session expired but reports needs_reauth, not connected", async () => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });
    const nowYear = new Date().getFullYear();
    const nowMonth = new Date().getMonth() + 1;
    const termSuffix = nowMonth <= 4 ? "10" : nowMonth <= 8 ? "20" : "30";
    const termSeason = nowMonth <= 4 ? "Winter" : nowMonth <= 8 ? "Summer" : "Fall";
    const activeTermCode = `${nowYear}${termSuffix}`;
    const startIso = new Date(Date.now() - 20 * 86_400_000).toISOString();
    const endIso = new Date(Date.now() + 20 * 86_400_000).toISOString();
    const ok = (data: unknown) => ({ status: 200, isJson: true, redirectedToSso: false, data });
    const page = (
      opts: PortalFetchOptions,
      html: string,
      redirectedToSso = false,
    ): PortalFetchResult => ({
      status: 200,
      finalUrl: `${opts.expectedOrigin}${opts.path}`,
      redirectedToSso,
      html,
    });
    const bridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      beginSync: async () => undefined,
      endSync: async () => undefined,
      clearSession: async () => undefined,
      fetchJson: async (_uni, path) => {
        if (path === "/d2l/api/versions/") {
          return ok([
            { ProductCode: "lp", LatestVersion: "1.45" },
            { ProductCode: "le", LatestVersion: "1.74" },
          ]);
        }
        if (path.includes("/enrollments/myenrollments/")) {
          return ok({
            Items: [
              {
                OrgUnit: {
                  Id: 77001,
                  Name: `SYSC2310A Intro to Digital Systems (LEC) ${termSeason} ${nowYear}`,
                  Code: `34476.${activeTermCode}`,
                  Type: { Id: 3 },
                },
                Access: { CanAccess: true, IsActive: true, StartDate: startIso, EndDate: endIso },
              },
            ],
            PagingInfo: { Bookmark: null, HasMoreItems: false },
          });
        }
        return ok([]);
      },
      fetchPortalPage: async (_uni, opts) => {
        if (opts.expectedOrigin !== "https://central.carleton.ca")
          return page(opts, "<html><body></body></html>");
        if (opts.path.includes("bwskfshd.P_CrseSchdDetl") && opts.method === "GET") {
          return page(
            opts,
            `
            <form action="/prod/bwcklibs.P_StoreTerm" method="post">
              <input type="hidden" name="calling_proc_name" value="bwskfshd.P_CrseSchdDetl" />
              <select name="term_in"><option value="${activeTermCode}">${termSeason} ${nowYear}</option></select>
            </form>`,
          );
        }
        if (opts.path.includes("bwcklibs.P_StoreTerm") && opts.method === "POST") {
          return page(
            opts,
            `
            <table class="datadisplaytable">
              <caption class="captiontext">Intro to Digital Systems - SYSC 2310 - A</caption>
              <tr><th class="ddlabel">CRN:</th><td class="dddefault">34476</td></tr>
            </table>
            <table class="datadisplaytable">
              <caption class="captiontext">Scheduled Meeting Times</caption>
              <tr><th>Type</th><th>Time</th><th>Days</th><th>Where</th><th>Date Range</th><th>Schedule Type</th><th>Instructors</th></tr>
              <tr><td>Class</td><td>2:35 pm - 3:55 pm</td><td>TR</td><td>ME 3275</td><td>Sep 09, ${nowYear} - Dec 08, ${nowYear}</td><td>Lecture</td><td>TBA</td></tr>
            </table>`,
          );
        }
        if (opts.path.includes("bwskogrd."))
          return page(opts, "<html><body>Sign in</body></html>", true);
        return page(opts, "<html><body></body></html>");
      },
    };

    try {
      const brightspace = createBrightspaceService({ store, bridge });
      const res = await syncUniversityAll({ store, bridge, brightspace, universityId: "carleton" });
      const banner = res.connections.find((c) => c.provider === "banner_sis");
      expect(banner?.state).toBe("needs_reauth");
      expect(banner?.error).toMatch(/expired/);
      const sem = await store.getSemester();
      expect(sem.meetings.length).toBeGreaterThan(0);
      expect(sem.connections.find((c) => c.provider === "banner_sis")?.state).toBe("needs_reauth");
    } finally {
      await store.close();
    }
  });

  it("proposes a moved Brightspace due date once, and never again after the student dismisses it", async () => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });
    const nowYear = new Date().getFullYear();
    const startIso = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const endIso = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const firstDue = new Date(Date.now() + 5 * 86_400_000).toISOString();
    const movedDue = new Date(Date.now() + 9 * 86_400_000).toISOString();
    let due = firstDue;
    const ok = (data: unknown) => ({ status: 200, isJson: true, redirectedToSso: false, data });
    const bridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      beginSync: async () => undefined,
      endSync: async () => undefined,
      clearSession: async () => undefined,
      fetchJson: async (_uni, path) => {
        if (path === "/d2l/api/versions/") {
          return ok([
            { ProductCode: "lp", LatestVersion: "1.64" },
            { ProductCode: "le", LatestVersion: "1.100" },
          ]);
        }
        if (path.includes("/enrollments/myenrollments/")) {
          return ok({
            Items: [
              {
                OrgUnit: {
                  Id: 500,
                  Name: `SYNTH 1001 A Synthetic Course Fall ${nowYear}`,
                  Code: `SYNTH1001A_${nowYear}`,
                  Type: { Id: 3 },
                },
                Access: { CanAccess: true, IsActive: true, StartDate: startIso, EndDate: endIso },
              },
            ],
            PagingInfo: { Bookmark: null, HasMoreItems: false },
          });
        }
        if (path.endsWith("/500/dropbox/folders/"))
          return ok([{ Id: 12, Name: "Essay", DueDate: due }]);
        return ok([]);
      },
    };

    try {
      const brightspace = createBrightspaceService({ store, bridge });
      await brightspace.syncNow("carleton");
      due = movedDue;
      await brightspace.syncNow("carleton");
      await brightspace.syncNow("carleton");
      let sem = await store.getSemester();
      const pending = sem.changes.filter((c) => c.status === "pending" && c.field === "due");
      expect(pending).toHaveLength(1);

      await store.dismissChange(pending[0]!.id);
      await brightspace.syncNow("carleton");
      sem = await store.getSemester();
      expect(sem.changes.filter((c) => c.status === "pending")).toHaveLength(0);
      expect(sem.changes).toHaveLength(1);
    } finally {
      await store.close();
    }
  }, 30_000);
  it("proposes a Brightspace due time that moved within the same day instead of silently keeping the old time", async () => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });
    const nowYear = new Date().getFullYear();
    const startIso = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const endIso = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const day = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    let due = `${day}T20:00:00-05:00`;
    const ok = (data: unknown) => ({ status: 200, isJson: true, redirectedToSso: false, data });
    const bridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      beginSync: async () => undefined,
      endSync: async () => undefined,
      clearSession: async () => undefined,
      fetchJson: async (_uni, path) => {
        if (path === "/d2l/api/versions/") {
          return ok([
            { ProductCode: "lp", LatestVersion: "1.64" },
            { ProductCode: "le", LatestVersion: "1.100" },
          ]);
        }
        if (path.includes("/enrollments/myenrollments/")) {
          return ok({
            Items: [
              {
                OrgUnit: {
                  Id: 500,
                  Name: `SYNTH 1001 A Synthetic Course Fall ${nowYear}`,
                  Code: `SYNTH1001A_${nowYear}`,
                  Type: { Id: 3 },
                },
                Access: { CanAccess: true, IsActive: true, StartDate: startIso, EndDate: endIso },
              },
            ],
            PagingInfo: { Bookmark: null, HasMoreItems: false },
          });
        }
        if (path.endsWith("/500/dropbox/folders/"))
          return ok([{ Id: 12, Name: "Essay", DueDate: due }]);
        return ok([]);
      },
    };

    try {
      const brightspace = createBrightspaceService({ store, bridge });
      await brightspace.syncNow("carleton");
      const before = (await store.getSemester()).assessments.find((a) => a.title === "Essay")!.due;
      due = `${day}T12:00:00-05:00`;
      await brightspace.syncNow("carleton");
      const sem = await store.getSemester();
      const pending = sem.changes.filter((c) => c.status === "pending" && c.field === "due");
      expect(pending).toHaveLength(1);
      expect(pending[0]!.oldDisplay).not.toBe(pending[0]!.newDisplay);
      expect(sem.assessments.find((a) => a.title === "Essay")!.due).toEqual(before);
    } finally {
      await store.close();
    }
  }, 30_000);

  it("budgets Brightspace requests by shell count so a full timetable with labs still syncs", async () => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });
    const nowYear = new Date().getFullYear();
    const nowMonth = new Date().getMonth() + 1;
    const termSuffix = nowMonth <= 4 ? "10" : nowMonth <= 8 ? "20" : "30";
    const termSeason = nowMonth <= 4 ? "Winter" : nowMonth <= 8 ? "Summer" : "Fall";
    const startIso = new Date(Date.now() - 20 * 86_400_000).toISOString();
    const endIso = new Date(Date.now() + 20 * 86_400_000).toISOString();
    const access = { CanAccess: true, IsActive: true, StartDate: startIso, EndDate: endIso };
    // Ten lectures, each with its own lab shell: 20 shells at 8 reads each, plus instructors.
    const items = Array.from({ length: 10 }, (_, i) => [
      {
        OrgUnit: {
          Id: 81000 + i,
          Name: `SYNT10${i}0A Synthetic Topic ${i} (LEC) ${termSeason} ${nowYear}`,
          Code: `5100${i}.${nowYear}${termSuffix}`,
          Type: { Id: 3 },
        },
        Access: access,
      },
      {
        OrgUnit: {
          Id: 82000 + i,
          Name: `SYNT10${i}0L4E Synthetic Topic ${i}`,
          Code: `5200${i}.${nowYear}${termSuffix}`,
          Type: { Id: 3 },
        },
        Access: access,
      },
    ]).flat();
    const ok = (data: unknown) => ({ status: 200, isJson: true, redirectedToSso: false, data });
    const bridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      beginSync: async () => undefined,
      endSync: async () => undefined,
      clearSession: async () => undefined,
      fetchJson: async (_uni, path) => {
        if (path === "/d2l/api/versions/") {
          return ok([
            { ProductCode: "lp", LatestVersion: "1.64" },
            { ProductCode: "le", LatestVersion: "1.100" },
          ]);
        }
        if (path.includes("/enrollments/myenrollments/")) {
          return ok({ Items: items, PagingInfo: { Bookmark: null, HasMoreItems: false } });
        }
        return ok([]);
      },
    };
    try {
      const brightspace = createBrightspaceService({ store, bridge });
      const result = await brightspace.syncNow("carleton");
      expect(result.coursesSynced).toBe(10);
      expect(result.connection.state).toBe("connected");
    } finally {
      await store.close();
    }
  }, 30_000);

  it("persists Brightspace announcements and availability windows end to end and exposes them to AI context and tools", async () => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });
    const nowMs = Date.now();
    const nowYear = new Date(nowMs).getFullYear();
    const startIso = new Date(nowMs - 20 * 86_400_000).toISOString();
    const endIso = new Date(nowMs + 20 * 86_400_000).toISOString();
    const opensTomorrowIso = new Date(nowMs + 24 * 3_600_000).toISOString();
    const dueInTwoDaysIso = new Date(nowMs + 48 * 3_600_000).toISOString();
    const closesInFourDaysIso = new Date(nowMs + 96 * 3_600_000).toISOString();
    const postedRecentIso = new Date(nowMs - 6 * 3_600_000).toISOString();
    const ok = (data: unknown) => ({ status: 200, isJson: true, redirectedToSso: false, data });

    const bridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      beginSync: async () => undefined,
      endSync: async () => undefined,
      clearSession: async () => undefined,
      fetchJson: async (_uni, path) => {
        if (path === "/d2l/api/versions/") {
          return ok([
            { ProductCode: "lp", LatestVersion: "1.64" },
            { ProductCode: "le", LatestVersion: "1.100" },
          ]);
        }
        if (path.includes("/enrollments/myenrollments/")) {
          return ok({
            Items: [
              {
                OrgUnit: {
                  Id: 610,
                  Name: `SYNTH 2002 A Synthetic Lab Fall ${nowYear}`,
                  Code: `SYNTH2002A_${nowYear}`,
                  Type: { Id: 3 },
                },
                Access: { CanAccess: true, IsActive: true, StartDate: startIso, EndDate: endIso },
              },
            ],
            PagingInfo: { Bookmark: null, HasMoreItems: false },
          });
        }
        if (path.endsWith("/610/news/")) {
          return ok([
            {
              Id: 9001,
              Title: "Quiz 3 opens tomorrow",
              Body: {
                Html: "<p>Review <b>Lecture 4</b> before opening the quiz.</p><script>bad()</script>",
              },
              StartDate: postedRecentIso,
              CreatedBy: "classmate@example.edu",
              IsHidden: false,
              IsPublished: true,
            },
          ]);
        }
        if (path.endsWith("/610/dropbox/folders/")) {
          return ok([
            {
              Id: 41,
              Name: "Report 1",
              DueDate: dueInTwoDaysIso,
              Availability: { StartDate: startIso, EndDate: closesInFourDaysIso },
            },
          ]);
        }
        if (path.endsWith("/610/quizzes/")) {
          return ok({
            Objects: [
              {
                QuizId: 51,
                Name: "Quiz 3",
                IsActive: true,
                StartDate: opensTomorrowIso,
                DueDate: dueInTwoDaysIso,
                EndDate: dueInTwoDaysIso,
              },
            ],
          });
        }
        if (path.endsWith("/610/updates/myUpdates")) {
          return ok({ UnreadAssignmentFeedback: 1, UnreadDiscussions: 0, UnattemptedQuizzes: 2 });
        }
        return ok([]);
      },
    };

    try {
      const brightspace = createBrightspaceService({ store, bridge });
      await brightspace.syncNow("carleton");

      const sem = await store.getSemester();
      expect(sem.announcements).toHaveLength(1);
      expect(sem.announcements[0]).toMatchObject({
        courseId: "course_bs_610",
        title: "Quiz 3 opens tomorrow",
        body: "Review Lecture 4 before opening the quiz.",
        externalId: "610:news:9001",
        sourceId: "src_bs_610_ann_9001",
      });
      expect(JSON.stringify(sem.announcements)).not.toContain("classmate@example.edu");
      expect(JSON.stringify(sem.announcements)).not.toContain("<script>");

      const quiz = sem.assessments.find((a) => a.title === "Quiz 3")!;
      expect(quiz.availableFrom?.instant).toBe(opensTomorrowIso);
      expect(quiz.closesAt?.instant).toBe(dueInTwoDaysIso);

      const report = sem.assessments.find((a) => a.title === "Report 1")!;
      expect(report.closesAt?.instant).toBe(closesInFourDaysIso);

      // Student adds a note and resyncs: note survives alongside availability window
      await store.updateAssessment({ id: report.id, notes: "Include benchmark table" });
      await brightspace.syncNow("carleton");
      const resynced = await store.getSemester();
      expect(resynced.assessments.find((a) => a.title === "Report 1")).toMatchObject({
        notes: "Include benchmark table",
        closesAt: { instant: closesInFourDaysIso },
      });
      expect(resynced.announcements).toHaveLength(1);

      // Shared AI/MCP tools expose announcements & availability windows
      const getTodayTool = HAYZEN_TOOLS.find((t) => t.name === "get_today")!;
      const todayRes = await getTodayTool.execute({}, store);
      const todayData = todayRes.data as {
        recentAnnouncements: Array<{ title: string }>;
        urgentAssessments: Array<{ title: string; availability?: string }>;
      };
      expect(todayData.recentAnnouncements.map((a) => a.title)).toContain("Quiz 3 opens tomorrow");
      expect(todayData.urgentAssessments.find((a) => a.title === "Quiz 3")?.availability).toMatch(
        /^Opens /,
      );

      const getCourseTool = HAYZEN_TOOLS.find((t) => t.name === "get_course")!;
      const courseRes = await getCourseTool.execute({ courseCode: "SYNTH 2002" }, store);
      expect(
        (courseRes.data as { announcements: Array<{ title: string }> }).announcements,
      ).toHaveLength(1);

      const searchTool = HAYZEN_TOOLS.find((t) => t.name === "search_semester")!;
      const searchRes = await searchTool.execute({ query: "Lecture 4" }, store);
      expect(
        (searchRes.data as { announcements: Array<{ title: string }> }).announcements,
      ).toHaveLength(1);
    } finally {
      await store.close();
    }
  }, 30_000);

  it("enters uAchieve /selfservice directly and treats HTML-encoded SAMLRequest bounces as needs_reauth", async () => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });
    const auditEntryUrls: string[] = [];
    const samlBounceHtml = `
      <html xmlns="http://www.w3.org/1999/xhtml">
        <body onload="document.forms[0].submit()">
          <form action="https&#x3a;&#x2f;&#x2f;cufed.carleton.ca&#x2f;adfs&#x2f;ls&#x2f;" method="post">
            <input type="hidden" name="SAMLRequest" value="PD94bWwgdmVyc2lvbj0iMS4wIi8+" />
          </form>
        </body>
      </html>
    `;

    const ok = (data: unknown) => ({ status: 200, data, isJson: true, redirectedToSso: false });
    const bridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      clearSession: async () => undefined,
      fetchJson: async (_uni, apiPath) => {
        if (apiPath.includes("/d2l/api/versions/")) {
          return ok([
            { ProductCode: "lp", LatestVersion: "1.45" },
            { ProductCode: "le", LatestVersion: "1.75" },
          ]);
        }
        if (apiPath.includes("/enrollments/myenrollments/")) {
          return ok({ PagingInfo: { Bookmark: null, HasMoreItems: false }, Items: [] });
        }
        return ok([]);
      },
      fetchPortalPage: async (_uni, opts) => {
        if (opts.expectedOrigin === "https://carleton.uachieve.com") {
          auditEntryUrls.push(opts.entryUrl);
          return {
            status: 200,
            html: samlBounceHtml,
            finalUrl: "https://carleton.uachieve.com/selfservice/saml/login;jsessionid=ABC",
            redirectedToSso: false,
          };
        }
        return {
          status: 200,
          html: "<html></html>",
          finalUrl: opts.entryUrl,
          redirectedToSso: false,
        };
      },
    };

    try {
      const brightspace = createBrightspaceService({ store, bridge });
      const res = await syncUniversityAll({ store, brightspace, bridge, universityId: "carleton" });
      expect(auditEntryUrls).toEqual(["https://carleton.uachieve.com/selfservice/audit/list.html"]);
      const auditConn = res.connections.find((c) => c.provider === "uachieve_audit");
      expect(auditConn?.state).toBe("needs_reauth");
    } finally {
      await store.close();
    }
  }, 30_000);
});

describe("Brightspace companion lab shells", () => {
  const LECTURE = 77001;
  const LAB = 77002;
  const day = 86_400_000;
  const iso = (offset: number) => new Date(Date.now() + offset * day).toISOString();
  const grade = (id: number, name: string, points: number) => ({
    GradeObjectType: 1,
    GradeObjectIdentifier: String(id),
    GradeObjectName: name,
    PointsNumerator: points,
    PointsDenominator: 10,
  });

  async function syncShells(...syncs: ReadonlyArray<Readonly<Record<string, unknown[]>>>) {
    let rows = syncs[0]!;
    const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
    const shell = (id: number, name: string) => ({
      OrgUnit: { Id: id, Name: name, Code: String(id), Type: { Id: 3 } },
      Access: { CanAccess: true, IsActive: true, StartDate: iso(-60), EndDate: iso(20) },
    });
    const ok = (data: unknown) => ({ status: 200, isJson: true, redirectedToSso: false, data });
    const base = makeWorkingBrightspaceJsonHandler();
    const bridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      clearSession: async () => undefined,
      fetchJson: async (uni, path) => {
        if (path.includes("/enrollments/myenrollments/"))
          return ok({
            Items: [
              shell(LECTURE, "SYSC2310A Intro to Digital Systems (LEC)"),
              shell(LAB, "SYSC2310L4E Intro to Digital Systems"),
            ],
            PagingInfo: { Bookmark: null, HasMoreItems: false },
          });
        const hit = Object.entries(rows).find(([part]) => path.includes(part));
        return hit ? ok(hit[1]) : base(uni, path);
      },
    };
    try {
      for (rows of syncs) await createBrightspaceService({ store, bridge }).syncNow("carleton");
      return (await store.getSemester()).assessments;
    } finally {
      await store.close();
    }
  }

  it("takes the grade from the lab shell when the lecture shell lists the same lab ungraded", async () => {
    const assessments = await syncShells({
      [`/${LECTURE}/dropbox/folders/`]: [
        { Id: 11, Name: "Lab 1", DueDate: iso(-30), Availability: { EndDate: iso(-29) } },
      ],
      [`/${LAB}/grades/values/myGradeValues/`]: [grade(1, "Lab 1", 9)],
    });
    expect(assessments).toHaveLength(1);
    expect(assessments[0]).toMatchObject({ title: "Lab 1", state: "graded", score: 90 });
  }, 30_000);

  it("drops the lab shell's own row once the lecture shell lists the same lab", async () => {
    const lecture = `/${LECTURE}/dropbox/folders/`;
    const labGrades = { [`/${LAB}/grades/values/myGradeValues/`]: [grade(1, "Lab 1", 9)] };
    const assessments = await syncShells(labGrades, {
      ...labGrades,
      [lecture]: [{ Id: 11, Name: "Lab 1", DueDate: iso(-30) }],
    });
    expect(assessments).toMatchObject([{ id: `asmt_bs_${LECTURE}_drop_11`, score: 90 }]);
  }, 30_000);

  it("keeps two items of one lab shell whose titles clean to the same name", async () => {
    const assessments = await syncShells({
      [`/${LAB}/grades/values/myGradeValues/`]: [
        grade(1, "Lab 1 Prelab Submission", 10),
        grade(2, "Lab 1 Report Submission", 5),
      ],
    });
    expect(assessments.map((a) => a.score).sort()).toEqual([100, 50]);
  }, 30_000);

  it("folds a bare dropbox and a subtitled graded quiz across lecture and lab shells", async () => {
    const due = iso(-30);
    const assessments = await syncShells({
      [`/${LECTURE}/dropbox/folders/`]: [
        { Id: 11, Name: "Assignment 1_Place to Upload Your Complete Solution", DueDate: due },
      ],
      [`/${LAB}/quizzes/`]: [
        {
          QuizId: 21,
          Name: "Assignment 1: Number Systems and Radix Complement",
          IsActive: true,
          DueDate: due,
          GradeItemId: 501,
        },
      ],
      [`/${LAB}/grades/values/myGradeValues/`]: [
        grade(501, "Assignment 1: Number Systems and Radix Complement", 10),
      ],
    });
    expect(assessments).toHaveLength(1);
    expect(assessments[0]).toMatchObject({
      title: "Assignment 1: Number Systems and Radix Complement",
      state: "graded",
      score: 100,
    });
  }, 30_000);
});

describe("Banner sync with failed or partial pages", () => {
  const year = new Date().getFullYear();
  const month = new Date().getMonth() + 1;
  const current =
    month <= 4
      ? { code: `${year}10`, label: `Winter ${year}` }
      : month <= 8
        ? { code: `${year}20`, label: `Summer ${year}` }
        : { code: `${year}30`, label: `Fall ${year}` };
  /** Newest first, as Banner lists them: one fall term per past year. */
  const gradeTerms = Array.from({ length: 8 }, (_, i) => ({
    code: `${year - 1 - i}30`,
    label: `Fall ${year - 1 - i}`,
  }));
  const termSelect = (terms: ReadonlyArray<{ code: string; label: string }>) =>
    `<form action="/prod/bwcklibs.P_StoreTerm" method="post"><select name="term_in">${terms
      .map((t) => `<option value="${t.code}">${t.label}</option>`)
      .join("")}</select></form>`;
  const timetable = `
    <table class="datadisplaytable">
      <caption class="captiontext">Intro to Digital Systems - SYSC 2310 - A</caption>
      <tr><th class="ddlabel">CRN:</th><td class="dddefault">34476</td></tr>
    </table>
    <table class="datadisplaytable">
      <caption class="captiontext">Scheduled Meeting Times</caption>
      <tr><th>Type</th><th>Time</th><th>Days</th><th>Where</th><th>Date Range</th><th>Schedule Type</th><th>Instructors</th></tr>
      <tr><td>Class</td><td>2:35 pm - 3:55 pm</td><td>TR</td><td>ME 3275</td><td>Jan 05, ${year} - Dec 08, ${year}</td><td>Lecture</td><td>TBA</td></tr>
    </table>`;
  const examTable = `
    <table>
      <tr><th>Reg Term</th><th>CRN</th><th>Course</th><th>Section</th><th>Exam Type</th><th>Exam Start Date</th><th>Exam Start Time</th><th>Exam End Time</th></tr>
      <tr><td>${current.code}</td><td>34476</td><td>SYSC2310</td><td>A</td><td>Final Exam</td><td>Dec 15, ${year}</td><td>9:00 am</td><td>12:00 pm</td></tr>
    </table>`;
  /** One 0.5-credit course per term: A+ (12) in the oldest term, C (5) in every later one. */
  const gradesPage = (termCode: string) => {
    const oldest = termCode === gradeTerms.at(-1)!.code;
    return `
    <table class="datadisplaytable"><caption>Student Information</caption>
      <tr><th>Academic Standing:</th><td>${termCode === gradeTerms[0]!.code ? "Academic Warning" : "Good Standing"}</td></tr>
    </table>
    <table class="datadisplaytable">
      <tr><th>CRN</th><th>Subject</th><th>Course</th><th>Section</th><th>Course Title</th><th>Final Grade</th><th>Attempted</th><th>Earned</th><th>GPA Hours</th><th>Quality Points</th></tr>
      <tr><td>1</td><td>SYNT</td><td>${termCode}</td><td>A</td><td>Synthetic Course</td><td>${oldest ? "A+" : "C"}</td><td>0.5</td><td>0.5</td><td>0.5</td><td>${oldest ? 6 : 2.5}</td></tr>
    </table>`;
  };

  async function syncBanner(
    failures: ReadonlyArray<(opts: PortalFetchOptions) => boolean | number> = [() => false],
  ) {
    const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
    let fails: (opts: PortalFetchOptions) => boolean | number = () => false;
    const html = (opts: PortalFetchOptions): string => {
      if (opts.path.includes("P_CrseSchdDetl")) return termSelect([current]);
      if (opts.path.includes("P_StoreTerm")) return timetable;
      if (opts.path.includes("p_exam_list")) return examTable;
      if (opts.path.includes("P_ViewTermGrde")) return termSelect(gradeTerms);
      if (opts.path.includes("P_ViewGrde"))
        return gradesPage(new URLSearchParams(opts.body).get("term_in") ?? "");
      return "<html><body></body></html>";
    };
    const bridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      clearSession: async () => undefined,
      fetchJson: makeWorkingBrightspaceJsonHandler(),
      fetchPortalPage: async (_uni, opts) => {
        const outcome = fails(opts);
        const status = outcome === true ? 500 : outcome === false ? 200 : outcome;
        if (status === 0) {
          return { status: 0, finalUrl: "", redirectedToSso: false, html: "" };
        }
        return {
          status,
          finalUrl: `${opts.expectedOrigin}${opts.path}`,
          redirectedToSso: false,
          html: status !== 200 ? "<html><body>Internal Server Error</body></html>" : html(opts),
        };
      },
    };
    try {
      const brightspace = createBrightspaceService({ store, bridge });
      for (const failure of failures) {
        fails = failure;
        await syncUniversityAll({ store, bridge, brightspace, universityId: "carleton" });
      }
      const semester = await store.getSemester();
      return {
        semester,
        banner: semester.connections.find((c) => c.provider === "banner_sis"),
      };
    } finally {
      await store.close();
    }
  }

  it("computes the cumulative GPA from every graded term, not only the six most recent", async () => {
    const { semester, banner } = await syncBanner();
    expect(banner?.state).toBe("connected");
    // Seven Cs (5) and one A+ (12).
    expect(semester.profile).toMatchObject({ cumulativeGpa: 5.88, totalEarnedCredits: 4 });
    expect(semester.transcript).toHaveLength(8);
  }, 30_000);

  it("shows the newest term's academic standing", async () => {
    const { semester } = await syncBanner();
    expect(semester.profile?.academicStanding).toBe("Academic Warning");
  }, 30_000);

  it("never saves a GPA from a transcript with a term missing", async () => {
    const oneTermFails = (opts: PortalFetchOptions) =>
      opts.path.includes("P_ViewGrde") && Boolean(opts.body?.includes(gradeTerms[1]!.code));
    const { semester, banner } = await syncBanner([oneTermFails]);
    expect(banner).toMatchObject({ state: "error", error: expect.stringMatching(/HTTP 500/) });
    expect(semester.profile?.cumulativeGpa).toBeUndefined();
    expect(semester.transcript ?? []).toEqual([]);
    expect(semester.meetings.length).toBeGreaterThan(0);
  }, 30_000);

  it("reports a failed timetable page as an error and keeps the last good timetable", async () => {
    const { semester, banner } = await syncBanner([
      () => false,
      (opts) => opts.path.includes("P_StoreTerm"),
    ]);
    expect(banner).toMatchObject({ state: "error", error: expect.stringMatching(/HTTP 500/) });
    expect(banner?.lastSuccessAt).toBeDefined();
    expect(semester.meetings.length).toBeGreaterThan(0);
  }, 30_000);

  it("reports a failed exam schedule page as an error", async () => {
    const { banner } = await syncBanner([(opts) => opts.path.includes("p_exam_list")]);
    expect(banner).toMatchObject({ state: "error", error: expect.stringMatching(/HTTP 500/) });
  }, 30_000);

  it("stays connected with a notice when only the exam page drops the connection", async () => {
    const { semester, banner } = await syncBanner([
      (opts) => (opts.path.includes("p_exam_list") ? 0 : false),
    ]);
    expect(banner).toMatchObject({
      state: "connected",
      notice: "Exam schedule not updated. The exam page on Carleton Central did not respond.",
    });
    expect(banner?.error).toBeUndefined();
    expect(banner?.lastSuccessAt).toBeDefined();
    expect(semester.meetings.length).toBeGreaterThan(0);
    expect(semester.transcript).toHaveLength(8);
  }, 30_000);

  it("keeps saved exams when the exam page goes offline later", async () => {
    const { semester, banner } = await syncBanner([
      () => false,
      (opts) => (opts.path.includes("p_exam_list") ? 0 : false),
    ]);
    expect(banner?.notice).toMatch(/Exam schedule not updated/);
    expect(semester.exams).toMatchObject([{ courseCode: "SYSC 2310", examType: "Final" }]);
  }, 30_000);

  it("clears the exam notice once the exam page answers again", async () => {
    const { banner } = await syncBanner([
      (opts) => (opts.path.includes("p_exam_list") ? 0 : false),
      () => false,
    ]);
    expect(banner?.state).toBe("connected");
    expect(banner?.notice).toBeUndefined();
  }, 30_000);

  it("is still an error when another page drops the connection too", async () => {
    const { banner } = await syncBanner([
      (opts) => (/p_exam_list|P_ViewTermGrde/.test(opts.path) ? 0 : false),
    ]);
    expect(banner).toMatchObject({
      state: "error",
      error: expect.stringMatching(/for your grades .*Exam schedule not updated/),
    });
  }, 30_000);
});

describe("two sections of one course code", () => {
  const year = new Date().getFullYear();
  const month = new Date().getMonth() + 1;
  const season = month <= 4 ? "Winter" : month <= 8 ? "Summer" : "Fall";
  const termCode = `${year}${month <= 4 ? "10" : month <= 8 ? "20" : "30"}`;
  const label = `${season} ${year}`;
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString();

  it("keeps their grades, classes and exams apart, and splits work an older sync had merged", async () => {
    const schedule = (section: string, crn: string, days: string) => `
      <table class="datadisplaytable">
        <caption class="captiontext">Synthetic Topic - COMP 4900 - ${section}</caption>
        <tr><th class="ddlabel">CRN:</th><td class="dddefault">${crn}</td></tr>
      </table>
      <table class="datadisplaytable">
        <caption class="captiontext">Scheduled Meeting Times</caption>
        <tr><th>Type</th><th>Time</th><th>Days</th><th>Where</th><th>Date Range</th><th>Schedule Type</th><th>Instructors</th></tr>
        <tr><td>Class</td><td>2:35 pm - 3:55 pm</td><td>${days}</td><td>XX 100</td><td>Jan 05, ${year} - Dec 30, ${year}</td><td>Lecture</td><td>TBA</td></tr>
      </table>`;
    const examRow = (section: string, crn: string, date: string) =>
      `<tr><td>${termCode}</td><td>${crn}</td><td>COMP4900</td><td>${section}</td><td>Final</td><td>${date}</td><td>09:00</td><td>12:00</td></tr>`;
    // Without section letters in the names, the shell marked "(LAB)" is taken for the other one's lab.
    let names: ReadonlyArray<readonly [number, string]> = [
      [4902, "COMP 4900 Synthetic Algorithms (OTH)"],
      [4901, "COMP 4900 Synthetic Geometry (LAB)"],
    ];
    const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
    const json = (data: unknown) => ({ status: 200, isJson: true, redirectedToSso: false, data });
    const versions = makeWorkingBrightspaceJsonHandler();
    const bridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      clearSession: async () => undefined,
      fetchJson: async (uni, path) => {
        if (path.includes("/enrollments/myenrollments/")) {
          return json({
            PagingInfo: { HasMoreItems: false, Bookmark: "" },
            Items: names.map(([Id, name]) => ({
              OrgUnit: { Id, Name: `${name} ${label}`, Code: `${Id}.${termCode}` },
              Access: { IsActive: true, CanAccess: true, StartDate: day(-60), EndDate: day(30) },
            })),
          });
        }
        const org = Number(/\/(490\d)\//.exec(path)?.[1]);
        if (path.endsWith("/myGradeValues/")) {
          return json([
            {
              GradeObjectType: 1,
              GradeObjectIdentifier: String(org),
              GradeObjectName: org === 4901 ? "Geometry Assignment" : "Algorithms Assignment",
              PointsNumerator: org === 4901 ? 9 : 5,
              PointsDenominator: 10,
            },
          ]);
        }
        return versions(uni, path);
      },
      fetchPortalPage: async (_uni, opts) => ({
        status: 200,
        finalUrl: `${opts.expectedOrigin}${opts.path}`,
        redirectedToSso: false,
        html: opts.path.includes("P_CrseSchdDetl")
          ? `<form action="/prod/bwcklibs.P_StoreTerm"><select name="term_in"><option value="${termCode}">${label}</option></select></form>`
          : opts.path.includes("P_StoreTerm")
            ? schedule("D", "33333", "MW") + schedule("E", "11111", "TR")
            : opts.path.includes("p_exam_list")
              ? `<table><tr><th>Reg Term</th><th>CRN</th><th>Course</th><th>Section</th><th>Exam Type</th><th>Exam Start Date</th><th>Exam Start Time</th><th>Exam End Time</th></tr>${examRow("D", "33333", `DEC-12-${year}`)}${examRow("E", "11111", `DEC-14-${year}`)}</table>`
              : "<html></html>",
      }),
    };
    try {
      const brightspace = createBrightspaceService({ store, bridge });
      const sync = async () => {
        await syncUniversityAll({ store, bridge, brightspace, universityId: "carleton" });
        const s = await store.getSemester();
        const code = (id: string | undefined) => s.courses.find((c) => c.id === id)?.code;
        return {
          courses: s.courses.map((c) => c.code).sort(),
          grades: s.assessments.map((a) => `${code(a.courseId)}: ${a.title} ${a.score}`).sort(),
          classes: [...new Set(s.meetings.map((m) => `${m.section}: ${code(m.courseId)}`))].sort(),
          exams: s.exams.map((e) => `${e.section}: ${code(e.courseId)} ${e.courseCode}`).sort(),
        };
      };
      expect((await sync()).courses).toEqual(["COMP 4900"]);

      names = [
        [4902, "Crosslist COMP4900E:COMP5900D [11111:22222] Synthetic Algorithms (OTH)"],
        [4901, "Crosslist COMP4900D:COMP5115F [33333:44444] Synthetic Geometry (LAB)"],
      ];
      expect(await sync()).toEqual({
        courses: ["COMP 4900D", "COMP 4900E"],
        grades: ["COMP 4900D: Geometry Assignment 90", "COMP 4900E: Algorithms Assignment 50"],
        classes: ["D: COMP 4900D", "E: COMP 4900E"],
        exams: ["D: COMP 4900D COMP 4900D", "E: COMP 4900E COMP 4900E"],
      });

      const getCourse = HAYZEN_TOOLS.find((t) => t.name === "get_course")!;
      const ask = async (courseCode: string) =>
        JSON.stringify((await getCourse.execute({ courseCode, view: "overview" }, store)).data);
      expect(await ask("COMP 4900")).toContain("COMP 4900D, COMP 4900E");
      expect(await ask("COMP 4900E")).toContain("course_bs_4902");

      // Section E is named as Hayzen 2.2.0 saved it, and the student has renamed section D.
      for (const { id, code } of (await store.getSemester()).courses) {
        const name = code === "COMP 4900E" ? names[0]![1] : "Geometry [Tuesdays]";
        await store.updateCourse({ id, name });
      }
      await sync();
      expect((await store.getSemester()).courses.map((c) => `${c.code}: ${c.name}`).sort()).toEqual(
        ["COMP 4900D: Geometry [Tuesdays]", "COMP 4900E: Synthetic Algorithms"],
      );
    } finally {
      await store.close();
    }
  }, 30_000);
});

describe("UIUC (Canvas + uAchieve under its own path) sync", () => {
  const AUDIT = "https://uachieve.apps.uillinois.edu";

  async function syncUiuc(
    readLink: string,
    denied?: "every page" | "the audit",
    thenBlankAudit = false,
  ) {
    let blankAudit = false;
    const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
    const calls: PortalFetchOptions[] = [];
    const bridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      clearSession: async () => undefined,
      fetchJson: async (_uni, path) => ({
        status: 200,
        isJson: true,
        redirectedToSso: false,
        data: path.startsWith("/api/v1/courses?")
          ? [{ id: "4101", course_code: "SYN 225", name: "Synthetic Structures" }]
          : [],
      }),
      fetchPortalPage: async (_uni, opts) => {
        calls.push(opts);
        const isList = opts.path === "/uachieve_uiuc/audit/list.html";
        return {
          status: 200,
          html: isList
            ? `<table class="resultList"><tr><td><a href="${readLink}">View Audit</a></td></tr></table>`
            : blankAudit
              ? "<html><body>Please try again later.</body></html>"
              : `<div class="requirement Status_OK rname_A"><div class="reqTitle">COMPOSITION I</div></div>
               <div class="requirement Status_NO rname_B"><div class="reqTitle">ELECTIVES</div></div>`,
          finalUrl:
            denied === "every page" || (denied && !isList)
              ? `${opts.expectedOrigin}/uachieve_uiuc/general/accessdenied.html`
              : `${opts.expectedOrigin}${opts.path}`,
          redirectedToSso: false,
        };
      },
    };
    try {
      const brightspace = createBrightspaceService({ store, bridge });
      if (denied) await brightspace.connect("uiuc", "uachieve_audit");
      const connected = await store.getSemester();
      await syncUniversityAll({ store, bridge, brightspace, universityId: "uiuc" });
      if (thenBlankAudit) {
        blankAudit = true;
        await syncUniversityAll({ store, bridge, brightspace, universityId: "uiuc" });
      }
      return { calls, connected, semester: await store.getSemester() };
    } finally {
      await store.close();
    }
  }

  it("resolves the audit link beside the school's own list page, not Carleton's /selfservice", async () => {
    const { calls, semester } = await syncUiuc("read.html?id=JobQueueRun!!!!c3ludGg=");
    expect(calls.map((c) => c.path)).toEqual([
      "/uachieve_uiuc/audit/list.html",
      "/uachieve_uiuc/audit/read.html?id=JobQueueRun!!!!c3ludGg=",
    ]);
    expect(calls.every((c) => c.expectedOrigin === AUDIT)).toBe(true);
    // Entering at the list itself gets the second page denied.
    expect(calls.map((c) => c.entryUrl)).toEqual([
      `${AUDIT}/uachieve_uiuc/`,
      `${AUDIT}/uachieve_uiuc/`,
    ]);
    expect(semester.courses.map((c) => c.code)).toEqual(["SYN 225"]);
    expect(semester.degreeAudit?.requirements.map((r) => `${r.title}: ${r.status}`)).toEqual([
      "COMPOSITION I: complete",
      "ELECTIVES: incomplete",
    ]);
    expect(semester.connections.map((c) => `${c.provider} ${c.state}`).sort()).toEqual([
      "brightspace connected",
      "uachieve_audit connected",
    ]);
  }, 30_000);

  it("never reports an Access Denied page as connected, though it answers HTTP 200", async () => {
    const { connected, semester } = await syncUiuc("read.html?id=1", "every page");
    for (const state of [connected, semester]) {
      const audit = state.connections.find((c) => c.provider === "uachieve_audit");
      expect(audit).toMatchObject({
        state: "error",
        error: expect.stringMatching(/denied access/),
      });
    }
    expect(semester.degreeAudit).toBeUndefined();
  }, 30_000);

  it("says access was denied when only the audit itself is refused", async () => {
    const { semester } = await syncUiuc("read.html?id=1", "the audit");
    expect(semester.connections.find((c) => c.provider === "uachieve_audit")).toMatchObject({
      state: "error",
      error: expect.stringMatching(/denied access/),
    });
    expect(semester.degreeAudit).toBeUndefined();
  }, 30_000);

  it("keeps the last good audit when the audit page comes back without requirements", async () => {
    const { semester } = await syncUiuc("read.html?id=1", undefined, true);
    expect(semester.connections.find((c) => c.provider === "uachieve_audit")).toMatchObject({
      state: "error",
      error: expect.stringMatching(/no requirements/),
    });
    expect(semester.degreeAudit?.requirements).toHaveLength(2);
  }, 30_000);

  it("refuses an audit link that leaves the audit host", async () => {
    const { calls, semester } = await syncUiuc(
      "https://other.example.invalid/audit/read.html?id=1",
    );
    expect(calls.map((c) => c.path)).toEqual(["/uachieve_uiuc/audit/list.html"]);
    expect(semester.degreeAudit).toBeUndefined();
    expect(semester.connections.find((c) => c.provider === "uachieve_audit")?.state).toBe("error");
  }, 30_000);
});

// ── uOttawa uoCampus (PeopleSoft Campus Solutions) ──────────────────────────────
// Synthetic pages shaped like the real uoCampus HTML; no real student data.

const PS_ORIGIN = "https://www.uocampus.uottawa.ca";
const PS_BASE = "/psc/csprpr9www/EMPLOYEE/SA/c/SA_LEARNER_SERVICES.";
const psSpan = (id: string, text: string) =>
  `<DIV id='win0div${id}'><span class='PSEDITBOX_DISPONLY' id='${id}' >${text}</span></DIV>`;
const psForm = (component: string, inner: string) => `<html><body>
<form id='${component}' name='win0' method='post' action="${PS_ORIGIN}${PS_BASE}${component}.GBL" class='PSForm'>
<input type='hidden' name='ICStateNum' id='ICStateNum' value='2' />
<input type='hidden' name='ICAction' id='ICAction' value='None' />
<input type='hidden' name='ICSID' id='ICSID' value='sid' />
${inner}</form></body></html>`;

function currentPsTermLabel(now = new Date()): string {
  const m = now.getMonth();
  return `${now.getFullYear()} ${m <= 3 ? "Winter" : m <= 7 ? "Spring/Summer" : "Fall"} Term`;
}

function psTermGrid(component: string, labelField: string, labels: string[]): string {
  return psForm(
    component,
    labels
      .map(
        (l, i) =>
          `<input class='PSRADIOBUTTON' type='radio' name='SSR_DUMMY_RECV1$sels$0' id='SSR_DUMMY_RECV1$sels$${i}$$0' value='${i}' />${psSpan(`${labelField}$${i}`, l)}`,
      )
      .join("\n") +
      `<input type='button' name='DERIVED_SSS_SCT_SSR_PB_GO' id='DERIVED_SSS_SCT_SSR_PB_GO' value='Continue' class='PSPUSHBUTTON' />`,
  );
}

function makeUoCampusPortal(opts: {
  readonly lose?: "schedule";
  readonly fail?: "history" | "expand" | "nextTerm";
  /** The label of a later term the student is already enrolled in. */
  readonly nextTerm?: string;
}) {
  const calls: Array<{
    method: string;
    path: string;
    entryUrl: string;
    body?: string | undefined;
  }> = [];
  const term = currentPsTermLabel();
  const pages = {
    scheduleGrid: psTermGrid("SSR_SSENRL_LIST", "TERM_CAR", [
      "2019 Fall Term",
      term,
      ...(opts.nextTerm ? [opts.nextTerm] : []),
    ]),
    schedule: psForm(
      "SSR_SSENRL_LIST",
      `${psSpan("DERIVED_REGFRM1_SSR_STDNTKEY_DESCR$11$", `${term} | Undergraduate | University of Ottawa`)}
<table><tr><td class='PAGROUPDIVIDER' align='left'>SYNTH 1001 - A SYNTHETIC COURSE</td></tr></table>
${psSpan("STATUS$0", "Enrolled")}
${psSpan("DERIVED_CLS_DTL_CLASS_NBR$0", "4242")}${psSpan("MTG_SECTION$0", "A00")}${psSpan("MTG_COMP$0", "Lecture")}
${psSpan("MTG_SCHED$0", "MoWe 10:00AM - 11:20AM")}${psSpan("MTG_LOC$0", "1 Example St (EXM) 101")}
${psSpan("DERIVED_CLS_DTL_SSR_INSTR_LONG$0", "Pat Example")}${psSpan("MTG_DATES$0", "09/09/2026 - 12/09/2026")}`,
    ),
    examGrid: psTermGrid("SSR_SSENRL_EXAM_L", "TERM_VAL", [term]),
    exams: psForm(
      "SSR_SSENRL_EXAM_L",
      `${psSpan("CLASS_NAME$0", "SYNTH 1001-A00<br />\r (4242)")}${psSpan("DERIVED_REGFRM1_DESCR45$0", "A SYNTHETIC COURSE (Lecture)")}
${psSpan("EXAM_TYPE1$0", "Final")}${psSpan("UO_SSEXMSCH1_VW_EXAM_DT$0", "12/14/2026")}
${psSpan("DERIVED_REGFRM1_SSR_MTG_SCHED_LONG$0", "9:00AM - 12:00PM")}${psSpan("DERIVED_REGFRM1_SSR_MTG_LOC_LONG$0", "1 Example St (GYM) A")}`,
    ),
    history: psForm(
      "SSS_MY_CRSEHIST",
      `${psSpan("CRSE_NAME$0", "SYNTH 1000")}${psSpan("CRSE_LINK$0", "EARLIER COURSE")}${psSpan("CRSE_TERM$0", "2025 Fall Term")}
<DIV id='win0divDERIVED_SSS_HST_SSR_GRADE_LONG$0'><span class="ps-label">A</span></DIV>${psSpan("CRSE_UNITS$0", "3.00")}
<DIV id='win0divCRSE_STATUS$0'><img src="/x.gif" alt="Taken"></DIV>`,
    ),
    center: psForm(
      "SSS_STUDENT_CENTER",
      `<a id='DERIVED_SSS_SCL_LS_PORT_HOLDS_LINK'>Holds</a>${psSpan("DERIVED_SSS_SCL_DESCR1$94$", "No Holds.")}<a id='DERIVED_SSS_SCL_LS_PORT_TODO_LINK'>To Do List</a>`,
    ),
    requirements: psForm(
      "SAA_SS_DPR_ADB",
      `<input type='button' name='DERIVED_SAA_DPR_SSS_EXPAND_ALL' id='DERIVED_SAA_DPR_SSS_EXPAND_ALL' value='Expand All' class='PSPUSHBUTTON' />`,
    ),
    requirementsExpanded: psForm(
      "SAA_SS_DPR_ADB",
      `<a class='PSHYPERLINK PTCOLLAPSE_ARROW' title='Collapse section Total Units Summary - 120 units' name='DERIVED_SAA_DPR_GROUPBOX1$0' id='DERIVED_SAA_DPR_GROUPBOX1$0'>x</a>
<p><span class=PSLONGEDITBOX><strong>Not Satisfied: &nbsp;</strong>Complete the required units.</span></p>
<span class=PSLONGEDITBOX><ul><LI>Units:  120.00 required, 3.00 taken, 117.00 needed</ul></span>`,
    ),
  };
  const fetchPortalPage = async (
    _uni: string,
    o: PortalFetchOptions,
  ): Promise<PortalFetchResult> => {
    calls.push({ method: o.method ?? "GET", path: o.path, entryUrl: o.entryUrl, body: o.body });
    const ok = (html: string): PortalFetchResult => ({
      status: 200,
      html,
      finalUrl: `${PS_ORIGIN}${o.path}`,
      redirectedToSso: false,
    });
    if (o.expectedOrigin !== PS_ORIGIN)
      return { status: 404, html: "", finalUrl: "", redirectedToSso: false };
    const component = o.path
      .slice(o.path.lastIndexOf(".", o.path.length - 5) + 1)
      .replace(/\.GBL.*$/, "");
    const post = o.method === "POST";
    switch (component) {
      case "SSR_SSENRL_LIST":
        if (opts.lose === "schedule")
          return {
            status: 401,
            html: "",
            finalUrl: "https://login.microsoftonline.com/x/saml2",
            redirectedToSso: true,
          };
        if (post && new URLSearchParams(o.body).get("SSR_DUMMY_RECV1$sels$0") === "2") {
          if (opts.fail === "nextTerm")
            return {
              status: 500,
              html: "",
              finalUrl: `${PS_ORIGIN}${o.path}`,
              redirectedToSso: false,
            };
          return ok(
            pages.schedule
              .replace(term, opts.nextTerm!)
              .replace("SYNTH 1001", "SYNTH 2002")
              .replace("4242", "5353")
              .replace("09/09/2026 - 12/09/2026", "01/11/2099 - 04/14/2099"),
          );
        }
        return ok(post ? pages.schedule : pages.scheduleGrid);
      case "SSR_SSENRL_EXAM_L":
        return ok(post ? pages.exams : pages.examGrid);
      case "SSS_MY_CRSEHIST":
        if (opts.fail === "history")
          return {
            status: 500,
            html: "",
            finalUrl: `${PS_ORIGIN}${o.path}`,
            redirectedToSso: false,
          };
        return ok(pages.history);
      case "SSS_STUDENT_CENTER":
        return ok(pages.center);
      case "SAA_SS_DPR_ADB":
        if (post && opts.fail === "expand")
          return {
            status: 500,
            html: "",
            finalUrl: `${PS_ORIGIN}${o.path}`,
            redirectedToSso: false,
          };
        return ok(post ? pages.requirementsExpanded : pages.requirements);
      default:
        return { status: 404, html: "", finalUrl: "", redirectedToSso: false };
    }
  };
  return { calls, fetchPortalPage };
}

describe("uOttawa uoCampus (PeopleSoft) sync", () => {
  it("syncs timetable, exams, transcript, holds and academic requirements with sequential postbacks", async () => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });
    const portal = makeUoCampusPortal({});
    const bridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      clearSession: async () => undefined,
      fetchJson: makeWorkingBrightspaceJsonHandler(),
      fetchPortalPage: portal.fetchPortalPage,
    };
    try {
      const brightspace = createBrightspaceService({ store, bridge });
      const res = await syncUniversityAll({ store, bridge, brightspace, universityId: "uottawa" });
      const byProvider = new Map(res.connections.map((c) => [c.provider, c]));
      expect(byProvider.get("banner_sis")?.state).toBe("connected");
      expect(byProvider.get("uachieve_audit")?.state).toBe("connected");

      const sem = await store.getSemester();
      expect(sem.meetings.map((m) => `${m.courseCode} ${m.day} ${m.startTime} ${m.crn}`)).toEqual([
        "SYNTH 1001 Mon 10:00 4242",
        "SYNTH 1001 Wed 10:00 4242",
      ]);
      // The schedule course is the Brightspace course, linked by code.
      expect(sem.meetings[0]!.courseId).toBe(sem.courses.find((c) => c.code === "SYNTH 1001")?.id);
      // uoCampus lists it as "A SYNTHETIC COURSE", but Brightspace gave a title, so that one stays.
      expect(sem.courses.map((c) => c.name)).toEqual(["Synthetic Course"]);
      expect(sem.exams.map((e) => `${e.courseCode} ${e.examType} ${e.date} ${e.location}`)).toEqual(
        ["SYNTH 1001 Final 2026-12-14 1 Example St (GYM) A"],
      );
      expect(sem.transcript.map((t) => `${t.courseCode} ${t.finalGrade} ${t.gpaHours}`)).toEqual([
        "SYNTH 1000 A 3",
      ]);
      expect(sem.profile).toMatchObject({ cumulativeGpa: 9, gpaScale: 10, totalEarnedCredits: 3 });
      expect(sem.holds).toEqual([]);
      expect(sem.degreeAudit?.requirements.map((r) => `${r.title} ${r.status}`)).toEqual([
        "Total Units Summary - 120 units incomplete",
      ]);
      expect(
        sem.sources.some(
          (s) =>
            s.kind === "banner_schedule" && s.url != null && new URL(s.url).origin === PS_ORIGIN,
        ),
      ).toBe(true);

      // Every request stays on uoCampus, enters through the Student Center or the audit page, and the
      // term postback carries the page's own state plus the chosen (current) term row.
      expect(portal.calls.map((c) => `${c.method} ${c.path.replace(PS_BASE, "")}`)).toEqual([
        "GET SSR_SSENRL_LIST.GBL",
        "POST SSR_SSENRL_LIST.GBL",
        "GET SSR_SSENRL_EXAM_L.GBL",
        "POST SSR_SSENRL_EXAM_L.GBL",
        "GET SSS_MY_CRSEHIST.GBL",
        "GET SSS_STUDENT_CENTER.GBL",
        "GET SAA_SS_DPR_ADB.GBL",
        "POST SAA_SS_DPR_ADB.GBL",
      ]);
      expect(portal.calls[0]!.entryUrl).toBe(`${PS_ORIGIN}${PS_BASE}SSS_STUDENT_CENTER.GBL`);
      const schedulePost = new URLSearchParams(portal.calls[1]!.body);
      expect(schedulePost.get("ICAction")).toBe("DERIVED_SSS_SCT_SSR_PB_GO");
      expect(schedulePost.get("ICSID")).toBe("sid");
      expect(schedulePost.get("SSR_DUMMY_RECV1$sels$0")).toBe("1");
      expect(new URLSearchParams(portal.calls[7]!.body).get("ICAction")).toBe(
        "DERIVED_SAA_DPR_SSS_EXPAND_ALL",
      );
    } finally {
      await store.close();
    }
  }, 30_000);

  it("keeps the next term's classes beside the live term while uoCampus lists both", async () => {
    const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
    const portal = makeUoCampusPortal({ nextTerm: "2099 Winter Term" });
    const bridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      clearSession: async () => undefined,
      fetchJson: makeWorkingBrightspaceJsonHandler(),
      fetchPortalPage: portal.fetchPortalPage,
    };
    try {
      const brightspace = createBrightspaceService({ store, bridge });
      await syncUniversityAll({ store, bridge, brightspace, universityId: "uottawa" });
      const sem = await store.getSemester();
      expect(new Set(sem.meetings.map((m) => m.courseCode))).toEqual(new Set(["SYNTH 1001"]));
      expect(sem.nextTerm).toMatchObject({ label: "Winter 2099", firstClassDate: "2099-01-11" });
      expect(sem.nextTerm?.meetings?.map((m) => `${m.courseCode} ${m.day} ${m.crn}`)).toEqual([
        "SYNTH 2002 Mon 5353",
        "SYNTH 2002 Wed 5353",
      ]);
      const tool = HAYZEN_TOOLS.find((t) => t.name === "get_class_schedule")!;
      const { data } = await tool.execute({ day: "Mon" }, store);
      expect(data).toMatchObject({ nextTerm: { meetings: [{ courseCode: "SYNTH 2002" }] } });
    } finally {
      await store.close();
    }
  }, 30_000);

  it("still syncs the current term when the next term's page fails, and keeps the classes it had", async () => {
    const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
    const sync = async (portal: ReturnType<typeof makeUoCampusPortal>) => {
      const bridge: BrightspaceBridge = {
        openSignInWindow: async () => undefined,
        checkSession: async () => true,
        clearSession: async () => undefined,
        fetchJson: makeWorkingBrightspaceJsonHandler(),
        fetchPortalPage: portal.fetchPortalPage,
      };
      const brightspace = createBrightspaceService({ store, bridge });
      const res = await syncUniversityAll({ store, bridge, brightspace, universityId: "uottawa" });
      return res.connections.find((c) => c.provider === "banner_sis")?.state;
    };
    const nextTerm = "2099 Winter Term";
    try {
      expect(await sync(makeUoCampusPortal({ nextTerm, fail: "nextTerm" }))).toBe("connected");
      const first = await store.getSemester();
      expect(first.meetings).toHaveLength(2);
      expect(first.exams).toHaveLength(1);
      expect(first.transcript).toHaveLength(1);
      expect(first.nextTerm).toBeUndefined();

      await sync(makeUoCampusPortal({ nextTerm }));
      const known = (await store.getSemester()).nextTerm;
      expect(known?.meetings).toHaveLength(2);
      expect(await sync(makeUoCampusPortal({ nextTerm, fail: "nextTerm" }))).toBe("connected");
      expect((await store.getSemester()).nextTerm).toEqual(known);

      // The portal read fine and no longer lists the term: the student dropped it.
      await sync(makeUoCampusPortal({}));
      expect((await store.getSemester()).nextTerm).toBeUndefined();
    } finally {
      await store.close();
    }
  }, 30_000);

  it("reports a uoCampus page failure as an error instead of a partial sync", async () => {
    for (const fail of ["history", "expand"] as const) {
      const dir = makeTempDir();
      const store = createSqliteSemesterStore({ dataDir: dir });
      const portal = makeUoCampusPortal({ fail });
      const bridge: BrightspaceBridge = {
        openSignInWindow: async () => undefined,
        checkSession: async () => true,
        clearSession: async () => undefined,
        fetchJson: makeWorkingBrightspaceJsonHandler(),
        fetchPortalPage: portal.fetchPortalPage,
      };
      try {
        const brightspace = createBrightspaceService({ store, bridge });
        const res = await syncUniversityAll({
          store,
          bridge,
          brightspace,
          universityId: "uottawa",
        });
        const byProvider = new Map(res.connections.map((c) => [c.provider, c]));
        const sem = await store.getSemester();
        if (fail === "history") {
          expect(byProvider.get("banner_sis")?.state).toBe("error");
          expect(byProvider.get("banner_sis")?.error).toMatch(/Course History.*500/);
          expect(byProvider.get("uachieve_audit")?.state).toBe("connected");
        } else {
          // A collapsed report hides satisfied groups, so it is never saved as the audit.
          expect(byProvider.get("uachieve_audit")?.state).toBe("error");
          expect(sem.degreeAudit).toBeUndefined();
          expect(byProvider.get("banner_sis")?.state).toBe("connected");
        }
      } finally {
        await store.close();
      }
    }
  }, 30_000);

  it("marks uoCampus as needing sign-in when SSO bounces, without touching other rows' truth", async () => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });
    const portal = makeUoCampusPortal({ lose: "schedule" });
    const bridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      clearSession: async () => undefined,
      fetchJson: makeWorkingBrightspaceJsonHandler(),
      fetchPortalPage: portal.fetchPortalPage,
    };
    try {
      const brightspace = createBrightspaceService({ store, bridge });
      const res = await syncUniversityAll({ store, bridge, brightspace, universityId: "uottawa" });
      const byProvider = new Map(res.connections.map((c) => [c.provider, c]));
      expect(byProvider.get("brightspace")?.state).toBe("connected");
      expect(byProvider.get("banner_sis")?.state).toBe("needs_reauth");
      expect(byProvider.get("banner_sis")?.error).toMatch(/uoCampus/);
      expect(byProvider.get("uachieve_audit")?.state).toBe("connected");
      expect(res.connections.every((c) => c.state !== "syncing")).toBe(true);
    } finally {
      await store.close();
    }
  }, 30_000);
});

describe("a PeopleSoft school with percentage grades and a May to August Spring", () => {
  it("keeps its Spring courses in July, names the term as the LMS does, and averages percentages", async () => {
    registerUniversity({
      ...getUniversity("uottawa"),
      id: "synthetic-percent",
      gpaMaximum: 100,
      letterGrades: [],
      gradePoints: { WF: 32 },
      failingGrades: ["WF"],
      percentGrades: { passMark: 50 },
      semesters: ["Winter", "Spring", "Fall"],
    });
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-07-20T15:00:00.000Z") });
    const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
    await store.updateSettings({ universityId: "synthetic-percent" });
    const portal = makeUoCampusPortal({});
    const lms = makeWorkingBrightspaceJsonHandler();
    const bridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      clearSession: async () => undefined,
      fetchJson: async (uni, path) => {
        if (!path.includes("/enrollments/myenrollments/")) return lms(uni, path);
        const course = (Id: number, Name: string) => ({
          OrgUnit: { Id, Name, Code: `SYN_${Id}` },
          Access: { IsActive: true, CanAccess: true },
        });
        return {
          status: 200,
          isJson: true,
          redirectedToSso: false,
          data: {
            PagingInfo: { HasMoreItems: false, Bookmark: "" },
            Items: [
              course(1, "SYNTH 1001 - Spring 2027"),
              course(2, "SYNTH 1000 - Winter 2027"),
              course(3, "SYNTH 2002 - Fall 2027"),
            ],
          },
        };
      },
      fetchPortalPage: async (uni, o) => {
        const page = await portal.fetchPortalPage(uni, o);
        const html = page.html
          .replace("09/09/2026 - 12/09/2026", "05/10/2027 - 08/05/2027")
          .replace("2025 Fall Term", "2026 Spring/Summer Term")
          .replace('"ps-label">A<', '"ps-label">82<');
        return { ...page, html };
      },
    };
    try {
      const brightspace = createBrightspaceService({ store, bridge });
      const res = await syncUniversityAll({
        store,
        bridge,
        brightspace,
        universityId: "synthetic-percent",
      });
      expect(res.connections.find((c) => c.provider === "banner_sis")?.state).toBe("connected");
      const sem = await store.getSemester();
      expect(sem.courses.map((c) => `${c.code} ${c.term}`)).toEqual(["SYNTH 1001 Spring 2027"]);
      expect(sem.termLabel).toBe("Spring 2027");
      expect(sem.transcript.map((t) => `${t.termLabel} ${t.finalGrade}`)).toEqual([
        "Spring 2026 82",
      ]);
      expect(sem.profile).toMatchObject({ cumulativeGpa: 82, gpaScale: 100 });
      // The app and its backups accept an average on this scale too.
      const audited = { ...sem, degreeAudit: { requirements: [], overallGpa: 82, majorGpa: 84 } };
      expect(SemesterViewSchema.safeParse(audited).error).toBeUndefined();
      expect(projectAcademicSnapshot(audited).error).toBeUndefined();
      const tool = HAYZEN_TOOLS.find((t) => t.name === "simulate_cgpa")!;
      const plannedCourses = [{ credits: 3, expectedGrade: "87.25%" }];
      const { data } = await tool.execute(tool.inputSchema.parse({ plannedCourses }), store);
      expect(data).toMatchObject({ currentGpa: 82, projectedGpa: 84.63, unmappedGrades: [] });
    } finally {
      vi.useRealTimers();
      await store.close();
    }
  }, 30_000);
});

describe("Sheridan SLATE (Brightspace) sync", () => {
  it("syncs five-digit INFO and COMM courses, attaches a lab shell, and leaves the community hub out", async () => {
    const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
    const lms = makeWorkingBrightspaceJsonHandler();
    const paths: string[] = [];
    const bridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      clearSession: async () => undefined,
      fetchPortalPage: async () => ({
        status: 404,
        html: "",
        finalUrl: "",
        redirectedToSso: false,
      }),
      fetchJson: async (uni, path) => {
        paths.push(path);
        if (!path.includes("/enrollments/myenrollments/")) return lms(uni, path);
        const shell = (Id: number, Name: string, Code: string) => ({
          OrgUnit: { Id, Name, Code },
          Access: { IsActive: true, CanAccess: true },
        });
        return {
          status: 200,
          isJson: true,
          redirectedToSso: false,
          data: {
            PagingInfo: { HasMoreItems: false, Bookmark: "" },
            Items: [
              shell(1, "INFO16611 - Information Systems", "INFO16611_1269_10001"),
              shell(2, "COMM 19999 Essential Communication Skills", "COMM 19999"),
              shell(3, "INFO16611L1 - Information Systems", "INFO16611L1_1269_10002"),
              shell(4, "Student Community Hub", "COMM_HUB"),
            ],
          },
        };
      },
    };
    try {
      const brightspace = createBrightspaceService({ store, bridge });
      await syncUniversityAll({ store, bridge, brightspace, universityId: "sheridan" });
      const { courses } = await store.getSemester();
      expect(courses.map((c) => `${c.brightspaceOrgId} ${c.code}: ${c.name}`).sort()).toEqual([
        "1 INFO 16611: Information Systems",
        "2 COMM 19999: Essential Communication Skills",
      ]);
      // The lab shell's own work is read; the community hub's is not.
      expect(paths.some((p) => /\/le\/[\d.]+\/3\//.test(p))).toBe(true);
      expect(paths.some((p) => /\/le\/[\d.]+\/4\//.test(p))).toBe(false);
    } finally {
      await store.close();
    }
  }, 30_000);
});

describe("Guelph CourseLink (Brightspace) sync", () => {
  it("syncs asterisk courses including SOC and COOP, attaches a lab shell, and matches AI course lookups", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-15T15:00:00.000Z") });
    const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
    const lms = makeWorkingBrightspaceJsonHandler();
    const paths: string[] = [];
    const bridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      clearSession: async () => undefined,
      fetchPortalPage: async () => ({
        status: 404,
        html: "",
        finalUrl: "",
        redirectedToSso: false,
      }),
      fetchJson: async (uni, path) => {
        paths.push(path);
        if (!path.includes("/enrollments/myenrollments/")) return lms(uni, path);
        const shell = (Id: number, Name: string, Code: string) => ({
          OrgUnit: { Id, Name, Code },
          Access: { IsActive: true, CanAccess: true },
        });
        return {
          status: 200,
          isJson: true,
          redirectedToSso: false,
          data: {
            PagingInfo: { HasMoreItems: false, Bookmark: "" },
            Items: [
              shell(1, "BIOL*1080*0101 (F26) Biological Concepts of Health", "BIOL*1080*0101_F26"),
              shell(2, "SOC*1100*0101 (F26) Sociology", "SOC*1100*0101_F26"),
              shell(
                3,
                "COOP*1100*DE01 (F26) Introduction to Co-operative Education",
                "COOP*1100*DE01_F26",
              ),
              shell(4, "BIOL*1080*L01 (F26) Biological Concepts of Health", "BIOL*1080*L01_F26"),
              shell(5, "Academic Integrity Training 2026", "COMM_HUB"),
            ],
          },
        };
      },
    };
    try {
      const brightspace = createBrightspaceService({ store, bridge });
      await syncUniversityAll({ store, bridge, brightspace, universityId: "guelph" });
      const { courses } = await store.getSemester();
      expect(courses.map((c) => `${c.brightspaceOrgId} ${c.code}: ${c.name}`).sort()).toEqual([
        "1 BIOL*1080: Biological Concepts of Health",
        "2 SOC*1100: Sociology",
        "3 COOP*1100: Introduction to Co-operative Education",
      ]);
      // The lab shell's own work is read; the training/community shell's is not.
      expect(paths.some((p) => /\/le\/[\d.]+\/4\//.test(p))).toBe(true);
      expect(paths.some((p) => /\/le\/[\d.]+\/5\//.test(p))).toBe(false);

      const getCourseTool = HAYZEN_TOOLS.find((t) => t.name === "get_course")!;
      const byAsterisk = await getCourseTool.execute(
        { courseCode: "BIOL*1080", view: "overview" },
        store,
      );
      const bySpace = await getCourseTool.execute(
        { courseCode: "BIOL 1080", view: "overview" },
        store,
      );
      expect(byAsterisk.summary).toBe("BIOL*1080");
      expect(bySpace.summary).toBe("BIOL*1080");
    } finally {
      vi.useRealTimers();
      await store.close();
    }
  }, 30_000);
});

describe("Waterloo LEARN and Quest sync", () => {
  it("reads both terms and past grades, and keeps an online course that has no class time", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-15T15:00:00.000Z") });
    const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
    await store.updateSettings({ universityId: "waterloo" });
    const portal = makeUoCampusPortal({ nextTerm: "Winter 2027" });
    let winter = { code: "CS 136", time: "MWF 1:30PM - 2:20PM" };
    const lms = makeWorkingBrightspaceJsonHandler();
    const quest = "https://quest.pecs.uwaterloo.ca/psc/SS/ACADEMIC/SA/c/SA_LEARNER_SERVICES.";
    const grades = `${psSpan("DERIVED_REGFRM1_SSR_STDNTKEY_DESCR$5$", "Spring 2026 | Undergraduate | University of Waterloo")}
      <div id="win0divCLS_LINK$0">${psSpan("CLS_LINK$span$0", "SYN 101")}</div>
      ${psSpan("STDNT_ENRL_SSV1_UNT_TAKEN$0", "0.50")}${psSpan("STDNT_ENRL_SSV1_CRSE_GRADE_OFF$0", "85")}`;
    const bridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      clearSession: async () => undefined,
      fetchJson: async (uni, path) => {
        const res = await lms(uni, path);
        if (!path.includes("/enrollments/myenrollments/")) return res;
        const shell = (Id: number, Name: string, Code: string) => ({
          OrgUnit: { Id, Name, Code },
          Access: { IsActive: true, CanAccess: true },
        });
        const Items = [
          shell(1, "CS 135 - Fall 2026", "CS135_lect_001_1269"),
          shell(2, "PD 11 (081) - Fall 2026", "PD11_081_cel_1269"),
          shell(3, "PD 12 (081) - Winter 2027", "PD12_081_cel_1271"),
        ];
        return { ...res, data: { PagingInfo: { HasMoreItems: false, Bookmark: "" }, Items } };
      },
      fetchPortalPage: async (uni, o) => {
        expect(o.expectedOrigin).toBe("https://quest.pecs.uwaterloo.ca");
        // With one term on record, the grades page opens on it.
        if (o.path.endsWith("/UW_SS_MENU.UW_SSR_SSENRL_GRDE.GBL"))
          return { status: 200, html: grades, finalUrl: quest, redirectedToSso: false };
        const page = await portal.fetchPortalPage(uni, { ...o, expectedOrigin: PS_ORIGIN });
        const html = page.html
          .replaceAll(`${PS_ORIGIN}${PS_BASE}`, quest)
          .replaceAll("2026 Fall Term", "Fall 2026")
          .replaceAll("SYNTH 1001", "CS 135")
          .replace(
            "<td class='PAGROUPDIVIDER' align='left'>CS 135",
            "<td class='PAGROUPDIVIDER'>PD 11</td>$&",
          )
          .replace(/SYNTH 2002([\s\S]*)MoWe [^<]+/, `${winter.code}$1${winter.time}`)
          .replace("MoWe 10:00AM", "TTh 10:00AM")
          // This student picked day-first dates.
          .replace("09/09/2026 - 12/09/2026", "09/09/2026 - 08/12/2026")
          .replace("01/11/2099 - 04/14/2099", "04/01/2027 - 05/04/2027");
        return { ...page, html };
      },
    };
    try {
      const brightspace = createBrightspaceService({ store, bridge });
      const sync = () =>
        syncUniversityAll({ store, bridge, brightspace, universityId: "waterloo" });
      const names = async () =>
        (await store.getSemester()).courses.map((c) => `${c.code}: ${c.name}`).sort();
      expect((await sync()).connections.map((c) => c.state)).toEqual(["connected", "connected"]);
      // LEARN gives no titles, and this Quest page lists PD 11 without one.
      expect(await names()).toEqual([
        "CS 135: A SYNTHETIC COURSE",
        "PD 11: PD 11 (081) - Fall 2026",
      ]);
      const cs135 = (await store.getSemester()).courses.find((c) => c.code === "CS 135")!;
      await store.updateCourse({ id: cs135.id, name: "CS 135" });
      // The second sync already has a saved timetable, which lists CS 135 but not PD 11.
      expect((await sync()).coursesSynced).toBe(2);
      // A name the student typed stays, even the bare code.
      expect(await names()).toEqual(["CS 135: CS 135", "PD 11: PD 11 (081) - Fall 2026"]);
      const sem = await store.getSemester();
      expect(sem.termLabel).toBe("Fall 2026");
      expect(sem.courses.map((c) => c.code).sort()).toEqual(["CS 135", "PD 11"]);
      expect(sem.meetings.map((m) => `${m.courseCode} ${m.day} ${m.startTime}`)).toEqual([
        "CS 135 Tue 10:00",
        "CS 135 Thu 10:00",
      ]);
      expect(sem.nextTerm).toMatchObject({ label: "Winter 2027", firstClassDate: "2027-01-04" });
      expect(sem.transcript).toMatchObject([
        { termLabel: "Spring 2026", courseCode: "SYN 101", finalGrade: "85", earnedCredits: 0.5 },
      ]);
      const opened = portal.calls.map((c) => c.path).join(" ");
      expect(opened).toContain("SSR_SSENRL_LIST");
      expect(opened).not.toMatch(/SSS_MY_CRSEHIST|SSR_SSENRL_EXAM_L|SAA_SS_DPR_ADB/);

      // In a co-op term, PD can be the only course.
      winter = { code: "PD 12", time: "TBA" };
      vi.setSystemTime(new Date("2027-02-15T15:00:00.000Z"));
      expect((await sync()).connections.map((c) => c.state)).toEqual(["connected", "connected"]);
      expect(await names()).toEqual(["PD 12: A SYNTHETIC COURSE"]);
    } finally {
      vi.useRealTimers();
      await store.close();
    }
  }, 30_000);
});

describe("TMU MyServiceHub (PeopleSoft) sync", () => {
  it("enters every page through the CAS launch URL and credits a passed course", async () => {
    const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
    const calls: PortalFetchOptions[] = [];
    const history = psForm(
      "SSS_MY_CRSEHIST",
      `${psSpan("CRSE_NAME$0", "SYN 101")}${psSpan("CRSE_TERM$0", "Fall 2025")}${psSpan("CRSE_UNITS$0", "1.00")}
<DIV id='win0divDERIVED_SSS_HST_SSR_GRADE_LONG$0'>PSD</DIV>`,
    );
    const bridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      clearSession: async () => undefined,
      fetchJson: makeWorkingBrightspaceJsonHandler(),
      fetchPortalPage: async (_uni, o) => {
        calls.push(o);
        return {
          status: 200,
          html: o.path.includes("SSS_MY_CRSEHIST") ? history : psForm("SYNTH", ""),
          finalUrl: `${o.expectedOrigin}${o.path}`,
          redirectedToSso: false,
        };
      },
    };
    try {
      const brightspace = createBrightspaceService({ store, bridge });
      const res = await syncUniversityAll({ store, bridge, brightspace, universityId: "tmu" });
      expect(res.connections.find((c) => c.provider === "banner_sis")?.state).toBe("connected");
      expect(calls.length).toBeGreaterThan(0);
      for (const call of calls) {
        expect(new URL(call.entryUrl).origin).toBe("https://cas.torontomu.ca");
        expect(call.expectedOrigin).toBe("https://sis.torontomu.ca");
        expect(call.path).toMatch(/^\/psc\/csprd\/EMPLOYEE\/SA\/c\//);
      }
      expect((await store.getSemester()).transcript).toMatchObject([
        { courseCode: "SYN 101", finalGrade: "PSD", earnedCredits: 1, gpaHours: 0 },
      ]);
    } finally {
      await store.close();
    }
  }, 30_000);
});

it("keeps Concordia's Moodle work while importing next term's schedule and official grades", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T15:00:00Z") });
  const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
  const courses = [
    { id: 1, shortname: "site-1", fullname: "SYN 123 - An example (Fall 2026)" },
    { id: 2, shortname: "INFO", fullname: "FALL 2026 Student resources" },
  ];
  const firstProgram = `<div id="win0divDERIVED_SSSACAD_SSR_GROUP5"><span class="PSTEXT">Example layout label</span><span class="PSTEXT">My Program</span><table id="ACE_DERIVED_SSSACAD_SSR_GROUP5"><tr><td>${[
    "Institution - Concordia University",
    "Career - Continuing Education",
    "Program - Example Non-degree Program",
    "Career - Undergraduate",
    "Program - Bachelor of Example Studies",
  ]
    .map((entry, index) => psSpan(`#ICSetFieldSSS_MY_ACAD.TREECNTRLFIELD1.S${index + 1}`, entry))
    .join("")}</td></tr></table></div>`;
  const changedProgram = firstProgram.replace(
    "Bachelor of Example Studies",
    "Bachelor of Changed Studies",
  );
  let programPage = firstProgram;
  const bridge: BrightspaceBridge = {
    openSignInWindow: async () => {},
    checkSession: async () => true,
    clearSession: async () => {},
    fetchJson: async (_, call) => ({
      status: 200,
      isJson: true,
      redirectedToSso: false,
      data: [{ error: false, data: call === moodleCoursesCall ? { courses } : { events: [] } }],
    }),
    fetchPortalPage: async (_, o) => {
      let html = "";
      if (o.path.includes("SSR_SSENRL_LIST")) {
        html = `<table><tr><td class="PAGROUPDIVIDER">SYN 456 - Winter course</td></tr></table>
          ${psSpan("DERIVED_REGFRM1_SSR_STDNTKEY_DESCR$0", "Winter 2027")}
          ${psSpan("MTG_SCHED$0", "MoWe 10:00AM - 11:20AM")}
          ${psSpan("MTG_DATES$0", "2027-01-11 - 2027-04-12")}`;
      } else if (o.path.includes("SSR_SSENRL_EXAM_L")) {
        html =
          psSpan("CLASS_NAME$0", "SYN 123-A") +
          psSpan("EXAM_DT$0", "2026-12-15") +
          psSpan("DERIVED_REGFRM1_SSR_MTG_SCHED_LONG$0", "9:00AM - 12:00PM");
      } else if (o.path.includes("SSS_MY_CRSEHIST")) {
        html =
          psSpan("CRSE_NAME$0", "SYN 100") +
          psSpan("CRSE_TERM$0", "Fall 2025") +
          psSpan("CRSE_UNITS$0", "3") +
          psSpan("CRSE_GRADE$0", "D-");
      } else if (o.path.includes("SSS_MY_ACAD")) {
        expect(o.expectedOrigin).toBe("https://campus.concordia.ca");
        expect(o.path).toBe("/psc/pscsprd/EMPLOYEE/SA/c/SA_LEARNER_SERVICES.SSS_MY_ACAD.GBL");
        expect(o.method).toBe("GET");
        expect(o.body).toBeUndefined();
        html = programPage;
      } else if (o.path.includes("SAA_SS_DPR_ADB")) {
        expect(o.expectedOrigin).toBe("https://campus.concordia.ca");
        expect(o.path).toContain("/psc/pscsprd/EMPLOYEE/SA/c/");
        const post = new URLSearchParams(o.body);
        const action = post.get("ICAction");
        const component =
          "https://campus.concordia.ca/psc/pscsprd/EMPLOYEE/SA/c/SA_LEARNER_SERVICES.SAA_SS_DPR_ADB.GBL";
        const form = (state: string, inner: string) =>
          `<form name="win0" action="${component}"><input type="hidden" name="ICStateNum" value="${state}">${inner}</form>`;
        const selector = (selected: boolean) =>
          `<p>Select Institution / Career</p><select name="DERIVED_SAA_DPR_SSR_STDNT_INSTCAR$63$" id="DERIVED_SAA_DPR_SSR_STDNT_INSTCAR$63$" onchange="addchg_win0(this);submitAction_win0(this.form,this.id);"><option value="CONCUUGRD" ${selected ? "selected" : ""}>1 - Concordia University &gt; Undergraduate</option><option value="CONCUCCCE">2 - Concordia University &gt; Continuing Education</option><option value="CONCUYMSC" ${selected ? "" : "selected"}>You must select a career to continue…</option></select><input type="button" id="DERIVED_SAA_DPR_SSS_PB_CHANGE" value="Generate">`;
        if (!action) {
          html = form("3", selector(false));
        } else if (action === "DERIVED_SAA_DPR_SSR_STDNT_INSTCAR$63$") {
          expect(post.get("ICStateNum")).toBe("3");
          expect(post.get("DERIVED_SAA_DPR_SSR_STDNT_INSTCAR$63$")).toBe("CONCUUGRD");
          html = form("4", selector(true));
        } else if (action === "DERIVED_SAA_DPR_SSS_PB_CHANGE") {
          expect(post.get("ICStateNum")).toBe("4");
          expect(post.get("DERIVED_SAA_DPR_SSR_STDNT_INSTCAR$63$")).toBe("CONCUUGRD");
          html = form(
            "5",
            '<input type="button" id="DERIVED_SAA_DPR_SSS_EXPAND_ALL" value="Expand All">',
          );
        } else {
          expect(action).toBe("DERIVED_SAA_DPR_SSS_EXPAND_ALL");
          expect(post.get("ICStateNum")).toBe("5");
          html =
            '<a title="Collapse section Example credits" name="DERIVED_SAA_DPR_GROUPBOX1$0"></a>' +
            "<ul><li>Units: 90 required, 30 taken, 60 needed</li></ul>";
        }
      }
      return { status: 200, html, finalUrl: o.expectedOrigin + o.path, redirectedToSso: false };
    },
  };
  try {
    const universityId = "concordia";
    await store.updateSettings({ universityId });
    const brightspace = createBrightspaceService({ store, bridge });
    for (const page of [
      firstProgram,
      changedProgram.replace("Career - Continuing Education", "Career - Graduate"),
      changedProgram.slice(0, changedProgram.indexOf("</table>")),
    ]) {
      programPage = page;
      await syncUniversityAll({ store, bridge, brightspace, universityId });
      const semester = await store.getSemester();
      expect(semester.termLabel).toBe("Fall 2026");
      expect(semester.courses.map((c) => c.code).sort()).toEqual(["INFO", "SYN 123"]);
      expect(semester.meetings).toHaveLength(0);
      expect(semester.nextTerm?.meetings?.map((m) => m.day)).toEqual(["Mon", "Wed"]);
      expect(semester.exams).toMatchObject([
        { courseId: "course_moodle_concordia_1", date: "2026-12-15", startTime: "09:00" },
      ]);
      expect(semester.transcript).toMatchObject([{ finalGrade: "D-", earnedCredits: 3 }]);
      expect(semester.profile).toMatchObject({
        program: "Bachelor of Example Studies",
        level: "Undergraduate",
        totalEarnedCredits: 3,
      });
      expect(semester.sources).toContainEqual(
        expect.objectContaining({
          id: "src_ps_academic_program",
          quote: "Bachelor of Example Studies · Undergraduate",
          authority: "official",
          url: "https://campus.concordia.ca/psc/pscsprd/EMPLOYEE/SA/c/SA_LEARNER_SERVICES.SSS_MY_ACAD.GBL",
        }),
      );
      expect(semester.degreeAudit).toMatchObject({
        requirements: [
          {
            title: "Example credits",
            status: "incomplete",
            earnedCredits: 30,
            requiredCredits: 90,
          },
        ],
      });
      expect(semester.degreeAudit?.earnedCredits).toBeUndefined();
      expect(semester.degreeAudit?.requiredCredits).toBeUndefined();
    }
    expect(await store.listArchivedTerms()).toHaveLength(0);
  } finally {
    await store.close();
    vi.useRealTimers();
  }
});

describe("TMU Advisement Report sync", () => {
  const uni = getUniversity("tmu");
  const audit = uni.audit!;
  if (audit.driver !== "peoplesoft_cs" || !audit.notice) throw new Error("Expected a TMU notice");
  const notice = audit.notice;
  const component = `${audit.origin}${audit.componentBase}${audit.academicRequirements}`;
  const page = (state: string, inner: string) =>
    `<html><body><form name='win0' action="${component}"><input type='hidden' name='ICStateNum' value='${state}'>${inner}</form></body></html>`;
  const ok = (html: string, status = 200, redirectedToSso = false): PortalFetchResult => ({
    html,
    status,
    redirectedToSso,
    finalUrl: component,
  });
  const box = (n: number, title: string, open = true, level = 1) =>
    `<a title='${open ? "Collapse" : "Expand"} section ${title}' name='DERIVED_SAA_DPR_GROUPBOX${level}$${n}'></a>`;
  const expand = `<input type='button' id='DERIVED_SAA_DPR_SSS_EXPAND_ALL' value='Expand All'><input type='button' id='DERIVED_SAA_DPR_SSS_COLLAPSE_ALL' value='Collapse All'>`;
  /** TMU's own layout, with an invented student. */
  const noticePage = (text = notice.text) => {
    const linked = (notice.links ?? []).reduce(
      (html, { label, url }) => html.replace(label, `<a href="${url}"><u>${label}</u></a>`),
      text.replace(" LINK ", "<br>LINK&nbsp;"),
    );
    const hidden = ["TA_SkipFldNms", "EnableSmartPrompt", "ICBcDomData"]
      .map((name) => `<input type='hidden' name='${name}' value=''>`)
      .join("");
    const goTo = "DERIVED_SSTSNAV_SSTS_MAIN_GOTO$27$";
    const menu = `<table id='ACE_DERIVED_SSTSNAV_SSTS_MAIN_GOTO'><tr><td><label id='${goTo}_LBL'>go to ...</label><select name='${goTo}' id='${goTo}'><option value=''></option><option value='1'>Example Billing</option></select><div id='win0divDERIVED_SSTSNAV_GO'><a name='DERIVED_SSTSNAV_GO' id='DERIVED_SSTSNAV_GO' href="javascript:submitAction_win0(document.win0,'DERIVED_SSTSNAV_GO');"><img id='DERIVED_SSTSNAV_GO$IMG' alt='Go' title='Go'></a></div></td></tr></table>`;
    const tabs = `<div id='PSTAB'><table><tr><td class='PT_CP_PAGETABTD'><a role='tab' href='/psc/demo_18/EMPLOYEE/SA/c/EXAMPLE.GBL?Page=EXAMPLE&amp;Action=U'><span>Example Ta<abbr class='PTUNDERLINE'>b</abbr></span></a></td></tr></table></div>`;
    const crumb = `<div id='pt_fakeBC'><ul><li><a href='${component}'>My Academic Requirements</a></li></ul></div>`;
    const footer = `<div id='win0divDERIVED_SSTSNAV_SSS_FOOTER_LINKS'><div><img alt='Go to top icon'><a class='PSHYPERLINK' href='#'><span>Go to top</span></a></div></div>`;
    return page(
      "1",
      `${crumb}${menu}${tabs}${hidden}<a id='ICFirstAnchor_win0'></a><input type='button' id='COPYCONSOLE' value='Copy' alt='copy to clipboard'><span id='DERIVED_SSTSNAV_PERSON_NAME'>Synthetic Person</span><span id='app_label'>My Academic Requirements</span><div id='win0divRU_DERIVED_SR_COMMENTS'><p>${linked.replaceAll("\n", "</p><p>")}</p></div><span id='${notice.button}$span' title='Next set of data'><a id='${notice.button}' href="javascript:submitAction_win0(document.win0,'${notice.button}');">View Advisement Report</a></span>${footer}`,
    );
  };
  const rows = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => from + i)
      .map(
        (n) =>
          psSpan(`CRSE_NAME$span$${n}`, `SYN ${100 + n}`) +
          psSpan(`CRSE_UNITS$${n}`, "1.00") +
          `<div id='win0divCRSE_STAT$${n}'>${n < 4 ? "<img alt='Taken'>" : ""}</div>`,
      )
      .join("");
  const viewAll = (label: string) =>
    `<a id='SAA_ACRSE_VW$hviewall$0' href='javascript:void(0)'>${label}</a>`;
  const statusLine = (status: string, text: string, id: string) =>
    `<div id='win0divDERIVED_SAA_DPR_SAA_DESCRLONG_${id}'><p><strong>${status}:</strong> ${text}</p></div>`;
  const report = (state: string, range: string, label: string, last: number) =>
    page(
      state,
      expand +
        box(0, "Example Information") +
        box(1, "Example Program") +
        statusLine("Not Satisfied", "Complete everything", "01$1") +
        box(0, "Core", true, 3) +
        statusLine("Not Satisfied", "Complete the courses", "05$0") +
        "<ul><li>Courses:  11 required, 4 taken, 7 needed</li></ul>" +
        `<table id='SAA_ACRSE_VW$scroll$0'><tr><td><select id='SAA_ACRSE_VW$hpage$0'><option>${range}</option></select>${viewAll(label)}${rows(0, last)}</td></tr></table>`,
    );
  const collapsed = page(
    "2",
    expand + box(0, "Example Information", false) + box(1, "Example Program", false),
  );
  const paged = report("3", "1-10 of 11", "View All", 9);
  const full = report("4", "1-11 of 11", "View 10", 10);
  const agreed = {
    universityId: "tmu" as const,
    text: notice.text,
    acceptedAt: "2026-12-30T12:00:00.000Z",
  };
  const savedAudit = {
    runDate: "2026-12-22",
    requirements: [
      { title: "Saved synthetic requirement", status: "complete" as const, remainingCourses: [] },
    ],
  };
  const run = async (
    pages: ReadonlyArray<PortalFetchResult>,
    acceptedAuditNotice: AppSettings["acceptedAuditNotice"] = agreed,
    withdrawDuring?: number,
  ) => {
    const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
    const syncedAt = "2026-12-30T15:00:00.000Z";
    const actions: Array<string | null> = [];
    const states: Array<string | null> = [];
    const requests: Array<{ readonly path: string; readonly fields: ReadonlyArray<string> }> = [];
    try {
      await store.updateSettings({ universityId: "tmu", acceptedAuditNotice });
      await store.applyAuditSync({
        universityId: "tmu",
        degreeAudit: savedAudit,
        sources: [],
        syncedAt: "2026-12-22T15:00:00.000Z",
      });
      const audits = async () =>
        (await store.getSemester()).connections.find((c) => c.provider === "uachieve_audit");
      await syncPeopleSoftAudit(
        {
          store,
          universityId: "tmu",
          uni,
          syncedAt,
          emit: () => {},
          lookupCourseId: () => undefined,
          normCode: (code) => code,
          fetchPortalPage: async (_, o) => {
            const post = new URLSearchParams(o.body);
            actions.push(post.get("ICAction"));
            states.push(post.get("ICStateNum"));
            requests.push({ path: o.path, fields: [...post.keys()] });
            if (actions.length === withdrawDuring)
              await store.updateSettings({ acceptedAuditNotice: null });
            return pages[actions.length - 1] ?? ok("", 500);
          },
        },
        audit,
        await audits(),
      );
      const sem = await store.getSemester();
      return { actions, states, requests, summary: sem.degreeAudit, connection: await audits() };
    } finally {
      await store.close();
    }
  };
  const EXPAND = "DERIVED_SAA_DPR_SSS_EXPAND_ALL";
  const VIEW_ALL = "SAA_ACRSE_VW$hviewall$0";

  it.each([
    ["never agreed", null],
    ["agreed to other wording", { ...agreed, text: "An older notice" }],
    ["agreed to only its last sentence", { ...agreed, text: notice.text.split("\n").at(-1)! }],
    ["agreed for another school", { ...agreed, universityId: "uottawa" as const }],
  ])("opens nothing when the student has %s", async (_name, accepted) => {
    const { actions, summary, connection } = await run([ok(noticePage())], accepted);
    expect(actions).toEqual([]);
    expect(summary).toEqual(savedAudit);
    expect(connection).toMatchObject({
      state: "disconnected",
      lastSuccessAt: "2026-12-22T15:00:00.000Z",
    });
    expect(connection?.error).toBeUndefined();
  });

  it("does not press the button when the agreement is withdrawn while the notice loads", async () => {
    const { actions, summary, connection } = await run(
      [ok(noticePage()), ok(collapsed), ok(full)],
      agreed,
      1,
    );
    expect(actions).toEqual([null]);
    expect(summary).toEqual(savedAudit);
    expect(connection).toMatchObject({
      state: "disconnected",
      lastSuccessAt: "2026-12-22T15:00:00.000Z",
    });
  });

  it("opens the report, expands it, loads paged courses, and saves course counts", async () => {
    const { actions, states, requests, summary, connection } = await run([
      ok(noticePage()),
      ok(collapsed),
      ok(paged),
      ok(full),
    ]);
    expect(actions).toEqual([null, notice.button, EXPAND, VIEW_ALL]);
    expect(states).toEqual([null, "1", "2", "3"]);
    // The page's own menu and tabs are never followed or sent back.
    for (const { path, fields } of requests) {
      expect(path).toContain(audit.academicRequirements);
      expect(fields.filter((name) => name.includes("SSTSNAV"))).toEqual([]);
    }
    expect(connection?.state).toBe("connected");
    expect(summary?.requirements).toEqual([
      {
        title: "Example Program · Core",
        status: "incomplete",
        requiredCourses: 11,
        earnedCourses: 4,
        summary: "Complete the courses",
        remainingCourses: [
          "SYN 104",
          "SYN 105",
          "SYN 106",
          "SYN 107",
          "SYN 108",
          "SYN 109",
          "SYN 110",
        ],
      },
    ]);
  });

  it("keeps the whole list when loading it completes a requirement", async () => {
    const met = (html: string) =>
      html
        .replaceAll("Not Satisfied:", "Satisfied:")
        .replace("11 required, 4 taken, 7 needed", "4 required, 4 taken, 0 needed")
        .replace(
          "</form>",
          `${box(2, "Part A", true, 3)}${statusLine("Satisfied", "Done", "05$2")}</form>`,
        );
    const { actions, summary } = await run([
      ok(noticePage()),
      ok(collapsed),
      ok(met(paged)),
      ok(met(full)),
    ]);
    expect(actions).toEqual([null, notice.button, EXPAND, VIEW_ALL]);
    expect(summary?.requirements.map((r) => [r.title, r.status])).toEqual([
      ["Example Program · Core", "complete"],
      ["Example Program · Part A", "complete"],
    ]);
  });

  it("says what to do about an unknown notice page without repeating the page", async () => {
    const { connection, actions } = await run([
      ok(noticePage().replace("<p>", "<p>Synthetic Person, please pay</p><p>")),
    ]);
    expect(actions).toEqual([null]);
    expect(connection?.error).toContain("Open the report in MyServiceHub");
    expect(connection?.error).toContain("did not accept");
    expect(connection?.error).not.toContain("Synthetic Person");
    expect(connection?.unreadable).toBe(true);
  });

  it("offers a new sign-in unless the page itself is what Hayzen cannot read", async () => {
    const odd = full.replaceAll("<strong>Not Satisfied:</strong>", "<em>Incomplete:</em>");
    const unread = await run([ok(noticePage()), ok(collapsed), ok(odd)]);
    expect(unread.connection).toMatchObject({ state: "error", unreadable: true });
    const failed = await run([ok("", 503)]);
    expect(failed.connection?.state).toBe("error");
    expect(failed.connection?.unreadable).toBeUndefined();
  });

  it("opens the report in a window numbered other than 0", async () => {
    const { actions, connection } = await run(
      [noticePage(), collapsed, paged, full].map((html) => ok(html.replaceAll("win0", "win6"))),
    );
    expect(actions).toEqual([null, notice.button, EXPAND, VIEW_ALL]);
    expect(connection?.state).toBe("connected");
  });

  it.each([
    ["the request fails", ok("", 500)],
    ["the report comes back collapsed", ok(collapsed)],
    ["the answer lost a group", ok(full.replace(box(0, "Example Information"), ""))],
    ["the answer is cut off", ok(full.replace("</form></body></html>", ""))],
  ])("marks the requirement partial when %s while loading more courses", async (_name, answer) => {
    const { summary, connection } = await run([ok(noticePage()), ok(collapsed), ok(paged), answer]);
    expect(connection?.state).toBe("connected");
    expect(summary?.requirements).toHaveLength(1);
    expect(summary?.requirements[0]?.summary).toContain("may be incomplete");
    expect(summary?.requirements[0]?.remainingCourses).not.toContain("SYN 110");
  });

  it.each<[string, ReadonlyArray<PortalFetchResult>, number, "error" | "needs_reauth"]>([
    [
      "only the last sentence of the notice",
      [ok(noticePage(notice.text.split("\n").at(-1)))],
      1,
      "error",
    ],
    ["changed notice wording", [ok(noticePage("BY CLICKING, I AGREE TO PAY."))], 1, "error"],
    [
      "extra notice wording",
      [ok(noticePage(`${notice.text} I ALSO AGREE TO SOMETHING ELSE.`))],
      1,
      "error",
    ],
    [
      "notice wording outside the form",
      [ok(noticePage().replace("</form>", "</form><p>I ALSO AGREE TO PAY.</p>"))],
      1,
      "error",
    ],
    [
      "an unknown hidden field on the notice page",
      [ok(noticePage().replace("</form>", "<input type='hidden' name='FLAG' value='Y'></form>"))],
      1,
      "error",
    ],
    [
      "an expanded report that lost a group",
      [
        ok(noticePage()),
        ok(collapsed.replace("</form>", `${box(2, "Example Minor", false)}</form>`)),
        ok(full),
      ],
      3,
      "error",
    ],
    [
      "a requirement written in an unknown way",
      [
        ok(noticePage()),
        ok(collapsed),
        ok(full.replaceAll("<strong>Not Satisfied:</strong>", "<em>Incomplete:</em>")),
      ],
      3,
      "error",
    ],
    ["an unfamiliar page without the button", [ok(page("1", "<p>Maintenance</p>"))], 1, "error"],
    [
      "a form that posts to another component",
      [ok(noticePage().replace("SAA_SS_DPR_ADB", "SSR_SSENRL_ADD"))],
      1,
      "error",
    ],
    ["a button that leads back to the notice", [ok(noticePage()), ok(noticePage())], 2, "error"],
    ["a failed button press", [ok(noticePage()), ok("", 503)], 2, "error"],
    ["a lost session", [ok(noticePage()), ok("", 200, true)], 2, "needs_reauth"],
    [
      "one section left collapsed",
      [
        ok(noticePage()),
        ok(collapsed),
        ok(full.replace("</form>", `${box(2, "Example Minor", false)}</form>`)),
      ],
      3,
      "error",
    ],
    [
      "a cut-off report",
      [ok(noticePage()), ok(collapsed), ok(paged.replace("</form></body></html>", ""))],
      3,
      "error",
    ],
  ])("keeps the saved audit after %s", async (_name, pages, requests, state) => {
    const { actions, summary, connection } = await run(pages);
    expect(actions).toHaveLength(requests);
    expect(connection?.state).toBe(state);
    expect(summary).toEqual(savedAudit);
  });

  it("forgets the agreement on disconnect, even when clearing the session fails", async () => {
    const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
    try {
      await store.updateSettings({ universityId: "tmu", acceptedAuditNotice: agreed });
      const bridge = {
        clearSession: async () => {
          throw new Error("synthetic failure");
        },
      } as unknown as BrightspaceBridge;
      await expect(createBrightspaceService({ store, bridge }).disconnect()).rejects.toThrow();
      expect((await store.getSettings()).acceptedAuditNotice).toBeNull();
    } finally {
      await store.close();
    }
  });

  it.each([
    ["does not open", null, 0, 0, "disconnected"],
    ["opens", agreed, 1, 1, "connected"],
  ])(
    "a sign-in %s a window and the audit page for this agreement",
    async (_name, acceptedAuditNotice, windows, requests, state) => {
      const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
      let opened = 0;
      const posts: Array<string | undefined> = [];
      try {
        await store.updateSettings({ universityId: "tmu", acceptedAuditNotice });
        const bridge: BrightspaceBridge = {
          openSignInWindow: async () => {
            opened += 1;
          },
          checkSession: async () => true,
          clearSession: async () => undefined,
          fetchJson: makeWorkingBrightspaceJsonHandler(),
          fetchPortalPage: async (_, o) => {
            posts.push(o.body);
            return ok(noticePage());
          },
        };
        const conn = await createBrightspaceService({ store, bridge }).connect(
          "tmu",
          "uachieve_audit",
        );
        expect(opened).toBe(windows);
        expect(posts).toEqual(Array.from({ length: requests }, () => undefined));
        expect(conn).toMatchObject({ provider: "uachieve_audit", state });
      } finally {
        await store.close();
      }
    },
  );
});

describe("Concordia audit state validation", () => {
  const uni = getUniversity("concordia");
  const audit = uni.audit!;
  if (audit.driver !== "peoplesoft_cs") throw new Error("Expected PeopleSoft audit");
  const field = "DERIVED_SAA_DPR_SSR_STDNT_INSTCAR$63$";
  const generate = "DERIVED_SAA_DPR_SSS_PB_CHANGE";
  const expand = "DERIVED_SAA_DPR_SSS_EXPAND_ALL";
  const component = `${audit.origin}${audit.componentBase}${audit.academicRequirements}`;
  const form = (state: string, inner: string) =>
    `<form name="win0" action="${component}"><input type="hidden" name="ICStateNum" value="${state}">${inner}</form>`;
  const chooser = (selected = true, extra = "", label = "Undergraduate") =>
    `<select name="${field}" id="${field}" onchange="submitAction_win0(document.win0,this.name,event)"><option value="1" ${selected ? "selected" : ""}>1 - Concordia University &gt; ${label}</option>${extra}<option value="" ${selected ? "" : "selected"}>You must select a career to continue...</option></select>`;
  const generateButton = `<input type="button" id="${generate}" value="Generate">`;
  const expandButton = `<input type="button" id="${expand}" value="Expand All">`;
  const expanded = `<a title="Collapse section Example requirement" name="DERIVED_SAA_DPR_GROUPBOX1$0"></a><li>Units: 6 required, 3 taken, 3 needed</li>`;
  const collapsed = `<a title="Expand section Example hidden requirement" name="DERIVED_SAA_DPR_GROUPBOX3$1"></a>`;
  const ambiguous = chooser(
    true,
    '<option value="2">2 - Concordia University &gt; Graduate</option>',
  );
  const unknown = chooser(
    true,
    '<option value="2">2 - Concordia University &gt; Independent</option>',
  );
  const initial = form("1", chooser(false) + generateButton.replace(">", " disabled>"));
  const selected = form("2", chooser() + generateButton);
  const generated = form("3", expandButton + collapsed);
  const response = (html: string, status = 200, redirectedToSso = false): PortalFetchResult => ({
    html,
    status,
    redirectedToSso,
    finalUrl: component,
  });
  const run = async (pages: ReadonlyArray<PortalFetchResult>) => {
    const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
    const syncedAt = "2026-12-23T15:00:00.000Z";
    const previousAudit = {
      runDate: "2026-12-22",
      requirements: [
        { title: "Saved synthetic requirement", status: "complete" as const, remainingCourses: [] },
      ],
    };
    const calls: Array<URLSearchParams> = [];
    try {
      await store.updateSettings({ universityId: "concordia" });
      await store.applyAuditSync({
        universityId: "concordia",
        degreeAudit: previousAudit,
        sources: [],
        syncedAt,
      });
      const before = (await store.getSemester()).connections.find(
        (c) => c.provider === "uachieve_audit",
      );
      await syncPeopleSoftAudit(
        {
          store,
          universityId: "concordia",
          uni,
          syncedAt,
          emit: () => {},
          lookupCourseId: () => undefined,
          normCode: (code) => code,
          fetchPortalPage: async (_, o) => {
            calls.push(new URLSearchParams(o.body));
            return pages[calls.length - 1] ?? response("", 500);
          },
        },
        audit,
        before,
      );
      const sem = await store.getSemester();
      return {
        calls,
        previousAudit,
        summary: sem.degreeAudit,
        connection: sem.connections.find((c) => c.provider === "uachieve_audit"),
      };
    } finally {
      await store.close();
    }
  };
  it("generates from a preselected single career, using the fresh form, and imports credit-only requirements", async () => {
    const { calls, summary, connection } = await run([
      response(selected),
      response(generated),
      response(expanded),
    ]);
    expect(calls.map((p) => p.get("ICAction"))).toEqual([null, generate, expand]);
    expect(calls[1]?.get(field)).toBe("1");
    expect(calls[1]?.get("ICStateNum")).toBe("2");
    expect(calls[2]?.get("ICStateNum")).toBe("3");
    expect(connection?.state).toBe("connected");
    expect(summary?.requirements).toEqual([
      {
        title: "Example requirement",
        status: "incomplete",
        earnedCredits: 3,
        requiredCredits: 6,
        remainingCourses: [],
        summary: "Remaining credits according to the official report.",
      },
    ]);
    expect(summary?.earnedCredits).toBeUndefined();
  });
  const failures: ReadonlyArray<
    [string, ReadonlyArray<PortalFetchResult>, "error" | "needs_reauth"]
  > = [
    ["ambiguous preselected careers", [response(form("1", ambiguous + generateButton))], "error"],
    ["ambiguous open report", [response(form("1", ambiguous + expandButton + expanded))], "error"],
    ["unknown non-CE career", [response(form("1", unknown + generateButton))], "error"],
    [
      "CE only",
      [response(form("1", chooser(true, "", "Continuing Education") + generateButton))],
      "error",
    ],
    [
      "disabled Generate",
      [response(selected.replace('value="Generate"', 'value="Generate" disabled'))],
      "error",
    ],
    ["missing Generate", [response(form("1", chooser()))], "error"],
    [
      "Generate outside the career form",
      [response(form("1", chooser()) + generateButton)],
      "error",
    ],
    [
      "Generate inside a script",
      [response(form("1", chooser() + `<script>const template = '${generateButton}';</script>`))],
      "error",
    ],
    [
      "different PeopleSoft component",
      [response(selected.replace("SAA_SS_DPR_ADB", "SSS_STUDENT_CENTER"))],
      "error",
    ],
    ["truncated report", [response(form("1", expanded).replace("</form>", ""))], "error"],
    [
      "an unrelated Expand All control",
      [response(generated.replace(expand, "OTHER_EXPAND_ALL"))],
      "error",
    ],
    ["generate without selector", [response(form("1", generateButton))], "error"],
    [
      "missing selection postback handler",
      [
        response(
          initial.replace('onchange="submitAction_win0(document.win0,this.name,event)"', ""),
        ),
      ],
      "error",
    ],
    ["selection response not selected", [response(initial), response(initial)], "error"],
    ["select HTTP error", [response(initial), response("", 500)], "error"],
    [
      "select not authorized",
      [response(initial), response("You are not authorized for this page")],
      "error",
    ],
    ["select SSO loss", [response(initial), response("", 200, true)], "needs_reauth"],
    ["generate HTTP error", [response(selected), response("", 500)], "error"],
    [
      "generate not authorized",
      [response(selected), response("You are not authorized for this page")],
      "error",
    ],
    [
      "generate session expired",
      [response(selected), response("<p>Your session has timed out.</p>")],
      "needs_reauth",
    ],
    [
      "generated report ambiguous",
      [response(selected), response(form("3", ambiguous + expandButton + expanded))],
      "error",
    ],
    ["expand HTTP error", [response(selected), response(generated), response("", 500)], "error"],
    [
      "expand unauthorized",
      [response(selected), response(generated), response("You are not authorized for this page")],
      "error",
    ],
    [
      "expand session lost",
      [response(selected), response(generated), response("", 401)],
      "needs_reauth",
    ],
    [
      "remaining collapsed section",
      [response(selected), response(generated), response(expanded + collapsed)],
      "error",
    ],
    ["collapsed without Expand All", [response(expanded + collapsed)], "error"],
    ["Expand All without form", [response(expandButton + collapsed)], "error"],
    ["unreadable report", [response("<p>No report</p>")], "error"],
    [
      "final report wrong career",
      [
        response(selected),
        response(generated),
        response(chooser(true).replace('value="1"', 'value="3"') + expanded),
      ],
      "error",
    ],
  ];
  it.each(failures)("preserves the saved audit after %s", async (_name, pages, state) => {
    const { calls, summary, previousAudit, connection } = await run(pages);
    expect(calls).toHaveLength(pages.length);
    expect(connection?.state).toBe(state);
    expect(summary).toEqual(previousAudit);
  });
});

describe("SIS that lists only the next term between terms", () => {
  const psTerm = "2027 Winter Term";
  const uottawa = (o: PortalFetchOptions): string => {
    if (!o.path.includes("SSR_SSENRL_LIST")) return psForm("SYNTH", "");
    if (o.method !== "POST") return psTermGrid("SSR_SSENRL_LIST", "TERM_CAR", [psTerm]);
    return psForm(
      "SSR_SSENRL_LIST",
      `${psSpan("DERIVED_REGFRM1_SSR_STDNTKEY_DESCR$11$", psTerm)}
<table><tr><td class='PAGROUPDIVIDER' align='left'>SYN 200 - NEXT COURSE</td></tr></table>
${psSpan("STATUS$0", "Enrolled")}${psSpan("MTG_COMP$0", "Lecture")}
${psSpan("MTG_SCHED$0", "MoWe 10:00AM - 11:20AM")}${psSpan("MTG_DATES$0", "01/11/2027 - 04/12/2027")}`,
    );
  };
  const carleton = (o: PortalFetchOptions): string => {
    if (o.path.includes("P_CrseSchdDetl"))
      return `<form action="/prod/bwcklibs.P_StoreTerm" method="post"><select name="term_in"><option value="202710">Winter 2027</option></select></form>`;
    if (!o.path.includes("P_StoreTerm")) return "<html><body></body></html>";
    return `<table class="datadisplaytable"><caption class="captiontext">Next Course - SYNT 2000 - A</caption>
<tr><th class="ddlabel">CRN:</th><td class="dddefault">11111</td></tr></table>
<table class="datadisplaytable"><caption class="captiontext">Scheduled Meeting Times</caption>
<tr><th>Type</th><th>Time</th><th>Days</th><th>Where</th><th>Date Range</th><th>Schedule Type</th><th>Instructors</th></tr>
<tr><td>Class</td><td>2:35 pm - 3:55 pm</td><td>MW</td><td>ME 3275</td><td>Jan 11, 2027 - Apr 12, 2027</td><td>Lecture</td><td>TBA</td></tr></table>`;
  };

  it.each([
    ["uottawa", uottawa],
    ["carleton", carleton],
  ] as const)(
    "%s keeps the current term, says when it switches, and switches that day",
    async (universityId, html) => {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T15:00:00.000Z") });
      const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
      const demo = createDemoSemester();
      const syncFall = async () => {
        const res = await store.applyBrightspaceSync({
          universityId,
          courses: [{ ...demo.courses[0]!, universityId, term: "Fall 2026" }],
          assessments: [],
          sources: [],
          proposedChanges: [],
          syncedAt: new Date().toISOString(),
        });
        const { connections } = await store.getSemester();
        return { ...res, connection: connections.find((c) => c.provider === "brightspace")! };
      };
      const bridge: BrightspaceBridge = {
        openSignInWindow: async () => undefined,
        checkSession: async () => true,
        clearSession: async () => undefined,
        fetchJson: makeWorkingBrightspaceJsonHandler(),
        fetchPortalPage: async (_uni, o) => ({
          status: 200,
          html: html(o),
          finalUrl: `${o.expectedOrigin}${o.path}`,
          redirectedToSso: false,
        }),
      };
      const brightspace = { ...createBrightspaceService({ store, bridge }), syncNow: syncFall };
      const messages: string[] = [];
      const run = () =>
        syncUniversityAll({
          store,
          bridge,
          brightspace,
          universityId,
          onProgress: (e) => {
            if (e.platform === "banner_sis" && e.phase === "done") messages.push(e.message);
          },
        });
      try {
        for (let i = 0; i < 2; i++) {
          const held = await run();
          expect(held.meetingsSynced).toBe(0);
          expect(held.connections.find((c) => c.provider === "banner_sis")?.state).toBe(
            "connected",
          );
          expect(messages.at(-1)).toBe(
            "Winter 2027 classes start 2027-01-11. Hayzen switches to that term on 2027-01-04.",
          );
          expect(await store.getSemester()).toMatchObject({ termLabel: "Fall 2026", meetings: [] });
        }
        vi.setSystemTime(new Date("2027-01-04T15:00:00.000Z"));
        expect((await run()).meetingsSynced).toBe(2);
        expect(messages.at(-1)).toMatch(/^Synced 2 class meetings \(Winter 2027\)/);
        expect((await store.getSemester()).termLabel).toBe("Winter 2027");
        expect((await store.listArchivedTerms()).map((t) => t.label)).toEqual(["Fall 2026"]);
      } finally {
        vi.useRealTimers();
        await store.close();
      }
    },
    30_000,
  );
});

it.each([true, false])(
  "passes raw enrollment membership only after complete paging (hasMore %s)",
  async (hasMore) => {
    const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
    const apply = vi.spyOn(store, "applyBrightspaceSync");
    const normal = makeWorkingBrightspaceJsonHandler();
    const bridge: BrightspaceBridge = {
      openSignInWindow: async () => {},
      checkSession: async () => true,
      clearSession: async () => {},
      fetchJson: async (uni, path) => {
        if (!path.includes("/myenrollments/")) return normal(uni, path);
        return {
          status: 200,
          isJson: true,
          redirectedToSso: false,
          data: {
            PagingInfo: { HasMoreItems: hasMore, Bookmark: "repeated" },
            Items: [
              {
                OrgUnit: { Id: 1234, Name: "Student orientation", Code: "ORIENT" },
                Access: { CanAccess: true, IsActive: true },
              },
              {
                OrgUnit: { Id: 1235, Name: "SYSC2310A Digital Systems (LEC)", Code: "1235" },
                Access: { CanAccess: true, IsActive: true },
              },
              {
                OrgUnit: { Id: 1236, Name: "SYSC2310L4E Digital Systems (LAB)", Code: "1236" },
                Access: { CanAccess: true, IsActive: true },
              },
              {
                OrgUnit: { Id: 1237, Name: "MATH1004B Calculus (LEC)", Code: "1237" },
                Access: { CanAccess: false, IsActive: false },
              },
            ],
          },
        };
      },
    };
    try {
      await createBrightspaceService({ store, bridge }).syncNow("carleton");
      expect(apply.mock.calls[0]?.[0].courses.map((c) => c.id)).toEqual(["course_bs_1235"]);
      // A closed course is still an enrollment.
      expect(apply.mock.calls[0]?.[0].completeEnrollmentOrgIds).toEqual(
        hasMore ? undefined : ["1234", "1235", "1236", "1237"],
      );
    } finally {
      await store.close();
    }
  },
);

describe("parallel Brightspace course sync", () => {
  const makeSyntheticMultiCourseData = () => {
    const nowYear = new Date().getFullYear();
    const nowMonth = new Date().getMonth() + 1;
    const suf = nowMonth <= 4 ? "10" : nowMonth <= 8 ? "20" : "30";
    const season = nowMonth <= 4 ? "Winter" : nowMonth <= 8 ? "Summer" : "Fall";
    const baseMs = Date.now();
    const startIso = new Date(baseMs - 20 * 86_400_000).toISOString();
    const endIso = new Date(baseMs + 20 * 86_400_000).toISOString();
    const due = (days: number) => new Date(baseMs + days * 86_400_000).toISOString();
    const access = { CanAccess: true, IsActive: true, StartDate: startIso, EndDate: endIso };
    const items = [
      {
        OrgUnit: {
          Id: 91001,
          Name: `SYNT1001A Synthetic Systems (LEC) ${season} ${nowYear}`,
          Code: `41001.${nowYear}${suf}`,
          Type: { Id: 3 },
        },
        Access: access,
      },
      {
        OrgUnit: {
          Id: 92001,
          Name: "SYNT1001L2A Synthetic Systems",
          Code: `42001.${nowYear}${suf}`,
          Type: { Id: 3 },
        },
        Access: access,
      },
      {
        OrgUnit: {
          Id: 91002,
          Name: `SYNT1002B Synthetic Algorithms (LEC) ${season} ${nowYear}`,
          Code: `41002.${nowYear}${suf}`,
          Type: { Id: 3 },
        },
        Access: access,
      },
      {
        OrgUnit: {
          Id: 91003,
          Name: `SYNT1003C Synthetic Networks (LEC) ${season} ${nowYear}`,
          Code: `41003.${nowYear}${suf}`,
          Type: { Id: 3 },
        },
        Access: access,
      },
      {
        OrgUnit: {
          Id: 91004,
          Name: `SYNT1004D Synthetic Compilers (LEC) ${season} ${nowYear}`,
          Code: `41004.${nowYear}${suf}`,
          Type: { Id: 3 },
        },
        Access: access,
      },
    ];

    const payloadFor = (path: string): unknown => {
      if (path === "/d2l/api/versions/") {
        return [
          { ProductCode: "lp", LatestVersion: "1.64" },
          { ProductCode: "le", LatestVersion: "1.100" },
        ];
      }
      if (path.includes("/myenrollments/")) {
        return { Items: items, PagingInfo: { Bookmark: null, HasMoreItems: false } };
      }
      if (path.includes("/content/myItems/")) {
        return {
          Objects: [
            {
              OrgUnitId: "91001",
              ItemId: 1,
              ActivityType: 3,
              ItemName: "Assignment 1",
              DueDate: due(-2),
              DateCompleted: due(-3),
              IsExempt: false,
            },
          ],
          Next: null,
        };
      }
      const org = Number(/\/le\/[\d.]+\/(\d+)\//.exec(path)?.[1] ?? 0);
      if (path.endsWith("/news/")) {
        return [
          {
            Id: org * 10 + 1,
            Title: `Update for ${org}`,
            Body: { Text: `Announcement body ${org}`, Html: "" },
            StartDate: due(-1),
            IsHidden: false,
            IsPublished: true,
          },
        ];
      }
      if (path.endsWith("/dropbox/folders/")) {
        return [
          {
            Id: org * 100 + 1,
            Name: org === 92001 ? "Lab 1" : "Assignment 1",
            DueDate: due(org === 91001 ? -2 : 5),
            GradeItemId: org * 1000 + 1,
          },
          {
            Id: org * 100 + 2,
            Name: org === 92001 ? "Lab 2" : "Assignment 2",
            DueDate: due(10),
          },
        ];
      }
      if (path.endsWith("/quizzes/")) {
        return {
          Objects: [
            { QuizId: org * 10 + 5, Name: `Quiz ${org % 10}`, DueDate: due(7), IsActive: true },
          ],
        };
      }
      if (path.endsWith("/myGradeValues/")) {
        return [
          {
            GradeObjectIdentifier: String(org * 1000 + 1),
            GradeObjectName: org === 92001 ? "Lab 1" : "Assignment 1",
            GradeObjectType: 1,
            PointsNumerator: 9,
            PointsDenominator: 10,
            WeightedNumerator: 9,
            WeightedDenominator: 10,
            DisplayedGrade: "90 %",
          },
        ];
      }
      if (path.endsWith("/content/toc")) {
        return {
          Modules: [
            {
              Title: `Week 1 (${org})`,
              Topics: [
                {
                  TopicId: org * 100 + 1,
                  Title: `Lecture Notes ${org}`,
                  Url: `/content/${org}/notes.pdf`,
                  TopicType: 1,
                  TypeIdentifier: "File",
                },
              ],
            },
          ],
        };
      }
      if (path.endsWith("/updates/myUpdates")) {
        return {
          UnreadAssignmentFeedback: org % 3,
          UnreadDiscussions: org % 4,
          UnattemptedQuizzes: org % 2,
        };
      }
      if (path.includes("/classlist/")) {
        return {
          Objects: [{ RoleId: 109, DisplayName: `Prof ${org}`, Email: `prof${org}@example.edu` }],
        };
      }
      return [];
    };

    return { payloadFor };
  };

  const ok = (data: unknown) => ({ status: 200, isJson: true, redirectedToSso: false, data });

  it("reads several Brightspace courses at once (peak 3..6) while keeping each shell at 2 or less and starts 50 ms apart", async () => {
    keepRequestSpacing();
    const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
    const { payloadFor } = makeSyntheticMultiCourseData();
    let inFlightTotal = 0;
    let peakTotal = 0;
    const inFlightByOrg = new Map<string, number>();
    const peakByOrg = new Map<string, number>();
    const starts: number[] = [];

    const bridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      beginSync: async () => undefined,
      endSync: async () => undefined,
      clearSession: async () => undefined,
      fetchJson: async (_uni, path) => {
        starts.push(performance.now());
        // A busy moment must not let the waiting reads out in one burst.
        if (starts.length === 12) while (performance.now() - starts[11]! < 200);
        inFlightTotal += 1;
        peakTotal = Math.max(peakTotal, inFlightTotal);
        const orgId = /\/le\/[\d.]+\/(\d+)\//.exec(path)?.[1];
        if (orgId) {
          const next = (inFlightByOrg.get(orgId) ?? 0) + 1;
          inFlightByOrg.set(orgId, next);
          peakByOrg.set(orgId, Math.max(peakByOrg.get(orgId) ?? 0, next));
        }
        try {
          await sleep(350);
          return ok(payloadFor(path));
        } finally {
          inFlightTotal -= 1;
          if (orgId) inFlightByOrg.set(orgId, (inFlightByOrg.get(orgId) ?? 1) - 1);
        }
      },
    };

    try {
      const brightspace = createBrightspaceService({ store, bridge });
      const fetchingDone: number[] = [];
      brightspace.subscribeProgress((e) => {
        if (e.platform === "brightspace" && e.phase === "fetching") fetchingDone.push(e.done);
      });

      const res = await brightspace.syncNow("carleton");
      expect(res.coursesSynced).toBe(4);
      expect(peakTotal).toBeGreaterThan(2);
      expect(peakTotal).toBeLessThanOrEqual(6);
      for (const orgId of ["91001", "92001", "91002", "91003", "91004"]) {
        expect(peakByOrg.get(orgId)).toBeGreaterThan(0);
        expect(peakByOrg.get(orgId)).toBeLessThanOrEqual(2);
      }
      for (let i = 1; i < starts.length; i++) {
        expect(starts[i]! - starts[i - 1]!).toBeGreaterThanOrEqual(45);
      }
      expect(fetchingDone.length).toBeGreaterThanOrEqual(5);
      for (let i = 1; i < fetchingDone.length; i++) {
        expect(fetchingDone[i]!).toBeGreaterThanOrEqual(fetchingDone[i - 1]!);
      }
    } finally {
      await store.close();
    }
  }, 30_000);

  it("saves the exact same semester when responses arrive in scrambled order, including a companion lab shell", async () => {
    const { payloadFor } = makeSyntheticMultiCourseData();
    const delayForScrambled = (path: string): number => {
      if (path.includes("/content/myItems/")) return 90;
      const org = /\/le\/[\d.]+\/(\d+)\//.exec(path)?.[1];
      const shellDelay: Record<string, number> = {
        "91001": 160,
        "92001": 20,
        "91002": 120,
        "91003": 15,
        "91004": 5,
      };
      const endpointDelay = path.endsWith("/news/")
        ? 40
        : path.endsWith("/dropbox/folders/")
          ? 30
          : path.endsWith("/quizzes/")
            ? 20
            : path.endsWith("/myGradeValues/")
              ? 10
              : 0;
      return (org ? (shellDelay[org] ?? 0) : 0) + endpointDelay;
    };

    const runSync = async (delayFn: (path: string) => number) => {
      const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
      const bridge: BrightspaceBridge = {
        openSignInWindow: async () => undefined,
        checkSession: async () => true,
        beginSync: async () => undefined,
        endSync: async () => undefined,
        clearSession: async () => undefined,
        fetchJson: async (_uni, path) => {
          const delay = delayFn(path);
          if (delay > 0) await sleep(delay);
          return ok(payloadFor(path));
        },
      };
      try {
        await createBrightspaceService({ store, bridge }).syncNow("carleton");
        const sem = await store.getSemester();
        const materials = await store.listMaterials();
        const normalize = (value: unknown) =>
          JSON.parse(
            JSON.stringify(value, (k, v) =>
              k === "observedAt" ||
              k === "syncedAt" ||
              k === "lastSuccessAt" ||
              k === "lastAttemptAt" ||
              k === "updatedAt" ||
              k === "createdAt" ||
              k === "capturedAt"
                ? "T"
                : v,
            ),
          );
        return normalize({
          courses: sem.courses,
          assessments: sem.assessments,
          announcements: sem.announcements,
          sources: sem.sources,
          changes: sem.changes,
          materials,
        });
      } finally {
        await store.close();
      }
    };

    const inOrder = await runSync(() => 0);
    const scrambled = await runSync(delayForScrambled);

    expect(inOrder.courses).toHaveLength(4);
    expect(inOrder.assessments).toHaveLength(14);
    expect(inOrder.announcements.length).toBeGreaterThanOrEqual(4);
    expect(inOrder.materials.length).toBeGreaterThanOrEqual(5);
    expect(inOrder.sources.length).toBeGreaterThan(0);
    expect(scrambled).toEqual(inOrder);
  }, 30_000);

  it("keeps prior semester, starts no fetch after a dropped connection, and settles in-flight fetches before endSync", async () => {
    const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
    const { payloadFor } = makeSyntheticMultiCourseData();
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);

    const seedBridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      beginSync: async () => undefined,
      endSync: async () => undefined,
      clearSession: async () => undefined,
      fetchJson: async (_uni, path) => ok(payloadFor(path)),
    };

    let failureSeen = false;
    let startedAfterFailure = 0;
    let inFlight = 0;
    let inFlightAtEndSync = -1;
    let endSyncCalls = 0;

    const failingBridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      beginSync: async () => undefined,
      endSync: async () => {
        endSyncCalls += 1;
        inFlightAtEndSync = inFlight;
      },
      clearSession: async () => undefined,
      fetchJson: async (_uni, path) => {
        if (failureSeen) startedAfterFailure += 1;
        inFlight += 1;
        try {
          if (path === "/d2l/api/versions/" || path.includes("/myenrollments/")) {
            return ok(payloadFor(path));
          }
          if (path.endsWith("/91001/dropbox/folders/")) {
            await sleep(160);
            failureSeen = true;
            throw new Error("socket hang up");
          }
          await sleep(240);
          return ok(payloadFor(path));
        } finally {
          inFlight -= 1;
        }
      },
    };

    try {
      await createBrightspaceService({ store, bridge: seedBridge }).syncNow("carleton");
      keepRequestSpacing();
      const before = await store.getSemester();

      await expect(
        createBrightspaceService({ store, bridge: failingBridge }).syncNow("carleton"),
      ).rejects.toThrow(/socket hang up/);

      const after = await store.getSemester();
      const bsConn = after.connections.find((c) => c.provider === "brightspace");
      expect(bsConn?.state).toBe("error");
      expect(bsConn?.error).toMatch(/socket hang up/);
      expect(after.courses).toEqual(before.courses);
      expect(after.assessments).toEqual(before.assessments);
      expect(startedAfterFailure).toBe(0);
      expect(endSyncCalls).toBe(1);
      expect(inFlightAtEndSync).toBe(0);
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
      await store.close();
    }
  }, 30_000);

  it("ends as needs_reauth with Unauthorized on 401 even alongside another shell failure, and settles all fetches before endSync", async () => {
    const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
    const { payloadFor } = makeSyntheticMultiCourseData();
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);

    const seedBridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      beginSync: async () => undefined,
      endSync: async () => undefined,
      clearSession: async () => undefined,
      fetchJson: async (_uni, path) => ok(payloadFor(path)),
    };

    let failureSeen = false;
    let startedAfterFailure = 0;
    let inFlight = 0;
    let inFlightAtEndSync = -1;
    let endSyncCalls = 0;

    const failingBridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      beginSync: async () => undefined,
      endSync: async () => {
        endSyncCalls += 1;
        inFlightAtEndSync = inFlight;
      },
      clearSession: async () => undefined,
      fetchJson: async (_uni, path) => {
        if (failureSeen) startedAfterFailure += 1;
        inFlight += 1;
        try {
          if (path === "/d2l/api/versions/" || path.includes("/myenrollments/")) {
            return ok(payloadFor(path));
          }
          if (path.endsWith("/91001/dropbox/folders/")) {
            await sleep(180);
            failureSeen = true;
            return { status: 500, isJson: false, redirectedToSso: false, data: null };
          }
          if (path.endsWith("/92001/news/")) {
            await sleep(260);
            return { status: 401, isJson: false, redirectedToSso: true, data: null };
          }
          await sleep(320);
          return ok(payloadFor(path));
        } finally {
          inFlight -= 1;
        }
      },
    };

    try {
      await createBrightspaceService({ store, bridge: seedBridge }).syncNow("carleton");
      keepRequestSpacing();
      const before = await store.getSemester();

      let caught: unknown;
      try {
        await createBrightspaceService({ store, bridge: failingBridge }).syncNow("carleton");
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(HayzenRpcError);
      expect((caught as HayzenRpcError).code).toBe("Unauthorized");

      const after = await store.getSemester();
      const bsConn = after.connections.find((c) => c.provider === "brightspace");
      expect(bsConn?.state).toBe("needs_reauth");
      expect(after.courses).toEqual(before.courses);
      expect(after.assessments).toEqual(before.assessments);
      expect(startedAfterFailure).toBe(0);
      expect(endSyncCalls).toBe(1);
      expect(inFlightAtEndSync).toBe(0);
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
      await store.close();
    }
  }, 30_000);
});
