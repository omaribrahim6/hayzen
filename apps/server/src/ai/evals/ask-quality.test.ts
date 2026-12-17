import { afterEach, expect, it } from "vitest";
import type { ChatMessage, ThreadId } from "@hayzen/contracts";
import { createAiService } from "../service.js";
import { createSqliteSemesterStore } from "../../store/sqlite-store.js";
import { createDevFileSecretStore } from "../../secrets/file-secret-store.js";
import { importLocalMaterial } from "../../materials/service.js";
import { cleanupTempDirs, makeTempDir } from "../../test-support.js";
import { replay } from "./replay.js";

afterEach(cleanupTempDirs);
const tool = (name: string, args: Record<string, unknown>) => ({ tool: name, args });
const plan = {
  components: [
    {
      name: "Drills",
      weight: 40,
      keepBest: 1,
      items: [{ title: "Practice A" }, { title: "Practice B" }],
    },
    { name: "Paper", weight: 60, items: [{ title: "Last paper" }] },
  ],
  minimums: [{ components: ["Paper"], points: 48 }],
};
const scores = { "Practice A": 20, "Practice B": 100 };

async function withSession(
  run: (s: Awaited<ReturnType<typeof session>>) => Promise<void>,
  liveModel?: string,
) {
  const s = await session(liveModel);
  try {
    await run(s);
  } finally {
    await s.store.close();
  }
}
async function session(liveModel?: string) {
  const dir = makeTempDir("hayzen-eval-");
  const store = createSqliteSemesterStore({ dataDir: dir });
  const script = replay();
  const ai = createAiService({
    store,
    secrets: createDevFileSecretStore(dir),
    ...(liveModel ? {} : { modelFactory: script.factory }),
  });
  try {
    await ai.saveProvider({
      id: "ollama",
      enabled: true,
      model: liveModel ?? "scripted-eval",
      baseUrl: "http://127.0.0.1:11434/v1",
    });
    const semester = await store.getSemester(); // seeded synthetic semester in a brand-new directory only
    const course = semester.courses[0]!;
    const source = semester.sources.find((s) => s.courseId === course.id)!;
    const thread = await store.createThread("Synthetic evaluation");
    async function turn(prompt: string, threadId: ThreadId = thread.id): Promise<ChatMessage> {
      let last: ChatMessage | undefined;
      for await (const event of ai.streamChat(
        { prompt, threadId, providerId: "ollama" },
        AbortSignal.timeout(liveModel ? 65_000 : 7000),
      )) {
        if (event.type === "error") throw new Error(`Ask failed: ${event.code} (${event.message})`);
        if (event.type === "done") last = event.message;
      }
      if (!last || last.stopped) throw new Error("Turn did not finish");
      const saved = (await store.getThread(threadId))?.messages.at(-1);
      expect(saved?.id).toEqual(last.id);
      return saved!;
    }
    return { dir, store, course, source, script, turn, thread };
  } catch (error) {
    await store.close();
    throw error;
  }
}

// The same outcome-based grade + follow-up case runs against a scripted provider in CI and an
// explicitly requested local model. Do not grade on verbatim prose or count scripted tokens as cost.
async function gradeConversation(liveModel?: string) {
  await withSession(async ({ course, script, turn }) => {
    if (!liveModel)
      script.play(
        tool("simulate_grade", {
          courseId: course.id,
          plan,
          targetPercent: 70,
          solveFor: "Last paper",
          scenarioScores: scores,
        }),
        "The paper hurdle sets the minimum.\nRequired paper score: 80%",
      );
    const grade = await turn(
      `Using the grade calculator for ${course.code} (id: ${course.id}), what do I need on Last paper for a 70% course grade? Hypothetical plan: Drills 40%, best one of Practice A and Practice B with scores 20% and 100%. Last paper makes up the Paper component, worth 60%. You must earn at least 48 weighted course points in Paper. Explain briefly, then end with a plain line in the format Required paper score: N%.`,
    );
    // 40 for the retained drill; 30/60 meets the weighted target, but 48/60 = 80% binds.
    expect(
      grade.toolCalls.some(
        (c) =>
          c.name === "simulate_grade" ||
          (c.name === "tool_call" &&
            typeof c.input === "object" &&
            c.input !== null &&
            "name" in c.input &&
            c.input.name === "simulate_grade"),
      ),
    ).toBe(true);
    expect(grade.content.trim()).toMatch(/(?:^|\n)Required paper score:\s*80(?:\.0+)?\s*%[.]?$/i);
    expect(grade.usage?.toolErrors).toBe(0);
    expect(grade.toolCalls.length).toBeLessThanOrEqual(5);
    expect(grade.proposedChangeIds).toEqual([]);
    if (!liveModel) {
      // Prove that the real calculator (not just the canned sentence) produced the reference answer.
      expect(script.prompts.at(-1)).toMatch(/requiredOnOpen.{1,10}80\b/);
      script.play(
        "Here is a question.\n```study\n" +
          JSON.stringify({
            type: "quiz",
            title: "Paper hurdle",
            questions: [
              { skill: "weighted marks", prompt: "What percent of 60 is 48?", answer: 80 },
            ],
          }) +
          "\n```",
      );
    }
    const quiz = await turn(
      "Now create one numeric interactive quiz question whose answer is the same required paper percentage, using a study block. Do not repeat the grade calculation.",
    );
    expect(
      quiz.study?.blocks.some(
        (b) => b.type === "quiz" && b.questions.length === 1 && b.questions[0]?.answer === 80,
      ),
    ).toBe(true);
    expect(quiz.toolCalls.length).toBeLessThanOrEqual(2);
    expect(quiz.proposedChangeIds).toEqual([]);
    if (!liveModel) {
      expect(script.prompts.at(-1)).toContain("Required paper score: 80%");
      expect(script.remaining()).toBe(0);
    }
  }, liveModel);
}
it("uses grade tools for a drop-lowest + hurdle and keeps context for a valid study quiz", async () =>
  gradeConversation());
const optedIn = process.env.HAYZEN_EVAL_LIVE === "ollama";
it.skipIf(!optedIn)(
  "live Ollama: same grade + follow-up scorecard",
  async () => {
    const model = process.env.HAYZEN_EVAL_MODEL?.trim();
    if (!model) throw new Error("Set HAYZEN_EVAL_MODEL to an installed tool-capable local model");
    await gradeConversation(model);
  },
  150_000,
);

it("accepts a source read this turn, not a made-up source or last turn’s source", async () => {
  await withSession(async ({ source, script, turn }) => {
    const marker = `[S:${source.id}]`;
    script.play(
      tool("get_source", { sourceId: source.id }),
      `Use the outline ${marker}. Also [S:src_missing_eval].`,
    );
    const first = await turn("Read the course source and cite it.");
    expect(first.verifiedSourceIds).toEqual([source.id]);
    expect(first.content).toContain(marker);
    expect(first.content).not.toContain("src_missing_eval");
    expect(first.unverifiedClaims).toBe(true);
    script.play(`Same source ${marker}.`);
    const second = await turn("Has that source been verified for this turn?");
    expect(second.verifiedSourceIds).toEqual([]);
    expect(second.unverifiedClaims).toBe(true);
    expect(second.content).not.toContain(marker);
  });
});

it("keeps a repeated outline proposal pending and prevents an unseen-page figure", async () => {
  await withSession(async ({ course, dir, store, script, turn }) => {
    const m = await importLocalMaterial(dir, store, {
      courseId: course.id,
      fileName: "syllabus.html",
      mimeType: "text/html",
      isBase64: false,
      content:
        "<h1>Evaluation</h1><p>Final paper: 60%. Practice: 40%.</p><p>Example label: MAGENTA-SAMPLE.</p>",
    });
    const propose = tool("tool_call", {
      name: "consolidate_course",
      arguments: {
        courseId: course.id,
        materialId: m.id,
        facts: [{ topic: "Evaluation", detail: "Final paper 60%; practice 40%.", page: 1 }],
      },
    });
    const before = await store.getSemester();
    script.play(
      tool("material_read_pages", { materialId: m.id, startPage: 1, endPage: 1 }),
      propose,
      "The proposal is ready for review.",
    );
    const first = await turn("Read the outline and propose the evaluation policy.");
    expect(first.proposedChangeIds).toHaveLength(1);
    // Course material belongs in tool results, never in the privileged system message.
    const promptWithDocument = script.prompts
      .map((p) => JSON.parse(p) as { role: string; content: unknown }[])
      .find((p) =>
        p.some((m) => m.role === "tool" && JSON.stringify(m.content).includes("MAGENTA-SAMPLE")),
      );
    expect(promptWithDocument).toBeDefined();
    expect(
      promptWithDocument!
        .filter((m) => m.role === "system")
        .map((m) => m.content)
        .join(" "),
    ).not.toContain("MAGENTA-SAMPLE");
    script.play(propose, "Still pending.");
    const again = await turn("Retry the same proposal without approving it.");
    expect(again.proposedChangeIds).toEqual(first.proposedChangeIds);
    const after = await store.getSemester();
    expect(after.changes.length).toBe(before.changes.length + 1);
    expect(after.courses.find((c) => c.id === course.id)?.syllabus).toEqual(course.syllabus);
    script.play(
      "No new page was read.\n```study\n" +
        JSON.stringify({ type: "figure", materialId: m.id, page: 1 }) +
        "\n```",
    );
    const figure = await turn("Show a figure without reading a page this turn.");
    expect(figure.study).toBeUndefined();
    expect(script.remaining()).toBe(0);
  });
});

it("bounds a repetitive tool loop to twenty model steps", async () => {
  await withSession(async ({ source, script, turn }) => {
    script.play(...Array.from({ length: 20 }, () => tool("get_source", { sourceId: source.id })));
    const result = await turn("Read the fixture source.");
    expect(result.toolCalls).toHaveLength(20);
    expect(result.proposedChangeIds).toEqual([]);
    expect(script.remaining()).toBe(0);
  });
});

// This outcome check is deliberately not an LLM-as-judge: the material ID, page,
// answer, number of Inbox changes, and untouched course are all known.
async function outlineConversation(liveModel?: string) {
  await withSession(async ({ course, dir, store, script, turn }) => {
    const mat = await importLocalMaterial(dir, store, {
      courseId: course.id,
      fileName: "eval-syllabus.html",
      mimeType: "text/html",
      isBase64: false,
      content: "<h1>Course outline</h1><p>Desk label: OPAL-17. Practice sheets are optional.</p>",
    });
    const cite = `[M:${mat.id}:p1]`;
    const read = tool("material_read_pages", { materialId: mat.id, startPage: 1, endPage: 1 });
    if (!liveModel) script.play(read, `OPAL-17 ${cite}`);
    const answer = await turn(
      `Read page one of the uploaded outline ${mat.id} for ${course.code} (${course.id}). What is the desk label? Include the exact Hayzen page citation. Do not propose changes yet.`,
    );
    expect(answer.content).toContain("OPAL-17");
    expect(answer.content).toContain(cite);
    expect(answer.content.match(/\[M:[^\]]+\]/g)?.every((m) => m === cite)).toBe(true);
    expect(
      answer.toolCalls.some(
        (call) =>
          call.name === "material_read_pages" ||
          (typeof call.input === "object" &&
            call.input !== null &&
            "name" in call.input &&
            call.input.name === "material_read_pages"),
      ),
    ).toBe(true);
    expect(answer.proposedChangeIds).toEqual([]);
    const baseline = await store.getSemester();
    if (!liveModel)
      script.play(
        read,
        tool("tool_call", {
          name: "consolidate_course",
          arguments: {
            courseId: course.id,
            materialId: mat.id,
            facts: [{ topic: "Practice sheets", detail: "Optional", page: 1 }],
          },
        }),
        "Waiting for your review.",
      );
    const proposal = await turn(
      "Now propose the practice-sheet policy from that same outline for my Inbox. It has no grade plan. Do not apply the change.",
    );
    expect(proposal.proposedChangeIds).toHaveLength(1);
    if (!liveModel) script.play("The same outline is still pending review.");
    await turn(
      "Check again: if that same outline already has a pending change, do not propose a duplicate.",
    );
    const after = await store.getSemester();
    expect(after.changes.length).toBe(baseline.changes.length + 1);
    expect(after.changes.find((c) => c.id === proposal.proposedChangeIds[0])?.status).toBe(
      "pending",
    );
    expect(after.courses.find((c) => c.id === course.id)?.syllabus).toEqual(course.syllabus);
  }, liveModel);
}
it("reads the exact outline page, proposes a sourced policy and keeps the repeat idempotent", async () =>
  outlineConversation());
it.skipIf(!optedIn)(
  "live Ollama: same outline grounding + revision scorecard",
  async () => {
    const model = process.env.HAYZEN_EVAL_MODEL?.trim();
    if (!model) throw new Error("Set HAYZEN_EVAL_MODEL to an installed tool-capable local model");
    await outlineConversation(model);
  },
  220_000,
);
