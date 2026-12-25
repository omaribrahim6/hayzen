import type { CourseId, SourceId } from "@hayzen/contracts";
import { describe, expect, it } from "vitest";
import { parseWesternExamSchedule } from "./western-exams.js";

const source = "example_source" as SourceId;
const course = "example_course" as CourseId;
const row = (notes: string) => `<tr><td>EXAMPLE 2000A 001</td><td>Tuesday, December-22-2026</td>
  <td>09:00 AM</td><td>Example Hall 12</td><td>In-Person Assessment</td><td></td><td>${notes}</td></tr>`;
const page = (rows: string) => `<h1 class="applicationTitle">Your <u>December</u> Exam Schedule</h1>
  <table><thead><tr><th>Course</th><th>Assessment Date</th><th>Start&nbsp;Time</th>
  <th>Location&nbsp;Building/Room</th><th></th><th>Asynchronous Due Date/Time</th><th>Notes</th></tr></thead>
  <tbody>${rows}</tbody></table>`;
const na = '<tr><td>EXAMPLE 2001A 001</td><td colspan="6">N/A</td></tr>';

describe("Western personal exam schedule", () => {
  it("imports timed exams with their official duration and skips N/A rows", () => {
    expect(
      parseWesternExamSchedule(
        page(row("<small>Assement Length: 01:30 hours.</small>") + na),
        () => course,
        source,
      ),
    ).toMatchObject({
      exams: [
        {
          courseId: course,
          courseCode: "EXAMPLE 2000A",
          section: "001",
          date: "2026-12-22",
          startTime: "09:00",
          endTime: "10:30",
          durationMinutes: 90,
          location: "Example Hall 12",
          delivery: "in_person",
          sourceIds: [source],
        },
      ],
    });
  });

  it("distinguishes an empty schedule from login and incomplete rows", () => {
    const parse = (html: string) => parseWesternExamSchedule(html, () => undefined, source);
    expect(parse(page(na))).toEqual({ exams: [] });
    expect(parse(page(row("")))).toEqual({
      reason: "exam table row 1 has no readable end time or assessment length",
    });
    expect(
      parse(
        '<meta http-equiv="Refresh" content="0;url=https://studentservices.uwo.ca/secure/oneexperience/login.cfm">',
      ),
    ).toEqual({ reason: "the exam schedule heading is missing" });
  });

  it("reads the raw schedule when tbody is implicit and keeps headers out of the exam rows", () => {
    const html = page(row("<small>Assement Length: 3:00 hours.</small>") + na)
      .replace("<tbody>", "")
      .replace("</tbody>", "");
    expect(parseWesternExamSchedule(html, () => course, source)).toMatchObject({
      exams: [{ courseCode: "EXAMPLE 2000A", startTime: "09:00", endTime: "12:00" }],
    });
  });

  it("uses labeled columns and a published end time when the schedule has no duration note", () => {
    const html = `<h1>Your April Exam Schedule</h1><table><thead><tr>
      <th>Course Code</th><th>Exam Date</th><th>Location</th><th>Start Time</th><th>End Time</th>
      </tr></thead><tbody><tr><td>EXAMPLE 2000A</td><td>April 27, 2027</td><td>Example Hall</td>
      <td>2:00 PM</td><td>4:30 PM</td></tr></tbody></table>`;
    expect(parseWesternExamSchedule(html, () => course, source)).toMatchObject({
      exams: [
        {
          courseCode: "EXAMPLE 2000A",
          date: "2027-04-27",
          startTime: "14:00",
          endTime: "16:30",
          location: "Example Hall",
        },
      ],
    });
  });
});
