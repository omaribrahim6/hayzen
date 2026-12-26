import type { ClassMeeting, Course, IsoDate, Weekday } from "@hayzen/contracts";

const weekdays = new Map<string, Weekday>([
  ["M", "Mon"],
  ["T", "Tue"],
  ["W", "Wed"],
  ["R", "Thu"],
  ["F", "Fri"],
  ["S", "Sat"],
  ["U", "Sun"],
]);
const kinds = new Map<string, ClassMeeting["kind"]>([
  ["LECT", "Lecture"],
  ["LAB", "Lab"],
  ["TUTR", "Tutorial"],
  ["TUT", "Tutorial"],
  ["SEMR", "Seminar"],
  ["SEM", "Seminar"],
  ["BLEN", "Lecture"],
  ["ONCA", "Lecture"],
  ["ONLN", "Lecture"],
  ["ONPS", "Lecture"],
  ["HYFX", "Lecture"],
  ["REMT", "Lecture"],
  ["STDO", "Lab"],
  ["PRAC", "Lab"],
  ["CLIN", "Lab"],
  ["FLD", "Lab"],
  ["WORK", "Lab"],
  ["DIRD", "Seminar"],
  ["ISTY", "Seminar"],
  ["THES", "Seminar"],
]);
const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const pad = (n: number) => String(n).padStart(2, "0");
function date(text: string) {
  const parts = /^([A-Z][a-z]{2}) (\d{1,2}), (\d{4})$/.exec(text);
  if (!parts) return;
  const month = months.indexOf(parts[1]!) + 1;
  const iso = parts[3] + "-" + pad(month) + "-" + pad(Number(parts[2]));
  const value = new Date(iso + "T00:00:00Z");
  if (Number.isFinite(value.getTime()) && value.toISOString().startsWith(iso))
    return iso as IsoDate;
}

type MatchCourse = Pick<Course, "code" | "name" | "id">;
export type YorkRow = Pick<ClassMeeting, "day" | "kind" | "location"> & {
  courseCode: string;
  section: string;
  startDate: IsoDate;
  endDate: IsoDate;
  startTime: string;
  endTime: string;
  component: string;
};

export function yorkCourseMatches(row: YorkRow, courses: readonly MatchCourse[]) {
  const [subject, number] = row.courseCode.split(" ");
  return courses.filter((c) =>
    [c.code, c.name].some((value) => {
      // Match complete subjects and four-digit numbers, including York's split "1 234".
      return Array.from(
        value.toUpperCase().matchAll(/\b([A-Z]{2,6})[\s_-]*(\d)\s*(\d{3})(?!\d)/g),
      ).some(([, prefix, first, rest]) => prefix === subject && first! + rest === number);
    }),
  );
}

export function yorkCalendarCourseId(code: string) {
  return "course_yorku_" + code.replace(" ", "_");
}

// Only replace York imports in the teaching periods included in this preview.
export function replacedYorkMeetings(
  existing: readonly ClassMeeting[],
  incoming: readonly { startDate: string; endDate: string }[],
) {
  return existing.filter(
    (m) =>
      m.id.startsWith("mtg_yorku_") &&
      incoming.some(
        (r) =>
          m.startDate !== undefined &&
          m.endDate !== undefined &&
          m.startDate <= r.endDate &&
          r.startDate <= m.endDate,
      ),
  );
}

// Read the nine-column list, never the half-hour blocks on York's visual timetable.
export function parseYorkTimetable(text: string): YorkRow[] {
  if (text.length > 65536)
    throw new Error("Copy only the course table above the visual timetable.");
  const rows = new Map<string, YorkRow>();
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const fields = line.split("\t").map((s) => s.replace(/\s+/g, " ").trim());
    if (
      fields.join(" ").toLowerCase() === "course term dates sec type days start time duration room"
    )
      continue;
    const [course, term, range, section, type, days, start, duration, room] = fields;
    const code = /^(?:[A-Z]{2,5}\/)?([A-Z]{2,6})\s*(\d)\s*(\d{3})(?: \d{1,2}\.\d{2})?$/.exec(
      course ?? "",
    );
    const dates = range?.split(/\s*[–—-]\s*/).map(date);
    const [startDate, endDate] = dates ?? [];
    const component = type?.split(" ")[0];
    const kind = kinds.get(component ?? "");
    const mins = Number(duration);
    const [hour, minute] = (start ?? "").split(":").map(Number);
    const end = Number(hour) * 60 + Number(minute) + mins;
    const invalid = new Error(
      "Check line " +
        (index + 1) +
        ". Copy the course table with dates, start times and durations.",
    );
    if (
      fields.length < 8 ||
      fields.length > 9 ||
      !code ||
      !term ||
      !section ||
      section.length > 24 ||
      !kind ||
      !component ||
      !startDate ||
      !endDate ||
      dates?.length !== 2 ||
      endDate < startDate ||
      (room?.length ?? 0) > 180
    )
      throw invalid;
    // Asynchronous courses (e.g. ONLN) list dates and section with blank days/start/duration.
    if (!days && !start && (!duration || duration === "0")) continue;
    if (
      !days ||
      !/[A-Z]/.test(days) ||
      days.length > 14 ||
      !start ||
      !/^([01]?\d|2[0-3]):[0-5]\d$/.test(start) ||
      !/^\d{1,3}$/.test(duration ?? "") ||
      mins < 1 ||
      end >= 1440
    )
      throw invalid;
    for (const letter of days.replace(/[ ,]/g, "")) {
      const day = weekdays.get(letter);
      if (!day) throw invalid;
      const row: YorkRow = {
        courseCode: code[1] + " " + code[2] + code[3],
        section,
        component,
        kind,
        day,
        startDate,
        endDate,
        startTime: start.padStart(5, "0"),
        endTime: pad(Math.floor(end / 60)) + ":" + pad(end % 60),
        ...(room ? { location: room } : {}),
      };
      rows.set(JSON.stringify(row), row);
      if (rows.size > 150) throw invalid;
    }
  }
  if (!rows.size) throw new Error("No scheduled classes found.");
  return [...rows.values()];
}
