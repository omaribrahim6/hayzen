import { expect, it } from "vitest";
import { parseYorkTimetable, yorkCourseMatches } from "./york-timetable.js";
import type { CourseId } from "@hayzen/contracts";

const header = "Course\tTerm\tDates\tSec\tType\tDays\tStart Time\tDuration\tRoom";
const row = "SC/TEST 1 234 3.00\tW\tJan 6, 2031 – Apr 8, 2031\tA\tLECT 01\tM\t9:30\t80\tABC 123";
it("reads York's exact times, dates, sections and rooms, ignoring duplicate rows", () => {
  const result = parseYorkTimetable(
    [
      header,
      row,
      row,
      row
        .replace("LECT", "LAB")
        .replace("\tM\t", "\tR\t")
        .replace("80", "170")
        .replace("ABC 123", ""),
    ].join("\r\n"),
  );
  expect(result).toHaveLength(2);
  expect(result[0]).toMatchObject({
    courseCode: "TEST 1234",
    section: "A",
    startDate: "2031-01-06",
    endDate: "2031-04-08",
    startTime: "09:30",
    endTime: "10:50",
    day: "Mon",
    kind: "Lecture",
    location: "ABC 123",
  });
  expect(result[1]).toMatchObject({ endTime: "12:20", day: "Thu", kind: "Lab" });
  expect(result[1]?.location).toBeUndefined();
  const course = { id: "fake" as CourseId, code: "SC/TEST-1234", name: "Synthetic" };
  expect(yorkCourseMatches(result[0]!, [course, course])).toHaveLength(2);
  expect(
    yorkCourseMatches(result[0]!, [
      { ...course, code: "XTEST 1234" },
      { ...course, code: "TEST 12345" },
      { ...course, code: "SC/TEST 1 234 3.00" },
    ]).map((c) => c.code),
  ).toEqual(["SC/TEST 1 234 3.00"]);
});
it("keeps timed blended and online classes even without a room", () => {
  for (const type of ["BLEN", "ONCA", "HYFX", "REMT", "STDO", "PRAC"]) {
    const result = parseYorkTimetable(
      row.replace("LECT", type).replace("ABC 123", "").replace("\tM\t", "\tMW\t").trim(),
    );
    expect(result.map((r) => r.day)).toEqual(["Mon", "Wed"]);
  }
});
it("skips unscheduled asynchronous rows instead of rejecting the whole timetable", () => {
  const asyncRow = "AP/DEMO 2 000 3.00\tW\tJan 6, 2031 – Apr 8, 2031\tM\tONLN 01\t\t\t\t";
  const result = parseYorkTimetable([header, row, asyncRow].join("\n"));
  expect(result).toHaveLength(1);
  expect(result[0]?.courseCode).toBe("TEST 1234");
});
it("rejects the entire paste for corrupt dates, unsupported rows or impossible times", () => {
  for (const bad of [
    "Time\tMonday",
    row.replace("Jan 6", "Feb 31"),
    row.replace("80", "0"),
    row.replace("9:30", "23:59"),
    row.replace("LECT", "????"),
    row.replace("\tM\t", "\t,\t"),
    row.replace("\tM\t", "\tZ\t"),
  ])
    expect(() => parseYorkTimetable(row + "\n" + bad)).toThrow("line 2");
  expect(() => parseYorkTimetable(header)).toThrow();
  expect(() => parseYorkTimetable("x".repeat(65537))).toThrow();
});
