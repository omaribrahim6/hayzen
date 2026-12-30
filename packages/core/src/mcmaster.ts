import type { Announcement, Assessment, Course, CourseId } from "@hayzen/contracts";
import { parseAcademicTerm } from "./courses.js";
import { getLocalParts } from "./time.js";

const DAY_MS = 86_400_000;
const MAX_TERM_DAYS = 190;

type Term = { year: number; season: "Winter" | "Summer" | "Fall" };
const labelOf = (t: Term) => `${t.season} ${t.year}`;

function localDate(value: string | undefined): string | null {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const ms = Date.parse(value + "T00:00:00Z");
    return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value ? value : null;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? getLocalParts(new Date(ms), "America/Toronto").date : null;
}

function calendarTerm(date: string): Term {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  return {
    year,
    season: month <= 4 ? "Winter" : month <= 8 ? "Summer" : "Fall",
  };
}

function nextTerm(t: Term): Term {
  if (t.season === "Winter") return { year: t.year, season: "Summer" };
  if (t.season === "Summer") return { year: t.year, season: "Fall" };
  return { year: t.year + 1, season: "Winter" };
}

function previousTerm(t: Term): Term {
  if (t.season === "Winter") return { year: t.year - 1, season: "Fall" };
  if (t.season === "Summer") return { year: t.year, season: "Winter" };
  return { year: t.year, season: "Summer" };
}

function termEnd(t: Term): number {
  const next = nextTerm(t);
  const month = next.season === "Winter" ? 0 : next.season === "Summer" ? 4 : 8;
  return Date.UTC(next.year, month, 1);
}

function termStart(t: Term): number {
  const month = t.season === "Winter" ? 0 : t.season === "Summer" ? 4 : 8;
  return Date.UTC(t.year, month, 1);
}

/** McMaster's Winter (January–April), Spring/Summer (May–August) and Fall (September–December). */
export function mcmasterTermFromAccess(
  startDate: string | undefined,
  endDate: string | undefined,
): string | null {
  const start = localDate(startDate);
  const end = localDate(endDate);
  if ((startDate && !start) || (endDate && !end)) return null;
  if (start && end) {
    const days = (Date.parse(end) - Date.parse(start)) / DAY_MS;
    if (days < 0 || days > MAX_TERM_DAYS) return null;
  }
  if (start) {
    let term = calendarTerm(start);
    // Avenue shells can open up to a month before the first class.
    if (termEnd(term) - Date.parse(start) <= 31 * DAY_MS) {
      const month = Number(start.slice(5, 7));
      const day = Number(start.slice(8, 10));
      if (month === 8 || (month === 12 && day >= 11) || (month === 4 && day >= 15))
        term = nextTerm(term);
    }
    // A Fall shell that stays open well into Winter is a full-year course.
    if (term.season === "Fall" && end && end >= `${term.year + 1}-02-01`) return null;
    return labelOf(term);
  }
  if (end) {
    let term = calendarTerm(end);
    // Access may remain open shortly after the term ends.
    if (Date.parse(end) - termStart(term) < 14 * DAY_MS) term = previousTerm(term);
    return labelOf(term);
  }
  return null;
}

/** Read explicit labels, including codes that join a season and year or use punctuation. */
export function mcmasterTermFromText(
  text: string | undefined,
): ReturnType<typeof parseAcademicTerm> {
  if (!text) return null;
  const direct = parseAcademicTerm(text);
  if (direct?.season === "spring") return parseAcademicTerm(`Summer ${direct.year}`);
  if (direct) return direct;
  const seasonFirst = text.match(
    /(?<![A-Za-z0-9])(Fall|Autumn|Winter|Spring\/Summer|Spring|Summer)[\s_.:-]*(20[23]\d)(?![A-Za-z0-9])/i,
  );
  if (seasonFirst) {
    const season = seasonFirst[1]!.toLowerCase();
    return parseAcademicTerm(
      `${season === "spring" || season === "spring/summer" ? "Summer" : seasonFirst[1]} ${seasonFirst[2]}`,
    );
  }
  const yearFirst = text.match(
    /(?<![A-Za-z0-9])(20[23]\d)[\s_.:-]*(Fall|Autumn|Winter|Spring\/Summer|Spring|Summer)(?![A-Za-z0-9])/i,
  );
  if (yearFirst) {
    const season = yearFirst[2]!.toLowerCase();
    return parseAcademicTerm(
      `${season === "spring" || season === "spring/summer" ? "Summer" : yearFirst[2]} ${yearFirst[1]}`,
    );
  }
  return null;
}

function dominantTerm(dates: readonly string[]): string | null {
  const sorted = [...dates].sort();
  if (sorted.length === 0) return null;
  if ((Date.parse(sorted[sorted.length - 1]!) - Date.parse(sorted[0]!)) / DAY_MS > MAX_TERM_DAYS)
    return null;
  const counts = new Map<string, number>();
  for (const d of sorted) {
    const label = labelOf(calendarTerm(d));
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const ranked = [...counts].sort((a, b) => b[1] - a[1]);
  const winner = ranked[0]!;
  if (ranked.length > 1 && ranked[1]![1] === winner[1]) return null;
  const [season, year] = winner[0].split(" ") as [Term["season"], string];
  const term: Term = { season, year: Number(year) };
  const compatible = sorted.filter((d) => {
    if (labelOf(calendarTerm(d)) === winner[0]) return true;
    const ms = Date.parse(d);
    return (
      (ms < termStart(term) && termStart(term) - ms <= 14 * DAY_MS) ||
      (ms >= termEnd(term) && ms - termEnd(term) < 14 * DAY_MS)
    );
  });
  return compatible.length === sorted.length ? winner[0] : null;
}

/** Date an unlabeled course from its own deadlines, or its announcements when it has no deadlines. */
export function mcmasterTermFromActivity(
  courseId: CourseId,
  assessments: readonly Assessment[],
  announcements: readonly Announcement[],
): string | null {
  const due = assessments.flatMap((a) => {
    if (a.courseId !== courseId || !a.due) return [];
    const d = localDate(a.due.instant ?? a.due.date);
    return d ? [d] : [];
  });
  if (due.length > 0) return dominantTerm(due);
  const posted = announcements.flatMap((a) => {
    if (a.courseId !== courseId) return [];
    const d = localDate(a.postedAt);
    return d ? [d] : [];
  });
  return posted.length >= 2 ? dominantTerm(posted) : null;
}

/** Mark shells from a different semester before their coursework reaches the live workspace. */
export function dateMcMasterCoursesFromActivity(
  entries: readonly { readonly course: Course; readonly canInfer: boolean }[],
  assessments: readonly Assessment[],
  announcements: readonly Announcement[],
  now: Date,
) {
  const excluded = new Set<CourseId>();
  const dated = entries.map(({ course, canInfer }) => {
    const term = canInfer ? mcmasterTermFromActivity(course.id, assessments, announcements) : null;
    return term ? { ...course, term } : course;
  });
  const single = (c: Course): string | null => {
    const t = parseAcademicTerm(c.term);
    return t && t.season !== "full_year" ? t.label : null;
  };
  const terms = new Set(dated.flatMap((c) => single(c) ?? []));
  if (terms.size <= 1) return { courses: dated, excluded };
  const original = new Set(entries.flatMap((e) => single(e.course) ?? []));
  if (original.size > 1) return { courses: dated, excluded };
  let chosen = [...original][0];
  if (!chosen) {
    const current = calendarTerm(getLocalParts(now, "America/Toronto").date);
    const currentLabel = labelOf(current);
    if (terms.has(currentLabel)) chosen = currentLabel;
    else {
      const counts = new Map<string, number>();
      for (const c of dated) {
        const t = single(c);
        if (t) counts.set(t, (counts.get(t) ?? 0) + 1);
      }
      const ranked = [...counts].sort((a, b) => b[1] - a[1]);
      if (ranked[0] && ranked[0][1] !== ranked[1]?.[1]) chosen = ranked[0][0];
    }
  }
  const courses = dated.map((c, i) => {
    const original = entries[i]!.course;
    if (c === original || single(c) === chosen) return c;
    excluded.add(c.id);
    return original;
  });
  return { courses, excluded };
}
