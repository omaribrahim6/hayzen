import { describe, expect, it, vi } from "vitest";
import { readBackgroundBrightspaceJson } from "./background-brightspace-fetch.js";

const origin = "https://brightspace.example.test";

describe("background Brightspace read policy", () => {
  it("uses only the injected session for a read-only same-origin JSON request", async () => {
    const fetchFromSession = vi.fn(async () => Response.json({ total: 2 }));
    expect(
      await readBackgroundBrightspaceJson(
        origin,
        "/d2l/api/le/1.0/sample/?page=1",
        fetchFromSession,
      ),
    ).toEqual({ status: 200, data: { total: 2 }, isJson: true, redirectedToSso: false });
    expect(fetchFromSession).toHaveBeenCalledExactlyOnceWith(
      origin + "/d2l/api/le/1.0/sample/?page=1",
      expect.objectContaining({ method: "GET", redirect: "manual", credentials: "include" }),
    );
  });

  it("does not fetch a page outside the permitted API and does not follow a redirect", async () => {
    const fetchFromSession = vi.fn(async () =>
      Response.redirect("https://login.example.test/sign-in", 302),
    );
    expect(
      await readBackgroundBrightspaceJson(origin, "/d2l/home", fetchFromSession),
    ).toMatchObject({ status: 403 });
    expect(fetchFromSession).not.toHaveBeenCalled();
    expect(
      await readBackgroundBrightspaceJson(origin, "/d2l/api/versions/", fetchFromSession),
    ).toMatchObject({ status: 401, redirectedToSso: true });
    expect(fetchFromSession).toHaveBeenCalledTimes(1);
  });

  it("never treats a sign-in HTML page, oversized data, or an aborted request as JSON", async () => {
    const html = vi.fn(
      async () => new Response("<p>Sign in</p>", { headers: { "content-type": "text/html" } }),
    );
    expect(await readBackgroundBrightspaceJson(origin, "/d2l/api/versions/", html)).toMatchObject({
      status: 200,
      isJson: false,
    });
    const oversized = vi.fn(
      async () =>
        new Response("{}", {
          headers: { "content-type": "application/json", "content-length": "5000000" },
        }),
    );
    expect(
      await readBackgroundBrightspaceJson(origin, "/d2l/api/versions/", oversized),
    ).toMatchObject({
      status: 413,
      isJson: false,
    });
    const controller = new AbortController();
    controller.abort();
    await readBackgroundBrightspaceJson(origin, "/d2l/api/versions/", oversized, controller.signal);
    expect(oversized).toHaveBeenCalledTimes(1);
  });
});
