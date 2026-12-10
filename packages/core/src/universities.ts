import type { PlatformDriverKind, UniversityId, UniversityManifestSummary } from "@hayzen/contracts";

export interface BrightspaceDriverConfig {
  readonly driver: "brightspace_d2l";
  readonly origin: string;
  /** Optional text pattern of the SSO button on /d2l/login so Hayzen can auto-initiate SAML. */
  readonly ssoButtonPattern?: string;
  /**
   * Brightspace role ids whose classlist entries name the course instructor (they differ per school).
   * Sync asks only for these roles, so classmates are never read; leave unset to skip the lookup.
   */
  readonly instructorRoleIds?: ReadonlyArray<number>;
}

export interface BannerSsbDriverConfig {
  readonly driver: "ellucian_banner_ssb";
  readonly origin: string;
  /** SSO handoff URL that mints a fresh Banner SESSID from the shared university SSO session. */
  readonly ssoEntryUrl: string;
  /** Base path prefix for Banner SSB procedures, e.g. "/prod". */
  readonly basePath: string;
  /** Path to detailed schedule procedure (default: "bwskfshd.P_CrseSchdDetl"). */
  readonly detailScheduleProc?: string;
  /** Path to final grades term selector (default: "bwskogrd.P_ViewTermGrde"). */
  readonly gradesTermProc?: string;
  /** Path to final grades POST procedure (default: "bwskogrd.P_ViewGrde"). */
  readonly gradesViewProc?: string;
  /** Path to registration status procedure (default: "bwskrsta.P_RegsStatusDisp"). */
  readonly regStatusProc?: string;
  /** Path to holds procedure (default: "bwskoacc.P_ViewHold"). */
  readonly holdsProc?: string;
  /** Optional university-specific exam schedule POST procedure (e.g. Carleton's "pkg_exam_class_list.p_exam_list"). */
  readonly examListProc?: string;
}

export interface UAchieveAuditDriverConfig {
  readonly driver: "uachieve_audit";
  readonly origin: string;
  readonly dashboardUrl: string;
  readonly listPath: string;
  readonly createPath: string;
}

export interface UniversityProfile {
  readonly id: UniversityId;
  readonly name: string;
  readonly shortName: string;
  readonly domain: string;
  readonly brightspaceOrigin: string;
  readonly portalName: string;
  readonly portalUrl: string;
  readonly gpaMaximum: number;
  readonly courseExample: string;
  readonly letterGrades: ReadonlyArray<readonly [string, number]>;
  /** Grade letter → numeric GPA points on this university's scale (used by deterministic CGPA engine). */
  readonly gradePoints: Readonly<Record<string, number>>;
  /** Shared SSO identity provider hostname (when one sign-in unlocks LMS + SIS + Audit). */
  readonly ssoIdpHost?: string;
  readonly lms?: BrightspaceDriverConfig;
  readonly sis?: BannerSsbDriverConfig;
  readonly audit?: UAchieveAuditDriverConfig;
}

const CARLETON_GRADE_POINTS: Readonly<Record<string, number>> = {
  "A+": 12,
  A: 11,
  "A-": 10,
  "B+": 9,
  B: 8,
  "B-": 7,
  "C+": 6,
  C: 5,
  "C-": 4,
  "D+": 3,
  D: 2,
  "D-": 1,
  F: 0,
};

/** uOttawa Academic Regulation A-3.1: there is no B-, C- or D-, and E is worth 1. */
const UOTTAWA_GRADE_POINTS: Readonly<Record<string, number>> = {
  "A+": 10,
  A: 9,
  "A-": 8,
  "B+": 7,
  B: 6,
  "C+": 5,
  C: 4,
  "D+": 3,
  D: 2,
  E: 1,
  F: 0,
};

const BUILTIN_UNIVERSITIES: Record<string, UniversityProfile> = Object.assign(
  Object.create(null) as Record<string, UniversityProfile>,
  {
  carleton: {
    id: "carleton",
    name: "Carleton University",
    shortName: "Carleton",
    domain: "carleton.ca",
    brightspaceOrigin: "https://brightspace.carleton.ca",
    portalName: "Carleton Central",
    portalUrl: "https://central.carleton.ca/",
    gpaMaximum: 12,
    courseExample: "COMP 3005",
    ssoIdpHost: "cufed.carleton.ca",
    letterGrades: [
      ["A+", 90],
      ["A", 85],
      ["A-", 80],
      ["B+", 77],
      ["B", 73],
      ["B-", 70],
      ["C+", 67],
      ["C", 63],
      ["C-", 60],
      ["D+", 57],
      ["D", 53],
      ["D-", 50],
    ],
    gradePoints: CARLETON_GRADE_POINTS,
    lms: {
      driver: "brightspace_d2l",
      origin: "https://brightspace.carleton.ca",
      ssoButtonPattern: "MyCarletonOne",
      instructorRoleIds: [109],
    },
    sis: {
      driver: "ellucian_banner_ssb",
      origin: "https://central.carleton.ca",
      ssoEntryUrl: "https://ssoman.carleton.ca/ssomanager/c/SSB",
      basePath: "/prod",
      detailScheduleProc: "bwskfshd.P_CrseSchdDetl",
      gradesTermProc: "bwskogrd.P_ViewTermGrde",
      gradesViewProc: "bwskogrd.P_ViewGrde",
      regStatusProc: "bwskrsta.P_RegsStatusDisp",
      holdsProc: "bwskoacc.P_ViewHold",
      examListProc: "pkg_exam_class_list.p_exam_list",
    },
    audit: {
      driver: "uachieve_audit",
      origin: "https://carleton.uachieve.com",
      dashboardUrl: "https://carleton.uachieve.com/dashboard",
      listPath: "/selfservice/audit/list.html",
      createPath: "/selfservice/audit/create.html",
    },
  },
  uottawa: {
    id: "uottawa",
    name: "University of Ottawa",
    shortName: "uOttawa",
    domain: "uottawa.ca",
    brightspaceOrigin: "https://uottawa.brightspace.com",
    portalName: "uoZone",
    portalUrl: "https://uozone2.uottawa.ca/",
    gpaMaximum: 10,
    courseExample: "ITI 1120",
    letterGrades: [
      ["A+", 90],
      ["A", 85],
      ["A-", 80],
      ["B+", 75],
      ["B", 70],
      ["C+", 65],
      ["C", 60],
      ["D+", 55],
      ["D", 50],
      ["E", 40],
    ],
    gradePoints: UOTTAWA_GRADE_POINTS,
    lms: {
      driver: "brightspace_d2l",
      origin: "https://uottawa.brightspace.com",
    },
  },
});

export const UNIVERSITIES: Readonly<Record<string, UniversityProfile>> = BUILTIN_UNIVERSITIES;

const RESERVED_PROTOTYPE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function assertHttpsUrl(value: string, field: string): void {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`Invalid URL for ${field}`);
  }
  if (parsed.protocol !== "https:") {
    throw new Error(`${field} must use https://`);
  }
}

/** Register a custom or community-contributed university manifest at runtime. */
export function registerUniversity(profile: UniversityProfile): void {
  if (!profile.id || RESERVED_PROTOTYPE_KEYS.has(profile.id) || !/^[a-z0-9-]+$/.test(profile.id)) {
    throw new Error(`Invalid university id: ${String(profile.id)}`);
  }
  assertHttpsUrl(profile.brightspaceOrigin, "brightspaceOrigin");
  assertHttpsUrl(profile.portalUrl, "portalUrl");
  if (profile.lms) assertHttpsUrl(profile.lms.origin, "lms.origin");
  if (profile.sis) {
    assertHttpsUrl(profile.sis.origin, "sis.origin");
    assertHttpsUrl(profile.sis.ssoEntryUrl, "sis.ssoEntryUrl");
  }
  if (profile.audit) {
    assertHttpsUrl(profile.audit.origin, "audit.origin");
    assertHttpsUrl(profile.audit.dashboardUrl, "audit.dashboardUrl");
  }
  BUILTIN_UNIVERSITIES[profile.id] = profile;
}

export function getUniversity(id: UniversityId = "carleton"): UniversityProfile {
  return (Object.hasOwn(BUILTIN_UNIVERSITIES, id) ? BUILTIN_UNIVERSITIES[id] : undefined) ?? BUILTIN_UNIVERSITIES.carleton!;
}

export function listUniversitySummaries(): UniversityManifestSummary[] {
  return Object.values(BUILTIN_UNIVERSITIES).map((u) => {
    const drivers: PlatformDriverKind[] = [];
    if (u.lms) drivers.push(u.lms.driver);
    if (u.sis) drivers.push(u.sis.driver);
    if (u.audit) drivers.push(u.audit.driver);
    return {
      id: u.id,
      name: u.name,
      shortName: u.shortName,
      domain: u.domain,
      portalName: u.portalName,
      gpaMaximum: u.gpaMaximum,
      drivers,
      capabilities: {
        lms: Boolean(u.lms),
        timetable: Boolean(u.sis),
        exams: Boolean(u.sis?.examListProc),
        officialGrades: Boolean(u.sis),
        degreeAudit: Boolean(u.audit),
        singleSso: Boolean(u.ssoIdpHost && u.lms && u.sis),
      },
    };
  });
}

export function universityLetterGrade(
  percent: number | null,
  universityId: UniversityId = "carleton",
  finalRounding = false,
): string {
  if (percent === null || !Number.isFinite(percent)) return "—";
  const uni = getUniversity(universityId);
  const value = finalRounding && uni.id === "uottawa" ? Math.round(percent) : percent;
  const match = uni.letterGrades.find(([, min]) => value >= min);
  return match ? match[0] : "F";
}

export function isBrightspaceHomeUrl(url: string, universityId: UniversityId): boolean {
  try {
    const uni = getUniversity(universityId);
    const parsed = new URL(url);
    return (
      parsed.protocol === "https:" &&
      parsed.origin === uni.brightspaceOrigin &&
      /^\/d2l\/home(?:\/\d+)?\/?$/.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

export function isBannerHomeUrl(url: string, universityId: UniversityId): boolean {
  try {
    const uni = getUniversity(universityId);
    if (!uni.sis) return false;
    const parsed = new URL(url);
    const base = uni.sis.basePath.replace(/\/+$/, "");
    const inBasePath = parsed.pathname === base || parsed.pathname.startsWith(`${base}/`);
    const isAuthOrLogout =
      /logout|twbkwbis\.p_(?:www|val)login/i.test(parsed.pathname) ||
      /wsignout1\.0|(?:^|[?&])wa=wsignout/i.test(parsed.search);
    return parsed.protocol === "https:" && parsed.origin === uni.sis.origin && inBasePath && !isAuthOrLogout;
  } catch {
    return false;
  }
}
