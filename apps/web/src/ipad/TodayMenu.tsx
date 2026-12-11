import type { Change, Course, SemesterView } from "@hayzen/contracts";
import type { DayEntry } from "@hayzen/core";
import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { COURSE_COLOR, cx } from "~/lib/format";
import { errorMessage, type LiveRpcClient } from "~/rpc/client";
import { clockOf } from "./classMode";

/** "Today ▾": the rest of the day and the changes waiting for an OK, without leaving the page. */
export function TodayMenu({
  transport,
  semester,
  today,
  nowMin,
  changes,
}: {
  readonly transport: LiveRpcClient;
  readonly semester: SemesterView;
  readonly today: ReadonlyArray<DayEntry>;
  readonly nowMin: number;
  readonly changes: ReadonlyArray<Change>;
}) {
  const [open, setOpen] = useState(false);
  const rest = today.filter((e) => (e.kind === "class" ? e.status !== "done" : e.kind === "due" && (e.atMin === null || e.atMin >= nowMin)));
  const count = rest.length + changes.length;
  return (
    <div className="relative flex-none">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className={cx("flex h-[30px] cursor-pointer items-center gap-1 rounded-[9px] border-[1.5px] border-border px-2.5 text-[0.8rem] font-medium hover:bg-accent", open && "bg-accent")}
      >
        Today
        {changes.length > 0 && <span className="grid size-4.5 place-items-center rounded-full bg-primary text-[0.65rem] text-primary-foreground tabular-nums">{changes.length}</span>}
        <ChevronDown className="size-3.5 text-muted-foreground" />
      </button>
      {open && (
        <>
          <button type="button" aria-label="Close Today" className="fixed inset-0 z-40 cursor-default" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-9 z-50 w-[min(24rem,90vw)] rounded-xl border border-border bg-popover p-3 text-sm shadow-xl">
            <p className="mb-1 text-[0.6875rem] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Today</p>
            {count === 0 && <p className="py-2 text-muted-foreground">Nothing else today.</p>}
            <ul className="divide-y divide-border/70">
              {rest.map((e) => (
                <li key={e.kind === "class" ? e.meeting.id : e.kind === "due" ? e.assessment.id : e.startMin} className="flex items-baseline gap-3 py-2">
                  <span className={cx("w-16 flex-none text-xs tabular-nums", e.kind === "due" ? "text-destructive-foreground" : "text-muted-foreground")}>
                    {e.kind === "due" ? (e.atMin === null ? "Today" : clockOf(e.atMin)) : e.kind === "class" && e.status === "in_progress" ? "Now" : e.kind === "class" ? clockOf(e.startMin) : ""}
                  </span>
                  <span className="min-w-0 flex-1">
                    {e.kind === "class" && (
                      <>
                        <Code course={e.course} /> {e.meeting.kind}
                        {e.meeting.location ? ` · ${e.meeting.location}` : ""}
                      </>
                    )}
                    {e.kind === "due" && (
                      <>
                        <Code course={e.course} /> {e.assessment.title} due
                      </>
                    )}
                  </span>
                </li>
              ))}
              {changes.slice(0, 3).map((c) => (
                <ChangeRow key={c.id} change={c} course={semester.courses.find((x) => x.id === c.courseId)} transport={transport} />
              ))}
            </ul>
            {changes.length > 3 && <p className="pt-2 text-xs text-muted-foreground">{changes.length - 3} more on your computer's Inbox.</p>}
          </div>
        </>
      )}
    </div>
  );
}

function Code({ course }: { readonly course: Course | undefined }) {
  if (!course) return null;
  return <span className={cx("rounded px-1 py-px font-mono text-xs font-semibold", COURSE_COLOR[course.color].chip)}>{course.code}</span>;
}

/** One change waiting for an OK, with Update and Keep current. */
export function ChangeRow({
  change,
  course,
  transport,
  label = true,
}: {
  readonly change: Change;
  readonly course: Course | undefined;
  readonly transport: LiveRpcClient;
  readonly label?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const act = async (method: "change.approve" | "change.dismiss") => {
    setBusy(true);
    setError(null);
    try {
      await transport.call(method, { id: change.id });
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };
  const isNew = change.field === "new_assessment" || change.field === "new_task";
  return (
    <li className="flex gap-3 py-2">
      {label && <span className="w-16 flex-none text-xs text-muted-foreground">Needs OK</span>}
      <div className="min-w-0 flex-1">
        <p>
          <Code course={course} /> {change.entityTitle}
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
          {isNew ? (
            change.newDisplay
          ) : (
            <>
              <span className="line-through">{change.oldDisplay || "none"}</span> → <span className="font-medium text-foreground">{change.newDisplay}</span>
            </>
          )}
        </p>
        <div className="mt-2 flex gap-1.5">
          <button type="button" disabled={busy} onClick={() => void act("change.approve")} className="h-8 cursor-pointer rounded-lg bg-(--button) px-3 text-xs font-semibold text-(--button-foreground) ring-1 ring-(--button-edge) disabled:opacity-60">
            {isNew ? "Add" : "Update"}
          </button>
          <button type="button" disabled={busy} onClick={() => void act("change.dismiss")} className="h-8 cursor-pointer rounded-lg px-3 text-xs font-medium text-muted-foreground hover:bg-accent disabled:opacity-60">
            {isNew ? "Skip" : "Keep current"}
          </button>
        </div>
        {error && <p className="mt-1 text-xs text-destructive-foreground">{error}</p>}
      </div>
    </li>
  );
}
