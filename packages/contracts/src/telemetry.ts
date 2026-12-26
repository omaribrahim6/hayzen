import { z } from "zod";

// This file is also the public collector's wire contract. Every field is allowlisted.
const count = z.int().min(0).max(100_000);
const total = z.int().min(0).max(2_000_000_000);
export const AnalyticsId = z.uuidv4();
const id = AnalyticsId;
const school = z
  .string()
  .max(64)
  .regex(/^[a-z0-9-]+$/);
const version = z
  .string()
  .regex(/^\d{1,3}\.\d{1,3}\.\d{1,4}(?:-(?:alpha|beta|rc)\.\d{1,4}|-nightly\.\d{8}\.\d{1,8})?$/);
const outcomes = { ok: count, failed: count, reauth: count };
export const AnalyticsArea = z.enum([
  "ai",
  "analytics",
  "annotations",
  "assessment",
  "brightspace",
  "calendar",
  "change",
  "chat",
  "course",
  "data",
  "demo",
  "desk",
  "flashcards",
  "folders",
  "lectureAudio",
  "materials",
  "mcp",
  "notebooks",
  "notifications",
  "semester",
  "server",
  "settings",
  "source",
  "study",
  "sync",
  "task",
  "terms",
  "university",
  "other",
]);
export const AnalyticsTool = z.enum([
  "list_terms",
  "get_today",
  "search_semester",
  "get_course",
  "get_assessment",
  "get_source",
  "consolidate_course",
  "simulate_grade",
  "propose_change",
  "get_class_schedule",
  "get_exam_schedule",
  "get_transcript_and_cgpa",
  "simulate_cgpa",
  "prereq_chain_check",
  "elective_gap_analyze",
  "university_guide",
  "propose_exam_deferral",
  "material_list",
  "material_outline",
  "material_search",
  "material_read_pages",
  "annotations_list",
  "flashcard_due_list",
  "optimize_study_roi",
  "workload_heatmap",
  "exam_conflict_check",
  "compile_study_sheet",
  "draft_professor_email",
  "get_degree_audit",
  "find_study_slots",
  "tool_search",
  "tool_call",
  "browser",
  "other",
]);
export const AnalyticsModel = z.enum([
  "default",
  "custom",
  "gpt-4.1-mini",
  "gpt-5.2",
  "gpt-5.3-codex",
  "gpt-5.4",
  "gpt-5.4-mini",
  "gpt-5.5",
  "gpt-6",
  "gpt-6.3-astra",
  "claude-sonnet-5-5",
  "claude-opus-5-5",
  "claude-sonnet-4-6",
  "claude-opus-4-7",
  "gemini-2.5-flash",
  "gemini-3.5-flash-lite",
  "gemini-3-pro-preview",
  "gemini-3-flash-preview",
  "gemini-4-neon",
  "llama3.2",
]);
const platform = z.enum(["win32", "darwin", "linux", "other"]);
export const UsageFeature = z.enum([
  "today",
  "calendar",
  "simulator",
  "flashcards",
  "notebooks",
  "ai",
  "companion",
]);
export const UsageStage = z.enum(["selected", "signed", "synced", "answered"]);
export const timingBuckets = [
  250, 500, 1000, 1500, 2000, 3000, 5000, 10000, 15000, 20000, 30000, 45000, 60000, 90000, 120000,
] as const;
const impact = z.enum([
  "attempt",
  "failure",
  "reauth",
  "lmsError",
  "portalError",
  "auditError",
  "examError",
  "signed",
  "synced",
]);
const signal = z.enum([
  ...UsageFeature.options,
  "appError",
  "aiError",
  "toolError",
  "rendererCrash",
]);
export const AnalyticsReport = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("active"),
    id,
    platform,
    version,
    companion: z.boolean(),
  }),
  z.strictObject({ kind: z.literal("campus"), id, school }),
  z.strictObject({
    kind: z.literal("reach"),
    id,
    events: z.array(signal).min(1).max(signal.options.length),
  }),
  z.strictObject({
    kind: z.literal("impact"),
    id,
    school,
    events: z.array(impact).min(1).max(impact.options.length),
  }),
  z.strictObject({
    kind: z.literal("cohort"),
    id,
    age: z.int().min(0).max(30),
    stages: z.array(UsageStage).max(4),
  }),
  z.strictObject({
    kind: z.literal("incident"),
    id,
    version,
    platform,
    unclean: count,
    crashed: count,
    oom: count,
  }),
  z.strictObject({
    kind: z.literal("perf"),
    id,
    version,
    platform,
    operation: z.enum(["startup", "sync", "firstText", "turn"]),
    bucket: z.enum([...timingBuckets.map(String), "over"]),
    samples: count.positive(),
    failed: count,
    ms: total,
  }),
  z.strictObject({
    kind: z.literal("coverage"),
    id,
    school,
    version,
    courses: count,
    emptyCourses: count,
    grades: count,
    emptyGrades: count,
    timetable: count,
    emptyTimetable: count,
  }),
  z.strictObject({
    kind: z.literal("sync"),
    id,
    school,
    ...outcomes,
    ms: total,
    version: version.optional(),
    scope: z.enum(["full", "lms", "background"]).optional(),
  }),
  z.strictObject({
    kind: z.literal("connector"),
    id,
    school,
    version,
    connector: z.enum(["brightspace", "banner_sis", "uachieve_audit", "western_exams"]),
    ...outcomes,
    network: count,
    denied: count,
    http4xx: count,
    http5xx: count,
    unreadable: count,
    other: count,
  }),
  z.strictObject({
    kind: z.literal("rpc"),
    id,
    version,
    area: AnalyticsArea,
    code: z.enum(["Invalid", "NotFound", "Unavailable", "Unauthorized", "Conflict", "Internal"]),
    errors: count.positive(),
  }),
  z.strictObject({
    kind: z.literal("tool"),
    id,
    tool: AnalyticsTool,
    reason: z.enum(["input", "result", "execution"]),
    errors: count.positive(),
  }),
  z.strictObject({
    kind: z.literal("runtime"),
    id,
    startupMs: total.optional(),
    rssMiB: count.optional(),
    errors: count,
  }),
  z.strictObject({
    kind: z.literal("ai"),
    id,
    provider: z.enum([
      "chatgpt_oauth",
      "claude_cli",
      "agy_cli",
      "codex_cli",
      "ollama",
      "openai_compat",
      "anthropic",
      "gemini",
    ]),
    model: AnalyticsModel,
    effort: z.enum(["default", "low", "medium", "high", "xhigh", "max"]),
    turns: count.positive(),
    sessions: count,
    conversations: count,
    failures: count,
    stopped: count,
    limits: count,
    auth: count.optional(),
    upstream: count.optional(),
    empty: count.optional(),
    tools: count,
    toolErrors: count,
    ms: total,
    firstMs: total,
    firstCount: count,
    input: total,
    inputs: count,
    output: total,
    outputs: count,
    cached: total,
    cacheReports: count,
    reasoning: total,
    reasoningReports: count,
    images: count,
    imageTokens: total,
    imageReports: count,
  }),
]);
export type AnalyticsReport = z.infer<typeof AnalyticsReport>;
export type AnalyticsKind<K extends AnalyticsReport["kind"]> = Extract<
  AnalyticsReport,
  { kind: K }
>;
export const AnalyticsPreview = z.object({
  available: z.boolean(),
  enabled: z.boolean(),
  pending: z.array(AnalyticsReport),
});

export function reportsForSchools(ids: Pick<ReadonlySet<string>, "has">) {
  return AnalyticsReport.refine((r) => {
    if ("school" in r && !ids.has(r.school)) return false;
    switch (r.kind) {
      case "coverage":
        return (
          r.emptyCourses <= r.courses &&
          r.emptyGrades <= r.grades &&
          r.emptyTimetable <= r.timetable
        );
      case "perf": {
        const ceiling = r.bucket === "over" ? Infinity : Number(r.bucket);
        const floor = timingBuckets.findLast((n) => n < ceiling) ?? 0;
        return r.failed <= r.samples && r.ms >= floor * r.samples && r.ms <= ceiling * r.samples;
      }
      case "ai":
        return (
          r.failures + r.stopped <= r.turns &&
          r.limits + (r.empty ?? 0) + (r.auth ?? 0) + (r.upstream ?? 0) <= r.failures &&
          r.toolErrors <= r.tools &&
          r.firstCount <= r.turns
        );
      case "connector":
        return r.network + r.denied + r.http4xx + r.http5xx + r.unreadable + r.other === r.failed;
      case "impact":
      case "reach":
        return new Set(r.events).size === r.events.length;
      case "cohort":
        return new Set(r.stages).size === r.stages.length;
      default:
        return true;
    }
  });
}
