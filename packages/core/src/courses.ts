import type { ClassMeeting, DueAt, ExamEvent } from "@hayzen/contracts";
import type { ParsedBannerCourseDetail } from "./banner.js";
import { DEFAULT_TIMEZONE, diffCalendarDays, dueCalendarDate, getLocalParts } from "./time.js";

export type AcademicSeason = "winter" | "spring" | "summer" | "fall" | "full_year";

export interface ParsedAcademicTerm {
  readonly season: AcademicSeason;
  readonly year: number;
  readonly endYear?: number;
  readonly label: string;
  readonly termCode?: string;
}

export interface SemesterOrgUnit {
  readonly orgId: string;
  readonly name: string;
  readonly code?: string;
  readonly startDate?: string;
  readonly endDate?: string;
  readonly isActive?: boolean;
}

export interface EnrollmentCandidate {
  readonly orgId: string;
  readonly code: string;
  /** A catalog code verified by the school's enrollment parser. */
  readonly catalogCode?: string;
  /** School-specific term when a raw label means a different season on this campus. */
  readonly academicTerm?: ParsedAcademicTerm;
  readonly name: string;
  readonly term: string;
  readonly canAccess: boolean;
  readonly startDate?: string;
  readonly endDate?: string;
  readonly rawName?: string;
  readonly rawCode?: string;
  readonly orgUnitTypeId?: number;
  readonly isActive?: boolean;
  readonly pinDate?: string;
  readonly semesterId?: string;
  readonly hasGradebook?: boolean;
}

export interface CurrentTermSelectionOptions {
  readonly now?: Date;
  readonly timezone?: string;
  /** Authoritative registered course codes for the active term (e.g. from Banner SIS timetable). */
  readonly registeredCourseCodes?: ReadonlySet<string> | ReadonlyArray<string>;
  /** Parent Semester org units fetched from `/d2l/api/lp/{ver}/enrollments/myenrollments/?orgUnitTypeId=5`. */
  readonly semesters?: ReadonlyArray<SemesterOrgUnit>;
  /** Maximum courses to retain (defaults to 12). */
  readonly maxCourses?: number;
  /** The school's Spring term runs May to August (see `springStartsInMay` in universities.ts). */
  readonly springStartsInMay?: boolean;
  /** The school's course numbers have five digits (see `fiveDigitCourseCodes` in universities.ts). */
  readonly fiveDigitCourseCodes?: boolean;
  /** Keep courses that `registeredCourseCodes` lacks (see `timetableOmitsOnlineCourses` in universities.ts). */
  readonly timetableOmitsOnlineCourses?: boolean;
}

const DAY_MS = 86_400_000;
const PRE_TERM_BUFFER_DAYS = 14;
const POST_TERM_BUFFER_DAYS = 18;
const MAX_SINGLE_TERM_OPEN_END_DAYS = 165;
const MAX_FULL_YEAR_SPAN_DAYS = 330;

/** Prefix words that look like 2–5 letters before a 4-digit year/number but are NOT academic subject codes. */
const NON_SUBJECT_PREFIXES = new Set([
  "FALL",
  "WINT",
  "WINTER",
  "SPR",
  "SPRING",
  "SUM",
  "SUMM",
  "SUMMER",
  "TERM",
  "SEM",
  "YEAR",
  "CRN",
  "SEC",
  "SECT",
  "ORG",
  "CLUB",
  "SOC",
  "TRN",
  "TRAIN",
  "SAND",
  "SBX",
  "DEMO",
  "TEST",
  "DEV",
  "MOD",
  "HUB",
  "HELP",
  "NEWS",
  "INFO",
  "COOP",
  "WHMIS",
  "AODA",
  "FYE",
  "CLASS",
  "ROOM",
  "BLDG",
  "HALL",
  "HTTP",
  "HTTPS",
  "COHORT",
  "ORIENT",
  "ADMIN",
  "STAFF",
  "ALUM",
  "GRAD",
  "CAMP",
  "SAFE",
  "UNIT",
  "WEEK",
  "PART",
  "FORM",
  "SITE",
  "PAGE",
  "GROUP",
  "TEAM",
  "EVENT",
  "GUIDE",
  "COURSE",
]);

/**
 * Shell code prefixes that strongly indicate a non-course Brightspace org unit. COMM with a course number
 * ("COMM 1001") is Communication; with a year ("COMM 2026") it is a community shell.
 */
const NON_COURSE_CODE_PREFIX_RE =
  /^(?:CLUB|ORG|SOC(?![-_\s*](?!20[23]\d)\d{4}(?!\d))|TRN|TRAIN|ORIENT|SANDBOX|SBX|DEV|TEST|DEMO|COMM(?![-_\s*](?!20[23]\d)\d{3,4}(?!\d))|COMMUNITY|HUB|ADVISING|LIB|LIBRARY|SUPPORT|MENTOR|COOP[-_]?INFO|STUDENT[-_]?LIFE|WELLNESS|CAREER|SAFETY|WHMIS|INTEGRITY|HELP[-_]?DESK)(?:[-_:\s*.]|$)/i;

/** Strong non-course phrases that override even incidental code-like substrings. */
const STRONG_NON_COURSE_NAME_RE =
  /\b(?:sandbox|orientation|student society|student club|club shell|student association|student union|student council|academic integrity(?:\s+(?:module|training|tutorial|quiz|workshop|course))?|whmis|health\s+(?:&|and)\s+safety\s+training|brightspace\s+(?:orientation|help|support|training|demo|sandbox)|test\s+course|demo\s+course|advising\s+hub|student\s+hub|resource\s+hub|peer\s+mentorship|career\s+services|accessibility\s+services|library\s+(?:skills|orientation|workshop)|faculty\s+sandbox|first[- ]year\s+mentorship)\b/i;

/** Weaker non-course keywords that disqualify a shell when no valid academic course code exists. */
const WEAK_NON_COURSE_NAME_RE =
  /\b(?:club|society|association|council|committee|union|training|workshop|module|handbook|community|portal|advising|library|wellness|accessibility|mentorship|volunteer|intramural|athletics|residence|housing|co-op\s+prep|career|help\s*desk|info\s+hub|announcements\s+hub)\b/i;

/**
 * U of T codes: "CSC148H1" (St. George), "CSC148H5" (Mississauga), "CSCB09H3" (Scarborough). H is a half
 * course and Y a full one, the digit is the campus, and Quercus can glue the session on ("CSC108H1S").
 */
const UTORONTO_CODE_RE =
  /(?:^|[^A-Za-z0-9])([A-Z]{3}(?:\d{3}|[A-D]\d{2})[HY][135])(?=[FSY]?(?:$|[^A-Za-z0-9]))/;

const LEVEL_LETTER_CODE_RE =
  /(?:^|[^A-Za-z0-9])([A-Z]{3,4})[\s_-]?(\d{4}[CEGTUW])(?=$|[^A-Za-z0-9])/i;

/**
 * Extract a code whose number ends in a level letter, like Ontario Tech's `"CSCI 1060U"`. Used only for
 * schools whose manifest sets `courseLevelLetter`; elsewhere that letter is a section (`"COMP 3005C"`).
 */
export function extractLevelLetterCourseCode(text: string): string | null {
  const m = text.match(LEVEL_LETTER_CODE_RE);
  return m ? `${m[1]} ${m[2]}`.toUpperCase() : null;
}

const LEADING_THREE_DIGIT_CODE_RE =
  /^\s*([A-Z][A-Z&]{1,7}|[A-Z][A-Z&]{0,5}\s+[A-Z][A-Z&]{0,5})\s+(\d{3})(?=$|[^A-Za-z0-9])/;

/**
 * Extract a leading subject and three-digit course number, including spaced, ampersand, longer, or
 * otherwise filtered subjects (UW: `"Q SCI 381 A"`, `"L ARCH 300 A"`, `"INFO 200 A"`, `"E E 215 A"`).
 * Used only for schools whose manifest sets `leadingThreeDigitCode`.
 */
export function extractLeadingThreeDigitCourseCode(text: string): string | null {
  const m = text.match(LEADING_THREE_DIGIT_CODE_RE);
  return m ? `${m[1]!.replace(/\s+/g, " ")} ${m[2]}` : null;
}

/** Letters, then five digits with an optional designation letter; a glued lab or section is left out. */
const FIVE_DIGIT_CODE_RE =
  /(?:^|[^A-Za-z0-9])([A-Z]{2,5})[\s_-]?(\d{5}(?:[A-Z](?=(?:[A-Z]\d*[A-Z]?)?(?:$|[^A-Za-z0-9]))|(?=(?:[A-Z]\d+[A-Z]?)?(?:$|[^A-Za-z0-9]))))/g;

/**
 * Extract a five-digit code, like Sheridan's `"INFO16611L1"` (`"INFO 16611"`) or `"PROG 10004D"`. Used only for
 * schools whose manifest sets `fiveDigitCourseCodes`; elsewhere five digits are a term, section or class number.
 */
export function extractFiveDigitCourseCode(text: string): string | null {
  const source = /\s/.test(text) ? text : text.toUpperCase();
  for (const m of source.matchAll(FIVE_DIGIT_CODE_RE)) {
    const subject = m[1]!;
    const num = m[2]!;
    // A last word like "20269" is a PeopleSoft term, while "PROG 20261 Mobile Web" and "PROG20261_1269" are courses.
    if (/^\s20[23]\d[159]\s*$/.test(source.slice(m.index + m[0].length - num.length - 1))) continue;
    // INFO is a real department here ("INFO 16611").
    if (NON_SUBJECT_PREFIXES.has(subject) && subject !== "INFO") continue;
    return `${subject} ${num}`;
  }
  return null;
}

/** Normalize a course code like `"COMP 3005"` or `"comp-3005"` to `"COMP3005"`. */
export function normalizeCourseCode(code: string): string {
  return code.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
}

/** A letter glued to a four-digit code ("COMP4900D"), or set apart and followed by a break ("COMP 4900 D - Topic"). */
const SECTION_LETTER_RE =
  /(?:^|[^A-Za-z0-9])[A-Z]{2,5}[\s_*-]?\d{4}(?:[_-]?([A-Z])(?=$|[^A-Za-z0-9])|\s([A-Z])(?=\s*(?:$|[-–:(])))/;

/** The section letter in a shell name or code. Null when it has none, or names a lab or tutorial like "L4E". */
export function extractSectionLetter(text: string): string | null {
  const m = text.match(SECTION_LETTER_RE);
  return m?.[1] ?? m?.[2] ?? null;
}

function getEnrollmentSection(e: EnrollmentCandidate): string | null {
  return extractSectionLetter(e.rawName ?? e.name) ?? extractSectionLetter(e.rawCode ?? e.code);
}

/** The lecture section a timetable section belongs to: "D" and its lab "D1" give "D", and "L4E" gives "E". */
function lectureSectionOf(section: string): string | null {
  const m = section
    .trim()
    .toUpperCase()
    .match(/^(?:[LT]\d+([A-Z])|([A-Z])\d*)$/);
  return m?.[1] ?? m?.[2] ?? null;
}

/**
 * A course by its code. A student can take two sections of one code, such as two special topics courses; those are
 * stored as "COMP 4900D" and "COMP 4900E", so a timetable or exam row for "COMP 4900" needs its section too.
 */
export function findCourseByCode<T extends { readonly code: string }>(
  courses: ReadonlyArray<T>,
  code: string,
  section?: string,
): T | undefined {
  const wanted = normalizeCourseCode(code);
  const exact = courses.find((c) => normalizeCourseCode(c.code) === wanted);
  const letter = section ? lectureSectionOf(section) : null;
  if (exact || !letter || !/\D\d{4}$/.test(wanted)) return exact;
  return courses.find((c) => normalizeCourseCode(c.code) === wanted + letter);
}

export interface CompanionShellInfo {
  readonly kind: "Lab" | "Tutorial" | "Seminar";
  readonly section: string;
}

/**
 * Detects whether a Brightspace org unit name/code represents a companion Lab, Tutorial, or Seminar shell
 * (e.g. "SYSC2310L4E Intro to Digital Systems", "COMP 2401 T2", "PHYS 1004 (LAB)") rather than a lecture shell.
 */
export function extractCompanionShellInfo(text: string): CompanionShellInfo | null {
  if (!text) return null;
  // Glued Carleton/Banner lab/tutorial suffix like SYSC2310L4E, COMP3005L1, ECOR1031T2B, INFO16611L1, PROG10004DL1
  const glued = text.match(
    /(?:^|[^A-Za-z0-9])[A-Z]{2,5}[\s_*-]?(?:\d{5}(?:(?![LT]\d|LAB|TUT)[A-Z])?|\d{3,4})([LT]\d+[A-Z]?|LAB\w*|TUT\w*)(?:$|[^A-Za-z0-9])/i,
  );
  if (glued?.[1]) {
    const sec = glued[1].toUpperCase();
    const kind = sec.startsWith("T") ? "Tutorial" : "Lab";
    return { kind, section: sec };
  }
  const separated = text.match(
    /(?:^|[^A-Za-z0-9])[A-Z]{2,5}[\s_*-]?(?:\d{5}[A-Z]?|\d{3,4})[-–:\s*]+(L\d+[A-Z]?|T\d+[A-Z]?|LAB\s*[A-Z0-9]*|TUT(?:ORIAL)?\s*[A-Z0-9]*)(?:$|[^A-Za-z0-9])/i,
  );
  if (separated?.[1]) {
    const sec = separated[1].replace(/\s+/g, "").toUpperCase();
    const kind = sec.startsWith("T") ? "Tutorial" : "Lab";
    return { kind, section: sec };
  }
  if (/\((?:LAB|LABORATORY)\)/i.test(text) || /\blab\s+section\b/i.test(text)) {
    return { kind: "Lab", section: "LAB" };
  }
  if (/\((?:TUT|TUTORIAL)\)/i.test(text) || /\btutorial\s+section\b/i.test(text)) {
    return { kind: "Tutorial", section: "TUT" };
  }
  return null;
}

/**
 * Extract a canonical university course code (e.g. `"COMP 3005"`, `"CS 101"`, `"MATH 135"`, `"PHYS 201A"`)
 * from a Brightspace org unit name or code. Handles glued lab/tutorial/section suffixes like `SYSC2310L4E`.
 * Rejects term/year/club/CRN false positives.
 */
export function extractCourseCode(text: string): string | null {
  if (!text) return null;
  // Checked first: the pattern below would read the section in "CSC207H1Y LEC5101" as the course.
  const utoronto = text.match(UTORONTO_CODE_RE);
  if (utoronto) return utoronto[1]!;
  // Match 2-5 letter department code + 4-digit course number (ignoring glued section/lab suffix like COMP3005A, SYSC2310L4E, COMP2401T2)
  // OR 3-digit course number with optional single letter suffix (e.g. PHYS 201A, CS 101).
  // Asterisk-separated codes (Guelph: "BIOL*1080", "SOC*1100", "HK*2810") keep their asterisk.
  const re =
    /(?:^|[^A-Za-z0-9])([A-Z]{2,5})([\s_*-]?)(\d{4}(?=(?:[LT]\d+[A-Z]?|[A-Z]\d?[A-Z]?)?(?:$|[^A-Za-z0-9]))|\d{3}[A-Z]?(?=$|[^A-Za-z0-9]))/g;
  const upper = text.toUpperCase();
  // First pass: check exact-case uppercase subject codes in the original text to avoid matching normal words like "Fall 2026" or "Lab 101".
  for (const source of [text, upper]) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(source)) !== null) {
      const subject = m[1]!.toUpperCase();
      const sep = m[2]!;
      const num = m[3]!.toUpperCase();
      const isAsteriskSubject =
        sep === "*" && (subject === "SOC" || subject === "COOP") && !/^20[23]\d$/.test(num);
      if (NON_SUBJECT_PREFIXES.has(subject) && !isAsteriskSubject) continue;
      // Avoid matching a bare 4-digit year glued to a generic short word like "FY2026", "CO2026", or "FY*2026"
      if (subject.length <= 2 && (sep === "*" ? /^20[23]\d$/ : /^20\d{2}$/).test(num)) continue;
      return `${subject}${sep === "*" ? "*" : " "}${num}`;
    }
    // If original text had spaces/prose, don't fall back to uppercasing arbitrary lowercase words.
    if (/\s/.test(text)) break;
  }
  return null;
}

/** The first course code in `texts`, reading five-digit codes first at schools that use them. */
export function detectCourseCode(
  texts: ReadonlyArray<string | undefined>,
  fiveDigitCourseCodes = false,
): string | null {
  for (const text of texts) {
    if (!text) continue;
    const code =
      (fiveDigitCourseCodes ? extractFiveDigitCourseCode(text) : null) ?? extractCourseCode(text);
    if (code) return code;
  }
  return null;
}

const WESTERN_ACADEMIC_PREFIXES = new Set(["SOC", "INFO", "COOP"]);

/** Western uses longer subject abbreviations and keeps the course's A/B/F/G/etc. suffix. */
export function extractWesternCourseCode(text: string): string | null {
  const source = /\s/.test(text) ? text : text.toUpperCase();
  for (const match of source.matchAll(
    /(?:^|[^A-Za-z0-9])([A-Z]{2,10})[\s_-]?(\d{4}[A-Z]?)(?=$|[^A-Za-z0-9])/g,
  )) {
    const [, subject, number] = match;
    if (NON_SUBJECT_PREFIXES.has(subject!) && !WESTERN_ACADEMIC_PREFIXES.has(subject!)) continue;
    if (/^20[23]\d$/.test(number!)) continue;
    return `${subject} ${number}`;
  }
  return null;
}

/**
 * McMaster course numbers: "COMPSCI 2ME3", "MATH 1A03", "KINESIOL 1AA3".
 * Multi-term parts keep their A/B suffix.
 */
export const MCMASTER_COURSE_PATTERN = "([A-Z][A-Z&]{1,7})[\\s_*-]?(\\d[A-Z][A-Z0-9]\\d{1,2}[AB]?)";

export function extractMcMasterCourseCode(text: string): string | null {
  const re = new RegExp(
    "(?:^|[^A-Za-z0-9&])" + MCMASTER_COURSE_PATTERN + "(?=$|[^A-Za-z0-9])",
    "g",
  );
  // Avenue writes some subjects with mixed case ("CompSci 2XB3").
  for (const m of text.toUpperCase().matchAll(re)) {
    const subject = m[1]!;
    if (NON_SUBJECT_PREFIXES.has(subject) && subject !== "INFO" && subject !== "COOP") continue;
    return subject + " " + m[2]!;
  }
  return null;
}

/** Waterloo's LEARN org codes end in a term number: "PD1_081_online_1269" is PD 1 in Fall 2026. */
export function extractWaterlooCourseCode(orgCode: string): string | null {
  const match = /^([A-Z]{2,6})(\d{1,4}[A-Z]{0,2})_\w+_1\d{2}[159]$/.exec(orgCode);
  return match && `${match[1]} ${match[2]}`;
}

const SEASON_WORD_MAP: Record<string, AcademicSeason> = {
  fall: "fall",
  autumn: "fall",
  automne: "fall",
  winter: "winter",
  hiver: "winter",
  spring: "spring",
  printemps: "spring",
  summer: "summer",
  ete: "summer",
  été: "summer",
};

const SHORTHAND_SEASON_MAP: Record<string, AcademicSeason> = {
  F: "fall",
  FA: "fall",
  W: "winter",
  WI: "winter",
  SP: "spring",
  S: "summer",
  SU: "summer",
};

function capitalizeSeason(season: AcademicSeason): string {
  if (season === "full_year") return "Full Year";
  return season.charAt(0).toUpperCase() + season.slice(1);
}

/**
 * Parse an academic term from a course name, org unit code, or semester title across university formats:
 * - `"Fall 2026"`, `"Winter Term 2026"`, `"Automne 2026"`, `"2026 Fall"`
 * - `"Fall/Winter 2026-2027"`, `"2026-2027"`, `"2026 Fall-Winter"`
 * - Compact codes: `"F26"`, `"W26"`, `"FA26"`, `"2026F"`, `"2026W"`
 * - Banner 6-digit term codes: `"202630"` (Fall), `"202620"` (Summer), `"202610"` (Winter), `"202609"`, `"202605"`, `"202601"`
 */
export function parseAcademicTerm(text: string): ParsedAcademicTerm | null {
  if (!text) return null;

  // 1. Full-year ranges like "Fall/Winter 2026-2027" or "2026-2027" or "2026/27"
  const fullYear = text.match(/\b(20\d{2})\s*[-/]\s*(?:20)?(\d{2})\b/);
  if (fullYear) {
    const startYear = Number(fullYear[1]);
    const endYear = 2000 + Number(fullYear[2]);
    if (endYear === startYear + 1) {
      return {
        season: "full_year",
        year: startYear,
        endYear,
        label: `${startYear}-${endYear}`,
      };
    }
  }

  // 1b. U of T names a Fall-Winter session by the year it starts ("2026 Fall-Winter").
  const fallWinter = text.match(/(?<![A-Za-z0-9])(20\d{2})\s+Fall[-/]Winter(?![A-Za-z0-9])/i);
  if (fallWinter) {
    const startYear = Number(fallWinter[1]);
    const endYear = startYear + 1;
    return { season: "full_year", year: startYear, endYear, label: `${startYear}-${endYear}` };
  }

  // 2. Explicit season + year (English / French)
  const seasonFirst = text.match(
    /(?<![\p{L}\p{N}])(Fall|Autumn|Automne|Winter|Hiver|Spring|Printemps|Summer|Été|Ete)\s+(?:Term\s+|Semester\s+)?(20\d{2})(?![\p{L}\p{N}])/iu,
  );
  if (seasonFirst) {
    const season = SEASON_WORD_MAP[seasonFirst[1]!.toLowerCase()];
    const year = Number(seasonFirst[2]);
    if (season) {
      return { season, year, label: `${capitalizeSeason(season)} ${year}` };
    }
  }

  // 3. Reversed year + season ("2026 Fall", "2026-Winter")
  const yearFirst = text.match(
    /(?<![\p{L}\p{N}])(20\d{2})[\s_-]+(Fall|Autumn|Automne|Winter|Hiver|Spring|Printemps|Summer|Été|Ete)(?![\p{L}\p{N}])/iu,
  );
  if (yearFirst) {
    const year = Number(yearFirst[1]);
    const season = SEASON_WORD_MAP[yearFirst[2]!.toLowerCase()];
    if (season) {
      return { season, year, label: `${capitalizeSeason(season)} ${year}` };
    }
  }

  // 4. Banner 6-digit term code (e.g. 202630 = Fall 2026, 202620 = Summer 2026, 202610 = Winter 2026)
  const bannerCode = text.match(/(?:^|[^0-9])(20\d{2})(01|05|09|10|20|30)(?=$|[^0-9])/);
  if (bannerCode) {
    const year = Number(bannerCode[1]);
    const suffix = bannerCode[2]!;
    const season: AcademicSeason =
      suffix === "01" || suffix === "10"
        ? "winter"
        : suffix === "05" || suffix === "20"
          ? "summer"
          : "fall";
    return {
      season,
      year,
      label: `${capitalizeSeason(season)} ${year}`,
      termCode: `${year}${suffix}`,
    };
  }

  // 5. Compact codes like "2026F", "2026W", "2026FA", "2026WI", "2026SP", "2026SU"
  const yearShort = text.match(/(?:^|[^A-Za-z0-9])(20\d{2})(FA|WI|SP|SU|F|W|S)(?=$|[^A-Za-z0-9])/i);
  if (yearShort) {
    const year = Number(yearShort[1]);
    const season = SHORTHAND_SEASON_MAP[yearShort[2]!.toUpperCase()];
    if (season) {
      return { season, year, label: `${capitalizeSeason(season)} ${year}` };
    }
  }

  // 6a. Full-year course written with season letters ("F2026/W2027", "F2026-W2027", "F2026-27").
  const seasonRange = text.match(
    /(?:^|[^A-Za-z0-9])FA?(20[23]\d)\s{0,2}[-/]\s{0,2}(?:WI?)?(20[23]\d|[23]\d)(?=$|[^A-Za-z0-9])/,
  );
  if (seasonRange) {
    const startYear = Number(seasonRange[1]);
    const endYear =
      seasonRange[2]!.length === 2 ? 2000 + Number(seasonRange[2]) : Number(seasonRange[2]);
    if (endYear === startYear + 1) {
      return { season: "full_year", year: startYear, endYear, label: `${startYear}-${endYear}` };
    }
  }

  // 6b. Season letter + full year ending the name, as uOttawa writes it ("MAT1341 - ... - W2027").
  const seasonYear = text.match(/(?:^|[^A-Za-z0-9])(FA|WI|SP|SU|F|W|S)(20[23]\d)\s*$/);
  if (seasonYear) {
    const season = SHORTHAND_SEASON_MAP[seasonYear[1]!.toUpperCase()];
    const year = Number(seasonYear[2]);
    if (season) {
      return { season, year, label: `${capitalizeSeason(season)} ${year}` };
    }
  }

  // 7. PeopleSoft term code ending a course name: year + 1 (Winter), 5 (Spring/Summer), 9 (Fall),
  //    e.g. uOttawa "BIO1130 A00 Organismal Biology II [ LEC ] 20269". Only as the last token, so a
  //    five-digit section or class number elsewhere in a name is never read as a term.
  const psCode = text.match(/(?:^|[\s\]])(20[23]\d)([159])\s*$/);
  if (psCode) {
    const year = Number(psCode[1]);
    const season: AcademicSeason =
      psCode[2] === "1" ? "winter" : psCode[2] === "5" ? "summer" : "fall";
    return { season, year, label: `${capitalizeSeason(season)} ${year}` };
  }

  // 8. Compact codes like "F26", "W26", "S26", "FA26", "WI26", "SP26", "SU26" (only 2020-2039)
  const shortYear = text.match(/(?:^|[^A-Za-z0-9])(FA|WI|SP|SU|F|W|S)(2\d|3\d)(?=$|[^A-Za-z0-9])/);
  if (shortYear) {
    const season = SHORTHAND_SEASON_MAP[shortYear[1]!.toUpperCase()];
    const year = 2000 + Number(shortYear[2]);
    if (season) {
      return { season, year, label: `${capitalizeSeason(season)} ${year}` };
    }
  }

  return null;
}

/**
 * Determine whether a parsed academic term is current, past, or future relative to `now`.
 * Handles both Canadian (Winter/Summer/Fall) and US (Spring/Summer/Fall) calendars.
 */
export function classifyTermRelativeToDate(
  term: ParsedAcademicTerm,
  now: Date,
  tz = DEFAULT_TIMEZONE,
  buffered = true,
  springStartsInMay = false,
): "current" | "past" | "future" {
  const today = getLocalParts(now, tz).date;
  let startDate: string;
  let endDate: string;

  switch (term.season) {
    case "fall":
      startDate = `${term.year}-09-01`;
      endDate = `${term.year}-12-31`;
      break;
    case "winter":
      startDate = `${term.year}-01-01`;
      endDate = `${term.year}-04-30`;
      break;
    case "spring":
      // Covers both US Jan–May Spring semester and Canadian May–Jun Spring term, unless the school runs it May–Aug
      startDate = `${term.year}-${springStartsInMay ? "05-01" : "01-01"}`;
      endDate = `${term.year}-${springStartsInMay ? "08-31" : "06-30"}`;
      break;
    case "summer":
      startDate = `${term.year}-05-01`;
      endDate = `${term.year}-08-31`;
      break;
    case "full_year":
      startDate = `${term.year}-09-01`;
      endDate = `${term.endYear ?? term.year + 1}-04-30`;
      break;
  }

  const daysUntilStart = diffCalendarDays(today, startDate);
  const daysUntilEnd = diffCalendarDays(today, endDate);

  if (daysUntilStart > (buffered ? PRE_TERM_BUFFER_DAYS : 0)) return "future";
  if (daysUntilEnd < -(buffered ? POST_TERM_BUFFER_DAYS : 0)) return "past";
  return "current";
}

const TERM_START: Readonly<Record<AcademicSeason, string>> = {
  winter: "01-01",
  spring: "01-01",
  summer: "05-01",
  fall: "09-01",
  full_year: "09-01",
};
/** September 1 to January 1: a full-year course listed under Winter keeps the work it had in Fall. */
const LEFTOVER_DATE_DAYS = 122;

/**
 * True when a past date is from an earlier offering of the course. Instructors copy a course into the new term's
 * shell, and it keeps last year's dates until they change them.
 */
export function isLeftoverDate(due: DueAt, courseTerm: string, now: Date): boolean {
  const term = parseAcademicTerm(courseTerm);
  const date = dueCalendarDate(due);
  if (!term || date >= getLocalParts(now, due.tz).date) return false;
  const start = `${term.year}-${TERM_START[term.season]}`;
  return diffCalendarDays(date, start) > LEFTOVER_DATE_DAYS;
}

export type DateWindowStatus = "current" | "past" | "future" | "evergreen" | "unknown";

function parseIsoMs(iso?: string): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Classify an enrollment or semester's Access StartDate/EndDate window relative to `now`.
 * Detects evergreen shells (>330-day span) and stale past offerings with `EndDate: null`.
 */
export function classifyDateWindow(
  startDate: string | undefined,
  endDate: string | undefined,
  now: Date,
  parsedTerm?: ParsedAcademicTerm | null,
): DateWindowStatus {
  const startMs = parseIsoMs(startDate);
  const endMs = parseIsoMs(endDate);
  if (startMs === null && endMs === null) return "unknown";

  const nowMs = now.getTime();
  const preBufferMs = PRE_TERM_BUFFER_DAYS * DAY_MS;
  const postBufferMs = POST_TERM_BUFFER_DAYS * DAY_MS;

  if (startMs !== null && endMs !== null) {
    const spanDays = (endMs - startMs) / DAY_MS;
    if (spanDays > MAX_FULL_YEAR_SPAN_DAYS) return "evergreen";
    if (nowMs < startMs - preBufferMs) return "future";
    if (nowMs > endMs + postBufferMs) return "past";
    return "current";
  }

  if (endMs !== null) {
    return nowMs > endMs + postBufferMs ? "past" : "current";
  }

  // Only startDate is present (very common in Brightspace when old courses leave EndDate null!)
  if (startMs !== null) {
    if (nowMs < startMs - preBufferMs) return "future";
    const ageDays = (nowMs - startMs) / DAY_MS;
    const maxAgeDays =
      parsedTerm?.season === "full_year" ? MAX_FULL_YEAR_SPAN_DAYS : MAX_SINGLE_TERM_OPEN_END_DAYS;
    if (ageDays > maxAgeDays) return "past";
    return "current";
  }

  return "unknown";
}

/**
 * Pick the active parent Semester org unit (D2L `orgUnitTypeId=5`) containing `now`.
 */
export function pickCurrentSemesterOrgUnit(
  semesters: ReadonlyArray<SemesterOrgUnit>,
  now: Date = new Date(),
  tz = DEFAULT_TIMEZONE,
  springStartsInMay = false,
): SemesterOrgUnit | null {
  const active = semesters.filter((s) => s.isActive !== false);
  const pool = active.length > 0 ? active : [...semesters];
  if (pool.length === 0) return null;

  const scored = pool
    .map((s) => {
      const term = parseAcademicTerm(`${s.name} ${s.code ?? ""}`);
      const win = classifyDateWindow(s.startDate, s.endDate, now, term);
      const termRel = term
        ? classifyTermRelativeToDate(term, now, tz, true, springStartsInMay)
        : null;
      let score =
        term && classifyTermRelativeToDate(term, now, tz, false, springStartsInMay) === "current"
          ? 300
          : 0;
      if (win === "current") score += 100;
      else if (win === "past" || win === "future" || win === "evergreen") score -= 100;
      if (termRel === "current") score += 60;
      else if (termRel === "past" || termRel === "future") score -= 60;
      if (s.isActive === true) score += 10;
      return { s, score, startMs: parseIsoMs(s.startDate) ?? 0 };
    })
    .filter((x) => x.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.startMs - a.startMs ||
        (Number(b.s.orgId) || 0) - (Number(a.s.orgId) || 0) ||
        b.s.orgId.localeCompare(a.s.orgId),
    );

  return scored[0]?.s ?? null;
}

/**
 * Heuristic check for whether a Brightspace org unit represents an actual academic course
 * rather than a club, society, orientation, training, advising hub, or sandbox shell.
 */
export function isLikelyAcademicCourse(
  e: EnrollmentCandidate,
  fiveDigitCourseCodes = false,
): boolean {
  if (e.orgUnitTypeId !== undefined && e.orgUnitTypeId !== 3) return false;
  if (e.hasGradebook === false) return false;

  const rawName = e.rawName ?? e.name;
  const rawCode = e.rawCode ?? e.code;

  // COMM is a community shell unless a five-digit course number follows ("COMM 19999").
  const isCommCourse = fiveDigitCourseCodes && /^\s*COMM[\s._:-]{0,3}\d{5}/i.test(rawCode);
  if (rawCode && !isCommCourse && NON_COURSE_CODE_PREFIX_RE.test(rawCode.trim())) return false;
  if (STRONG_NON_COURSE_NAME_RE.test(rawName)) return false;

  if (e.catalogCode || detectCourseCode([rawName, rawCode, e.code], fiveDigitCourseCodes))
    return true;

  // No standard academic course code detected: reject weak non-course shells (clubs, hubs, training)
  if (WEAK_NON_COURSE_NAME_RE.test(rawName)) return false;

  // Allow non-standard university course naming ONLY if it has a bounded term window or semester parent
  const term = parseAcademicTerm(`${rawName} ${rawCode} ${e.term}`);
  const hasBoundedDates = Boolean(e.startDate && e.endDate);
  if (e.semesterId && (term || hasBoundedDates)) return true;
  if (term && hasBoundedDates) return true;

  return false;
}

/**
 * Extract the set of normalized course codes currently registered in the active term
 * from Banner SIS timetable meetings, parsed detail courses, and/or current exams.
 * Ignores stale meetings from past terms so outdated SIS data never hides current courses.
 */
export function extractRegisteredCourseCodes(input: {
  readonly meetings?: ReadonlyArray<ClassMeeting>;
  readonly detailCourses?: ReadonlyArray<ParsedBannerCourseDetail>;
  readonly exams?: ReadonlyArray<ExamEvent>;
  readonly now?: Date;
  readonly tz?: string;
}): Set<string> {
  const codes = new Set<string>();
  const now = input.now ?? new Date();
  const tz = input.tz ?? DEFAULT_TIMEZONE;
  const today = getLocalParts(now, tz).date;

  const month = Number(today.slice(5, 7));
  const termStart = today.slice(0, 5) + (month < 5 ? "01-01" : month < 9 ? "05-01" : "09-01");
  const dateRangeOverlapsNow = (startDate?: string, endDate?: string): boolean => {
    if (endDate && endDate < termStart) return false;
    if (!startDate && !endDate) return true;
    if (startDate && diffCalendarDays(today, startDate) > PRE_TERM_BUFFER_DAYS + 14) return false;
    // Allow up to 35 days after last day of classes for final exam period
    if (endDate && diffCalendarDays(today, endDate) < -35) return false;
    return true;
  };

  if (input.detailCourses && input.detailCourses.length > 0) {
    for (const c of input.detailCourses) {
      if (/drop|withdraw|cancel/i.test(c.status)) continue;
      const term = parseAcademicTerm(c.termLabel);
      if (term && classifyTermRelativeToDate(term, now, tz, false) !== "current") continue;
      const norm = normalizeCourseCode(c.courseCode);
      if (norm) codes.add(norm);
    }
    if (codes.size > 0) return codes;
  }

  if (input.meetings && input.meetings.length > 0) {
    const dated = input.meetings.filter((m) => m.startDate || m.endDate);
    const activeMeetings =
      dated.length > 0
        ? input.meetings.filter((m) => dateRangeOverlapsNow(m.startDate, m.endDate))
        : input.meetings;
    for (const m of activeMeetings) {
      if (m.courseCode) {
        const norm = normalizeCourseCode(m.courseCode);
        if (norm) codes.add(norm);
      }
    }
  }

  if (input.exams && input.exams.length > 0) {
    for (const ex of input.exams) {
      // Exam within ~120 days of today belongs to the active term
      const delta = diffCalendarDays(today, ex.date);
      if (ex.date >= termStart && delta >= -21 && delta <= 125) {
        const norm = normalizeCourseCode(ex.courseCode);
        // "COMP 4900D" is section D of COMP 4900, which is the code a course shell gives.
        const sec = (ex.section ?? "").trim().toUpperCase();
        const named = Boolean(sec) && /\d{4}[A-Z]$/.test(norm) && norm.endsWith(sec);
        if (norm) codes.add(named ? norm.slice(0, -1) : norm);
      }
    }
  }

  return codes;
}

function getEnrollmentTerm(e: EnrollmentCandidate): ParsedAcademicTerm | null {
  return (
    e.academicTerm ??
    parseAcademicTerm(e.rawName ?? "") ??
    parseAcademicTerm(e.rawCode ?? "") ??
    parseAcademicTerm(e.term) ??
    parseAcademicTerm(e.name)
  );
}

function getEnrollmentNormalizedCode(
  e: EnrollmentCandidate,
  fiveDigitCourseCodes: boolean,
): string {
  const extracted =
    e.catalogCode ?? detectCourseCode([e.rawName, e.rawCode, e.code], fiveDigitCourseCodes);
  return normalizeCourseCode(extracted ?? e.code);
}

function rankCandidate(
  e: EnrollmentCandidate,
  now: Date,
  tz: string,
  currentSemesterId: string | null,
  registeredSet: ReadonlySet<string>,
  springStartsInMay: boolean,
  fiveDigitCourseCodes: boolean,
): number {
  let score = 0;
  const normCode = getEnrollmentNormalizedCode(e, fiveDigitCourseCodes);
  const term = getEnrollmentTerm(e);
  const win = classifyDateWindow(e.startDate, e.endDate, now, term);
  const termRel = term ? classifyTermRelativeToDate(term, now, tz, true, springStartsInMay) : null;

  if (registeredSet.size > 0 && registeredSet.has(normCode)) score += 1000;
  if (currentSemesterId && e.semesterId === currentSemesterId) score += 400;
  if (win === "current") score += 200;
  else if (win === "unknown") score += 20;
  else if (win === "future") score -= 150;
  else if (win === "past" || win === "evergreen") score -= 300;

  if (termRel === "current") score += 150;
  else if (termRel === "future") score -= 120;
  else if (termRel === "past") score -= 250;

  if (e.isActive === true) score += 25;
  if (e.pinDate) score += 15;
  // Prefer the main lecture shell over a companion Lab/Tutorial shell (e.g. SYSC 2310 over SYSC2310L4E)
  const isCompanion = Boolean(
    extractCompanionShellInfo(e.rawName ?? e.name) ??
    extractCompanionShellInfo(e.rawCode ?? e.code),
  );
  if (!isCompanion) score += 40;
  return score;
}

function compareCandidates(
  a: EnrollmentCandidate,
  b: EnrollmentCandidate,
  now: Date,
  tz: string,
  currentSemesterId: string | null,
  registeredSet: ReadonlySet<string>,
  springStartsInMay: boolean,
  fiveDigitCourseCodes: boolean,
): number {
  const rankDiff =
    rankCandidate(
      b,
      now,
      tz,
      currentSemesterId,
      registeredSet,
      springStartsInMay,
      fiveDigitCourseCodes,
    ) -
    rankCandidate(
      a,
      now,
      tz,
      currentSemesterId,
      registeredSet,
      springStartsInMay,
      fiveDigitCourseCodes,
    );
  if (rankDiff !== 0) return rankDiff;

  const startDiff = (parseIsoMs(b.startDate) ?? 0) - (parseIsoMs(a.startDate) ?? 0);
  if (startDiff !== 0) return startDiff;

  const endDiff = (parseIsoMs(b.endDate) ?? 0) - (parseIsoMs(a.endDate) ?? 0);
  if (endDiff !== 0) return endDiff;

  return (Number(b.orgId) || 0) - (Number(a.orgId) || 0) || b.orgId.localeCompare(a.orgId);
}

/**
 * Deterministically select ONLY the courses a student is taking in the current academic term.
 *
 * Rules (universal across universities — never hardcoded to specific course codes):
 * 1. Exclude inaccessible, inactive (`IsActive: false`), non-Course-Offering (`Type.Id !== 3`), or no-gradebook org units.
 * 2. When Banner SIS registered course codes are available for the active term, prefer and cross-check against them.
 * 3. Filter out non-course shells (clubs, orientation, training, advising hubs, evergreen sandboxes).
 * 4. Filter to the current term using parent Semester org unit (`orgUnitTypeId=5`), Access StartDate/EndDate window,
 *    and parsed academic term relative to `now` (excluding past semesters and pre-enrolled future semesters).
 * 5. Deduplicate retakes by normalized course code, keeping ONLY the current-term offering. Two current sections with
 *    different section letters (special topics "COMP4900D" and "COMP4900E") are two courses. A shell marked as a
 *    lab counts as one only when its title differs too; Carleton marks some lecture sections "(LAB)".
 */
export function selectCurrentTermCourses<T extends EnrollmentCandidate>(
  enrollments: ReadonlyArray<T>,
  options: CurrentTermSelectionOptions = {},
): T[] {
  const now = options.now ?? new Date();
  const tz = options.timezone ?? DEFAULT_TIMEZONE;
  const springStartsInMay = options.springStartsInMay ?? false;
  const fiveDigitCourseCodes = options.fiveDigitCourseCodes ?? false;
  const maxCourses = options.maxCourses ?? 12;

  // 1. Deduplicate by orgId and enforce hard eligibility
  const byOrgId = new Map<string, T>();
  for (const e of enrollments) {
    if (!e.canAccess) continue;
    if (e.isActive === false) continue;
    if (e.orgUnitTypeId !== undefined && e.orgUnitTypeId !== 3) continue;
    if (e.hasGradebook === false) continue;
    if (!byOrgId.has(e.orgId)) byOrgId.set(e.orgId, e);
  }
  const eligible = [...byOrgId.values()];
  if (eligible.length === 0) return [];

  const registeredSet = new Set<string>(
    options.registeredCourseCodes
      ? [...options.registeredCourseCodes].map(normalizeCourseCode).filter(Boolean)
      : [],
  );

  const currentSemester = options.semesters
    ? pickCurrentSemesterOrgUnit(options.semesters, now, tz, springStartsInMay)
    : null;
  const currentSemesterId = currentSemester?.orgId ?? null;

  const isExplicitlyPastOrFuture = (e: T): boolean => {
    if (currentSemesterId && e.semesterId && e.semesterId !== currentSemesterId) return true;
    const term = getEnrollmentTerm(e);
    const win = classifyDateWindow(e.startDate, e.endDate, now, term);
    const termRel = term
      ? classifyTermRelativeToDate(term, now, tz, true, springStartsInMay)
      : null;

    if (win === "evergreen") return true;
    if (win === "past" || win === "future") return true;
    if (termRel === "past" || termRel === "future") {
      // Only let an explicit active date window override a misleading title tag if bounded
      if (win !== "current") return true;
    }
    return false;
  };

  const isExplicitlyCurrent = (e: T): boolean => {
    if (currentSemesterId && e.semesterId === currentSemesterId) return true;
    const term = getEnrollmentTerm(e);
    const win = classifyDateWindow(e.startDate, e.endDate, now, term);
    const termRel = term
      ? classifyTermRelativeToDate(term, now, tz, true, springStartsInMay)
      : null;

    if (win === "evergreen" || win === "past" || win === "future") return false;
    if (termRel === "past" || termRel === "future") return false;
    return win === "current" || termRel === "current";
  };

  const semesterTerms = new Map(
    options.semesters?.map((s) => [s.orgId, parseAcademicTerm(s.name + " " + (s.code ?? ""))]),
  );
  const termOf = (e: T) => getEnrollmentTerm(e) ?? semesterTerms.get(e.semesterId ?? "");
  const academic = eligible.filter((e) => isLikelyAcademicCourse(e, fiveDigitCourseCodes));
  const strict = academic.filter((e) => {
    const term = termOf(e);
    return (
      term &&
      classifyTermRelativeToDate(term, now, tz, false, springStartsInMay) === "current" &&
      !["evergreen", "past", "future"].includes(
        classifyDateWindow(e.startDate, e.endDate, now, term),
      )
    );
  });
  const hasSeason = strict.some((e) => termOf(e)?.season !== "full_year");
  const inSession = new Set(strict);
  const candidates = hasSeason ? academic.filter((e) => !termOf(e) || inSession.has(e)) : academic;
  let pool = candidates.filter(
    (e) =>
      registeredSet.has(getEnrollmentNormalizedCode(e, fiveDigitCourseCodes)) &&
      !isExplicitlyPastOrFuture(e),
  );

  // An annual registration alone cannot identify the incoming season for rollover.
  if (!pool.length || (hasSeason && pool.every((e) => termOf(e)?.season === "full_year"))) {
    const currentExplicit = candidates.filter((e) => isExplicitlyCurrent(e));

    if (currentExplicit.length > 0) {
      pool = currentExplicit;
    } else {
      // No enrollment had explicit dates or term labels matching `now`.
      // Exclude anything explicitly past/future/evergreen; keep undated academic courses only if none had temporal metadata.
      const nonExpired = candidates.filter((e) => !isExplicitlyPastOrFuture(e));
      pool = nonExpired;
    }
  }

  if (options.timetableOmitsOnlineCourses) pool.push(...strict.filter((e) => !pool.includes(e)));
  pool.push(...strict.filter((e) => termOf(e)?.season === "full_year" && !pool.includes(e)));

  // 4. Deduplicate retakes / duplicate shells by normalized course code (keep best current-term offering)
  const sorted = [...pool].sort((a, b) =>
    compareCandidates(
      a,
      b,
      now,
      tz,
      currentSemesterId,
      registeredSet,
      springStartsInMay,
      fiveDigitCourseCodes,
    ),
  );
  const keptByCode = new Map<string, T[]>();
  const isOtherSection = (e: T, kept: ReadonlyArray<T>): boolean => {
    const section = getEnrollmentSection(e);
    const isLab = Boolean(
      extractCompanionShellInfo(e.rawName ?? e.name) ??
      extractCompanionShellInfo(e.rawCode ?? e.code),
    );
    return (
      section !== null &&
      isExplicitlyCurrent(e) &&
      kept.every((k) => {
        const other = getEnrollmentSection(k);
        return other !== null && other !== section && (!isLab || k.name !== e.name);
      })
    );
  };
  const deduped: T[] = [];
  for (const e of sorted) {
    const normCode = getEnrollmentNormalizedCode(e, fiveDigitCourseCodes);
    const kept = normCode ? keptByCode.get(normCode) : undefined;
    if (kept && !isOtherSection(e, kept)) continue;
    if (normCode) keptByCode.set(normCode, [...(kept ?? []), e]);
    deduped.push(e);
    if (deduped.length >= maxCourses) break;
  }

  return deduped;
}

export interface GroupedCourseSelection<T extends EnrollmentCandidate> {
  readonly primary: T;
  readonly companions: ReadonlyArray<T>;
  /** Set only when the student takes another section of the same code this term. */
  readonly section?: string;
}

/**
 * Selects current-term courses like `selectCurrentTermCourses`, AND attaches any current-term
 * companion Lab/Tutorial Brightspace shells (e.g. `34477.202630` / `SYSC2310L4E`) to their parent
 * lecture course (`SYSC 2310`) so students get ONE clean course card with all labs included.
 */
export function selectCurrentTermCourseGroups<T extends EnrollmentCandidate>(
  enrollments: ReadonlyArray<T>,
  options: CurrentTermSelectionOptions = {},
): GroupedCourseSelection<T>[] {
  const primaries = selectCurrentTermCourses(enrollments, options);
  if (primaries.length === 0) return [];
  const fiveDigitCourseCodes = options.fiveDigitCourseCodes ?? false;

  type Group = GroupedCourseSelection<T> & { companions: T[]; section?: string };
  const primariesByCode = new Map<string, Group[]>();
  const primaryOrgIds = new Set<string>();
  const groups: Group[] = [];

  for (const p of primaries) {
    const g: Group = { primary: p, companions: [] };
    groups.push(g);
    primaryOrgIds.add(p.orgId);
    const code = getEnrollmentNormalizedCode(p, fiveDigitCourseCodes);
    if (code) primariesByCode.set(code, [...(primariesByCode.get(code) ?? []), g]);
  }
  for (const same of primariesByCode.values()) {
    if (same.length < 2) continue;
    for (const g of same) g.section = getEnrollmentSection(g.primary)!;
  }

  const now = options.now ?? new Date();
  const tz = options.timezone ?? DEFAULT_TIMEZONE;
  const springStartsInMay = options.springStartsInMay ?? false;
  const currentSemester = options.semesters
    ? pickCurrentSemesterOrgUnit(options.semesters, now, tz, springStartsInMay)
    : null;
  const currentSemesterId = currentSemester?.orgId ?? null;

  for (const e of enrollments) {
    if (primaryOrgIds.has(e.orgId)) continue;
    if (!e.canAccess || e.isActive === false) continue;
    if (e.orgUnitTypeId !== undefined && e.orgUnitTypeId !== 3) continue;
    const companionInfo =
      extractCompanionShellInfo(e.rawName ?? e.name) ??
      extractCompanionShellInfo(e.rawCode ?? e.code);
    if (!companionInfo) continue;

    // Only attach companion shells from the same active term
    if (currentSemesterId && e.semesterId && e.semesterId !== currentSemesterId) continue;
    const term = getEnrollmentTerm(e);
    const win = classifyDateWindow(e.startDate, e.endDate, now, term);
    const termRel = term
      ? classifyTermRelativeToDate(term, now, tz, true, springStartsInMay)
      : null;
    if (win === "past" || win === "future" || win === "evergreen") continue;
    if ((termRel === "past" || termRel === "future") && win !== "current") continue;

    const code = getEnrollmentNormalizedCode(e, fiveDigitCourseCodes);
    const parents = (code ? primariesByCode.get(code) : undefined) ?? [];
    const lecture = lectureSectionOf(companionInfo.section);
    const parent = parents.find((g) => g.section === lecture) ?? parents[0];
    const parentTerm = parent && getEnrollmentTerm(parent.primary);
    if (
      term &&
      parentTerm &&
      term.season !== "full_year" &&
      parentTerm.season !== "full_year" &&
      term.label !== parentTerm.label
    )
      continue;
    if (parent && !parent.companions.some((c) => c.orgId === e.orgId)) {
      parent.companions.push(e);
    }
  }

  return groups;
}
