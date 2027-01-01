import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { getUniversity, registerUniversity } from "@hayzen/core";
import {
  blackboardAnnouncementsPath,
  blackboardColumnsPath,
  blackboardCoursePath,
  blackboardEnrollmentsBarePath,
  blackboardEnrollmentsPath,
  blackboardMePath,
  blackboardTermPath,
  blackboardUserGradesPath,
} from "@hayzen/core/blackboard";
import { createBrightspaceService } from "../brightspace/sync.js";
import type { BrightspaceBridge, BrightspaceFetchResult, SemesterStore } from "../interfaces.js";
import { createSqliteSemesterStore } from "../store/sqlite-store.js";
import { cleanupTempDirs, makeTempDir } from "../test-support.js";
import { syncUniversityAll } from "./university-sync.js";

const origin = "https://learn.example.invalid";
const id = "synthetic-blackboard";
const openStores: SemesterStore[] = [];

const ok = (
  data: unknown,
  extra: Partial<BrightspaceFetchResult> = {},
): BrightspaceFetchResult => ({
  status: 200,
  isJson: true,
  redirectedToSso: false,
  data,
  ...extra,
});

beforeAll(() => {
  const baseline = getUniversity();
  registerUniversity({
    id,
    name: "Synthetic Blackboard College",
    shortName: "Synthetic BB",
    domain: "example.invalid",
    portalUrl: origin,
    portalName: "Synthetic Student Home",
    courseExample: "IPC 144",
    gpaMaximum: 4,
    gradePoints: { "A+": 4, A: 4, "B+": 3.5, B: 3, "C+": 2.5, C: 2, "D+": 1.5, D: 1, F: 0 },
    letterGrades: baseline.letterGrades,
    lms: { driver: "blackboard_lms", origin, timeZone: "America/Toronto" },
  });
});
afterEach(async () => {
  // Windows refuses to delete a folder while SQLite still has its files open.
  while (openStores.length > 0) await openStores.pop()!.close();
  cleanupTempDirs();
});

async function setup(fetch: BrightspaceBridge["fetchJson"]) {
  const dir = makeTempDir();
  const store = createSqliteSemesterStore({ dataDir: dir });
  openStores.push(store);
  const bridge: BrightspaceBridge = {
    openSignInWindow: async () => undefined,
    checkSession: async () => true,
    clearSession: async () => undefined,
    fetchJson: vi.fn(fetch),
    endSync: vi.fn(async () => undefined),
  };
  await store.updateSettings({ universityId: id });
  const brightspace = createBrightspaceService({ store, bridge });
  const sync = () => syncUniversityAll({ store, bridge, brightspace, universityId: id });
  return { store, bridge, brightspace, sync };
}

describe("Blackboard sync", () => {
  it("syncs courses, coursework totals, grades, announcements, and routes due-date changes to Inbox", async () => {
    let due = "2026-02-10T04:59:00.000Z";
    const { store, sync } = await setup(async (_uid, path) => {
      if (path === blackboardMePath) return ok({ id: "_55_1", userName: "student" });
      if (path === blackboardEnrollmentsPath) {
        return ok({
          results: [
            {
              courseId: "_101_1",
              courseRoleId: "Student",
              availability: { available: "Yes" },
              course: {
                id: "_101_1",
                courseId: "IPC144NAA.02412.2261",
                name: "IPC144NAA - Intro to C",
                termId: "_20_1",
                availability: { available: "Yes" },
              },
            },
            {
              courseId: "_102_1",
              courseRoleId: "Student",
              availability: { available: "Disabled" },
            },
          ],
        });
      }
      if (path === blackboardTermPath("_20_1")) return ok({ id: "_20_1", name: "Winter 2026" });
      if (path === blackboardColumnsPath("_101_1")) {
        return ok({
          results: [
            {
              id: "_tot_1",
              name: "Overall Grade",
              externalGrade: true,
              score: { possible: 100 },
              grading: { type: "Calculated" },
              availability: { available: "Yes" },
            },
            {
              id: "_col_1",
              name: "Workshop 1",
              externalGrade: false,
              score: { possible: 20 },
              grading: { type: "Attempts", due },
              availability: { available: "Yes" },
            },
          ],
        });
      }
      if (path === blackboardUserGradesPath("_101_1", "_55_1")) {
        return ok({
          results: [
            {
              userId: "_55_1",
              columnId: "_tot_1",
              status: "Graded",
              displayGrade: { score: 88, possible: 100, text: "88%", gradeSymbol: "A" },
            },
            {
              userId: "_55_1",
              columnId: "_col_1",
              status: "Graded",
              score: 18,
              displayGrade: { text: "18/20" },
            },
          ],
        });
      }
      if (path === blackboardAnnouncementsPath("_101_1")) {
        return ok({
          results: [
            {
              id: "_ann_1",
              title: "Welcome",
              body: "<p>Check the outline.</p>",
              created: "2026-01-10T12:00:00.000Z",
              availability: { duration: { type: "Permanent" } },
            },
          ],
        });
      }
      return { status: 404, data: null, isJson: false, redirectedToSso: false };
    });

    await sync();
    let sem = await store.getSemester();
    expect(sem.courses).toHaveLength(1);
    expect(sem.courses[0]).toMatchObject({
      code: "IPC 144",
      name: "Intro to C",
      term: "Winter 2026",
      lmsGrade: { percent: 88, letter: "A" },
    });
    expect(sem.assessments).toHaveLength(1);
    expect(sem.assessments[0]).toMatchObject({
      title: "Workshop 1",
      score: 90,
      state: "graded",
    });
    expect(sem.announcements).toHaveLength(1);

    // Moving a due date creates a pending Inbox change instead of overwriting silently.
    due = "2026-02-12T04:59:00.000Z";
    await sync();
    sem = await store.getSemester();
    expect(sem.assessments[0]!.due?.instant).toBe("2026-02-10T04:59:00.000Z");
    const pending = sem.changes.filter((c) => c.status === "pending");
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      field: "due",
      proposedBy: "blackboard_sync",
    });
  });

  it("falls back to bare enrollments + /v3/courses when expand=course is refused and flags expired SSO", async () => {
    let expired = false;
    const { store, sync } = await setup(async (_uid, path) => {
      if (expired) return { status: 401, data: null, isJson: false, redirectedToSso: true };
      if (path === blackboardMePath) return ok({ id: "_55_1" });
      if (path === blackboardEnrollmentsPath) {
        return { status: 403, data: null, isJson: false, redirectedToSso: false };
      }
      if (path === blackboardEnrollmentsBarePath) {
        return ok({
          results: [
            { courseId: "_201_1", courseRoleId: "Student", availability: { available: "Yes" } },
          ],
        });
      }
      if (path === blackboardCoursePath("_201_1")) {
        return ok({
          id: "_201_1",
          courseId: "OOP244NAA.01010.2261",
          name: "OOP244NAA - Object Oriented Programming",
          availability: { available: "Yes" },
        });
      }
      return { status: 403, data: null, isJson: false, redirectedToSso: false };
    });

    await sync();
    const sem = await store.getSemester();
    expect(sem.courses).toHaveLength(1);
    expect(sem.courses[0]!.code).toBe("OOP 244");

    expired = true;
    await expect(sync()).rejects.toThrow(/expired/i);
    const conn = await store.getConnection();
    expect(conn.state).toBe("needs_reauth");
  });
});
