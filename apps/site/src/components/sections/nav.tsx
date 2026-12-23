import { useEffect, useState } from "react";
import { Github, Menu, Star, X } from "lucide-react";
import { useRepoStars } from "@/lib/release";
import { Link, useRoute, type RoutePath } from "@/lib/router";
import { REPO_URL } from "@/lib/site";
import { cn } from "@/lib/utils";
import { Logo } from "../mark";

const LINKS: readonly { to: RoutePath; label: string }[] = [
  { to: "/mcp", label: "MCP & AI" },
  { to: "/universities", label: "Universities" },
  { to: "/themes", label: "Themes" },
  { to: "/changelog", label: "Changelog" },
  { to: "/downloads", label: "Downloads" },
];

export function Nav() {
  const route = useRoute();
  const stars = useRepoStars();
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 10);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    setOpen(false);
  }, [route]);

  return (
    <header
      className={cn(
        "sticky top-0 z-50 border-b transition-colors duration-200",
        scrolled || open
          ? "border-border bg-black/90 backdrop-blur-xl"
          : "border-transparent bg-black/40 backdrop-blur-md",
      )}
    >
      <nav aria-label="Main" className="wrap flex h-16 items-center justify-between gap-4">
        <Link to="/" aria-label="Hayzen home" className="shrink-0">
          <Logo />
        </Link>

        <ul className="hidden items-center gap-1 lg:flex">
          {LINKS.map((l) => {
            const active = route === l.to;
            return (
              <li key={l.to}>
                <Link
                  to={l.to}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "inline-flex items-center rounded-lg px-3.5 py-2 text-[14.5px] font-medium transition-colors",
                    active
                      ? "bg-surface-2 text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {l.label}
                </Link>
              </li>
            );
          })}
        </ul>

        <div className="flex items-center gap-2">
          <a
            href={REPO_URL}
            target="_blank"
            rel="noreferrer"
            className="hidden h-9 items-center gap-2 rounded-lg border-[1.5px] border-border bg-surface px-3 text-[13.5px] font-medium text-foreground/85 transition-colors hover:border-border-strong hover:text-foreground sm:inline-flex"
          >
            <Github className="size-4" aria-hidden />
            <span>GitHub</span>
            {stars !== null && (
              <span className="inline-flex items-center gap-1 border-l border-border pl-2 font-mono text-[11.5px] text-muted-foreground tabular">
                <Star className="size-3" aria-hidden />
                {stars}
              </span>
            )}
          </a>
          <Link
            to="/downloads"
            className="inline-flex h-9 items-center rounded-lg bg-foreground px-4 text-[14px] font-semibold text-background transition-colors hover:bg-white"
          >
            Download
          </Link>
          <button
            type="button"
            className="inline-flex size-9 items-center justify-center rounded-lg border border-border text-muted-foreground hover:text-foreground lg:hidden"
            aria-expanded={open}
            aria-label={open ? "Close menu" : "Open menu"}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
        </div>
      </nav>

      {open && (
        <div className="border-t border-border bg-black px-4 pb-4 pt-2 lg:hidden">
          <div className="space-y-1">
            {LINKS.map((l) => (
              <Link
                key={l.to}
                to={l.to}
                onClick={() => setOpen(false)}
                className={cn(
                  "block rounded-xl px-4 py-3 text-[15px] font-medium",
                  route === l.to
                    ? "bg-surface-2 text-foreground"
                    : "text-foreground/80 hover:bg-surface",
                )}
              >
                {l.label}
              </Link>
            ))}
            <a
              href={REPO_URL}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-2 rounded-xl px-4 py-3 text-[15px] text-foreground/80 hover:bg-surface"
            >
              <Github className="size-4" aria-hidden />
              GitHub {stars !== null ? `(${stars})` : ""}
            </a>
          </div>
        </div>
      )}
    </header>
  );
}
