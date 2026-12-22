import type { ChatEvent, ThreadId } from "@hayzen/contracts";
import { HayzenRpcError } from "@hayzen/contracts/protocol";
import { expect, it } from "vitest";
import { nextThread } from "./AskPanel";

const old = "thr_old" as ThreadId;
const error = (code: string, threadId = old): ChatEvent => ({
  type: "error",
  threadId,
  code,
  message: "",
});

it("starts a new chat after the desktop deleted or forgot this one, and only then", () => {
  expect(nextThread(old, new HayzenRpcError("Unauthorized", "restarted"))).toBeNull();
  expect(nextThread(old, error("NotFound"))).toBeNull();
  expect(nextThread(old, error("Unauthorized"))).toBe(old);
  expect(nextThread(old, new HayzenRpcError("Unavailable", "offline"))).toBe(old);
  expect(nextThread(old, error("ProviderError"))).toBe(old);
  expect(nextThread(null, error("ProviderError"))).toBe(old);
  expect(nextThread(old, error("NoProvider", "thr_unsaved_1" as ThreadId))).toBe(old);
});
