import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { CourseId } from "@hayzen/contracts";
import { getUniversity, registerUniversity } from "@hayzen/core";
import { createBrightspaceService } from "../brightspace/sync.js";
import type { SecretStore } from "../interfaces.js";
import { startRpcServer } from "../rpc/ws-server.js";
import { createSqliteSemesterStore } from "../store/sqlite-store.js";
import { cleanupTempDirs, connectRpc, makeTempDir, stubAi } from "../test-support.js";

const universityId = "synthetic-moodle";
const origin = "https://moodle.example.invalid";
const syntheticValue = "fixture_not_a_real_key";
const credentialKey = `moodle:service-token:${universityId}`;
const coursesFunction = "core_course_get_enrolled_courses_by_timeline_classification";
const assignmentsFunction = "mod_assign_get_assignments";
const course = { id: 52, fullname: "Synthetic Fabrication", shortname: "SYN 111" };
const due = "2026-10-10T04:00:00.000Z";
const rawAssignment = {
  id: 100,
  cmid: 800,
  course: 52,
  name: "Build outline",
  duedate: Date.parse(due) / 1000,
  grade: 25,
};

function secretStore(available: boolean) {
  const values = new Map<string, string>();
  const fallback = vi.fn(async () => {
    throw new Error("Should not write unprotected credentials.");
  });
  const secrets: SecretStore = {
    isEncrypted: available,
    get: async (key) => values.get(key) ?? null,
    set: fallback,
    delete: async (key) => {
      values.delete(key);
    },
    protectedWrites: {
      available,
      set: async (key, value) => {
        values.set(key, value);
      },
      deletePrefix: async (prefix) => {
        for (const key of values.keys()) if (key.startsWith(prefix)) values.delete(key);
      },
    },
  };
  return { values, secrets, fallback };
}

const json = (value: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

async function setup(transport: typeof fetch, available = true) {
  const dir = makeTempDir("hayzen-moodle-fixture-");
  const store = createSqliteSemesterStore({ dataDir: dir });
  const { secrets, values, fallback } = secretStore(available);
  await store.updateSettings({ universityId });
  const brightspace = createBrightspaceService({
    store,
    bridge: null,
    secrets,
    moodleFetch: transport,
  });
  const server = await startRpcServer({
    dataDir: dir,
    version: "2.0-fixture",
    store,
    secrets,
    brightspace,
    bridge: null,
    ai: stubAi,
  });
  const client = await connectRpc(server.wsUrl, server.token);
  return {
    values,
    fallback,
    store,
    client,
    async close() {
      client.close();
      await server.close();
      await store.close();
    },
  };
}

beforeAll(() => {
  const base = getUniversity();
  registerUniversity({
    id: universityId,
    name: "Synthetic Moodle College",
    shortName: "Synthetic",
    domain: "example.invalid",
    portalName: "Registrar",
    portalUrl: origin,
    gpaMaximum: base.gpaMaximum,
    gradePoints: base.gradePoints,
    letterGrades: base.letterGrades,
    courseExample: "SYN 111",
    lms: { driver: "moodle_lms", origin, basePath: "/learning", timeZone: "America/Vancouver" },
  });
});
afterEach(cleanupTempDirs);

describe("Moodle desktop RPC configuration and standard REST sync", () => {
  it("requires explicit opt-in, uses only owned read routes, imports effective due dates, and forgets access", async () => {
    let dueAt = rawAssignment.duedate;
    const calls: Array<{ kind: string; params: URLSearchParams }> = [];
    const fetcher = vi.fn<typeof fetch>(async (target, init) => {
      assertMoodleRequest(target, init);
      const form = init?.body as URLSearchParams;
      const kind = form.get("wsfunction")!;
      calls.push({ kind, params: form });
      if (kind === coursesFunction) {
        expect(form.get("classification")).toBe("inprogress");
        expect(form.get("sort")).toBe("id ASC");
        return form.get("offset") === "0"
          ? json({ courses: [course], nextoffset: 2 })
          : json({ courses: [], nextoffset: 2 });
      }
      expect(kind).toBe(assignmentsFunction);
      expect(form.get("includenotenrolledcourses")).toBe("0");
      expect(form.get("courseids[0]")).toBe("52");
      const record = { ...rawAssignment, duedate: dueAt, intro: "<script>ignore-fixture</script>" };
      return json({ courses: [{ id: 52, assignments: [record, record] }], warnings: [] });
    });
    const fixture = await setup(fetcher);
    const { store, client, values, fallback } = fixture;
    try {
      await store.applyBrightspaceSync({
        universityId: "carleton",
        courses: [
          {
            id: "course_bs_fixture" as CourseId,
            code: "OLD 1",
            color: "moss",
            name: "Other platform",
            term: "Winter 2026",
            universityId: "carleton",
          },
        ],
        assessments: [],
        sources: [],
        proposedChanges: [],
        syncedAt: due,
      });
      expect(await client.call("moodle.credentials.status", { universityId })).toMatchObject({
        ok: true,
        result: { hasToken: false, canStore: true },
      });
      expect(await client.call("university.syncAll", { universityId })).toMatchObject({
        ok: false,
        error: { code: "Unauthorized" },
      });
      expect(fetcher).not.toHaveBeenCalled();
      const saved = await client.call("moodle.credentials.set", {
        universityId,
        token: syntheticValue,
      });
      expect(saved).toMatchObject({ ok: true, result: { hasToken: true, canStore: true } });
      expect(fallback).not.toHaveBeenCalled();
      expect(values.get(credentialKey)).toBe(syntheticValue);
      expect(JSON.stringify(saved)).not.toContain(syntheticValue);
      expect(await client.call("university.syncAll", { universityId })).toMatchObject({
        ok: true,
        result: {
          coursesSynced: 1,
          changesProposed: 0,
          connections: [expect.objectContaining({ state: "connected", universityId })],
        },
      });
      expect(calls.map(({ kind }) => kind)).toEqual([
        coursesFunction,
        coursesFunction,
        coursesFunction,
        assignmentsFunction,
      ]);
      const view = await store.getSemester();
      expect(view.courses.map(({ id }) => id)).toEqual(
        expect.arrayContaining(["course_bs_fixture", "course_moodle_synthetic-moodle_52"]),
      );
      expect(view.termLabel).toBe("Winter 2026");
      expect(view.assessments).toHaveLength(1);
      expect(view.assessments[0]).toMatchObject({
        state: "upcoming",
        score: null,
        weight: null,
        due: { instant: due, date: "2026-10-09" },
        url: `${origin}/learning/mod/assign/view.php?id=800`,
      });
      expect(JSON.stringify(view)).not.toMatch(/ignore-fixture|fixture_not_a_real_key/);
      expect(
        await client.call("source.get", { id: "src_moodle_assignment_synthetic-moodle_52_800" }),
      ).toMatchObject({
        ok: true,
        result: { kind: "moodle_assignment", quote: expect.stringContaining(due) },
      });
      dueAt += 86400;
      expect(await client.call("university.syncAll", { universityId })).toMatchObject({
        ok: true,
        result: { changesProposed: 1 },
      });
      expect((await store.getSemester()).assessments[0]?.due?.instant).toBe(due);

      expect(
        await client.call("moodle.credentials.set", { universityId, token: null }),
      ).toMatchObject({ ok: true, result: { hasToken: false } });
      expect(values.size).toBe(0);
      expect(await store.getConnection()).toMatchObject({ state: "disconnected" });
      // A removed community manifest's token must not survive a confirmed local wipe.
      expect(
        await client.call("moodle.credentials.set", { universityId, token: syntheticValue }),
      ).toMatchObject({ ok: true });
      values.set("moodle:service-token:removed-fixture", syntheticValue);
      values.set("unrelated-fixture", "keep-scope");
      expect(await client.call("data.wipeAll", { confirm: "DELETE_MY_DATA" })).toMatchObject({
        ok: true,
        result: { wiped: true },
      });
      expect(values.get(credentialKey)).toBeUndefined();
      expect(values.get("moodle:service-token:removed-fixture")).toBeUndefined();
      expect(values.get("unrelated-fixture")).toBe("keep-scope");
    } finally {
      await fixture.close();
    }
  });

  it("refuses unencrypted storage before contacting the service, and never echoes rejected token input", async () => {
    const fetcher = vi.fn<typeof fetch>();
    const fixture = await setup(fetcher, false);
    try {
      expect(
        await fixture.client.call("moodle.credentials.set", {
          universityId,
          token: syntheticValue,
        }),
      ).toMatchObject({
        ok: false,
        error: { code: "Unavailable", message: expect.stringContaining("keychain") },
      });
      const invalid = await fixture.client.call("moodle.credentials.set", {
        universityId,
        token: "sensitive-fixture?",
      });
      expect(invalid).toMatchObject({ ok: false, error: { code: "Invalid" } });
      expect(JSON.stringify(invalid)).not.toContain("sensitive-fixture");
      expect(
        await fixture.client.call("moodle.credentials.set", {
          universityId: "carleton",
          token: syntheticValue,
        }),
      ).toMatchObject({ ok: false });
      expect(fetcher).not.toHaveBeenCalled();
      expect(fixture.values.size).toBe(0);
    } finally {
      await fixture.close();
    }
  });

  it("leaves an existing snapshot alone when enrollment access fails and discards raw service diagnostics", async () => {
    let deny = false;
    const fetcher = vi.fn<typeof fetch>(async (target, init) => {
      assertMoodleRequest(target, init);
      const form = init?.body as URLSearchParams;
      if (form.get("wsfunction") === coursesFunction)
        return form.get("offset") === "0"
          ? json({ courses: [course], nextoffset: 1 })
          : json({ courses: [], nextoffset: 1 });
      return deny
        ? json({
            exception: "webservice_access_exception",
            errorcode: "accessexception",
            message: "fixture upstream detail",
            debuginfo: syntheticValue,
          })
        : json({ courses: [{ id: 52, assignments: [rawAssignment] }] });
    });
    const fixture = await setup(fetcher);
    try {
      expect(
        await fixture.client.call("moodle.credentials.set", {
          universityId,
          token: syntheticValue,
        }),
      ).toMatchObject({ ok: true });
      expect(await fixture.client.call("university.syncAll", { universityId })).toMatchObject({
        ok: true,
      });
      deny = true;
      const result = await fixture.client.call("university.syncAll", { universityId });
      expect(result).toMatchObject({
        ok: false,
        error: { code: "Unavailable", message: expect.stringContaining("administrator") },
      });
      expect(JSON.stringify(result)).not.toMatch(/fixture upstream detail|fixture_not_a_real_key/);
      expect((await fixture.store.getSemester()).assessments).toHaveLength(1);
      expect(await fixture.store.getConnection()).toMatchObject({
        state: "error",
        lastSuccessAt: expect.any(String),
      });
    } finally {
      await fixture.close();
    }
  });

  it("rejects repeated offsets, HTML denied access, and expired tokens without saving partial rows", async () => {
    let mode: "cycles" | "expired" | "html" | "probe" = "probe";
    const fetcher = vi.fn<typeof fetch>(async (target, init) => {
      assertMoodleRequest(target, init);
      if (mode === "cycles") return json({ courses: [course], nextoffset: 1 });
      if (mode === "expired")
        return json({ exception: "moodle_exception", errorcode: "invalidtoken" });
      if (mode === "html")
        return new Response("<html>Forbidden</html>", { headers: { "content-type": "text/html" } });
      return json({ courses: [course], nextoffset: 1 });
    });
    const fixture = await setup(fetcher);
    try {
      expect(
        await fixture.client.call("moodle.credentials.set", {
          universityId,
          token: syntheticValue,
        }),
      ).toMatchObject({ ok: true });
      mode = "cycles";
      expect(await fixture.client.call("university.syncAll", { universityId })).toMatchObject({
        ok: false,
        error: { code: "Unavailable", message: expect.stringContaining("out-of-scope") },
      });
      mode = "html";
      expect(await fixture.client.call("university.syncAll", { universityId })).toMatchObject({
        ok: false,
        error: { code: "Unavailable", message: expect.stringContaining("REST") },
      });
      mode = "expired";
      expect(await fixture.client.call("university.syncAll", { universityId })).toMatchObject({
        ok: false,
        error: { code: "Unauthorized" },
      });
      expect(await fixture.store.getConnection()).toMatchObject({ state: "needs_reauth" });
      expect(
        (await fixture.store.getSemester()).courses.some(
          (course) => course.universityId === universityId,
        ),
      ).toBe(false);
    } finally {
      await fixture.close();
    }
  });
});

function assertMoodleRequest(target: Parameters<typeof fetch>[0], init?: RequestInit) {
  expect(String(target)).toBe(`${origin}/learning/webservice/rest/server.php`);
  expect(init).toMatchObject({ method: "POST", redirect: "error", credentials: "omit" });
  const form = init?.body as URLSearchParams;
  expect(form.get("wstoken")).toBe(syntheticValue);
  expect(form.get("moodlewsrestformat")).toBe("json");
  expect(form.has("userid")).toBe(false);
  expect(String(target)).not.toContain(syntheticValue);
}
