/** Offline provider boundary. Tools, chat history, SDK streaming and the database are real. */
import type { LanguageModel } from "ai";
import { MockLanguageModelV2, simulateReadableStream } from "ai/test";
import type { ModelFactory } from "../providers.js";

export type Reply = string | { readonly tool: string; readonly args: Record<string, unknown> };
type Stream = Awaited<ReturnType<MockLanguageModelV2["doStream"]>>["stream"];
type Part = Stream extends ReadableStream<infer T> ? T : never;

export function replay() {
  let queue: Reply[] = [];
  let calls = 0;
  const prompts: string[] = [];
  const factory: ModelFactory = async () =>
    new MockLanguageModelV2({
      doStream: async ({ prompt }) => {
        prompts.push(JSON.stringify(prompt));
        const step = queue.shift();
        if (step === undefined) throw new Error("The model requested a step outside this fixture");
        const id = String(++calls);
        const chunks: Part[] =
          typeof step === "string"
            ? [
                { type: "text-start", id },
                { type: "text-delta", id, delta: step },
                { type: "text-end", id },
              ]
            : [
                {
                  type: "tool-call",
                  toolCallId: id,
                  toolName: step.tool,
                  input: JSON.stringify(step.args),
                },
              ];
        chunks.push({
          type: "finish",
          finishReason: typeof step === "string" ? "stop" : "tool-calls",
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
        });
        return {
          stream: simulateReadableStream({ chunks, initialDelayInMs: null, chunkDelayInMs: null }),
        };
      },
    }) as unknown as LanguageModel; // SDK test double's optional fields differ under exactOptionalPropertyTypes
  return {
    factory,
    prompts,
    play: (...replies: Reply[]) => {
      if (queue.length) throw new Error("Previous fixture did not consume every model response");
      queue = [...replies];
    },
    remaining: () => queue.length,
  };
}
