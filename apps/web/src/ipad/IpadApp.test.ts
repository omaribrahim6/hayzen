import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindSession, readSession } from "./offline-companion-store";
import { createOfflineNotebook, forgetOfflineNotebook, listPins } from "./offline-notebook-vault";
import { readDeck } from "./offline-reviews";
import { boot } from "./IpadApp";

function mockStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    storage: {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
      get length() {
        return map.size;
      },
      key: (i: number) => Array.from(map.keys())[i] ?? null,
    },
  };
}

describe("IpadApp boot with a QR code on an already paired device", () => {
  beforeEach(async () => {
    await forgetOfflineNotebook();
    vi.stubGlobal("history", { replaceState: vi.fn() });
    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 (X11; Linux x86_64)",
      maxTouchPoints: 0,
    });
    vi.stubGlobal("window", {
      isSecureContext: false,
      matchMedia: () => ({ matches: false }),
    });
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await forgetOfflineNotebook();
  });

  it("keeps the existing pairing and unsynced ink/drafts when the current token is still valid", async () => {
    const scope = await bindSession((await readSession()).epoch, "a".repeat(64));
    await createOfflineNotebook(scope, "Lecture 4 Notes", "lined");

    const { map, storage } = mockStorage({
      "hayzen.ipad.deviceToken": "existing-token",
      "hayzen.ipad.pendingInk": JSON.stringify([{ opId: "op_1" }]),
    });
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("location", { search: "?code=123456", hash: "" });

    const fetchMock = vi.fn(async (url: string) => {
      if (url === "/pair/session") {
        return new Response(JSON.stringify({ paired: true }), { status: 200 });
      }
      if (url === "/pair/redeem") {
        return new Response(JSON.stringify({ deviceToken: "new-token" }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const phase = await boot();

    expect(phase).toEqual({ kind: "ready", token: "existing-token" });
    expect(map.get("hayzen.ipad.deviceToken")).toBe("existing-token");
    expect(map.get("hayzen.ipad.pendingInk")).toBe(JSON.stringify([{ opId: "op_1" }]));
    expect(await listPins(scope)).toHaveLength(1);
    expect(fetchMock).not.toHaveBeenCalledWith("/pair/redeem", expect.anything());
  });

  it("asks before replacing a revoked pairing when unsynced local work exists", async () => {
    const scope = await bindSession((await readSession()).epoch, "b".repeat(64));
    await createOfflineNotebook(scope, "Unsynced Draft", "lined");

    const { map, storage } = mockStorage({
      "hayzen.ipad.deviceToken": "revoked-token",
    });
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("location", { search: "?code=654321", hash: "" });

    const fetchMock = vi.fn(async (url: string) => {
      if (url === "/pair/session") {
        return new Response(JSON.stringify({ error: "Device not paired." }), { status: 401 });
      }
      if (url === "/pair/redeem") {
        return new Response(JSON.stringify({ deviceToken: "new-token" }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const phase = await boot();

    expect(phase).toEqual({ kind: "confirm-replace", code: "654321" });
    expect(map.get("hayzen.ipad.deviceToken")).toBe("revoked-token");
    expect(await listPins(scope)).toHaveLength(1);
    expect(fetchMock).not.toHaveBeenCalledWith("/pair/redeem", expect.anything());
  });

  it("redeems immediately when a revoked pairing has no unsynced local work", async () => {
    const { map, storage } = mockStorage({
      "hayzen.ipad.deviceToken": "revoked-token",
    });
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("location", { search: "?code=654321", hash: "" });

    const fetchMock = vi.fn(async (url: string) => {
      if (url === "/pair/session") {
        return new Response(JSON.stringify({ error: "Device not paired." }), { status: 401 });
      }
      if (url === "/pair/redeem") {
        return new Response(JSON.stringify({ deviceToken: "new-token" }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const phase = await boot();

    expect(phase).toEqual({ kind: "ready", token: "new-token" });
    expect(map.get("hayzen.ipad.deviceToken")).toBe("new-token");
    expect(fetchMock).toHaveBeenCalledWith("/pair/redeem", expect.anything());
  });

  it("asks before replacing a revoked pairing when offline flashcard reviews are queued", async () => {
    const scope = await bindSession((await readSession()).epoch, "c".repeat(64));
    await readDeck(scope, (deck) => ({
      ...deck,
      queue: [
        {
          id: "fc_1" as never,
          rating: 3,
          reviewedAt: "2026-12-25T12:00:00.000Z",
        },
      ],
    }));

    const { map, storage } = mockStorage({
      "hayzen.ipad.deviceToken": "revoked-token",
    });
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("location", { search: "?code=999111", hash: "" });

    const fetchMock = vi.fn(async (url: string) => {
      if (url === "/pair/session") {
        return new Response(JSON.stringify({ error: "Device not paired." }), { status: 401 });
      }
      return new Response("not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const phase = await boot();

    expect(phase).toEqual({ kind: "confirm-replace", code: "999111" });
    expect(map.get("hayzen.ipad.deviceToken")).toBe("revoked-token");
  });

  it("keeps the existing pairing when the server is unreachable", async () => {
    const { map, storage } = mockStorage({
      "hayzen.ipad.deviceToken": "existing-token",
      "hayzen.ipad.pendingInk": JSON.stringify([{ opId: "op_2" }]),
    });
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("location", { search: "?code=123456", hash: "" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );

    const phase = await boot();

    expect(phase).toEqual({ kind: "ready", token: "existing-token" });
    expect(map.get("hayzen.ipad.deviceToken")).toBe("existing-token");
    expect(map.get("hayzen.ipad.pendingInk")).toBe(JSON.stringify([{ opId: "op_2" }]));
  });

  it("asks for confirmation when offline storage cannot be inspected on a revoked pairing", async () => {
    const { storage } = mockStorage({
      "hayzen.ipad.deviceToken": "revoked-token",
      "hayzen.ipad.pendingInk": "{not-valid-json",
    });
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("location", { search: "?code=222333", hash: "" });
    const fetchMock = vi.fn(async (url: string) => {
      if (url === "/pair/session") {
        return new Response(JSON.stringify({ error: "Device not paired." }), { status: 401 });
      }
      return new Response("not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const phase = await boot();

    expect(phase).toEqual({ kind: "confirm-replace", code: "222333" });
    expect(fetchMock).not.toHaveBeenCalledWith("/pair/redeem", expect.anything());
  });
});
