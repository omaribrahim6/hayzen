import { CompanionFlashcards, useDeck } from "./CompanionFlashcards";
import { useCompanion, OfflineBanner } from "./useCompanion";
import type { SemesterView } from "@hayzen/contracts";
import {
  addCalendarDays,
  classifyUrgency,
  isPastWork,
  dueSortKeyMs,
  evaluateCourseGrades,
  getLocalParts,
  type DayEntry,
  buildDayTimeline,
  termBreak,
} from "@hayzen/core";
import {
  BookOpen,
  Layers,
  CalendarDays,
  LogOut,
  RefreshCw,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { HayzenMark } from "~/components/HayzenMark";
import { COURSE_COLOR, cx, dueLabel, formatDay } from "~/lib/format";
import { examLabel, findNextClass } from "~/lib/schedule";
import { timesUnknown, todayLead } from "~/lib/todayLead";
import { type LiveRpcClient, type TransportStatus } from "~/rpc/client";
import { AskPanel } from "./AskPanel";
import { ChangeRow } from "./TodayList";
import { clockOf, useClock } from "./classMode";
import { Mascot } from "~/components/Mascot";

type Tab = "today" | "courses" | "cards" | "ask";

const TABS: ReadonlyArray<{ readonly id: Tab; readonly label: string; readonly icon: LucideIcon }> =
  [
    { id: "today", label: "Today", icon: CalendarDays },
    { id: "courses", label: "Courses", icon: BookOpen },
    { id: "cards", label: "Cards", icon: Layers },
    { id: "ask", label: "Ask", icon: Sparkles },
  ];

export const PHONE_QUERY = "(max-width: 700px), (max-height: 500px) and (pointer: coarse)";

/** True on a phone-sized screen, including phones rotated to landscape. */
export function usePhone(): boolean {
  const [phone, setPhone] = useState(() => window.matchMedia(PHONE_QUERY).matches);
  useEffect(() => {
    const query = window.matchMedia(PHONE_QUERY);
    const onChange = () => setPhone(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return phone;
}

function useStatus(transport: LiveRpcClient): TransportStatus {
  const [status, setStatus] = useState(transport.status);
  useEffect(() => transport.onStatus(setStatus), [transport]);
  return status;
}

/** The phone: what's next, how each course stands, and Ask. Writing on pages stays on the iPad. */
export function PhoneApp({
  transport,
  onForgetDevice,
}: {
  readonly transport: LiveRpcClient;
  readonly onForgetDevice: () => Promise<void>;
}) {
  const [tab, setTab] = useState<Tab>("today");
  const [askMounted, setAskMounted] = useState(false);
  const status = useStatus(transport);
  const { scope, canSync, semester, cachedAt, error, load } = useCompanion(
    transport,
    status.kind === "open",
  );
  const review = useDeck(transport, scope, canSync);

  const [confirmForget, setConfirmForget] = useState(false);
  const [forgetting, setForgetting] = useState(false);

  const selectTab = (next: Tab) => {
    if (next === "ask") setAskMounted(true);
    setTab(next);
  };

  const forget = async () => {
    setForgetting(true);
    try {
      await onForgetDevice();
    } finally {
      setForgetting(false);
      setConfirmForget(false);
    }
  };

  return (
    <div className="hz-safe-top flex h-full flex-col bg-background text-foreground">
      {status.kind !== "open" && (
        <OfflineBanner cachedAt={cachedAt} retry={() => transport.retryNow()} />
      )}
      {askMounted && (
        <div className={cx("relative min-h-0 flex-1", tab !== "ask" && "hidden")}>
          <AskPanel
            full
            transport={transport}
            selection={null}
            onSelectionUsed={() => undefined}
            onClose={() => setTab("today")}
          />
        </div>
      )}
      {tab === "cards" && <CompanionFlashcards review={review} />}
      {tab !== "cards" && tab !== "ask" && (
        <main className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-8">
          {!semester ? (
            status.kind === "open" && (
              <div className="pt-16 text-center text-sm text-muted-foreground">
                <p>{error ?? "Loading…"}</p>
                {error && (
                  <button
                    type="button"
                    onClick={() => {
                      transport.retryNow();
                      void load();
                    }}
                    className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-foreground"
                  >
                    <RefreshCw className="size-3.5" /> Try again
                  </button>
                )}
              </div>
            )
          ) : tab === "today" ? (
            <TodayTab
              semester={semester}
              confirmForget={confirmForget}
              forgetting={forgetting}
              onRequestForget={() => setConfirmForget((v) => !v)}
              onCancelForget={() => setConfirmForget(false)}
              onConfirmForget={() => void forget()}
            />
          ) : (
            <CoursesTab semester={semester} />
          )}
        </main>
      )}
      <nav
        aria-label="Tabs"
        className="hz-safe-bottom flex flex-none border-t border-border bg-background"
      >
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => selectTab(id)}
            aria-current={tab === id ? "page" : undefined}
            className={cx(
              "flex h-14 flex-1 cursor-pointer flex-col items-center justify-center gap-0.5 text-[0.7rem]",
              tab === id ? "text-foreground" : "text-muted-foreground",
            )}
          >
            <Icon className="size-5" />
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}

function TodayTab({
  semester,
  confirmForget,
  forgetting,
  onRequestForget,
  onCancelForget,
  onConfirmForget,
}: {
  readonly semester: SemesterView;
  readonly confirmForget: boolean;
  readonly forgetting: boolean;
  readonly onRequestForget: () => void;
  readonly onCancelForget: () => void;
  readonly onConfirmForget: () => void;
}) {
  const changes = semester.changes.filter((c) => c.status === "pending");
  const now = useClock();
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const local = getLocalParts(now, tz);
  const tomorrow = addCalendarDays(local.date, 1);
  const today = useMemo(
    () => buildDayTimeline(semester, local.date, now, tz),
    [semester, local.date, now, tz],
  );
  const next = useMemo(
    () => buildDayTimeline(semester, tomorrow, now, tz),
    [semester, tomorrow, now, tz],
  );
  const noTimetable = timesUnknown(semester);
  const lead = todayLead({
    noTimetable,
    coming: termBreak(semester, local.date),
    next: findNextClass(semester, now, tz),
    today,
    nowMin: local.minutesOfDay,
    clock: clockOf,
    dayName: (d) => formatDay(d, { weekday: "long" }),
  });
  return (
    <>
      <header className="pb-5 pt-6">
        <div className="mb-5 flex items-center justify-between gap-2">
          <HayzenMark className="h-5 w-6" />
          <button
            type="button"
            onClick={onRequestForget}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <LogOut className="size-3.5" /> Unpair
          </button>
        </div>
        {confirmForget && (
          <div
            role="alert"
            className="mb-4 rounded-xl border border-border bg-card/60 p-3 text-xs text-foreground"
          >
            <p>Forget this phone? You can pair it again anytime from Settings on your computer.</p>
            <div className="mt-2.5 flex gap-2">
              <button
                type="button"
                disabled={forgetting}
                onClick={onConfirmForget}
                className="h-8 cursor-pointer rounded-lg bg-(--button) px-3 font-semibold text-(--button-foreground) ring-1 ring-(--button-edge) disabled:opacity-60"
              >
                {forgetting ? "Unpairing…" : "Forget device"}
              </button>
              <button
                type="button"
                onClick={onCancelForget}
                className="h-8 cursor-pointer rounded-lg px-3 font-medium text-muted-foreground hover:bg-accent"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          {formatDay(local.date, { weekday: "long", month: "long", day: "numeric" })}
        </p>
        <h1 className="mt-1 font-display text-[1.6rem] font-bold leading-tight">
          {lead.headline}
          {lead.place && <span className="text-muted-foreground"> in {lead.place}.</span>}
        </h1>
        {lead.follow && <p className="mt-1.5 text-sm text-muted-foreground">{lead.follow}</p>}
      </header>
      {changes.length > 0 && (
        <section className="mt-2">
          <h2 className="mb-1 text-xs font-medium text-muted-foreground">
            Pending in Inbox · review on your computer
          </h2>
          <ul className="divide-y divide-border/70">
            {changes.slice(0, 3).map((c) => (
              <ChangeRow
                key={c.id}
                change={c}
                course={semester.courses.find((x) => x.id === c.courseId)}
                label={false}
              />
            ))}
          </ul>
          {changes.length > 3 && (
            <p className="pt-1 text-xs text-muted-foreground">
              {changes.length - 3} more in Inbox on your computer.
            </p>
          )}
        </section>
      )}
      <DayList title="Today" entries={today} isToday now={now} noTimetable={noTimetable} />
      <DayList
        title="Tomorrow"
        entries={next}
        isToday={false}
        now={now}
        noTimetable={noTimetable}
      />
    </>
  );
}

function DayList({
  title,
  entries,
  isToday,
  noTimetable,
  now,
}: {
  readonly title: string;
  readonly entries: ReadonlyArray<DayEntry>;
  readonly isToday: boolean;
  readonly noTimetable: boolean;
  readonly now: Date;
}) {
  const shown = entries.filter(
    (e) => !((e.kind === "class" || e.kind === "exam") && e.status === "done"),
  );
  return (
    <section className="mt-4">
      <h2 className="mb-1 text-xs font-medium text-muted-foreground">{title}</h2>
      {shown.length === 0 ? (
        <p className="flex items-center gap-3 py-2 text-sm text-muted-foreground">
          {isToday && <Mascot pose="zen" className="size-16 flex-none" />}{" "}
          {noTimetable ? "Nothing due." : "Nothing scheduled."}
        </p>
      ) : (
        <ul className="divide-y divide-border/70">
          {shown.map((e) => (
            <li
              key={
                e.kind === "class"
                  ? e.meeting.id
                  : e.kind === "exam"
                    ? e.exam.id
                    : e.kind === "due"
                      ? e.assessment.id
                      : `free-${e.startMin}`
              }
              className="flex items-baseline gap-3 py-2.5 text-sm"
            >
              <span className="w-16 flex-none tabular-nums text-muted-foreground">
                {e.kind === "due"
                  ? e.atMin === null
                    ? ""
                    : clockOf(e.atMin)
                  : e.startMin === null
                    ? "TBA"
                    : clockOf(e.startMin)}
              </span>
              <EntryBody entry={e} isToday={isToday} now={now} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function EntryBody({
  entry: e,
  isToday,
  now,
}: {
  readonly entry: DayEntry;
  readonly isToday: boolean;
  readonly now: Date;
}) {
  if (e.kind === "free")
    return <span className="text-muted-foreground">Free until {clockOf(e.endMin)}</span>;
  const color = e.course ? COURSE_COLOR[e.course.color] : null;
  const code = e.course && (
    <span className={cx("font-mono text-[0.8rem] font-semibold", color?.text)}>
      {e.course.code}
    </span>
  );
  if (e.kind === "exam") {
    return (
      <span className="min-w-0">
        {code || e.exam.courseCode} <span className="font-medium">{examLabel(e.exam)}</span>
        {e.status === "in_progress" && <span className="text-foreground"> · now</span>}
        {e.exam.deferral?.status === "submitted" && " · tentative"}
        {e.exam.location && (
          <span className="block truncate text-xs text-muted-foreground">{e.exam.location}</span>
        )}
      </span>
    );
  }
  if (e.kind === "class") {
    return (
      <span className="min-w-0">
        {code || e.meeting.courseCode} {e.meeting.kind}
        {e.status === "in_progress" && <span className="text-foreground"> · now</span>}
        {e.meeting.location && (
          <span className="block truncate text-xs text-muted-foreground">{e.meeting.location}</span>
        )}
      </span>
    );
  }
  const past = classifyUrgency(e.assessment, now).status === "past";
  return (
    <span className="min-w-0">
      <span
        className={cx(
          "font-medium",
          past
            ? "text-muted-foreground"
            : isToday
              ? "text-destructive-foreground"
              : "text-amber-600 dark:text-amber-400",
        )}
      >
        {past ? "Past" : "Due"}
      </span>{" "}
      {code} {e.assessment.title}
    </span>
  );
}

export function CoursesTab({ semester }: { readonly semester: SemesterView }) {
  const now = useClock();
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const rows = useMemo(
    () =>
      semester.courses.map((course) => {
        const items = semester.assessments.filter((a) => a.courseId === course.id);
        const percent = evaluateCourseGrades(course, items).summary.currentPercent;
        const next = items
          .filter(
            (a) =>
              a.score === null &&
              (a.state === "upcoming" || a.state === "missing") &&
              Boolean(a.due) &&
              !isPastWork(classifyUrgency(a, now, tz).status),
          )
          .sort((a, b) => dueSortKeyMs(a.due) - dueSortKeyMs(b.due))[0];
        return { course, percent, next };
      }),
    [semester, now, tz],
  );
  return (
    <>
      <h1 className="pb-4 pt-6 font-display text-[1.6rem] font-bold">Courses</h1>
      {rows.length === 0 ? (
        <p className="py-4 text-sm text-muted-foreground">
          No courses yet. Connect your university in Hayzen on your computer.
        </p>
      ) : (
        <ul className="divide-y divide-border/70">
          {rows.map(({ course, percent, next }) => (
            <li key={course.id} className="flex gap-3 py-3">
              <span
                aria-hidden
                className={cx(
                  "mt-1 h-9 w-1 flex-none rounded-full",
                  COURSE_COLOR[course.color].bar,
                )}
              />
              <div className="min-w-0 flex-1">
                <p className="flex items-baseline gap-2">
                  <span
                    className={cx(
                      "font-mono text-[0.85rem] font-semibold",
                      COURSE_COLOR[course.color].text,
                    )}
                  >
                    {course.code}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm">{course.name}</span>
                  {percent !== null && (
                    <span className="flex-none text-sm tabular-nums">{percent.toFixed(1)}%</span>
                  )}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {next ? `Next: ${next.title} · ${dueLabel(next.due, now, tz)}` : "Nothing due"}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
