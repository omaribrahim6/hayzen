import { afterEach, expect, it, vi } from "vitest";
import { LiveRpcClient } from "./client";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function rejectHello(code: "Internal" | "Unavailable") {
  vi.useFakeTimers();
  const message = "The local database could not be opened.";
  const close = vi.fn((code: number) => socket.onclose({ code }));
  const socket = {
    readyState: WebSocket.OPEN,
    onopen: () => {},
    onclose: (_event: { code: number }) => {},
    onmessage: (_event: { data: string }) => {},
    send(frame: string) {
      const { id, method } = JSON.parse(frame);
      expect(method).toBe("server.hello");
      socket.onmessage({ data: JSON.stringify({ type: "response", id, ok: false, error: { code, message } }) });
    },
    close,
  };
  vi.stubGlobal("WebSocket", class {
    static OPEN = 1;
    constructor() { return socket; }
  });
  const client = new LiveRpcClient(async () => ({ wsUrl: "ws://127.0.0.1/rpc", token: "" }));
  client.start();
  await Promise.resolve();
  socket.onopen();
  await vi.advanceTimersByTimeAsync(0);
  return { client, close, message };
}

it("shows a local startup failure until the user retries", async () => {
  const { client, close, message } = await rejectHello("Internal");
  expect(close).toHaveBeenCalledWith(1000, expect.any(String));
  await vi.advanceTimersByTimeAsync(30_000);
  expect(client.status).toEqual({ kind: "startup-error", message });
  await expect(client.call("semester.get")).rejects.toThrow();
  client.retryNow();
  expect(client.status.kind).toBe("connecting");
  client.stop();
});

it("uses a browser-valid close code and retries transient handshake failures", async () => {
  const { client, close } = await rejectHello("Unavailable");
  expect(close).toHaveBeenCalledWith(1000, expect.any(String));
  expect(client.status.kind).toBe("reconnecting");
  client.stop();
});
