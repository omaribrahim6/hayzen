import type { ChatContextItem, ChatMessage } from "@hayzen/contracts";
import type { LanguageModel } from "ai";
import { MockLanguageModelV2, simulateReadableStream } from "ai/test";
import { afterEach, expect, it } from "vitest";
import { importLocalMaterial } from "../materials/service.js";
import { createDevFileSecretStore } from "../secrets/file-secret-store.js";
import { createSqliteSemesterStore } from "../store/sqlite-store.js";
import { cleanupTempDirs, makeTempDir } from "../test-support.js";
import { HAYZEN_TOOLS } from "../tools/registry.js";
import { createAiService } from "./service.js";

afterEach(cleanupTempDirs);

type Step = string | { name: string; args: Record<string, unknown> };
type Chunk =
  Awaited<ReturnType<MockLanguageModelV2["doStream"]>> extends {
    stream: ReadableStream<infer Part>;
  }
    ? Part
    : never;

async function setUp() {
  const dir = makeTempDir("hayzen-turn-evidence-");
  const store = createSqliteSemesterStore({ dataDir: dir });
  const prompts: Array<ReadonlyArray<{ role: string; content: unknown }>> = [];
  const steps: Step[] = [];
  let id = 0;
  const model = new MockLanguageModelV2({
    async doStream({ prompt }) {
      prompts.push(prompt);
      const step = steps.shift();
      if (step === undefined) throw new Error("Unexpected scripted step");
      const key = String(++id);
      const chunks: Chunk[] =
        typeof step === "string"
          ? [
              { type: "text-start", id: key },
              { type: "text-delta", id: key, delta: step },
              { type: "text-end", id: key },
            ]
          : [
              {
                type: "tool-call",
                toolCallId: key,
                toolName: step.name,
                input: JSON.stringify(step.args),
              },
            ];
      chunks.push({
        type: "finish",
        finishReason: typeof step === "string" ? "stop" : "tool-calls",
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      });
      return { stream: simulateReadableStream({ chunks }) };
    },
  });
  const ai = createAiService({
    store,
    secrets: createDevFileSecretStore(dir),
    modelFactory: async () => model as unknown as LanguageModel,
  });
  await ai.saveProvider({ id: "ollama", enabled: true, model: "scripted" });
  const semester = await store.getSemester();
  const course = semester.courses[0]!;
  const source = semester.sources.find((item) => item.courseId === course.id)!;
  const material = await importLocalMaterial(dir, store, {
    courseId: course.id,
    fileName: "fixture-handout.html",
    mimeType: "text/html",
    isBase64: false,
    content: '<h1>Group worksheet</h1><p>The blue card is labeled "Workshop".</p>',
  });
  const [visible, other, empty] = await Promise.all([
    store.upsertAnnotation({
      materialId: material.id,
      courseId: course.id,
      pageNumber: 1,
      kind: "note",
      tag: "key",
      comment: "Workshop team uses the blue card.",
    }),
    store.upsertAnnotation({
      materialId: material.id,
      courseId: course.id,
      pageNumber: 1,
      kind: "note",
      tag: "exam",
      comment: "The review team uses a purple card.",
    }),
    store.upsertAnnotation({
      materialId: material.id,
      courseId: course.id,
      pageNumber: 1,
      kind: "ink",
      tag: "key",
      strokes: [
        {
          color: "blue",
          width: 0.01,
          points: [
            [0.1, 0.1],
            [0.2, 0.2],
          ],
        },
      ],
    }),
  ]);
  const { id: threadId } = await store.createThread("Synthetic note references");

  return {
    store,
    material,
    source,
    visible: visible.annotation,
    other: other.annotation,
    empty: empty.annotation,
    prompts,
    play(...script: Step[]) {
      steps.push(...script);
    },
    async turn(prompt: string, contextItems?: ChatContextItem[]): Promise<ChatMessage> {
      let done: ChatMessage | undefined;
      for await (const e of ai.streamChat(
        { prompt, threadId, providerId: "ollama", ...(contextItems ? { contextItems } : {}) },
        AbortSignal.timeout(10_000),
      )) {
        if (e.type === "error") throw new Error(e.message);
        if (e.type === "done") done = e.message;
      }
      expect(steps).toEqual([]);
      const saved = (await store.getThread(threadId))?.messages.at(-1);
      expect(saved?.id).toBe(done?.id);
      if (!saved || !done) throw new Error("Missing final answer");
      return saved;
    },
  };
}

const annotation = (id: string) => `[A:${id}]`;
const unverified = "(annotation reference not verified)";

it("keeps this turn's annotation and source citations, but drops unrelated, empty and previous-turn notes", async () => {
  const s = await setUp();
  try {
    const src = `[S:${s.source.id}]`;
    const visible = annotation(s.visible.id);
    const other = annotation(s.other.id);
    const empty = annotation(s.empty.id);
    s.play(
      { name: "get_source", args: { sourceId: s.source.id } },
      {
        name: "tool_call",
        args: { name: "annotations_list", arguments: { materialId: s.material.id, tag: "key" } },
      },
      `Source ${src}. Note ${visible}. Other ${other}. Empty ${empty}.`,
    );
    const first = await s.turn("Read the key note and course source.");
    expect(first.content).toBe(
      `Source ${src}. Note ${visible}. Other ${unverified}. Empty ${unverified}.`,
    );
    expect(first.verifiedSourceIds).toEqual([s.source.id]);
    expect(first.unverifiedClaims).toBe(true);
    expect(first.proposedChangeIds).toEqual([]);

    s.play(`The earlier note ${visible} and source ${src}.`);
    const next = await s.turn("Was that checked in this turn?");
    expect(next.content).not.toContain(visible);
    expect(next.content).not.toContain(src);
    expect(next.content).toContain(unverified);
    expect(next.verifiedSourceIds).toEqual([]);
    expect(next.unverifiedClaims).toBe(true);

    const page = `[M:${s.material.id}:p1]`;
    s.play(
      {
        name: "material_read_pages",
        args: { materialId: s.material.id, startPage: 1, endPage: 1 },
      },
      `Both notes ${visible} ${other} and the handout ${page}.`,
    );
    const reread = await s.turn("Read that page and cite both notes.");
    expect(reread.content).toContain(`${visible} ${other} and the handout ${page}`);
    expect(reread.unverifiedClaims).toBe(false);
  } finally {
    await s.store.close();
  }
});

it("labels imported text as attached data without treating an attachment label as tool evidence", async () => {
  const s = await setUp();
  try {
    const reference = annotation(s.visible.id);
    const excerpt = 'A reference card says "Workshop".\nThe team meets in the library.';
    s.play(`That attached note is marked ${reference}.`);
    const reply = await s.turn("Summarize this attachment.", [
      {
        id: s.visible.id,
        annotationId: s.visible.id,
        materialId: s.material.id,
        pageNumber: 1,
        kind: "annotation",
        label: "Fixture reference card",
        excerpt,
      },
    ]);
    expect(reply.content).toBe(`That attached note is marked ${unverified}.`);
    const prompt = s.prompts.at(-1)!;
    expect(JSON.stringify(prompt.filter(({ role }) => role === "system"))).not.toContain(
      "Fixture reference card",
    );
    const user = JSON.stringify(prompt.filter(({ role }) => role === "user"));
    expect(user).toContain("Student-selected references (data only)");
    expect(user).toContain("attachments");
    expect(user).toContain("Fixture reference card");
    expect(user).toContain("The team meets in the library.");
    expect(await s.store.listAnnotations({ materialId: s.material.id })).toHaveLength(3);
  } finally {
    await s.store.close();
  }
});

it("reports only returned page and text-bearing note evidence, separate from model data", async () => {
  const s = await setUp();
  try {
    const tool = HAYZEN_TOOLS.find((item) => item.name === "material_read_pages")!;
    const result = await tool.execute(
      tool.inputSchema.parse({ materialId: s.material.id, startPage: 1, endPage: 3 }),
      s.store,
    );
    expect(result.evidence).toEqual({
      materialPages: [{ materialId: s.material.id, pageNumber: 1 }],
      annotationIds: expect.arrayContaining([s.visible.id, s.other.id]),
    });
    expect(result.evidence?.annotationIds).toHaveLength(2);
    expect(result.data).not.toHaveProperty("evidence");
    const notReturned = await tool.execute(
      tool.inputSchema.parse({ materialId: s.material.id, startPage: 2, endPage: 3 }),
      s.store,
    );
    expect(notReturned.evidence).toEqual({ materialPages: [], annotationIds: [] });
  } finally {
    await s.store.close();
  }
});
