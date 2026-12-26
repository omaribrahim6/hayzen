import { randomUUID } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  AnalyticsArea,
  AnalyticsId,
  AnalyticsModel,
  AnalyticsTool,
  reportsForSchools,
  type AnalyticsReport,
  type RpcErrorCode,
  type AnalyticsKind,
  type ChatMessage,
  type Connection,
} from "@hayzen/contracts";
import { listUniversitySummaries } from "@hayzen/core";

type AI = AnalyticsKind<"ai">;
type Campus = AnalyticsKind<"campus">["school"];
type Link = Pick<Connection, "state" | "universityId" | "lastSuccessAt">;
const schools = new Set(listUniversitySummaries().map((u) => u.id));
const reportSchema = reportsForSchools(schools);
const clock = () => new Date().toISOString().slice(0, 10);
function ids(month: string, saved?: Record<string, unknown>) {
  const used = new Set<string>();
  const next = (value: unknown) => {
    const parsed = AnalyticsId.safeParse(value).data;
    const id = parsed && !used.has(parsed) ? parsed : randomUUID();
    used.add(id);
    return id;
  };
  const current = saved?.month === month ? saved : undefined;
  const previous = current?.schools as Record<string, unknown> | undefined;
  return {
    month,
    active: next(current?.active),
    schools: Object.fromEntries(
      [...schools].map((id) => [id, next(previous?.[id] ?? current?.[id])]),
    ),
  };
}
function connectorFailure(error = "") {
  if (/HTTP (?:401|403)\b|not available to this account/i.test(error)) return "denied";
  if (/HTTP 4\d\d\b/i.test(error)) return "http4xx";
  if (/HTTP 5\d\d\b/i.test(error)) return "http5xx";
  if (/timed out|could not reach|dropped the connection|connection reset|offline/i.test(error))
    return "network";
  if (/could not read|no requirements to read/i.test(error)) return "unreadable";
  return "other";
}

const endpoint = "https://analytics.hayzen.ca/v1/report";

export class Analytics {
  private readonly file: string;
  private timer?: NodeJS.Timeout;
  private controller?: AbortController;
  private identity?: ReturnType<typeof ids>;
  private day = "";
  private companion = false;
  private errors = 0;
  private readonly startup = Math.round(process.uptime() * 1000);
  private readonly reportedSchools = new Set<Campus>();
  private readonly batches = new Map<string, AnalyticsReport>();
  private readonly threads = new Map<string, Set<string>>();
  private retry: AnalyticsReport[] = [];
  private sending = false;
  readonly available: boolean;
  constructor(
    dir: string,
    private readonly version: string | undefined,
    private readonly post: typeof fetch = fetch,
  ) {
    this.file = join(dir, "reporting.json");
    this.available =
      !!version &&
      process.env.DO_NOT_TRACK !== "1" &&
      process.env.HAYZEN_TELEMETRY_ENABLED !== "false" &&
      !process.env.CI &&
      !process.env.HAYZEN_BENCHMARK_EXIT;
  }

  configure(share: boolean | null) {
    if (!share || !this.available) {
      this.close();
      if (share === false)
        try {
          rmSync(this.file, { force: true });
        } catch {}
      return;
    }
    if (this.controller) return;
    this.controller = new AbortController();
    this.activity();
    this.runtime();
    this.timer = setInterval(() => {
      this.activity();
      void this.flush();
    }, 120000);
    this.timer.unref();
  }
  close() {
    clearInterval(this.timer);
    this.controller?.abort();
    delete this.controller;
    delete this.identity;
    this.day = "";
    this.errors = 0;
    this.companion = false;
    this.batches.clear();
    this.threads.clear();
    this.reportedSchools.clear();
    this.retry = [];
  }
  get enabled() {
    return !!this.controller;
  }
  private activity() {
    if (!this.enabled) return;
    const day = clock();
    if (day === this.day) return;
    this.day = day;
    this.companion = false;
    const month = day.slice(0, 7);
    if (this.identity?.month !== month) {
      let saved;
      try {
        saved = JSON.parse(readFileSync(this.file, "utf8"));
      } catch {}
      this.identity = ids(month, saved);
      try {
        writeFileSync(this.file, JSON.stringify(this.identity), { mode: 0o600 });
      } catch {}
      this.retry = this.retry.filter((r) => r.kind !== "active" && r.kind !== "campus");
      this.reportedSchools.clear();
      for (const [key, report] of this.batches)
        if (report.kind === "campus") this.batches.delete(key);
    }
    this.activeReport();
  }
  private activeReport() {
    if (!this.identity || !this.version) return;
    const p = process.platform;
    this.batches.set("active", {
      kind: "active",
      id: this.identity.active,
      version: this.version,
      companion: this.companion,
      platform: p === "linux" || p === "darwin" || p === "win32" ? p : "other",
    });
  }
  paired() {
    if (!this.enabled || this.companion) return;
    this.companion = true;
    this.activeReport();
  }
  private runtime() {
    this.batches.set("runtime", {
      kind: "runtime",
      id: randomUUID(),
      startupMs: this.startup,
      rssMiB: Math.round(process.memoryUsage.rss() / 1048576),
      errors: this.errors,
    });
  }
  error(method?: string, code: RpcErrorCode = "Internal") {
    if (!this.enabled) return;
    if (method && this.version) {
      const area = AnalyticsArea.safeParse(method.split(".")[0]).data ?? "other";
      const key = `rpc:${area}:${code}`;
      const old = this.batches.get(key);
      if (old?.kind === "rpc") old.errors++;
      else
        this.batches.set(key, {
          kind: "rpc",
          id: randomUUID(),
          area,
          code,
          version: this.version,
          errors: 1,
        });
    }
    this.errors++;
    const current = this.batches.get("runtime");
    if (current?.kind === "runtime") current.errors = this.errors;
    else this.batches.set("runtime", { kind: "runtime", id: randomUUID(), errors: this.errors });
  }
  campuses(origin: string, links: readonly Link[]) {
    if (!this.enabled || origin !== "real") return;
    this.activity();
    if (!this.identity) return;
    for (const { universityId: id, lastSuccessAt } of links) {
      if (!lastSuccessAt || !schools.has(id) || this.reportedSchools.has(id)) continue;
      this.reportedSchools.add(id);
      this.batches.set("campus:" + id, {
        kind: "campus",
        id: this.identity.schools[id]!,
        school: id,
      });
    }
  }
  sync(
    school: string,
    links: readonly Connection[],
    ms: number,
    scope: NonNullable<AnalyticsKind<"sync">["scope"]>,
    thrown?: RpcErrorCode,
  ) {
    if (!this.enabled || !this.version || !schools.has(school)) return;
    const current = links.filter((c) => c.universityId === school);
    const key = `sync:${school}:${scope}`;
    const old = this.batches.get(key);
    const r =
      old?.kind === "sync"
        ? old
        : {
            kind: "sync" as const,
            id: randomUUID(),
            school,
            version: this.version,
            scope,
            ok: 0,
            failed: 0,
            reauth: 0,
            ms: 0,
          };
    if (thrown === "Unauthorized" || current.some((c) => c.state === "needs_reauth")) r.reauth++;
    else if (
      thrown ||
      current.some((c) => c.state === "error") ||
      !current.some((c) => c.state === "connected")
    )
      r.failed++;
    else r.ok++;
    r.ms += Math.round(ms);
    this.batches.set(key, r);
    for (const { provider: connector, state, error } of current) {
      if (state !== "connected" && state !== "error" && state !== "needs_reauth") continue;
      const k = `connector:${school}:${connector}`;
      const previous = this.batches.get(k);
      const row =
        previous?.kind === "connector"
          ? previous
          : {
              kind: "connector" as const,
              id: randomUUID(),
              school,
              version: this.version,
              connector,
              ok: 0,
              failed: 0,
              reauth: 0,
              network: 0,
              denied: 0,
              http4xx: 0,
              http5xx: 0,
              unreadable: 0,
              other: 0,
            };
      if (state === "error") row[connectorFailure(error)]++;
      row[state === "connected" ? "ok" : state === "needs_reauth" ? "reauth" : "failed"]++;
      this.batches.set(k, row);
    }
  }
  toolError(name: string, reason: AnalyticsKind<"tool">["reason"]) {
    if (!this.enabled) return;
    const tool = AnalyticsTool.safeParse(name).data ?? "other";
    const key = `tool:${tool}:${reason}`;
    const old = this.batches.get(key);
    if (old?.kind === "tool") old.errors++;
    else this.batches.set(key, { kind: "tool", id: randomUUID(), tool, reason, errors: 1 });
  }
  turn(
    provider: AI["provider"],
    modelName: string,
    thread: string,
    usage: NonNullable<ChatMessage["usage"]>,
    tools: number,
    ms: number,
    firstMs: number | undefined,
    status: "ok" | "failed" | "stopped" | "limit" | "auth" | "upstream" | "empty",
  ) {
    if (!this.enabled) return;
    const alias = modelName.replace(/-\d{4}-\d{2}-\d{2}$/, "");
    const model =
      AnalyticsModel.safeParse(modelName || "default").data ??
      AnalyticsModel.safeParse(alias).data ??
      "custom";
    const effort = usage.effort ?? "default";
    const key = [provider, model, effort].join("/");
    const old = this.batches.get(key);
    const r: AI =
      old?.kind === "ai"
        ? old
        : {
            kind: "ai",
            id: randomUUID(),
            provider,
            model,
            effort,
            turns: 0,
            sessions: this.threads.has(key) ? 0 : 1,
            conversations: 0,
            failures: 0,
            stopped: 0,
            limits: 0,
            tools: 0,
            toolErrors: 0,
            ms: 0,
            firstMs: 0,
            firstCount: 0,
            input: 0,
            inputs: 0,
            output: 0,
            outputs: 0,
            cached: 0,
            cacheReports: 0,
            reasoning: 0,
            reasoningReports: 0,
            images: 0,
            imageTokens: 0,
            imageReports: 0,
          };
    const threads = this.threads.get(key) ?? new Set<string>();
    if (!threads.has(thread)) r.conversations++;
    threads.add(thread);
    this.threads.set(key, threads);
    r.turns++;
    if (status !== "ok" && status !== "stopped") r.failures++;
    if (status === "auth" || status === "upstream" || status === "empty")
      r[status] = (r[status] ?? 0) + 1;
    if (status === "limit") r.limits++;
    if (status === "stopped") r.stopped++;
    r.tools += tools;
    r.toolErrors += usage.toolErrors;
    r.images += usage.images;
    r.ms += Math.round(ms);
    if (firstMs !== undefined) {
      r.firstMs += Math.round(firstMs);
      r.firstCount++;
    }
    for (const [field, count] of [
      ["input", "inputs"],
      ["output", "outputs"],
      ["cached", "cacheReports"],
      ["reasoning", "reasoningReports"],
      ["imageTokens", "imageReports"],
    ] as const) {
      if (usage[field] !== undefined) {
        r[field] += usage[field];
        r[count]++;
      }
    }
    this.batches.set(key, r);
  }
  preview() {
    return {
      available: this.available,
      enabled: this.enabled,
      pending: [...this.retry, ...this.batches.values()].flatMap((r) => {
        const result = reportSchema.safeParse(r);
        return result.success ? [result.data] : [];
      }),
    };
  }
  async flush() {
    const controller = this.controller;
    if (!controller || this.sending) return;
    this.sending = true;
    const reports = this.preview().pending;
    this.retry = [];
    this.batches.clear();
    this.errors = 0;
    try {
      for (const r of reports) {
        if (controller.signal.aborted) break;
        try {
          const response = await this.post(endpoint, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(r),
            redirect: "error",
            credentials: "omit",
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]),
          });
          await response.body?.cancel();
          if (response.ok || response.status === 400) continue;
        } catch {}
        if (!controller.signal.aborted && this.retry.length < 20) this.retry.push(r);
      }
    } finally {
      this.sending = false;
    }
  }
}
