import type { ChatContextItem, CourseId, CourseMaterial, MaterialId } from "@hayzen/contracts";
import { MockLanguageModelV2, simulateReadableStream } from "ai/test";
import type { LanguageModel } from "ai";
import { afterEach, expect, it } from "vitest";
import { createDevFileSecretStore } from "../secrets/file-secret-store.js";
import { createSqliteSemesterStore } from "../store/sqlite-store.js";
import { cleanupTempDirs, makeTempDir } from "../test-support.js";
import { createAiService } from "./service.js";
import { boundedRegionJpeg, resolveVisualRegion, visualRegionTool } from "./visual-region.js";

type StreamPart =
  Awaited<ReturnType<MockLanguageModelV2["doStream"]>> extends {
    stream: ReadableStream<infer Part>;
  }
    ? Part
    : never;

afterEach(cleanupTempDirs);

// A real 20×16 synthetic JPEG: blue rectangle and short green line. No user image bytes.
const jpeg =
  "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAQABQDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDsfib8YNf8LeN9S0bT7PSpLW28rY08Uhc7okc5IcDqx7V0Xw7+Jep67oljqOs6farb3GrHS5Z7USAW5aNDExTD5DSNsLFlALJ1yaq+Pvgv/wAJb4svtb/t/wCyfavL/c/Y/M27Y1T73mDOduenet/wj8MrTRfAereFtRvP7RtdRkkkeQQCMpuRFBUEsNylAwbscccV31pYd0EofFp3+Zx041vaty+HU9BorO8OJqcehWMevvBJqqRKlzJA25JHHBcfKuN2M42jGcDOM0VwHYf/2Q==";
const courseId = "crs_fixture_ir" as CourseId;
const materialId = "mat_fixture_diagram" as MaterialId;
const date = "2026-12-17T19:00:00.000Z";
const material: CourseMaterial = {
  id: materialId,
  courseId,
  title: "Diagram",
  fileName: "diagram.pdf",
  mimeType: "application/pdf",
  sourceKind: "local_import",
  modulePath: "",
  downloadState: "indexed",
  pageCount: 2,
  byteSize: 149,
  sha256: "a".repeat(64),
  createdAt: date,
  updatedAt: date,
};
const selection: ChatContextItem = {
  kind: "selection",
  id: "sel_fixture",
  label: "Selected diagram",
  materialId,
  courseId,
  pageNumber: 2,
  image: jpeg,
  visualRegion: {
    origin: "real",
    revision: material.sha256!,
    box: { x: 0.2, y: 0.1, w: 0.5, h: 0.5 },
  },
};

async function setup() {
  const dir = makeTempDir();
  const store = createSqliteSemesterStore({ dataDir: dir });
  await store.clearDemo();
  await store.applyBrightspaceSync({
    universityId: "carleton",
    courses: [
      {
        id: courseId,
        code: "ENGR 204",
        name: "Synthetic course",
        universityId: "carleton",
        term: "Fall 2026",
        color: "denim",
      },
    ],
    assessments: [],
    sources: [],
    proposedChanges: [],
    syncedAt: date,
  });
  await store.upsertMaterial(material, [
    { pageNumber: 1, textContent: "Not selected: other page" },
    { pageNumber: 2, textContent: "SYNTHETIC_TEXT_OUTSIDE_CROP" },
  ]);
  return { dir, store };
}

it("validates real JPEG bytes and binds one crop to the current material, course, page and revision", async () => {
  const { store } = await setup();
  try {
    expect(boundedRegionJpeg(jpeg)).toBe(true);
    expect(boundedRegionJpeg("data:image/jpeg;base64,c29tZSB0ZXh0")).toBe(false);
    expect(boundedRegionJpeg(jpeg.slice(0, -16))).toBe(false);
    const bytes = Buffer.from(jpeg.split(",")[1]!, "base64");
    const sof = bytes.indexOf(Buffer.from([0xff, 0xc0]));
    bytes.writeUInt16BE(1201, sof + 7);
    expect(boundedRegionJpeg(`data:image/jpeg;base64,${bytes.toString("base64")}`)).toBe(false);
    const scoped = await resolveVisualRegion([selection], store);
    expect(scoped?.citation).toBe(`[M:${materialId}:p2]`);
    for (const item of [
      { ...selection, courseId: "other" as CourseId },
      { ...selection, courseId: undefined },
      { ...selection, pageNumber: 3 },
      { ...selection, materialId: "elsewhere" as MaterialId },
      { ...selection, visualRegion: { ...selection.visualRegion!, revision: "b".repeat(64) } },
      {
        ...selection,
        visualRegion: { ...selection.visualRegion!, box: { x: 0.9, y: 0.9, w: 0.5, h: 0.5 } },
      },
      { ...selection, visualRegion: { ...selection.visualRegion!, origin: "demo" as const } },
    ])
      expect(await resolveVisualRegion([item], store)).toBeNull();
    expect(await resolveVisualRegion([selection, selection], store)).toBeNull();
    const controller = new AbortController();
    const cited: string[] = [];
    const tool = visualRegionTool(scoped!, store, controller.signal, (p) => cited.push(p));
    expect(tool.inputSchema.safeParse({ materialId: "other", page: 1 }).success).toBe(false);
    expect((await tool.execute({}, store)).data).toEqual({
      image: jpeg,
      citation: `[M:${materialId}:p2]`,
    });
    expect((await tool.execute({}, store)).data).toHaveProperty("error");
    expect(cited).toEqual([`${materialId}:2`]);
    const stale = visualRegionTool(scoped!, store, controller.signal, (p) => cited.push(p));
    await store.deleteMaterial(materialId);
    expect((await stale.execute({}, store)).data).toHaveProperty("error");
    expect(cited).toHaveLength(1);
  } finally {
    await store.close();
  }
});

it("only enables the one-turn visual tool for a scoped desktop selection; it sends pixels once, not the rest of the page or stored history", async () => {
  const { dir, store } = await setup();
  try {
    const prompts: unknown[] = [];
    const exposed: string[][] = [];
    const usage = { inputTokens: 10, outputTokens: 10, totalTokens: 20 };
    const model = new MockLanguageModelV2({
      doStream: async (options) => {
        prompts.push(options.prompt);
        const names = (options.tools ?? []).flatMap((t) => (t.type === "function" ? [t.name] : []));
        exposed.push(names);
        const i = prompts.length;
        return {
          stream: simulateReadableStream<StreamPart>({
            chunks:
              names.includes("material_render_region") && i <= 2
                ? [
                    {
                      type: "tool-call",
                      toolCallId: `visual-${i}`,
                      toolName: "material_render_region",
                      input: "{}",
                    },
                    { type: "finish", finishReason: "tool-calls", usage },
                  ]
                : [
                    { type: "text-start", id: "reply" },
                    {
                      type: "text-delta",
                      id: "reply",
                      delta: "Selected visual evidence acknowledged.",
                    },
                    { type: "text-end", id: "reply" },
                    { type: "finish", finishReason: "stop", usage },
                  ],
          }),
        };
      },
    });
    const ai = createAiService({
      store,
      secrets: createDevFileSecretStore(dir),
      modelFactory: async () => model as unknown as LanguageModel,
    });
    await ai.saveProvider({ id: "anthropic", apiKey: "fixture-key-not-real", enabled: true });
    const send = async (browser: boolean, contextItems: ChatContextItem[] = [selection]) => {
      const outcome = [];
      for await (const event of ai.streamChat(
        { prompt: "Explain this visual", contextItems },
        new AbortController().signal,
        { browser },
      ))
        outcome.push(event);
      return outcome;
    };
    const done = (await send(true)).at(-1);
    expect(done).toMatchObject({ type: "done", message: { usage: { images: 1 } } });
    expect(exposed[0]).toContain("material_render_region");
    expect(JSON.stringify(prompts[0])).not.toContain(jpeg.split(",")[1]);
    expect(JSON.stringify(prompts[1])).toContain(jpeg.split(",")[1]);
    expect(JSON.stringify(prompts[1])).toContain(`[M:${materialId}:p2]`);
    expect(JSON.stringify(prompts[2])).not.toContain(jpeg.split(",")[1]);
    expect(JSON.stringify(prompts)).not.toContain("SYNTHETIC_TEXT_OUTSIDE_CROP");
    expect(JSON.stringify(await store.getThread(done!.threadId))).not.toContain(jpeg.split(",")[1]);
    await send(false);
    expect(exposed.at(-1)).not.toContain("material_render_region");
    expect(JSON.stringify(prompts.at(-1))).not.toContain(jpeg.split(",")[1]);
    await send(true, [{ ...selection, image: undefined }]);
    expect(exposed.at(-1)).not.toContain("material_render_region");
    await send(true, []);
    expect(exposed.at(-1)).not.toContain("material_render_region");
  } finally {
    await store.close();
  }
});

it("uses a regular image part, not a base64 tool-string, for OpenAI-compatible requests", async () => {
  const { dir, store } = await setup();
  try {
    const prompts: unknown[] = [];
    const tools: string[][] = [];
    const usage = { inputTokens: 10, outputTokens: 10, totalTokens: 20 };
    const model = new MockLanguageModelV2({
      doStream: async (options) => {
        prompts.push(options.prompt);
        tools.push((options.tools ?? []).flatMap((t) => (t.type === "function" ? [t.name] : [])));
        const chunks: StreamPart[] =
          prompts.length === 1
            ? [
                {
                  type: "tool-call",
                  toolCallId: "other-tool",
                  toolName: "get_course",
                  input: '{"courseCode":"ENGR 204"}',
                },
                { type: "finish", finishReason: "tool-calls", usage },
              ]
            : [
                { type: "text-start", id: "reply" },
                { type: "text-delta", id: "reply", delta: "Selected visual evidence." },
                { type: "text-end", id: "reply" },
                { type: "finish", finishReason: "stop", usage },
              ];
        return { stream: simulateReadableStream({ chunks }) };
      },
    });
    const ai = createAiService({
      store,
      secrets: createDevFileSecretStore(dir),
      modelFactory: async () => model as unknown as LanguageModel,
    });
    await ai.saveProvider({ id: "openai_compat", apiKey: "fixture-key-not-real", enabled: true });
    const events = [];
    for await (const e of ai.streamChat(
      { prompt: "Explain this visual", contextItems: [selection] },
      new AbortController().signal,
      { browser: true },
    ))
      events.push(e);
    expect(events.at(-1)).toMatchObject({ type: "done", message: { usage: { images: 1 } } });
    expect(tools[0]).not.toContain("material_render_region");
    expect(JSON.stringify(prompts[0])).toContain(jpeg.split(",")[1]);
    expect(JSON.stringify(prompts[1])).not.toContain(jpeg.split(",")[1]);
  } finally {
    await store.close();
  }
});
