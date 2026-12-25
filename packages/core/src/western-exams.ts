import type { CourseId, ExamEvent, ExamId, SourceId } from "@hayzen/contracts";
import { parseBannerClockTime, parseBannerDate } from "./banner.js";
import { elementBlocks, stripHtml } from "./html-text.js";

export function isWesternExamSchedulePage(html: string): boolean {
  return [...elementBlocks(html, "h1")].some(({ body }) =>
    /^Your .+ Exam Schedule$/i.test(stripHtml(body)),
  );
}

/** Reads the personal One Experience schedule. Failures describe the layout without returning student data. */
export function parseWesternExamSchedule(
  html: string,
  lookupCourseId: (courseCode: string) => CourseId | undefined,
  sourceId: SourceId,
): { exams: ExamEvent[] } | { reason: string } {
  if (!isWesternExamSchedulePage(html)) return { reason: "the exam schedule heading is missing" };
  for (const table of elementBlocks(html, "table")) {
    const [header] = elementBlocks(table.body, "thead");
    if (!header) continue;
    const columns = [...elementBlocks(header.body, "th")].map(({ body }) =>
      stripHtml(body).toLowerCase(),
    );
    const courseCol = columns.findIndex((c) => /^course(?: code)?$/.test(c));
    const dateCol = columns.findIndex((c) => /^(?:(?:assessment|exam) )?date$/.test(c));
    const startCol = columns.findIndex((c) => /^start\s*time$/.test(c));
    const endCol = columns.findIndex((c) => /^end\s*time$/.test(c));
    const locationCol = columns.findIndex((c) => /^(?:location|building|room)/.test(c));
    const notesCol = columns.findIndex((c) => /^notes?$/.test(c));
    if (courseCol < 0 || dateCol < 0 || startCol < 0) continue;
    // Browsers insert a tbody around bare rows, but the portal fetch reads the original HTML.
    const afterHeader = table.body.slice(header.end);
    const [body] = elementBlocks(afterHeader, "tbody");
    const rows = [...elementBlocks(body?.body ?? afterHeader, "tr")];
    if (rows.length === 0) return { reason: "the exam table has no readable rows" };
    const exams = new Map<ExamId, ExamEvent>();
    for (const [index, row] of rows.entries()) {
      const cells = [...elementBlocks(row.body, "td")].map(({ body }) => stripHtml(body));
      if (
        (cells.length === 2 && /^N\/?A$/i.test(cells[1]!)) ||
        /^N\/?A$/i.test(cells[dateCol] ?? "")
      )
        continue;
      const match = /^([A-Z]{2,10}\s+\d{3,4}[A-Z]?)(?:\s+(\S+))?$/i.exec(cells[courseCol] ?? "");
      const dateText = (cells[dateCol] ?? "").replace(/^\w+,\s*/, "");
      const date = parseBannerDate(dateText.replace(/^([A-Za-z]{3})[a-z]*-/, "$1-"));
      const startTime = parseBannerClockTime(cells[startCol] ?? "");
      const length = /(?:asse(?:ss)?ment length|duration):\s*(\d{1,2}):([0-5]\d)\b/i.exec(
        cells[notesCol] ?? cells.join(" "),
      );
      const publishedEnd = parseBannerClockTime(cells[endCol] ?? "");
      const rowLabel = `exam table row ${index + 1}`;
      if (!match) return { reason: `${rowLabel} has an unrecognized course format` };
      if (!date) return { reason: `${rowLabel} has an unrecognized assessment date` };
      if (!startTime) return { reason: `${rowLabel} has no readable start time` };
      if (!length && !publishedEnd)
        return { reason: `${rowLabel} has no readable end time or assessment length` };
      const courseCode = match[1]!.toUpperCase();
      const section = match[2]?.slice(0, 24);
      const durationMinutes = length ? Number(length[1]) * 60 + Number(length[2]) : undefined;
      const endMinutes =
        Number(startTime.slice(0, 2)) * 60 + Number(startTime.slice(3)) + (durationMinutes ?? 0);
      const endTime =
        publishedEnd ??
        (durationMinutes
          ? parseBannerClockTime(
              `${Math.floor(endMinutes / 60)}:${String(endMinutes % 60).padStart(2, "0")}`,
            )
          : undefined);
      if (!endTime || endTime <= startTime)
        return { reason: `${rowLabel} has an invalid time range` };
      const courseId = lookupCourseId(courseCode);
      const id =
        `exam_western_${date.slice(0, 7)}_${courseCode.replace(/\s/g, "")}_${section ?? ""}_${date.slice(-2)}_${startTime.replace(":", "")}` as ExamId;
      exams.set(id, {
        id,
        ...(courseId ? { courseId } : {}),
        courseCode,
        ...(section ? { section } : {}),
        title: `${courseCode} Exam`,
        examType: "Other",
        date,
        startTime,
        endTime,
        ...(durationMinutes ? { durationMinutes } : {}),
        ...(cells[locationCol] ? { location: cells[locationCol].slice(0, 180) } : {}),
        delivery: /in-person/i.test(cells[locationCol + 1] ?? "")
          ? "in_person"
          : /online/i.test(cells[locationCol + 1] ?? "")
            ? "online"
            : "tba",
        alternate: false,
        sourceIds: [sourceId],
      });
    }
    return { exams: [...exams.values()] };
  }
  return { reason: "the page has no table with course, assessment date, and start time columns" };
}
