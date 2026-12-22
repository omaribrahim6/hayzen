import { useEffect, useState } from "react";
import { REPO, RELEASES_URL } from "./site";

export type Platform = "windows" | "mac" | "linux";
export type AssetVariant = "win-x64" | "mac-arm64" | "mac-x64" | "linux-appimage" | "linux-deb";

export interface ReleaseAsset {
  readonly platform: Platform;
  readonly variant: AssetVariant;
  readonly label: string;
  readonly shortLabel: string;
  readonly filename: string;
  readonly url: string;
  readonly sizeMb: number;
}

export type ChangeCategory = "new" | "faster" | "fixed" | "other";

export interface ChangeItem {
  readonly category: ChangeCategory;
  readonly scope: string | null;
  readonly text: string;
  readonly prNumber: string | null;
  readonly prUrl: string | null;
}

export interface ReleaseEntry {
  readonly id: number;
  readonly tag: string;
  readonly name: string;
  readonly prerelease: boolean;
  readonly url: string;
  readonly publishedAt: string;
  readonly body: string;
  readonly changes: readonly ChangeItem[];
  readonly assets: readonly ReleaseAsset[];
}

export interface ReleasesState {
  readonly status: "loading" | "ready" | "fallback";
  readonly releases: readonly ReleaseEntry[];
  readonly latestStable: ReleaseEntry | null;
  readonly latestNightly: ReleaseEntry | null;
}

interface GithubAsset {
  name: string;
  browser_download_url: string;
  size: number;
}

interface GithubRelease {
  id: number;
  tag_name: string;
  name: string | null;
  draft: boolean;
  prerelease: boolean;
  html_url: string;
  published_at: string;
  body: string | null;
  assets: GithubAsset[];
}

const ALLOWED_RELEASE_HOSTS = new Set([
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
]);

function isSafeReleaseUrl(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" && ALLOWED_RELEASE_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Maps an electron-builder artifact name to a platform, variant, and human label. */
export function classifyAsset(
  name: string,
): { platform: Platform; variant: AssetVariant; label: string; shortLabel: string } | null {
  const n = name.toLowerCase();
  if (n.endsWith(".blockmap") || n.endsWith(".yml") || n.endsWith(".sig")) return null;
  if (n.endsWith(".exe") || n.endsWith(".msi")) {
    return {
      platform: "windows",
      variant: "win-x64",
      label: "Windows installer (.exe)",
      shortLabel: "x64",
    };
  }
  if (n.endsWith(".dmg")) {
    if (n.includes("arm64")) {
      return {
        platform: "mac",
        variant: "mac-arm64",
        label: "macOS · Apple Silicon (.dmg)",
        shortLabel: "Apple Silicon",
      };
    }
    if (n.includes("x64")) {
      return {
        platform: "mac",
        variant: "mac-x64",
        label: "macOS · Intel (.dmg)",
        shortLabel: "Intel",
      };
    }
    return {
      platform: "mac",
      variant: "mac-arm64",
      label: "macOS · Universal (.dmg)",
      shortLabel: "Universal",
    };
  }
  if (n.endsWith(".appimage")) {
    return {
      platform: "linux",
      variant: "linux-appimage",
      label: "Linux · AppImage",
      shortLabel: "AppImage",
    };
  }
  if (n.endsWith(".deb")) {
    return {
      platform: "linux",
      variant: "linux-deb",
      label: "Linux · .deb package",
      shortLabel: ".deb",
    };
  }
  return null;
}

/** Parses GitHub's generated release notes into structured categories (New, Faster, Fixed, Other). */
export function parseReleaseBody(body: string): ChangeItem[] {
  const items: ChangeItem[] = [];
  const lines = body.split(/\r?\n/);
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed.startsWith("* ") && !trimmed.startsWith("- ")) continue;
    let line = trimmed.slice(2).trim();
    if (!line || line.startsWith("**Full Changelog**")) continue;

    // Extract optional trailing "by @user in https://github.com/.../pull/123"
    let prNumber: string | null = null;
    let prUrl: string | null = null;
    const prMatch = line.match(
      /\s+by\s+@[\w-]+\s+in\s+(https:\/\/github\.com\/[^\s]+\/pull\/(\d+))$/i,
    );
    if (prMatch) {
      const candidateUrl = prMatch[1];
      if (candidateUrl && isSafeReleaseUrl(candidateUrl)) {
        prUrl = candidateUrl;
        prNumber = prMatch[2] ?? null;
      }
      line = line.slice(0, prMatch.index).trim();
    } else {
      line = line.replace(/\s+by\s+@[\w-]+$/i, "").trim();
    }

    // Parse conventional commit prefix: feat(scope): description
    let category: ChangeCategory = "other";
    let scope: string | null = null;
    const conv = line.match(/^([a-z]+)(?:\(([^)]+)\))?!?:\s+(.+)$/i);
    if (conv) {
      const type = (conv[1] ?? "").toLowerCase();
      scope = conv[2]?.trim() || null;
      line = conv[3]?.trim() ?? line;
      if (type === "feat") category = "new";
      else if (type === "perf") category = "faster";
      else if (type === "fix") category = "fixed";
      else category = "other";
    }

    // Capitalize first character cleanly for reading.
    if (line.length > 1) {
      line = line.charAt(0).toUpperCase() + line.slice(1);
    }

    items.push({ category, scope, text: line, prNumber, prUrl });
  }
  return items;
}

const FALLBACK_RELEASES: readonly ReleaseEntry[] = [
  {
    id: 0,
    tag: "v2.0.0-alpha.11",
    name: "Hayzen v2.0.0-alpha.11",
    prerelease: false,
    url: `${RELEASES_URL}/latest`,
    publishedAt: "2026-12-20T06:53:37Z",
    body: "",
    changes: [
      {
        category: "new",
        scope: "companion",
        text: "Offline-first mobile and iPad study cache, FSRS queue, multi-file pins, and 1-click Tailscale HTTPS pairing",
        prNumber: null,
        prUrl: null,
      },
      {
        category: "fixed",
        scope: "ui",
        text: "Resolved UX, layout, focus, and WCAG contrast issues across the workspace",
        prNumber: null,
        prUrl: null,
      },
      {
        category: "faster",
        scope: "perf",
        text: "Full-stack speed, memory, sync, and AI token cost improvements",
        prNumber: null,
        prUrl: null,
      },
    ],
    assets: [],
  },
];

const FALLBACK_STATE: ReleasesState = {
  status: "fallback",
  releases: FALLBACK_RELEASES,
  latestStable: FALLBACK_RELEASES[0] ?? null,
  latestNightly: null,
};

async function getGithub(path: string): Promise<unknown> {
  const res = await fetch(`https://api.github.com/repos/${REPO}${path}`, {
    headers: { Accept: "application/vnd.github+json" },
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  return res.json();
}

function toEntry(r: GithubRelease): ReleaseEntry | null {
  if (r.draft || !isSafeReleaseUrl(r.html_url)) return null;
  const assets: ReleaseAsset[] = [];
  for (const a of r.assets ?? []) {
    const kind = classifyAsset(a.name);
    if (kind && isSafeReleaseUrl(a.browser_download_url)) {
      assets.push({
        ...kind,
        filename: a.name,
        url: a.browser_download_url,
        sizeMb: Math.round(a.size / 1e5) / 10,
      });
    }
  }
  const body = r.body ?? "";
  return {
    id: r.id,
    tag: r.tag_name,
    name: r.name || r.tag_name,
    prerelease: r.prerelease || /nightly/i.test(r.tag_name),
    url: r.html_url,
    publishedAt: r.published_at,
    body,
    changes: parseReleaseBody(body),
    assets,
  };
}

export async function loadReleases(): Promise<ReleasesState> {
  try {
    const raw = (await getGithub("/releases?per_page=30")) as GithubRelease[];
    const entries = raw.map(toEntry).filter((e) => e !== null);
    // Nightlies ship daily, so a quiet month can push the stable release off this page.
    if (!entries.some((e) => !e.prerelease)) {
      const stable = toEntry((await getGithub("/releases/latest")) as GithubRelease);
      if (stable) entries.push(stable);
    }
    const newest = (prerelease: boolean) => {
      const channel = entries.filter((e) => e.prerelease === prerelease);
      return channel.find((e) => e.assets.length > 0) ?? channel[0] ?? null;
    };
    return {
      status: "ready",
      releases: entries,
      latestStable: newest(false),
      latestNightly: newest(true),
    };
  } catch {
    return FALLBACK_STATE;
  }
}

let releasesPromise: Promise<ReleasesState> | null = null;

function fetchReleases(): Promise<ReleasesState> {
  releasesPromise ??= loadReleases();
  return releasesPromise;
}

export function useReleases(): ReleasesState {
  const [state, setState] = useState<ReleasesState>({
    status: "loading",
    releases: [],
    latestStable: null,
    latestNightly: null,
  });

  useEffect(() => {
    let alive = true;
    void fetchReleases().then((next) => {
      if (alive) setState(next);
    });
    return () => {
      alive = false;
    };
  }, []);

  return state;
}

let starsPromise: Promise<number | null> | null = null;

function fetchStars(): Promise<number | null> {
  starsPromise ??= fetch(`https://api.github.com/repos/${REPO}`, {
    headers: { Accept: "application/vnd.github+json" },
  })
    .then(async (res): Promise<number | null> => {
      if (!res.ok) return null;
      const json = (await res.json()) as { stargazers_count?: unknown };
      return typeof json.stargazers_count === "number" ? json.stargazers_count : null;
    })
    .catch(() => null);
  return starsPromise;
}

export function useRepoStars(): number | null {
  const [stars, setStars] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    void fetchStars().then((count) => {
      if (alive) setStars(count);
    });
    return () => {
      alive = false;
    };
  }, []);
  return stars;
}

/** The visitor's desktop OS, or null on a phone, tablet or Chromebook, which cannot run the installers. */
export function detectPlatform(): Platform | null {
  if (typeof navigator === "undefined") return "windows";
  const ua = navigator.userAgent;
  // iPadOS Safari calls itself a Mac; no Mac has a touch screen.
  if (/android|iphone|ipad|ipod|\bcros\b/i.test(ua)) return null;
  if (/mac/i.test(ua)) return navigator.maxTouchPoints > 1 ? null : "mac";
  if (/linux/i.test(ua)) return "linux";
  return "windows";
}

export const PLATFORM_NAME: Record<Platform, string> = {
  windows: "Windows",
  mac: "macOS",
  linux: "Linux",
};

export function formatReleaseDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}
