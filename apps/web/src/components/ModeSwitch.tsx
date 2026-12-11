import { Link, useRouterState } from "@tanstack/react-router";
import { MODES, modeOf } from "~/lib/modes";
import { cx } from "~/lib/format";

/** Plan · Study · Ask. The one control that says where you are in Hayzen. */
export function ModeSwitch() {
  const mode = useRouterState({ select: (s) => modeOf(s.location.pathname) });
  return (
    <nav aria-label="Mode" className="flex flex-none items-center rounded-lg bg-muted p-0.5">
      {MODES.map((m) => {
        const active = m.id === mode;
        return (
          <Link
            key={m.id}
            to={m.to}
            search={{}}
            aria-current={active ? "page" : undefined}
            className={cx(
              "rounded-md px-3.5 py-1 text-[0.8125rem] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active ? "bg-background text-foreground shadow-xs/5 dark:bg-input/40" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {m.label}
          </Link>
        );
      })}
    </nav>
  );
}
