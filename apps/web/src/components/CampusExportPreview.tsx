import {
  BANNER_EXPORT_MAX_BYTES,
  DEGREE_WORKS_EXCERPT_MAX_LENGTH,
  previewBannerScheduleExport,
  previewDegreeWorksCredits,
  type BannerScheduleEntry,
} from "@hayzen/core/campus-exports";
import { CalendarDays, ChevronRight, FileText, FolderInput } from "lucide-react";
import { useId, useRef, useState, type FormEvent } from "react";
import { Button } from "~/components/ui/button";

function dateLabel(start: BannerScheduleEntry["start"], end?: BannerScheduleEntry["end"]): string {
  if (!start.time) return `${start.date} · All day`;
  const sameDay = end?.time && start.date === end.date && start.timeZone === end.timeZone;
  const through = sameDay ? `–${end.time}` : "";
  const startLabel = `${start.date} · ${start.time}${through} ${start.timeZone ?? ""}`.trim();
  if (!end?.time || sameDay) return startLabel;
  return `${startLabel} to ${end.date} · ${end.time} ${end.timeZone ?? ""}`.trim();
}

function BannerPreview({ timezone }: { readonly timezone: string }) {
  const field = useId();
  const note = useId();
  const [result, setResult] = useState<ReturnType<typeof previewBannerScheduleExport> | null>(null);
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState(false);
  const revision = useRef(0);

  async function preview(file: File | undefined) {
    if (!file) return;
    const thisRead = ++revision.current;
    setResult(null);
    setReadError(false);
    if (file.size > BANNER_EXPORT_MAX_BYTES) {
      setReading(false);
      setResult({ status: "too_large" });
      return;
    }
    setReading(true);
    try {
      const contents = await file.text();
      if (revision.current === thisRead) setResult(previewBannerScheduleExport(contents, timezone));
    } catch {
      if (revision.current === thisRead) setReadError(true);
    } finally {
      if (revision.current === thisRead) setReading(false);
    }
  }

  function clear() {
    revision.current += 1;
    setReading(false);
    setReadError(false);
    setResult(null);
  }

  return (
    <section className="min-w-0 space-y-3" aria-labelledby={field + "-heading"}>
      <h3
        id={field + "-heading"}
        className="flex items-center gap-2 text-sm font-medium text-foreground"
      >
        <CalendarDays size={15} aria-hidden="true" /> Banner 9 schedule
      </h3>
      <p id={note} className="text-xs leading-relaxed text-muted-foreground">
        In Banner, open View Registration Information and select your term. If your school offers
        the email export, save its .ics attachment and choose it here. Times without a zone use your
        Hayzen time zone ({timezone}).
      </p>
      <label htmlFor={field} className="sr-only">
        Banner .ics file
      </label>
      <input
        id={field}
        type="file"
        accept=".ics,text/calendar"
        aria-describedby={note}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          void preview(file);
        }}
        className="block w-full min-w-0 truncate rounded-md border border-border/70 bg-background/25 text-xs text-muted-foreground file:mr-3 file:cursor-pointer file:border-0 file:bg-muted/60 file:px-3 file:py-2 file:font-medium file:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      />
      <div aria-live="polite" className="space-y-2 text-xs text-muted-foreground">
        {reading && <p>Reading schedule…</p>}
        {readError && (
          <p>Hayzen couldn’t read this file. Try saving the original .ics attachment again.</p>
        )}
        {result?.status === "too_large" && (
          <p>This preview accepts up to 512 KB and 512 calendar entries.</p>
        )}
        {result?.status === "invalid_calendar" && (
          <p>This isn’t a supported iCalendar 2.0 export. Choose the original .ics file.</p>
        )}
        {result?.status === "ok" && (
          <>
            <p>
              {result.entries.length === 0
                ? "No readable events."
                : `${result.entries.length} calendar ${result.entries.length === 1 ? "entry" : "entries"}.`}
              {result.skipped > 0
                ? ` ${result.skipped} unreadable, canceled, or duplicate ${result.skipped === 1 ? "entry" : "entries"} skipped.`
                : ""}
              {result.entries.length > 50 ? " Showing the first 50." : ""}
            </p>
            {result.entries.length > 0 && (
              <ul className="max-h-72 divide-y divide-border/50 overflow-auto rounded-md border border-border/60">
                {result.entries.slice(0, 50).map((event, index) => (
                  <li
                    key={`${event.start.instant ?? event.start.date}:${index}`}
                    className="space-y-0.5 px-3 py-2.5"
                  >
                    <p dir="auto" className="break-words font-medium text-foreground">
                      {event.title}
                    </p>
                    <p className="break-words tabular-nums">
                      {event.kind === "series"
                        ? "Series starts: "
                        : event.kind === "exception"
                          ? "Edited occurrence: "
                          : ""}
                      {dateLabel(event.start, event.end)}
                    </p>
                    {event.location && (
                      <p dir="auto" className="break-words">
                        {event.location}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {result.entries.some((event) => event.kind === "series") && (
              <p>Recurring entries are shown once. Check Banner for the complete schedule.</p>
            )}
          </>
        )}
      </div>
      {(result || readError || reading) && (
        <Button size="sm" variant="ghost" onClick={clear}>
          Clear schedule preview
        </Button>
      )}
    </section>
  );
}

function DegreeWorksPreview() {
  const field = useId();
  const note = useId();
  const textInput = useRef<HTMLTextAreaElement>(null);
  const [result, setResult] = useState<ReturnType<typeof previewDegreeWorksCredits> | null>(null);
  function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!textInput.current) return;
    setResult(previewDegreeWorksCredits(textInput.current.value));
    textInput.current.value = "";
  }
  return (
    <section className="min-w-0 space-y-3" aria-labelledby={field + "-heading"}>
      <h3
        id={field + "-heading"}
        className="flex items-center gap-2 text-sm font-medium text-foreground"
      >
        <FileText size={15} aria-hidden="true" /> Degree Works credit summary
      </h3>
      <p id={note} className="text-xs leading-relaxed text-muted-foreground">
        Open Student View and choose Print or Save as PDF. Copy “Credits required” and “Credits
        applied” from one block, plus “Catalog year” if shown. Skip your name and student number.
      </p>
      <form onSubmit={preview} className="space-y-2">
        <label htmlFor={field} className="sr-only">
          Degree Works worksheet text
        </label>
        <textarea
          id={field}
          ref={textInput}
          required
          spellCheck={false}
          autoComplete="off"
          aria-describedby={note}
          maxLength={DEGREE_WORKS_EXCERPT_MAX_LENGTH + 1}
          rows={3}
          placeholder={"Credits required: …\nCredits applied: …\nCatalog year: …"}
          className="block w-full resize-y rounded-md border border-border/70 bg-background/25 px-3 py-2.5 font-mono text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" type="submit" variant="outline">
            Preview credits
          </Button>
          {result && (
            <Button size="sm" type="button" variant="ghost" onClick={() => setResult(null)}>
              Clear credit preview
            </Button>
          )}
        </div>
      </form>
      <div aria-live="polite" className="space-y-2 text-xs text-muted-foreground">
        {result?.status === "missing_credit_fields" && (
          <p>Hayzen needs both labeled figures. Paste the two lines from one block.</p>
        )}
        {result?.status === "choose_one_block" && (
          <p>More than one figure has the same label. Preview one block at a time.</p>
        )}
        {result?.status === "too_large" && (
          <p>Paste just the credit lines from the block you want to review.</p>
        )}
        {result?.status === "ok" && (
          <>
            <dl className="grid grid-cols-2 gap-3 rounded-md border border-border/60 px-3 py-2.5">
              <div>
                <dt>Credits required</dt>
                <dd className="mt-0.5 text-base font-medium text-foreground tabular-nums">
                  {result.creditsRequired}
                </dd>
              </div>
              <div>
                <dt>Credits applied</dt>
                <dd className="mt-0.5 text-base font-medium text-foreground tabular-nums">
                  {result.creditsApplied}
                </dd>
              </div>
              {result.catalogYear && (
                <div className="col-span-2">
                  <dt>Catalog year</dt>
                  <dd className="mt-0.5 text-foreground">{result.catalogYear}</dd>
                </div>
              )}
            </dl>
            <p>
              Applied credits can include classes you’re taking now. This is not a graduation check.
            </p>
          </>
        )}
      </div>
    </section>
  );
}

export function CampusExportPreview({ timezone }: { readonly timezone: string }) {
  const [open, setOpen] = useState(false);
  return (
    <details
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="group rounded-xl border border-border/60 bg-card/40 text-foreground shadow-xs/5"
    >
      <summary className="flex cursor-pointer list-none items-start gap-3 rounded-xl px-4 py-3 focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <FolderInput
          size={17}
          aria-hidden="true"
          className="mt-0.5 shrink-0 text-muted-foreground"
        />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">Preview campus exports</span>
          <span className="mt-0.5 block text-xs text-muted-foreground">
            Banner 9 schedules and Degree Works credit summaries. Nothing is saved or sent.
          </span>
        </span>
        <ChevronRight
          size={15}
          aria-hidden="true"
          className="mt-0.5 shrink-0 text-muted-foreground group-open:rotate-90"
        />
      </summary>
      {open && (
        <div className="grid gap-5 border-t border-border/60 p-4 md:grid-cols-2">
          <BannerPreview timezone={timezone} />
          <DegreeWorksPreview />
        </div>
      )}
    </details>
  );
}
