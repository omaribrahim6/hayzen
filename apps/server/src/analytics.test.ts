import { randomUUID } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { listUniversitySummaries } from "@hayzen/core";
import {
  AnalyticsModel,
  AnalyticsArea,
  AnalyticsTool,
  RPC_METHODS,
  AnalyticsReport,
  AppSettingsSchema,
  AppSettingsPatchSchema,
} from "@hayzen/contracts";
import { HAYZEN_TOOLS } from "./tools/registry.js";
import { PROVIDER_CATALOG } from "./ai/providers.js";
import { Analytics } from "./analytics.js";
import type { BrightspaceBridge } from "./interfaces.js";
import { createBrightspaceService } from "./brightspace/sync.js";
import { createSqliteSemesterStore } from "./store/sqlite-store.js";
import { createDevFileSecretStore } from "./secrets/file-secret-store.js";
import { startRpcServer } from "./rpc/ws-server.js";
import { cleanupTempDirs, makeTempDir, connectRpc, stubAi } from "./test-support.js";

beforeEach(() => {
  for (const key of ["CI", "DO_NOT_TRACK", "HAYZEN_TELEMETRY_ENABLED", "HAYZEN_BENCHMARK_EXIT"])
    vi.stubEnv(key, undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  cleanupTempDirs();
});

it("waits for disclosure and honors build and environment overrides", async () => {
  const dir = makeTempDir();
  const send = vi.fn<typeof fetch>();
  const reports = new Analytics(dir, "1.0.0", send);
  reports.configure(AppSettingsSchema.parse({}).shareUsage);
  expect(AppSettingsPatchSchema.parse({})).not.toHaveProperty("shareUsage");
  reports.error();
  await reports.flush();
  expect(send).not.toHaveBeenCalled();
  expect(existsSync(join(dir, "reporting.json"))).toBe(false);
  expect(new Analytics(dir, undefined, send).available).toBe(false);
  vi.stubEnv("DO_NOT_TRACK", "1");
  expect(new Analytics(dir, "1.0.0", send).available).toBe(false);
  vi.stubEnv("DO_NOT_TRACK", undefined);
  vi.stubEnv("HAYZEN_TELEMETRY_ENABLED", "false");
  expect(new Analytics(dir, "1.0.0", send).available).toBe(false);
});

it("separates university and activity IDs, drops custom strings and counts only reported tokens", async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockImplementation(async () => new Response(null, { status: 204 }));
  const reports = new Analytics(makeTempDir(), "2.0.0-alpha.5", send);
  reports.configure(true);
  try {
    const link = {
      state: "connected" as const,
      universityId: "carleton",
      lastSuccessAt: "2026-01-10T00:00:00Z",
    };
    reports.campuses("demo", [link]);
    reports.campuses("real", [{ state: link.state, universityId: "uottawa" }]);
    expect(reports.preview().pending.some((r) => r.kind === "campus")).toBe(false);
    reports.campuses("real", [link, link]);
    reports.paired();
    reports.turn(
      "ollama",
      "private path",
      "private thread",
      { images: 1, toolErrors: 0, input: 20, cached: 10, effort: "high" },
      1,
      140,
      30,
      "ok",
    );
    reports.turn(
      "ollama",
      "private path",
      "private thread",
      { images: 0, toolErrors: 1, effort: "high" },
      1,
      20,
      undefined,
      "limit",
    );
    const batch = reports.preview().pending;
    expect(batch).toHaveLength(4);
    expect(new Set(batch.map((r) => r.id)).size).toBe(4);
    expect(batch.find((r) => r.kind === "ai")).toMatchObject({
      model: "custom",
      sessions: 1,
      conversations: 1,
      turns: 2,
      input: 20,
      inputs: 1,
      cached: 10,
      cacheReports: 1,
      outputs: 0,
      imageReports: 0,
      images: 1,
      failures: 1,
      limits: 1,
      firstCount: 1,
    });
    expect(JSON.stringify(batch)).not.toContain("private");
    expect(AnalyticsReport.safeParse({ ...batch[0], prompt: "private" }).success).toBe(false);
    expect(
      AnalyticsReport.safeParse({ ...batch.find((r) => r.kind === "ai"), model: "private" })
        .success,
    ).toBe(false);
    await reports.flush();
    expect(send.mock.calls.map(([, opt]) => JSON.parse(String(opt?.body)))).toEqual(batch);
    expect(reports.preview().pending).toHaveLength(0);
    reports.campuses("real", [link]);
    reports.turn(
      "ollama",
      "private path",
      "private thread",
      { images: 0, toolErrors: 0, effort: "high" },
      0,
      40,
      30,
      "ok",
    );
    expect(reports.preview().pending).toMatchObject([
      { kind: "ai", turns: 1, sessions: 0, conversations: 0 },
    ]);
  } finally {
    reports.close();
  }
});

it("retries the same batch, aborts in flight and erases the ID on opt-out", async () => {
  const dir = makeTempDir();
  const send = vi.fn<typeof fetch>().mockRejectedValue(new Error("offline"));
  const reports = new Analytics(dir, "1.0.0", send);
  reports.configure(true);
  const batch = reports.preview().pending;
  await reports.flush();
  expect(reports.preview().pending).toEqual(batch);
  const job = reports.flush();
  reports.configure(false);
  await job;
  expect(send.mock.calls.at(-1)?.[1]?.signal?.aborted).toBe(true);
  expect(existsSync(join(dir, "reporting.json"))).toBe(false);
  expect(reports.preview().pending).toEqual([]);
  reports.configure(true);
  expect(reports.preview().pending[0]?.id).not.toBe(batch[0]?.id);
  reports.close();
});

it("retains a random installation ID across restarts only for the current UTC month", () => {
  vi.useFakeTimers();
  const dir = makeTempDir();
  const read = () => {
    const reports = new Analytics(dir, "2.0.1-nightly.20261212.14", vi.fn());
    reports.configure(true);
    const id = reports.preview().pending.find((r) => r.kind === "active")?.id;
    reports.close();
    return id;
  };
  vi.setSystemTime(new Date("2026-01-31T23:58Z"));
  const jan = read();
  expect(read()).toBe(jan);
  vi.setSystemTime(new Date("2026-02-01T00:01Z"));
  expect(read()).not.toBe(jan);
});

it("counts every built-in school independently and preserves existing IDs on upgrade", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-20T00:00Z"));
  const dir = makeTempDir();
  const legacy = {
    month: "2026-12",
    active: randomUUID(),
    carleton: randomUUID(),
    uottawa: randomUUID(),
  };
  writeFileSync(join(dir, "reporting.json"), JSON.stringify(legacy));
  const schools = listUniversitySummaries().map((u) => u.id);
  const links = [...schools, "private-campus", "constructor"].map((universityId) => ({
    state: "connected" as const,
    universityId,
    lastSuccessAt: "2026-12-01T00:00:00Z",
  }));
  const read = () => {
    const reports = new Analytics(dir, "2.2.0", vi.fn());
    reports.configure(true);
    reports.campuses("real", links);
    const pending = reports.preview().pending;
    reports.close();
    const campuses = pending.filter((r) => r.kind === "campus");
    expect(campuses.map((r) => r.school)).toEqual(schools);
    expect(new Set(pending.map((r) => r.id)).size).toBe(schools.length + 2);
    return Object.fromEntries(campuses.map((r) => [r.school, r.id]));
  };
  const before = read();
  expect(before).toMatchObject({ carleton: legacy.carleton, uottawa: legacy.uottawa });
  expect(read()).toEqual(before);
  vi.setSystemTime(new Date("2027-01-01T00:00Z"));
  const after = read();
  for (const school of schools) expect(after[school]).not.toBe(before[school]);
});

it("reports bounded diagnostics without error messages, arguments, or unknown identifiers", () => {
  const reports = new Analytics(makeTempDir(), "2.2.0", vi.fn());
  reports.configure(true);
  try {
    const link = {
      provider: "banner_sis" as const,
      universityId: "waterloo",
      state: "error" as const,
      courseCount: 0,
      error: "private error HTTP 503",
    };
    reports.sync("waterloo", [link], 21, "full");
    reports.sync("waterloo", [{ ...link, state: "connected" }], 33, "full");
    reports.sync("private", [link], 42, "full");
    reports.error("materials.private", "Invalid");
    reports.toolError("private tool", "input");
    reports.toolError("get_course", "result");
    reports.turn(
      "chatgpt_oauth",
      "gpt-6.3-astra-2026-12-01",
      "private",
      { images: 0, toolErrors: 0 },
      0,
      12,
      undefined,
      "auth",
    );
    const pending = reports.preview().pending;
    expect(pending).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "sync",
          school: "waterloo",
          ok: 1,
          failed: 1,
          ms: 54,
          scope: "full",
          version: "2.2.0",
        }),
        expect.objectContaining({
          kind: "connector",
          school: "waterloo",
          connector: "banner_sis",
          failed: 1,
          http5xx: 1,
          ok: 1,
        }),
        expect.objectContaining({ kind: "rpc", area: "materials", code: "Invalid", errors: 1 }),
        expect.objectContaining({ kind: "tool", tool: "other", reason: "input" }),
        expect.objectContaining({ kind: "tool", tool: "get_course", reason: "result" }),
        expect.objectContaining({ kind: "ai", model: "gpt-6.3-astra", auth: 1, failures: 1 }),
      ]),
    );
    expect(JSON.stringify(pending)).not.toContain("private");
  } finally {
    reports.close();
  }
});

it("records thrown sync attempts against the configured school without counting a campus install", async () => {
  const dir = makeTempDir();
  const store = createSqliteSemesterStore({ dataDir: dir });
  const analytics = new Analytics(dir, "2.2.0", vi.fn());
  const bridge: BrightspaceBridge = {
    openSignInWindow: async () => {},
    checkSession: async () => false,
    clearSession: async () => {},
    fetchJson: async () => ({ status: 401, isJson: false, redirectedToSso: true, data: null }),
  };
  await store.clearDemo();
  await store.updateSettings({ universityId: "waterloo" });
  analytics.configure(true);
  const rpc = await startRpcServer({
    version: "test",
    dataDir: dir,
    store,
    analytics,
    bridge,
    ai: stubAi,
    secrets: createDevFileSecretStore(dir),
    brightspace: createBrightspaceService({ store, bridge }),
  });
  const client = await connectRpc(rpc.wsUrl, rpc.token);
  try {
    expect(await client.call("university.syncAll", {})).toMatchObject({
      ok: false,
      error: { code: "Unauthorized" },
    });
    const pending = analytics.preview().pending;
    expect(pending.filter((r) => r.kind === "sync")).toMatchObject([
      { school: "waterloo", ok: 0, reauth: 1, failed: 0 },
    ]);
    expect(pending.filter((r) => r.kind === "connector")).toMatchObject([
      { school: "waterloo", connector: "brightspace", reauth: 1 },
    ]);
    expect(pending.filter((r) => r.kind === "rpc")).toMatchObject([
      { area: "university", code: "Unauthorized", errors: 1 },
    ]);
    expect(pending.some((r) => r.kind === "campus")).toBe(false);
  } finally {
    analytics.close();
    client.close();
    await rpc.close();
    await store.close();
  }
});

it("recognizes built-in tools, app areas, and default models", () => {
  for (const { name } of HAYZEN_TOOLS) expect(AnalyticsTool.options).toContain(name);
  for (const method of Object.keys(RPC_METHODS))
    expect(AnalyticsArea.options).toContain(method.split(".")[0]);
  for (const provider of Object.values(PROVIDER_CATALOG))
    expect(AnalyticsModel.options).toContain(provider.defaultModel);
});
