import { afterEach, describe, expect, it, vi } from "vitest";
import { classifyAsset, detectPlatform, loadReleases, parseReleaseBody } from "./release";
import { normalizeRoute } from "./router";

describe("classifyAsset", () => {
  it("classifies Windows, macOS (arm64/x64), and Linux (.deb/.AppImage) assets", () => {
    expect(classifyAsset("Hayzen-2.0.0-alpha.11-win-x64.exe")).toMatchObject({
      platform: "windows",
      variant: "win-x64",
    });
    expect(classifyAsset("Hayzen-2.0.0-alpha.11-mac-arm64.dmg")).toMatchObject({
      platform: "mac",
      variant: "mac-arm64",
    });
    expect(classifyAsset("Hayzen-2.0.0-alpha.11-mac-x64.dmg")).toMatchObject({
      platform: "mac",
      variant: "mac-x64",
    });
    expect(classifyAsset("Hayzen-2.0.0-alpha.11-linux-amd64.deb")).toMatchObject({
      platform: "linux",
      variant: "linux-deb",
    });
    expect(classifyAsset("Hayzen-x86_64.AppImage")).toMatchObject({
      platform: "linux",
      variant: "linux-appimage",
    });
  });

  it("ignores updater metadata and macOS zip payloads", () => {
    expect(classifyAsset("latest-mac.yml")).toBeNull();
    expect(classifyAsset("Hayzen-2.0.0-alpha.11-mac-arm64.dmg.blockmap")).toBeNull();
    expect(classifyAsset("Hayzen-2.0.0-alpha.11-mac-arm64.zip")).toBeNull();
  });
});

describe("parseReleaseBody", () => {
  it("categorizes conventional commits and extracts safe PR links", () => {
    const body = [
      "## What's Changed",
      "* feat(companion): offline-first iPad cache by @omaribrahim6 in https://github.com/omaribrahim6/hayzen/pull/42",
      "* perf: cut idle sync RAM to 0 MB by @omaribrahim6 in https://github.com/omaribrahim6/hayzen/pull/43",
      "* fix(ui): contrast fixes across workspace by @omaribrahim6",
      "* chore(release): bump version to 2.0.0-alpha.11",
      "**Full Changelog**: https://github.com/omaribrahim6/hayzen/compare/v1...v2",
    ].join("\n");

    const parsed = parseReleaseBody(body);
    expect(parsed).toEqual([
      {
        category: "new",
        scope: "companion",
        text: "Offline-first iPad cache",
        prNumber: "42",
        prUrl: "https://github.com/omaribrahim6/hayzen/pull/42",
      },
      {
        category: "faster",
        scope: null,
        text: "Cut idle sync RAM to 0 MB",
        prNumber: "43",
        prUrl: "https://github.com/omaribrahim6/hayzen/pull/43",
      },
      {
        category: "fixed",
        scope: "ui",
        text: "Contrast fixes across workspace",
        prNumber: null,
        prUrl: null,
      },
      {
        category: "other",
        scope: "release",
        text: "Bump version to 2.0.0-alpha.11",
        prNumber: null,
        prUrl: null,
      },
    ]);
  });
});

describe("loadReleases", () => {
  afterEach(() => vi.unstubAllGlobals());

  const release = (id: number, tag: string, prerelease: boolean) => ({
    id,
    tag_name: tag,
    name: tag,
    draft: false,
    prerelease,
    html_url: `https://github.com/omaribrahim6/hayzen/releases/tag/${tag}`,
    published_at: "2026-12-20T00:00:00Z",
    body: "",
    assets: [],
  });
  const nightlies = Array.from({ length: 30 }, (_, i) =>
    release(i + 1, `v2.0.1-nightly.20270101.${i}`, true),
  );
  const stubGithub = (latest: () => Response) =>
    vi.stubGlobal("fetch", async (url: string) =>
      url.endsWith("/releases/latest") ? latest() : Response.json(nightlies),
    );

  it("still finds the stable release when a page of nightlies pushed it off the list", async () => {
    stubGithub(() => Response.json(release(99, "v2.0.0", false)));
    const state = await loadReleases();
    expect(state.latestStable?.tag).toBe("v2.0.0");
    expect(state.latestNightly?.prerelease).toBe(true);
    expect(state.releases).toHaveLength(31);
  });

  it("never offers a nightly as the stable download", async () => {
    stubGithub(() => new Response("{}", { status: 404 }));
    expect((await loadReleases()).latestStable?.prerelease ?? false).toBe(false);
  });
});

describe("detectPlatform", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64)", 0, "windows"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 0, "mac"],
    ["Mozilla/5.0 (X11; Linux x86_64)", 0, "linux"],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)", 5, null],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) iPadOS", 5, null],
    ["Mozilla/5.0 (Linux; Android 16; Pixel 10)", 5, null],
    ["Mozilla/5.0 (X11; CrOS x86_64 16503.0.0) AppleWebKit/537.36", 0, null],
  ])("%s with %i touch points is %s", (userAgent, maxTouchPoints, expected) => {
    vi.stubGlobal("navigator", { userAgent, maxTouchPoints });
    expect(detectPlatform()).toBe(expected);
  });
});

describe("normalizeRoute", () => {
  it("maps canonical routes, trailing slashes, aliases, and unknown paths safely", () => {
    expect(normalizeRoute("/")).toBe("/");
    expect(normalizeRoute("/downloads/")).toBe("/downloads");
    expect(normalizeRoute("/release-notes/")).toBe("/changelog");
    expect(normalizeRoute("/ai")).toBe("/mcp");
    expect(normalizeRoute("/themes")).toBe("/themes");
    expect(normalizeRoute("/press/")).toBe("/press");
    expect(normalizeRoute("/feedback")).toBe("/feedback");
    expect(normalizeRoute("/contact/")).toBe("/feedback");
    expect(normalizeRoute("/does-not-exist")).toBe("/");
  });
});
