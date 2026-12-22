import { useEffect, useState, type AnchorHTMLAttributes, type MouseEvent } from "react";
import { MCP_TOOL_COUNT } from "./site";

export type RoutePath =
  | "/"
  | "/downloads"
  | "/changelog"
  | "/mcp"
  | "/universities"
  | "/themes"
  | "/press"
  | "/feedback";

const ROUTE_ALIASES: Record<string, RoutePath> = {
  "/": "/",
  "/downloads": "/downloads",
  "/changelog": "/changelog",
  "/release-notes": "/changelog",
  "/mcp": "/mcp",
  "/ai": "/mcp",
  "/universities": "/universities",
  "/themes": "/themes",
  "/press": "/press",
  "/feedback": "/feedback",
  "/contact": "/feedback",
};

const ROUTE_META: Record<RoutePath, { title: string; description: string }> = {
  "/": {
    title: "Hayzen · Your university life, understood.",
    description:
      "Hayzen is a free, open-source, local-first AI workspace for university students. One sign-in syncs courses, grades, timetable, exams, and degree audit onto your laptop.",
  },
  "/downloads": {
    title: "Download Hayzen · Windows, macOS, Linux, iPad & Phone",
    description:
      "Download the latest stable or nightly build of Hayzen for Windows, macOS (Apple Silicon & Intel), and Linux, or pair your iPad and phone.",
  },
  "/changelog": {
    title: "Changelog · Hayzen release notes",
    description:
      "Every stable release and nightly update to Hayzen, newest first, pulled directly from GitHub Releases.",
  },
  "/mcp": {
    title: "MCP & AI · Hayzen",
    description: `Connect Claude Code, Codex, Antigravity, Ollama, or any MCP client to your local Hayzen semester with ${MCP_TOOL_COUNT} read-only tools.`,
  },
  "/universities": {
    title: "Universities · Hayzen",
    description:
      "Supported universities, single-SSO adapters for Brightspace, Banner, and uAchieve, and how to add your school with a short manifest.",
  },
  "/themes": {
    title: "Themes · Hayzen",
    description:
      "Browse and download community .hayzen-theme.json packs and built-in palettes for Hayzen.",
  },
  "/press": {
    title: "Press Kit & Facts · Hayzen",
    description:
      "Official descriptions, project facts, logos, monochrome palette, and screenshots for Hayzen.",
  },
  "/feedback": {
    title: "Feedback & Bug Reports · Hayzen",
    description:
      "Report a bug, suggest a feature, or message the Hayzen maintainer directly without needing a GitHub account.",
  },
};

export function normalizeRoute(pathname: string): RoutePath {
  const cleaned = pathname.replace(/\/+$/, "") || "/";
  return ROUTE_ALIASES[cleaned.toLowerCase()] ?? "/";
}

function readLocation(): { path: RoutePath; hash: string } {
  if (typeof window === "undefined") return { path: "/", hash: "" };
  const path = normalizeRoute(window.location.pathname);
  const hash = window.location.hash;
  // Backward compatibility for docs linking to hayzen.ca/#themes.
  if (path === "/" && hash === "#themes") {
    return { path: "/themes", hash: "" };
  }
  return { path, hash };
}

const listeners = new Set<() => void>();

function notify() {
  for (const fn of listeners) fn();
}

export function navigate(to: string) {
  if (typeof window === "undefined") return;
  const url = new URL(to, window.location.origin);
  const nextPath = normalizeRoute(url.pathname);
  const nextSearch = url.search;
  const nextHash = url.hash;
  const full = `${nextPath}${nextSearch}${nextHash}`;

  if (window.location.pathname + window.location.search + window.location.hash !== full) {
    window.history.pushState(null, "", full);
  }
  notify();

  if (nextHash) {
    const id = nextHash.slice(1);
    requestAnimationFrame(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
    });
  } else {
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  }
}

export function useRoute(): RoutePath {
  const [loc, setLoc] = useState(readLocation);

  useEffect(() => {
    const sync = () => setLoc(readLocation());
    listeners.add(sync);
    window.addEventListener("popstate", sync);
    window.addEventListener("hashchange", sync);
    return () => {
      listeners.delete(sync);
      window.removeEventListener("popstate", sync);
      window.removeEventListener("hashchange", sync);
    };
  }, []);

  useEffect(() => {
    const meta = ROUTE_META[loc.path];
    document.title = meta.title;
    const desc = document.querySelector('meta[name="description"]');
    if (desc) desc.setAttribute("content", meta.description);
  }, [loc.path]);

  return loc.path;
}

export interface LinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> {
  to: string;
}

export function Link({ to, onClick, ...rest }: LinkProps) {
  const isExternal = /^https?:\/\//i.test(to);
  const handleClick = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (
      e.defaultPrevented ||
      isExternal ||
      e.metaKey ||
      e.ctrlKey ||
      e.shiftKey ||
      e.altKey ||
      e.button !== 0
    ) {
      return;
    }
    e.preventDefault();
    navigate(to);
  };

  return (
    <a
      href={to}
      onClick={handleClick}
      {...(isExternal ? { target: "_blank", rel: "noreferrer" } : {})}
      {...rest}
    />
  );
}
