import { listUniversitySummaries } from "@hayzen/core/universities";

export type University = ReturnType<typeof listUniversitySummaries>[number];
export type Driver = University["drivers"][number];

/**
 * Splits the built-in manifests by whether the latest release has them. `releasedIds` is the
 * output of deploy/released-universities.sh; without it (local builds) every school counts as released.
 */
export function splitByRelease(
  all: readonly University[],
  releasedIds: string | undefined,
): { readonly released: readonly University[]; readonly upcoming: readonly University[] } {
  if (!releasedIds) return { released: all, upcoming: [] };
  const ids = new Set(releasedIds.split(","));
  return {
    released: all.filter((u) => ids.has(u.id)),
    upcoming: all.filter((u) => !ids.has(u.id)),
  };
}

const { released, upcoming } = splitByRelease(
  listUniversitySummaries(),
  import.meta.env.VITE_RELEASED_UNIVERSITIES,
);

/** Schools in the version students can download now, in manifest order. */
export const UNIVERSITIES = released;
/** Schools already on main that arrive with the next release. */
export const UPCOMING_UNIVERSITIES = upcoming;

/** Keyed by driver, so adding a driver to the contracts fails typecheck until it is described here. */
export const ADAPTERS: Readonly<
  Record<Driver, { readonly name: string; readonly detail: string }>
> = {
  brightspace_d2l: {
    name: "Brightspace",
    detail:
      "Courses, assignments, quizzes, submission status, gradebook, announcements, and course files.",
  },
  canvas_lms: {
    name: "Canvas",
    detail: "Courses, assignment deadlines, submissions, released grades, and announcements.",
  },
  moodle_lms: {
    name: "Moodle",
    detail: "Active courses and upcoming deadlines from the Moodle timeline.",
  },
  blackboard_lms: {
    name: "Blackboard",
    detail: "Active courses, gradebook columns, released grades, totals, and announcements.",
  },
  ellucian_banner_ssb: {
    name: "Banner",
    detail:
      "Weekly timetable, rooms, CRNs, exam schedules, official grades, transcript, and holds.",
  },
  peoplesoft_cs: {
    name: "PeopleSoft",
    detail: "Weekly timetable, exam schedules, official grades, holds, and Academic Requirements.",
  },
  uachieve_audit: {
    name: "uAchieve",
    detail: "Degree audit requirement blocks, completed credits, and open progress.",
  },
};

export const DRIVERS = Object.keys(ADAPTERS) as Driver[];

/** The platforms a school runs, once each (PeopleSoft can be both the portal and the audit). */
export function systemNames(u: University): string[] {
  return [...new Set(u.drivers)].map((d) => ADAPTERS[d].name);
}

/** What syncs at a school, e.g. "Coursework, timetable, official grades". */
export function syncedData(u: University): string {
  const c = u.capabilities;
  const text = [
    c.lms && "coursework",
    c.timetable && "timetable",
    c.exams && "exams",
    c.officialGrades && "official grades",
    c.degreeAudit && "degree audit",
  ]
    .filter(Boolean)
    .join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function schoolCount(driver: Driver): number {
  return UNIVERSITIES.filter((u) => u.drivers.includes(driver)).length;
}
