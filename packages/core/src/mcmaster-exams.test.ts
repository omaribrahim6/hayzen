import type { CourseId, SourceId } from "@hayzen/contracts";
import { describe, expect, it } from "vitest";
import { parseMcMasterExamEvents, parseMcMasterExamSchedule } from "./peoplesoft.js";

// Synthetic pages only.
const landing = `<form name='win0'><p>Example exam policy.</p>
<table id='MCM_DTB_PTTLIST$scroll$0'><tr><td>
<div id='win0divMCM_DTB_PTTLIST_DESCR254$0'><span id='MCM_DTB_PTTLIST_DESCR254$span$0'>April 2028 Final Exams</span></div>
</td></tr>
<tr><td><a id='MCM_DTB_PTTLIST_DESCR254$0' href="javascript:submitAction_win0(document.win0,'MCM_DTB_PTTLIST_DESCR254$0');">April 2028 Final Exams</a></td></tr>
<tr><td><a id='MCM_DTB_PTTLIST_DESCR254$1'>April 2028 Deferred Exams</a></td></tr>
</table></form>`;

function row(
  n: number,
  overrides: Partial<
    Record<"code" | "title" | "date" | "time" | "location" | "duration", string>
  > = {},
  q: "'" | '"' = "'",
): string {
  const r = {
    code: "EXAMPLE 2XX3",
    title: "Example Course &amp; Lab",
    date: "Tuesday April 18, 2028",
    time: "9:00am",
    location: "Example Hall 101",
    duration: "2 hours",
    ...overrides,
  };
  const field = (name: string, value: string) =>
    `<td><div id=${q}win0divMCM_DTB_PTTDTL_${name}$${n}${q}><span id=${q}MCM_DTB_PTTDTL_${name}$${n}${q}>${value}</span></div></td>`;
  return (
    "<tr>" +
    field("SD_TEXT254_1", r.code) +
    field("SSR_DESCR254_1", r.title) +
    field("SD_TEXT254_2", r.date) +
    field("SD_TEXT254_3", r.time) +
    field("SD_TEXT254_4", r.location) +
    field("SD_TEXT254_5", r.duration) +
    "</tr>"
  );
}

const table = (...rows: string[]) =>
  landing + `<table id='MCM_DTB_PTTDTL$scroll$0'>${rows.join("")}</table>`;

describe("McMaster Mosaic exam schedule", () => {
  it("lists exam events and does not read the policy landing page as exams", () => {
    expect(parseMcMasterExamEvents(landing)).toEqual([
      { action: "MCM_DTB_PTTLIST_DESCR254$0", label: "April 2028 Final Exams" },
      { action: "MCM_DTB_PTTLIST_DESCR254$1", label: "April 2028 Deferred Exams" },
    ]);
    expect(parseMcMasterExamSchedule(landing)).toEqual({
      tableFound: false,
      exams: [],
      unreadableRows: 0,
    });
  });

  it.each(["'", '"'] as const)("reads courses, dates and durations with %s attributes", (q) => {
    const parsed = parseMcMasterExamSchedule(
      table(
        row(0, {}, q),
        row(
          1,
          {
            code: "ARTS&amp;SC 1XX3",
            title: "Second Example",
            date: "Wednesday April 19, 2028",
            time: "11:30am",
            location: "TBA",
            duration: "2 hours and 30 minutes",
          },
          q,
        ),
        row(2, { code: "MATH 1XX3", time: "7:00pm", duration: "1 hour" }, q),
      ),
      {
        eventLabel: "April 2028 Final Exams",
        sourceId: "src_example" as SourceId,
        courseIdLookup: (code) =>
          code === "EXAMPLE 2XX3" ? ("course_example" as CourseId) : undefined,
      },
    );
    expect(parsed.tableFound).toBe(true);
    expect(parsed.unreadableRows).toBe(0);
    expect(parsed.exams).toMatchObject([
      {
        courseCode: "EXAMPLE 2XX3",
        courseId: "course_example",
        title: "Example Course & Lab",
        examType: "Final",
        date: "2028-04-18",
        startTime: "09:00",
        endTime: "11:00",
        durationMinutes: 120,
        location: "Example Hall 101",
        delivery: "in_person",
        sourceIds: ["src_example"],
      },
      {
        courseCode: "ARTS&SC 1XX3",
        date: "2028-04-19",
        startTime: "11:30",
        endTime: "14:00",
        durationMinutes: 150,
        delivery: "tba",
      },
      { courseCode: "MATH 1XX3", startTime: "19:00", endTime: "20:00", durationMinutes: 60 },
    ]);
    expect(parsed.exams[1]!.location).toBeUndefined();
  });

  it("handles noon and midnight and uses the event name for the exam type", () => {
    const parsed = parseMcMasterExamSchedule(
      table(
        row(0, { time: "12:00pm", duration: "45 minutes" }),
        row(1, { time: "12:15am", duration: "1 hour" }),
      ),
      { eventLabel: "April 2028 Deferred Exams" },
    );
    expect(parsed.exams.map((e) => [e.startTime, e.endTime, e.examType])).toEqual([
      ["12:00", "12:45", "Deferred"],
      ["00:15", "01:15", "Deferred"],
    ]);
  });

  it("combines exam rooms only when the times agree", () => {
    const same = parseMcMasterExamSchedule(table(row(0), row(1, { location: "Hall B" })));
    expect(same.exams.map((e) => e.location)).toEqual(["Example Hall 101, Hall B"]);
    const conflict = parseMcMasterExamSchedule(table(row(0), row(1, { duration: "1 hour" })));
    expect(conflict.unreadableRows).toBe(1);
  });

  it.each([
    { date: "Monday February 30, 2028" },
    { date: "TBA" },
    { time: "13:00pm" },
    { time: "TBA" },
    { duration: "TBA" },
    { duration: "0 hours" },
    { code: "Not a course" },
    { time: "11:00pm", duration: "2 hours" },
  ])("reports an unreadable row: %o", (overrides) => {
    const parsed = parseMcMasterExamSchedule(table(row(0, overrides)));
    expect(parsed.exams).toEqual([]);
    expect(parsed.unreadableRows).toBe(1);
  });
});
