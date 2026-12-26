import { afterEach, expect, it, vi } from "vitest";
import { LiveRpcClient } from "./client";
import { PROTOCOL_VERSION } from "@hayzen/contracts/protocol";
import { providerList } from "../components/chat/providerList";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("keeps the picker populated across navigation, stalled saves and out-of-order refreshes", async () => {
  vi.useFakeTimers();
  const requests: { id: string; method: string }[] = [];
  function respond(index: number, result: unknown) {
    socket.onmessage({
      data: JSON.stringify({ type: "response", id: requests[index]!.id, ok: true, result }),
    });
  }
  const socket = {
    readyState: WebSocket.OPEN,
    onopen: () => {},
    onmessage: (_event: { data: string }) => {},
    close: vi.fn(),
    send(frame: string) {
      requests.push(JSON.parse(frame));
      if (requests.length === 1) respond(0, { protocolVersion: PROTOCOL_VERSION, version: "test" });
    },
  };
  vi.stubGlobal(
    "WebSocket",
    class {
      static OPEN = 1;
      constructor() {
        return socket;
      }
    },
  );
  const client = new LiveRpcClient(async () => ({ wsUrl: "ws://127.0.0.1/rpc", token: "" }));
  client.start();
  await Promise.resolve();
  socket.onopen();
  await vi.advanceTimersByTimeAsync(0);
  const settings = providerList(client);
  const initial = settings.refresh();
  const claude = { id: "claude_cli", enabled: true, model: "default" };
  respond(1, [claude]);
  await initial;
  const save = expect(
    client.call("ai.provider.save", { id: "agy_cli", enabled: true }),
  ).rejects.toThrow(/timed out/);
  const ask = providerList(client);
  const stale = ask.refresh();
  expect(ask.snapshot().providers).toEqual([claude]);
  const fresh = settings.refresh();
  const chatGpt = { id: "chatgpt_oauth", enabled: true, hasKey: true };
  respond(4, [claude, chatGpt]);
  await fresh;
  respond(3, []);
  await stale;
  expect(ask.snapshot().providers).toEqual([claude, chatGpt]);
  const stalled = ask.refresh();
  await vi.advanceTimersByTimeAsync(8_000);
  await Promise.all([save, stalled]);
  expect(ask.snapshot().providers).toEqual([claude, chatGpt]);
  expect(ask.snapshot().error).toMatch(/refresh/);
  const retry = ask.refresh();
  respond(6, [claude]);
  await retry;
  expect(settings.snapshot()).toEqual({ providers: [claude], error: null });
  const beforeWipe = ask.refresh();
  settings.clear();
  respond(7, [claude]);
  await beforeWipe;
  expect(ask.snapshot().providers).toEqual([]);
  client.stop();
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
      socket.onmessage({
        data: JSON.stringify({ type: "response", id, ok: false, error: { code, message } }),
      });
    },
    close,
  };
  vi.stubGlobal(
    "WebSocket",
    class {
      static OPEN = 1;
      constructor() {
        return socket;
      }
    },
  );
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

it("probes idle sockets, skips hidden tabs and reconnects on a silent resume without waiting for close", async () => {
  vi.useFakeTimers();
  const page = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", new EventTarget());
  const sockets: Socket[] = [];
  class Socket {
    static OPEN = 1;
    readyState = 1;
    close = vi.fn();
    onopen = () => {};
    onmessage = (_event: { data: string }) => {};
    requests: string[] = [];
    silent = false;
    constructor() {
      sockets.push(this);
    }
    send(raw: string) {
      const { id, method } = JSON.parse(raw);
      this.requests.push(method);
      if (!this.silent && method === "server.hello")
        this.onmessage({
          data: JSON.stringify({
            type: "response",
            id,
            ok: true,
            result: { protocolVersion: PROTOCOL_VERSION, version: "test" },
          }),
        });
    }
  }
  vi.stubGlobal("WebSocket", Socket);
  const client = new LiveRpcClient(async () => ({ wsUrl: "ws://127.0.0.1/rpc", token: "" }));
  client.start();
  await Promise.resolve();
  const first = sockets[0]!;
  first.onopen();
  await vi.advanceTimersByTimeAsync(0);
  client.subscribe("semester.subscribe", {}, () => {});
  await vi.advanceTimersByTimeAsync(30000);
  expect(first.requests).toEqual(["server.hello", "semester.subscribe", "server.hello"]);
  page.hidden = true;
  page.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(90000);
  expect(first.requests).toHaveLength(3);
  first.silent = true;
  const lost = expect(client.call("semester.get")).rejects.toMatchObject({ code: "Unavailable" });
  page.hidden = false;
  page.dispatchEvent(new Event("visibilitychange"));
  window.dispatchEvent(new Event("online"));
  await vi.advanceTimersByTimeAsync(6500);
  await lost;
  expect(first.close).toHaveBeenCalledOnce();
  expect(sockets).toHaveLength(2);
  sockets[1]!.onopen();
  await vi.advanceTimersByTimeAsync(0);
  expect(sockets[1]!.requests).toEqual(["server.hello", "semester.subscribe"]);
  client.stop();
  window.dispatchEvent(new Event("online"));
  await vi.advanceTimersByTimeAsync(90000);
  expect(sockets).toHaveLength(2);
  expect(vi.getTimerCount()).toBe(0);
});
