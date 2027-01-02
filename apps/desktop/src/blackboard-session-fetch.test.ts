import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { blackboardEnrollmentsPath, blackboardMePath } from "@hayzen/core/blackboard";
import { buildBlackboardApiScript } from "./blackboard-session-fetch.js";

const origin = "https://learn.example.invalid";
const script = buildBlackboardApiScript(origin, blackboardEnrollmentsPath)!;

function execute(fetch: unknown, pageOrigin = origin): Promise<unknown> {
  return runInNewContext(script, {
    fetch,
    location: { origin: pageOrigin },
    TextDecoder,
    AbortSignal,
  });
}

describe("Blackboard isolated-world request", () => {
  it("reads same-origin Blackboard REST JSON and exposes only rate-limit headers", async () => {
    const fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ results: [{ courseId: "_101_1" }] }), {
        headers: {
          "content-type": "application/json; charset=utf-8",
          "x-rate-limit-remaining": "42",
          "retry-after": "2",
          "set-cookie": "synthetic-ignored",
        },
      }),
    );
    const result = await execute(fetch);
    expect(fetch).toHaveBeenCalledWith(
      new URL(blackboardEnrollmentsPath, origin).href,
      expect.objectContaining({
        method: "GET",
        mode: "same-origin",
        credentials: "same-origin",
        redirect: "manual",
        headers: { accept: "application/json" },
      }),
    );
    expect(result).toEqual({
      status: 200,
      data: { results: [{ courseId: "_101_1" }] },
      isJson: true,
      redirectedToSso: false,
      rateLimitRemaining: "42",
      retryAfter: "2",
    });
  });

  it("refuses cross-origin pages and unapproved Blackboard paths", async () => {
    const fetch = vi.fn();
    expect(await execute(fetch, "https://other.example.invalid")).toMatchObject({
      status: 0,
      data: null,
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(
      buildBlackboardApiScript(origin, "/learn/api/public/v1/courses/_101_1/users"),
    ).toBeNull();
    expect(buildBlackboardApiScript(origin, blackboardMePath)).not.toBeNull();
  });

  it("flags auth redirects, ignores HTML, and enforces the 4 MiB response limit", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.redirect("https://login.example.invalid/saml", 302))
      .mockResolvedValueOnce(
        new Response("<html>Login</html>", { headers: { "content-type": "text/html" } }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify("x".repeat(4 * 1024 * 1024)), {
          headers: { "content-type": "application/json" },
        }),
      );
    expect(await execute(fetch)).toMatchObject({ status: 302, data: null, redirectedToSso: true });
    expect(await execute(fetch)).toMatchObject({ status: 200, data: null, redirectedToSso: false });
    expect(await execute(fetch)).toMatchObject({ status: 200, data: null, isJson: false });
  });
});
