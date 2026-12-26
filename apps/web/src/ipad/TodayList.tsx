import type { Change, Course, SemesterView } from "@hayzen/contracts";
import type { DayEntry } from "@hayzen/core";
import { changeValueLabel, COURSE_COLOR, cx, FIELD_LABEL } from "~/lib/format";
import { examLabel } from "~/lib/schedule";
import { clockOf, useClock } from "./classMode";
import { Mascot } from "~/components/Mascot";

/** The rest of today, then pending Inbox changes (read-only on companion devices), for the top of the library. */
export function TodayList({
  semester,
  today,
  nowMin,
  changes,
}: {
  readonly semester: SemesterView;
  readonly today: ReadonlyArray<DayEntry>;
  readonly nowMin: number;
  readonly changes: ReadonlyArray<Change>;
}) {
  const rest = today.filter((e) =>
    e.kind === "class" || e.kind === "exam"
      ? e.status !== "done"
      : e.kind === "due" && (e.atMin === null || e.atMin >= nowMin),
  );
  return (
    <section className="px-2 text-sm">
      <p className="pt-1 text-[0.68rem] font-medium tracking-wide text-muted-foreground/80 uppercase">
        Today
      </p>
      {rest.length + changes.length === 0 && (
        <p className="flex items-center gap-3 py-2 text-muted-foreground">
          <Mascot pose="zen" className="size-14 flex-none" /> Nothing else today.
        </p>
      )}
      <ul className="divide-y divide-border/70">
        {rest.map((e) => (
          <li
            key={
              e.kind === "class"
                ? e.meeting.id
                : e.kind === "exam"
                  ? e.exam.id
                  : e.kind === "due"
                    ? e.assessment.id
                    : e.startMin
            }
            className="flex items-baseline gap-3 py-2"
          >
            <span
              className={cx(
                "w-14 flex-none text-xs tabular-nums",
                e.kind === "due" ? "text-destructive-foreground" : "text-muted-foreground",
              )}
            >
              {e.kind === "due"
                ? e.atMin === null
                  ? "Today"
                  : clockOf(e.atMin)
                : e.kind === "free"
                  ? ""
                  : e.status === "in_progress"
                    ? "Now"
                    : e.startMin === null
                      ? "TBA"
                      : clockOf(e.startMin)}
            </span>
            <span className="min-w-0 flex-1">
              {e.kind === "class" && (
                <>
                  {e.course ? <Code course={e.course} /> : e.meeting.courseCode} {e.meeting.kind}
                  {e.meeting.location ? ` · ${e.meeting.location}` : ""}
                </>
              )}
              {e.kind === "exam" && (
                <>
                  {e.course ? <Code course={e.course} /> : e.exam.courseCode} {examLabel(e.exam)}
                  {e.exam.deferral?.status === "submitted" ? " · tentative" : ""}
                  {e.exam.location ? ` · ${e.exam.location}` : ""}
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
          <ChangeRow
            key={c.id}
            change={c}
            course={semester.courses.find((x) => x.id === c.courseId)}
          />
        ))}
      </ul>
      {changes.length > 0 && (
        <p className="pt-2 text-xs text-muted-foreground">
          {changes.length > 3
            ? `${changes.length - 3} more waiting — review in Inbox on your computer.`
            : "Review in Inbox on your computer."}
        </p>
      )}
    </section>
  );
}

function Code({ course }: { readonly course: Course | undefined }) {
  if (!course) return null;
  return (
    <span className={cx("font-mono text-xs font-bold", COURSE_COLOR[course.color].text)}>
      {course.code}
    </span>
  );
}

/** One pending Inbox change shown read-only on companion devices (approvals stay desktop-only). */
export function ChangeRow({
  change,
  course,
  label = true,
}: {
  readonly change: Change;
  readonly course: Course | undefined;
  readonly label?: boolean;
}) {
  const now = useClock();
  const isNew = change.field === "new_assessment" || change.field === "new_task";
  return (
    <li className="flex gap-3 py-2">
      {label && <span className="w-14 flex-none text-xs text-muted-foreground">Inbox</span>}
      <div className="min-w-0 flex-1">
        <p>
          <Code course={course} /> {change.entityTitle}
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
          {isNew ? (
            change.newDisplay
          ) : (
            <>
              {FIELD_LABEL[change.field]}:{" "}
              <span className="line-through">{changeValueLabel(change, "old", now) || "none"}</span>{" "}
              →{" "}
              <span className="font-medium text-foreground">
                {changeValueLabel(change, "new", now)}
              </span>
            </>
          )}
        </p>
      </div>
    </li>
  );
}
