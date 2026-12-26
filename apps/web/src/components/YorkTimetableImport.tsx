import { useState } from "react";
import {
  parseYorkTimetable,
  yorkCourseMatches,
  yorkCalendarCourseId,
  replacedYorkMeetings,
  type YorkRow,
} from "@hayzen/core";
import { Button } from "~/components/ui/button";
import { openExternal } from "~/lib/external";
import { useHayzen, useSemester } from "~/state/store";

const schedule = "https://w2prod.sis.yorku.ca/Apps/WebObjects/cdm.woa/wa/DirectAction/cds";
const group = (r: YorkRow) => r.courseCode + " · " + r.section + " · " + r.startDate;

export function YorkTimetableImport() {
  const semester = useSemester();
  const { transport } = useHayzen();
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<{ rows: YorkRow[]; revision: number }>();
  const [links, setLinks] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const courses = semester.courses.filter((c) => c.universityId === "yorku");
  const keys = [...new Set(preview?.rows.map(group))];
  const previous = replacedYorkMeetings(semester.meetings, preview?.rows ?? []).length;

  async function connect() {
    setBusy(true);
    setMessage("");
    setPreview(undefined);
    try {
      const table = await window.hayzen?.readYorkTimetable?.();
      if (table) {
        setText(table);
        review(table);
      } else setMessage("No table received. Try again or paste the table below.");
    } catch {
      setMessage("Could not open York. Paste the course table below.");
    } finally {
      setBusy(false);
    }
  }

  function review(value: string) {
    try {
      const rows = parseYorkTimetable(value);
      const selected: Record<string, string> = {};
      for (const row of rows) {
        const matches = yorkCourseMatches(row, courses);
        if (matches.length === 1) selected[group(row)] = matches[0]!.id;
        if (!matches.length) selected[group(row)] = "calendar";
      }
      setLinks(selected);
      setPreview({ rows, revision: semester.revision });
      setMessage("");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Check the table and try again.");
    }
  }
  async function save() {
    if (!preview || busy) return;
    setBusy(true);
    try {
      const meetings = preview.rows.map((row) => ({
        courseId:
          links[group(row)] === "calendar"
            ? yorkCalendarCourseId(row.courseCode)
            : links[group(row)]!,
        courseCode: row.courseCode,
        section: row.section,
        kind: row.kind,
        day: row.day,
        startTime: row.startTime,
        endTime: row.endTime,
        startDate: row.startDate,
        endDate: row.endDate,
        ...(row.location ? { location: row.location } : {}),
      }));
      const result = await transport.call("university.importYorkTimetable", {
        revision: preview.revision,
        meetings,
      });
      const firstDate = meetings.map((m) => m.startDate).sort()[0] ?? meetings[0]!.startDate;
      setMessage(
        "Saved " +
          result.imported +
          " weekly meetings. View the week of " +
          firstDate +
          " to see the first classes.",
      );
      setText("");
      setPreview(undefined);
      setLinks({});
    } catch (e) {
      setMessage(
        e instanceof Error && e.message
          ? e.message
          : "Could not save. Review the table again and check your course selections.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="rounded-lg border border-line p-3 text-sm">
      <summary className="cursor-pointer font-medium">Import York timetable</summary>
      <div className="mt-3 grid gap-3">
        <p>
          Select your session in Plot My Timetable. Review the classes before saving. Check York for
          holidays and reading weeks.
        </p>
        {window.hayzen?.readYorkTimetable && (
          <Button className="justify-self-start" size="sm" disabled={busy} onClick={connect}>
            Read timetable from York
          </Button>
        )}
        <p>Or copy all rows from Course through Room and paste them below.</p>
        <Button
          className="justify-self-start"
          size="sm"
          variant="outline"
          onClick={() => openExternal(schedule)}
        >
          Open Plot My Timetable
        </Button>
        <textarea
          className="w-full rounded-md border border-line bg-transparent p-2"
          aria-label="York timetable table"
          placeholder="Paste the course table here"
          rows={3}
          maxLength={65537}
          disabled={busy}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setPreview(undefined);
            setMessage("");
          }}
        />
        <Button
          className="justify-self-start"
          size="sm"
          variant="outline"
          disabled={!text.trim() || busy}
          onClick={() => review(text)}
        >
          Review classes
        </Button>
        {preview && (
          <>
            <p>Check each match. Choose Calendar only for classes missing from eClass.</p>
            {keys.map((key) => (
              <label key={key} className="grid gap-1">
                {key}
                <select
                  className="min-w-0 rounded border border-line bg-surface-2 p-2"
                  value={links[key] ?? ""}
                  disabled={busy}
                  onChange={(e) => setLinks({ ...links, [key]: e.target.value })}
                >
                  <option value="">Choose a course</option>
                  <option value="calendar">Calendar only</option>
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code} · {c.name}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <ul className="max-h-64 overflow-auto">
              {preview.rows.map((r, i) => (
                <li key={i} className="border-b border-line py-1">
                  {r.courseCode} {r.section} · {r.component} · {r.day} {r.startTime}–{r.endTime} ·{" "}
                  {r.location ?? "No room listed"} · {r.startDate} to {r.endDate}
                </li>
              ))}
            </ul>
            {previous > 0 && (
              <p>
                This replaces {previous} York meetings with overlapping dates. Include every class
                for those dates.
              </p>
            )}
            {preview.revision !== semester.revision && (
              <p>Your semester changed. Review classes again before saving.</p>
            )}
            <Button
              className="justify-self-start"
              size="sm"
              disabled={
                busy || preview.revision !== semester.revision || keys.some((k) => !links[k])
              }
              onClick={save}
            >
              {busy ? "Saving…" : previous ? "Replace York timetable" : "Save timetable"}
            </Button>
          </>
        )}
        <p role="status">{message}</p>
      </div>
    </details>
  );
}
