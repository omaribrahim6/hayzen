import type { AiProviderId, CourseMaterial, MaterialId, MaterialPage } from "@hayzen/contracts";
import { MockLanguageModelV2, simulateReadableStream } from "ai/test";
import type { LanguageModel } from "ai";
import { describe, expect, it } from "vitest";
import type { SecretStore, SemesterStore } from "../interfaces.js";
import { parseQuizReply, type QuizPage } from "./quiz.js";
import { createAiService } from "./service.js";

const MAT = "mat_slides" as MaterialId;
const pages: QuizPage[] = [
  { materialId: MAT, title: "Week 3 slides", pageNumber: 4, text: "TCP uses a three-way handshake: SYN, SYN-ACK, ACK." },
  { materialId: MAT, title: "Week 3 slides", pageNumber: 5, text: "UDP is connectionless and does not retransmit lost datagrams." },
];

const question = (over: Record<string, unknown> = {}) => ({
  prompt: "How many messages does the TCP handshake use?",
  choices: ["Three", "Two", "Four", "One"],
  answerIndex: 0,
  explanation: "SYN, SYN-ACK and ACK.",
  materialId: MAT,
  pageNumber: 4,
  ...over,
});

describe("parseQuizReply", () => {
  it("keeps sound questions even when the model wraps the JSON in a fence and a sentence", () => {
    const reply = "Here you go:\n```json\n" + JSON.stringify({ questions: [question()] }) + "\n```";
    const { questions, dropped } = parseQuizReply(reply, pages, 8);
    expect(dropped).toBe(0);
    expect(questions).toHaveLength(1);
    expect(questions[0]!.choices[questions[0]!.answerIndex]).toBe("Three");
  });

  it("drops questions citing a page it wasn't given, a bad answer key, repeated choices or a repeated prompt", () => {
    const reply = JSON.stringify({
      questions: [
        question(),
        question({ prompt: "Uncited page?", pageNumber: 99 }),
        question({ prompt: "Other file?", materialId: "mat_other" }),
        question({ prompt: "Key out of range?", answerIndex: 4 }),
        question({ prompt: "Same choices?", choices: ["Yes", "yes", "No", "Maybe"] }),
        question(),
      ],
    });
    const { questions, dropped } = parseQuizReply(reply, pages, 8);
    expect(questions.map((q) => q.prompt)).toEqual(["How many messages does the TCP handshake use?"]);
    expect(dropped).toBe(5);
  });

  it("returns nothing for a reply with no JSON", () => {
    expect(parseQuizReply("Sorry, I can't help with that.", pages, 8)).toEqual({ questions: [], dropped: 0 });
  });

  it("stops at the asked-for count", () => {
    const reply = JSON.stringify({ questions: [question(), question({ prompt: "Is UDP connectionless?", choices: ["Yes", "No"], pageNumber: 5 })] });
    expect(parseQuizReply(reply, pages, 1).questions).toHaveLength(1);
  });
});

function memorySecrets(): SecretStore {
  const data = new Map<string, string>();
  return {
    isEncrypted: false,
    get: async (k) => data.get(k) ?? null,
    set: async (k, v) => void data.set(k, v),
    delete: async (k) => void data.delete(k),
  };
}

function storeWithSlides(text: Record<number, string>): SemesterStore {
  const metas = new Map<AiProviderId, object>();
  const material = { id: MAT, title: "Week 3 slides", pageCount: Object.keys(text).length } as CourseMaterial;
  return {
    getProviderMeta: async (id: AiProviderId) => metas.get(id) ?? null,
    saveProviderMeta: async (id: AiProviderId, meta: object) => void metas.set(id, meta),
    listProviderMeta: async () => [...metas.entries()].map(([id, m]) => ({ id, ...m })),
    getMaterial: async (id: MaterialId) => (id === MAT ? material : null),
    readMaterialPages: async (id: MaterialId): Promise<MaterialPage[]> =>
      id === MAT ? Object.entries(text).map(([n, t]) => ({ materialId: MAT, pageNumber: Number(n), textContent: t })) : [],
  } as unknown as SemesterStore;
}

function modelReplying(reply: string, seen: string[]) {
  return async () =>
    new MockLanguageModelV2({
      doStream: async ({ prompt }) => {
        seen.push(JSON.stringify(prompt));
        return {
          stream: simulateReadableStream({
            chunks: [
              { type: "text-start", id: "t" },
              { type: "text-delta", id: "t", delta: reply },
              { type: "text-end", id: "t" },
              { type: "finish", finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } },
            ],
          }),
        };
      },
    }) as unknown as LanguageModel;
}

describe("AiService.generateQuiz", () => {
  it("writes a quiz from the chosen file's pages with the default provider", async () => {
    const seen: string[] = [];
    const store = storeWithSlides({ 4: pages[0]!.text, 5: pages[1]!.text, 6: "short" });
    const ai = createAiService({ store, secrets: memorySecrets(), modelFactory: modelReplying(JSON.stringify({ questions: [question()] }), seen) });
    await ai.saveProvider({ id: "anthropic", apiKey: "sk-ant-test" });

    const quiz = await ai.generateQuiz({ materialIds: [MAT], questionCount: 5 });

    expect(quiz.questions).toHaveLength(1);
    expect(quiz.questions[0]).toMatchObject({ materialId: MAT, pageNumber: 4 });
    expect(quiz.model).toBe("claude-sonnet-5-5");
    expect(seen[0]).toContain("three-way handshake");
    expect(seen[0]).not.toContain("short");
  });

  it("says so plainly when no provider is set up", async () => {
    const ai = createAiService({ store: storeWithSlides({ 1: pages[0]!.text }), secrets: memorySecrets() });
    await expect(ai.generateQuiz({ materialIds: [MAT], questionCount: 5 })).rejects.toThrow(/Settings → AI/);
  });

  it("refuses files with no readable text before spending a model call", async () => {
    const seen: string[] = [];
    const ai = createAiService({ store: storeWithSlides({ 1: "" }), secrets: memorySecrets(), modelFactory: modelReplying("{}", seen) });
    await ai.saveProvider({ id: "anthropic", apiKey: "sk-ant-test" });
    await expect(ai.generateQuiz({ materialIds: [MAT], questionCount: 5 })).rejects.toThrow(/no readable text/);
    expect(seen).toHaveLength(0);
  });

  it("fails honestly when the model returns nothing usable", async () => {
    const ai = createAiService({ store: storeWithSlides({ 4: pages[0]!.text }), secrets: memorySecrets(), modelFactory: modelReplying("I can't do that.", []) });
    await ai.saveProvider({ id: "anthropic", apiKey: "sk-ant-test" });
    await expect(ai.generateQuiz({ materialIds: [MAT], questionCount: 5 })).rejects.toThrow(/didn't return usable questions/);
  });
});
