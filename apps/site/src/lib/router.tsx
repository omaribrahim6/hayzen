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
      "Download the latest version of Hayzen for Windows, macOS (Apple Silicon & Intel), and Linux, or pair your iPad and phone.",
  },
  "/changelog": {
    title: "Changelog · Hayzen release notes",
    description: "Every Hayzen release, newest first, pulled directly from GitHub Releases.",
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

function readLocation(): RoutePath {
  const path = normalizeRoute(window.location.pathname);
  // Backward compatibility for the app and docs linking to hayzen.ca/#themes.
  if (path === "/" && window.location.hash === "#themes") return "/themes";
  return path;
}

const listeners = new Set<() => void>();

function notify() {
  for (const fn of listeners) fn();
}

export function navigate(to: string) {
  const url = new URL(to, window.location.origin);
  const full = `${normalizeRoute(url.pathname)}${url.search}`;

  if (window.location.pathname + window.location.search + window.location.hash !== full) {
    window.history.pushState(null, "", full);
  }
  notify();
  window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
}

export function useRoute(): RoutePath {
  const [path, setPath] = useState(readLocation);

  useEffect(() => {
    const sync = () => setPath(readLocation());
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
    const meta = ROUTE_META[path];
    document.title = meta.title;
    const desc = document.querySelector('meta[name="description"]');
    if (desc) desc.setAttribute("content", meta.description);
  }, [path]);

  return path;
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
