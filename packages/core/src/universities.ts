import { matchesPeopleSoftComponentBase } from "./peoplesoft.js";
import { isSupportedTimezone } from "./time.js";
import type {
  PlatformDriverKind,
  UniversityId,
  UniversityManifestSummary,
} from "@hayzen/contracts";

export interface BrightspaceDriverConfig {
  readonly driver: "brightspace_d2l";
  readonly origin: string;
  /** Optional text pattern of the SSO button on /d2l/login so Hayzen can auto-initiate SAML. */
  readonly ssoButtonPattern?: string;
  /**
   * Separate HTTPS sign-in page that starts the university's SSO, when the Brightspace login page
   * itself does not (McMaster's Avenue to Learn front page).
   */
  readonly ssoEntryUrl?: string;
  /**
   * Brightspace role ids whose classlist entries name the course instructor (they differ per school).
   * Sync asks only for these roles, so classmates are never read; leave unset to skip the lookup.
   */
  readonly instructorRoleIds?: ReadonlyArray<number>;
  /** Course numbers have five digits (Sheridan: "INFO 16611"); elsewhere those are terms, sections or class numbers. */
  readonly fiveDigitCourseCodes?: boolean;
}

export interface CanvasDriverConfig {
  readonly driver: "canvas_lms";
  readonly origin: string;
  /** Default IANA zone when Canvas omits the course's time zone. */
  readonly timeZone: string;
  /** Canvas terms that hold training and resource sites rather than classes. */
  readonly skipTerms?: ReadonlyArray<string>;
  /** Four-digit course numbers end in a level letter that is part of the code (Ontario Tech: "CSCI 1060U"). */
  readonly courseLevelLetter?: boolean;
  /** Leading subject (including spaces or longer abbreviations) plus a three-digit number (UW: "Q SCI 381", "E E 215"). */
  readonly leadingThreeDigitCode?: boolean;
}

export interface MoodleDriverConfig {
  readonly driver: "moodle_lms";
  readonly origin: string;
  /** Installation prefix such as "/moodle"; omit when Moodle is at the origin root. */
  readonly basePath?: string;
  readonly timeZone: string;
  /** Use a leading course code and dated term in Moodle titles to match the SIS timetable. */
  readonly courseDetailsInTitle?: boolean;
}

export interface BlackboardDriverConfig {
  readonly driver: "blackboard_lms";
  readonly origin: string;
  /** Default IANA zone for due dates reported by Blackboard Learn. */
  readonly timeZone: string;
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
  /** Page to enter through when the site denies a session that starts at `listPath` (the default). */
  readonly entryPath?: string;
  readonly listPath: string;
}

/**
 * Oracle PeopleSoft Campus Solutions student self-service (e.g. uOttawa uoCampus).
 * Components are addressed as `${origin}${componentBase}${component}`.
 */
export interface PeopleSoftCsDriverConfig {
  readonly driver: "peoplesoft_cs";
  readonly origin: string;
  /** Content-servlet prefix that serves bare component HTML, e.g. "/psc/csprpr9www/EMPLOYEE/SA/c/". */
  readonly componentBase: string;
  /** Student Center: where sign-in lands, and the source of the Holds box. */
  readonly studentCenter?: string;
  /** My Class Schedule (list view), e.g. "SA_LEARNER_SERVICES.SSR_SSENRL_LIST.GBL". */
  readonly classSchedule: string;
  /** My Exam Schedule; leave unset when the school does not publish exams there. */
  readonly examSchedule?: string;
  /** My Course History: every graded course in one page, used for the transcript and CGPA. */
  readonly courseHistory?: string;
  /** Posted grades, one page per academic session in its dropdown. */
  readonly postedGrades?: string;
  /** The standard View My Grades page: a term list, then one page per term. Read when the two above are unset. */
  readonly termGrades?: string;
  /** Fluid View Grades page with Sheridan's program, professional and breadth GPAs. */
  readonly programGrades?: string;
  readonly academicProgram?: string;
  readonly progressionReport?: string;
  /** Standalone Holds component when the Student Center home page has no holds box. */
  readonly holdsPage?: string;
  /**
   * URL that starts single sign-on when a bare component URL does not (TMU's PeopleSoft only
   * accepts a CAS service ticket handed to its launch script). Must be on `origin` or on the
   * university's `ssoIdpHost`, except Sheridan's pinned myStudentCentre launch URL.
   * Defaults to the Student Center.
   */
  readonly ssoEntryUrl?: string;
}

/** PeopleSoft Academic Advisement ("My Academic Requirements") as the degree audit. */
export interface PeopleSoftAdvisementDriverConfig {
  readonly driver: "peoplesoft_cs";
  readonly origin: string;
  readonly componentBase: string;
  readonly academicRequirements: string;
  /** A page that makes the student accept a notice before the report opens. Needs their agreement in Hayzen first. */
  readonly notice?: AuditNotice;
}

export interface AuditNotice {
  /** Id of the school's button that accepts the notice. */
  readonly button: string;
  /** What that button says. */
  readonly buttonLabel: string;
  /** Id of the element that holds the notice, in window win0. */
  readonly area: string;
  /** The whole notice, word for word, one paragraph per line. Changing it asks every student again. */
  readonly text: string;
  /** Links inside the notice, by their text. The student needs them to read what they agree to. */
  readonly links?: ReadonlyArray<{ readonly label: string; readonly url: string }>;
  /** Other text the page is known to show, such as its title. Anything not listed counts as a change. */
  readonly pageText?: ReadonlyArray<string>;
}

export type SisDriverConfig = BannerSsbDriverConfig | PeopleSoftCsDriverConfig;
export type AuditDriverConfig = UAchieveAuditDriverConfig | PeopleSoftAdvisementDriverConfig;

export interface UniversityProfile {
  readonly id: UniversityId;
  readonly name: string;
  readonly shortName: string;
  readonly domain: string;
  readonly brightspaceOrigin?: string;
  readonly portalName: string;
  readonly portalUrl: string;
  readonly gpaMaximum: number;
  readonly courseExample: string;
  /** Percentage cutoffs, highest first. Leave empty when the university has no common cutoffs. */
  readonly letterGrades: ReadonlyArray<readonly [string, number]>;
  /** Grade letter → numeric GPA points on this university's scale (used by deterministic CGPA engine). */
  readonly gradePoints: Readonly<Record<string, number>>;
  /** Final grades that earn no credit (default: F only). */
  readonly failingGrades?: ReadonlyArray<string>;
  /** Non-letter failing grades that still count in the GPA at 0 points (uOttawa: EIN, ABS). */
  readonly zeroPointGrades?: ReadonlyArray<string>;
  /** Designations that earn credit but stay out of the GPA, beyond S, P and CR (TMU: PSD, CRT). */
  readonly creditGrades?: ReadonlyArray<string>;
  /**
   * The school gives final grades as numbers out of 100 and averages those numbers, with no letters. Set
   * `gpaMaximum: 100` and `letterGrades: []`, and keep `gradePoints` for the other grades that count in the average
   * (WF as 32). A number below `passMark` counts but earns no credit. When set, `averageFloor`
   * raises marks below that threshold for average calculations only.
   */
  readonly percentGrades?: { readonly passMark: number; readonly averageFloor?: number };
  /** Subjects that count in neither the average nor the credits, so projections leave them out (Waterloo: PD). */
  readonly uncountedSubjects?: ReadonlyArray<string>;
  /**
   * Semesters the school runs, for naming the next one (default: Winter, Summer and Fall). Listing Winter and
   * Spring without Summer means Spring runs May to August; a school on quarters lists all four.
   */
  readonly semesters?: ReadonlyArray<"Winter" | "Spring" | "Summer" | "Fall">;
  /**
   * The timetable leaves out online courses, which have no class time (Waterloo: PD 1). LMS courses missing from it
   * are then kept instead of hidden, so a dropped course stays until the LMS removes it. A term with only online
   * courses is read too, not skipped.
   */
  readonly timetableOmitsOnlineCourses?: boolean;
  /** Shared SSO identity provider hostname (when one sign-in unlocks LMS + SIS + Audit). */
  readonly ssoIdpHost?: string;
  /** Student Center requires its own sign-in even after signing into the LMS. */
  readonly separateSisSignIn?: boolean;
  /** Western's personal exam schedule uses a separate One Experience session. */
  readonly examPortalUrl?: string;
  readonly lms?:
    | BrightspaceDriverConfig
    | CanvasDriverConfig
    | MoodleDriverConfig
    | BlackboardDriverConfig;
  readonly sis?: SisDriverConfig;
  readonly audit?: AuditDriverConfig;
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

/** Illinois Student Code § 3-103: A+ and A are both worth 4. */
const UIUC_GRADE_POINTS: Readonly<Record<string, number>> = {
  "A+": 4,
  A: 4,
  "A-": 3.67,
  "B+": 3.33,
  B: 3,
  "B-": 2.67,
  "C+": 2.33,
  C: 2,
  "C-": 1.67,
  "D+": 1.33,
  D: 1,
  "D-": 0.67,
  F: 0,
};

/** TMU transcript legend, undergraduate scale: A+ is worth 4.33. */
const TMU_GRADE_POINTS: Readonly<Record<string, number>> = {
  "A+": 4.33,
  A: 4,
  "A-": 3.67,
  "B+": 3.33,
  B: 3,
  "B-": 2.67,
  "C+": 2.33,
  C: 2,
  "C-": 1.67,
  "D+": 1.33,
  D: 1,
  "D-": 0.67,
  F: 0,
};

/** U of T's undergraduate scale: A+ and A are both worth 4. */
const UTORONTO_GRADE_POINTS: Readonly<Record<string, number>> = {
  "A+": 4,
  A: 4,
  "A-": 3.7,
  "B+": 3.3,
  B: 3,
  "B-": 2.7,
  "C+": 2.3,
  C: 2,
  "C-": 1.7,
  "D+": 1.3,
  D: 1,
  "D-": 0.7,
  F: 0,
};

/** Concordia Undergraduate Calendar §§ 16.1 and 16.3.3. */
const CONCORDIA_GRADE_POINTS: Readonly<Record<string, number>> = {
  "A+": 4.3,
  A: 4,
  "A-": 3.7,
  "B+": 3.3,
  B: 3,
  "B-": 2.7,
  "C+": 2.3,
  C: 2,
  "C-": 1.7,
  "D+": 1.3,
  D: 1,
  "D-": 0.7,
  F: 0,
};

/** Ontario Tech's undergraduate 4.3 scale: there is no C-, D+ or D-. */
const ONTARIOTECHU_GRADE_POINTS: Readonly<Record<string, number>> = {
  "A+": 4.3,
  A: 4,
  "A-": 3.7,
  "B+": 3.3,
  B: 3,
  "B-": 2.7,
  "C+": 2.3,
  C: 2,
  D: 1,
  F: 0,
};

/** Sheridan College's 4.0 grading scale: there is no B-, C- or D-. */
const SHERIDAN_GRADE_POINTS: Readonly<Record<string, number>> = {
  "A+": 4,
  A: 3.8,
  "A-": 3.6,
  "B+": 3.3,
  B: 3,
  "C+": 2.5,
  C: 2,
  "D+": 1.5,
  D: 1,
  F: 0,
};

/** Bentley's undergraduate catalogue, "Standard Grading": there is no A+. */
const BENTLEY_GRADE_POINTS: Readonly<Record<string, number>> = {
  A: 4,
  "A-": 3.7,
  "B+": 3.3,
  B: 3,
  "B-": 2.7,
  "C+": 2.3,
  C: 2,
  "C-": 1.7,
  "D+": 1.3,
  D: 1,
  "D-": 0.7,
  F: 0,
};

/**
 * UW gives numbers, not letters: 4.0 down to 0.7 in steps of 0.1, then 0.0 (0.1 to 0.6 become 0.0).
 * https://www.washington.edu/students/gencat/front/Grading_Sys.html
 */
const UW_GRADE_POINTS: Readonly<Record<string, number>> = Object.fromEntries(
  [...Array.from({ length: 34 }, (_, i) => (40 - i) / 10), 0].map((n) => [n.toFixed(1), n]),
);

/** Seneca Polytechnic's 4.0 grading scale: A+ and A are both 4.0, and there are no minus grades. */
const SENECA_GRADE_POINTS: Readonly<Record<string, number>> = {
  "A+": 4,
  A: 4,
  "B+": 3.5,
  B: 3,
  "C+": 2.5,
  C: 2,
  "D+": 1.5,
  D: 1,
  F: 0,
};

/** McMaster undergraduate 12-point scale: https://registrar.mcmaster.ca/exams-grades/grades/ */
const MCMASTER_GRADE_POINTS: Readonly<Record<string, number>> = {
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

/** Schools that round a final percentage to a whole number before converting it to a letter. */
const ROUNDS_FINAL_PERCENT: ReadonlySet<string> = new Set(["uottawa", "tmu", "sheridan"]);

const SHERIDAN_PORTAL = "https://mystudentcentre.sheridancollege.ca/";
const SHERIDAN_SIS = "https://campus.sheridancollege.ca";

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
      },
    },
    uottawa: {
      id: "uottawa",
      name: "University of Ottawa",
      shortName: "uOttawa",
      domain: "uottawa.ca",
      brightspaceOrigin: "https://uottawa.brightspace.com",
      portalName: "uoCampus",
      portalUrl: "https://uozone2.uottawa.ca/",
      gpaMaximum: 10,
      courseExample: "ITI 1120",
      // Brightspace and uoCampus both sign in through the university's Microsoft Entra tenant.
      ssoIdpHost: "login.microsoftonline.com",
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
      // EIN (failure/incomplete) and ABS (absent) count as 0 in the CGPA; E and F earn no credit.
      // Checked against uoCampus's official cumulative GPA and passed units.
      failingGrades: ["E", "F", "EIN", "ABS"],
      zeroPointGrades: ["EIN", "ABS"],
      lms: {
        driver: "brightspace_d2l",
        origin: "https://uottawa.brightspace.com",
        // Students get 403 on every classlist route, so the instructor lookup stays off.
      },
      sis: {
        driver: "peoplesoft_cs",
        origin: "https://www.uocampus.uottawa.ca",
        componentBase: "/psc/csprpr9www/EMPLOYEE/SA/c/",
        studentCenter: "SA_LEARNER_SERVICES.SSS_STUDENT_CENTER.GBL",
        classSchedule: "SA_LEARNER_SERVICES.SSR_SSENRL_LIST.GBL",
        examSchedule: "SA_LEARNER_SERVICES.SSR_SSENRL_EXAM_L.GBL",
        courseHistory: "SA_LEARNER_SERVICES.SSS_MY_CRSEHIST.GBL",
      },
      audit: {
        driver: "peoplesoft_cs",
        origin: "https://www.uocampus.uottawa.ca",
        componentBase: "/psc/csprpr9www/EMPLOYEE/SA/c/",
        academicRequirements: "SA_LEARNER_SERVICES.SAA_SS_DPR_ADB.GBL",
      },
    },
    uiuc: {
      id: "uiuc",
      name: "University of Illinois Urbana-Champaign",
      shortName: "UIUC",
      domain: "illinois.edu",
      portalName: "Student Self-Service",
      portalUrl: "https://apps.uillinois.edu/selfservice/",
      gpaMaximum: 4,
      courseExample: "CS 225",
      semesters: ["Spring", "Summer", "Fall"],
      // Canvas and the degree audit both sign in with Microsoft Entra, but the audit asks for MFA of its own.
      ssoIdpHost: "login.microsoftonline.com",
      // Illinois sets no campus-wide percentage scale (instructors choose), so these are the usual US cutoffs.
      letterGrades: [
        ["A+", 97],
        ["A", 93],
        ["A-", 90],
        ["B+", 87],
        ["B", 83],
        ["B-", 80],
        ["C+", 77],
        ["C", 73],
        ["C-", 70],
        ["D+", 67],
        ["D", 63],
        ["D-", 60],
      ],
      gradePoints: UIUC_GRADE_POINTS,
      lms: {
        driver: "canvas_lms",
        origin: "https://canvas.illinois.edu",
        timeZone: "America/Chicago",
        // "OPEN LEARNING" sites: orientation, workshops, advising resources.
        skipTerms: ["OPEN"],
      },
      // No `sis`: Student Self-Service runs Banner 9, and `ellucian_banner_ssb` reads Banner 8 pages.
      audit: {
        driver: "uachieve_audit",
        origin: "https://uachieve.apps.uillinois.edu",
        dashboardUrl: "https://uachieve.apps.uillinois.edu/uachieve_uiuc/",
        // Opening the list directly works once; the next page is then "Access Denied".
        entryPath: "/uachieve_uiuc/",
        listPath: "/uachieve_uiuc/audit/list.html",
      },
    },
    tmu: {
      id: "tmu",
      name: "Toronto Metropolitan University",
      shortName: "TMU",
      domain: "torontomu.ca",
      brightspaceOrigin: "https://courses.torontomu.ca",
      portalName: "MyServiceHub",
      portalUrl: "https://my.torontomu.ca/",
      gpaMaximum: 4.33,
      courseExample: "CPS 109",
      // Brightspace and MyServiceHub both sign in through TMU's CAS server.
      ssoIdpHost: "cas.torontomu.ca",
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
      gradePoints: TMU_GRADE_POINTS,
      // F-S (failed, supplemental exam pending) and FNA (failed for non-attendance) count as 0 in the GPA.
      failingGrades: ["F", "F-S", "FNA"],
      zeroPointGrades: ["F-S", "FNA"],
      // Passed, challenge, transfer, aegrotat, and the two "credit" designations.
      creditGrades: ["PSD", "CHG", "CRT", "AEG", "CRD", "CRV"],
      lms: {
        driver: "brightspace_d2l",
        origin: "https://courses.torontomu.ca",
        // The site redirects straight to CAS, so there is no SSO button to click.
      },
      // MyServiceHub: PeopleSoft Campus Solutions behind an F5 gateway that signs in through CAS.
      sis: {
        driver: "peoplesoft_cs",
        origin: "https://sis.torontomu.ca",
        componentBase: "/psc/csprd/EMPLOYEE/SA/c/",
        studentCenter: "SA_LEARNER_SERVICES.SSS_STUDENT_CENTER.GBL",
        classSchedule: "SA_LEARNER_SERVICES.SSR_SSENRL_LIST.GBL",
        examSchedule: "SA_LEARNER_SERVICES.SSR_SSENRL_EXAM_L.GBL",
        courseHistory: "SA_LEARNER_SERVICES.SSS_MY_CRSEHIST.GBL",
        // What the my.torontomu.ca portal opens. PeopleSoft signs a student in only from the CAS
        // service ticket this launch script receives; any other URL gets through the gateway and
        // CAS, then fails with "Ryerson_Authentication: User not found".
        ssoEntryUrl:
          "https://cas.torontomu.ca/login?service=https%3A%2F%2Fsis.torontomu.ca%2Fpsp%2Fcsprd%2FEMPLOYEE%2FSA%2Fs%2FWEBLIB_RYERSON.FUNCLIB_01.FieldFormula.IScript_LaunchPage",
      },
      audit: {
        driver: "peoplesoft_cs",
        origin: "https://sis.torontomu.ca",
        componentBase: "/psc/csprd/EMPLOYEE/SA/c/",
        academicRequirements: "SA_LEARNER_SERVICES.SAA_SS_DPR_ADB.GBL",
        notice: {
          button: "RU_DERIVED_SR_BUTTON_FORWARD",
          buttonLabel: "View Advisement Report",
          area: "win0divRU_DERIVED_SR_COMMENTS",
          text: [
            "IMPORTANT INFORMATION about 'My Academic Requirements'",
            "Toronto Metropolitan University has transitioned to a new curriculum structure to include Open Electives and you may see changes in the advisement report and/or curriculum requirements. If you have any questions or concerns, please contact your program department.",
            "Complete information regarding the uses, limitations and interpretation of the information in 'My Academic Requirements' is available at: How to View My Advisement Report Information",
            "YOU SHOULD READ AND UNDERSTAND ALL THE INFORMATION AT THE ABOVE WEBSITE BEFORE PROCEEDING.",
            "OFFICIAL TMU CALENDARS are available at www.torontomu.ca/calendar",
            "PROBLEMS? Use the Help link(s) on the Advisement Report page for general guidance and troubleshooting. If you believe your Advisement Report requires an update or correction, see your program department for advice and guidance.",
            "BY CLICKING ON THE LINK BELOW, I ACKNOWLEDGE THAT I AM AWARE OF AND UNDERSTAND THE USES AND LIMITATIONS OF THIS REPORT.",
          ].join("\n"),
          links: [
            {
              label: "How to View My Advisement Report Information",
              url: "https://www.torontomu.ca/myservicehub-support/students/academics/advisement-report/",
            },
            { label: "www.torontomu.ca/calendar", url: "https://www.torontomu.ca/calendar/" },
          ],
          pageText: ["My Academic Requirements"],
        },
      },
    },
    utoronto: {
      id: "utoronto",
      name: "University of Toronto",
      shortName: "U of T",
      domain: "utoronto.ca",
      portalName: "ACORN",
      portalUrl: "https://acorn.utoronto.ca/",
      gpaMaximum: 4,
      courseExample: "CSC148H1",
      // Quercus signs in with a UTORid through the university's Shibboleth IdP, then UTORMFA.
      ssoIdpHost: "idpz.utorauth.utoronto.ca",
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
      gradePoints: UTORONTO_GRADE_POINTS,
      lms: {
        driver: "canvas_lms",
        origin: "https://q.utoronto.ca",
        timeZone: "America/Toronto",
        // Program and community sites, not classes.
        skipTerms: ["Default Term"],
      },
      // No `sis` or `audit`: there are no drivers for ACORN or Degree Explorer.
    },
    yorku: {
      id: "yorku",
      name: "York University (Keele Campus)",
      shortName: "York (Keele)",
      domain: "yorku.ca",
      portalName: "eClass",
      portalUrl: "https://eclass.yorku.ca/",
      ssoIdpHost: "passportyork.yorku.ca",
      courseExample: "EECS 1012",
      gpaMaximum: 9,
      // Undergraduate percentage guidelines: https://2026-2027.calendars.students.yorku.ca/node/102
      letterGrades: [
        ["A+", 90],
        ["A", 80],
        ["B+", 75],
        ["B", 70],
        ["C+", 65],
        ["C", 60],
        ["D+", 55],
        ["D", 50],
        ["E", 40],
      ],
      gradePoints: { "A+": 9, A: 8, "B+": 7, B: 6, "C+": 5, C: 4, "D+": 3, D: 2, E: 1, F: 0 },
      failingGrades: ["E", "F"],
      lms: {
        driver: "moodle_lms",
        origin: "https://eclass.yorku.ca",
        timeZone: "America/Toronto",
      },
    },
    concordia: {
      id: "concordia",
      name: "Concordia University (Montreal)",
      shortName: "Concordia",
      domain: "concordia.ca",
      portalName: "Student Centre",
      portalUrl:
        "https://campus.concordia.ca/psp/pscsprd/EMPLOYEE/SA/c/SA_LEARNER_SERVICES.SSS_STUDENT_CENTER.GBL",
      ssoIdpHost: "login.microsoftonline.com",
      separateSisSignIn: true,
      courseExample: "COMP 248",
      gpaMaximum: 4.3,
      // The undergraduate calendar specifies points for letters but no university-wide percentage cutoffs.
      letterGrades: [],
      gradePoints: CONCORDIA_GRADE_POINTS,
      failingGrades: ["F", "FNS", "R", "NR", "NS", "NC", "NCS", "NCR"],
      zeroPointGrades: ["FNS", "R", "NR"],
      lms: {
        driver: "moodle_lms",
        origin: "https://moodle.concordia.ca",
        basePath: "/moodle",
        timeZone: "America/Toronto",
        courseDetailsInTitle: true,
      },
      sis: {
        driver: "peoplesoft_cs",
        origin: "https://campus.concordia.ca",
        componentBase: "/psc/pscsprd/EMPLOYEE/SA/c/",
        // Classic Student Centre has its own holds box, not Western's standalone Fluid page.
        studentCenter: "SA_LEARNER_SERVICES.SSS_STUDENT_CENTER.GBL",
        classSchedule: "SA_LEARNER_SERVICES.SSR_SSENRL_LIST.GBL",
        examSchedule: "SA_LEARNER_SERVICES.SSR_SSENRL_EXAM_L.GBL",
        courseHistory: "SA_LEARNER_SERVICES.SSS_MY_CRSEHIST.GBL",
        academicProgram: "SA_LEARNER_SERVICES.SSS_MY_ACAD.GBL",
      },
      audit: {
        driver: "peoplesoft_cs",
        origin: "https://campus.concordia.ca",
        componentBase: "/psc/pscsprd/EMPLOYEE/SA/c/",
        academicRequirements: "SA_LEARNER_SERVICES.SAA_SS_DPR_ADB.GBL",
      },
    },
    ontariotechu: {
      id: "ontariotechu",
      name: "Ontario Tech University",
      shortName: "Ontario Tech",
      domain: "ontariotechu.ca",
      portalName: "MyOntarioTech",
      portalUrl: "https://my.ontariotechu.ca/",
      gpaMaximum: 4.3,
      courseExample: "CSCI 1060U",
      // Canvas signs in through Ontario Tech's ADFS IdP (sts.ontariotechu.ca).
      ssoIdpHost: "sts.ontariotechu.ca",
      letterGrades: [
        ["A+", 90],
        ["A", 85],
        ["A-", 80],
        ["B+", 77],
        ["B", 73],
        ["B-", 70],
        ["C+", 67],
        ["C", 60],
        ["D", 50],
      ],
      gradePoints: ONTARIOTECHU_GRADE_POINTS,
      // FAL (failed pass/fail course) and WF (failure for non-attendance) count as 0 in the GPA.
      // FALC (failed co-op work term or internship) earns no credit and stays out of it.
      failingGrades: ["F", "FAL", "FALC", "WF"],
      zeroPointGrades: ["FAL", "WF"],
      lms: {
        driver: "canvas_lms",
        origin: "https://learn.ontariotechu.ca",
        timeZone: "America/Toronto",
        // Advising and student-life/community sites, not classes.
        skipTerms: ["Default Term"],
        courseLevelLetter: true,
      },
      // No `sis` or `audit`: MyOntarioTech uses Banner 9 and a separate MyCampus IdP (sts.dc-uoit.ca).
    },
    sheridan: {
      id: "sheridan",
      name: "Sheridan College",
      shortName: "Sheridan",
      domain: "sheridancollege.ca",
      brightspaceOrigin: "https://slate.sheridancollege.ca",
      portalName: "myStudentCentre",
      portalUrl: SHERIDAN_PORTAL,
      gpaMaximum: 4,
      courseExample: "INFO 16611",
      // SLATE signs in via Sheridan's Microsoft Entra tenant after clicking "Log into SLATE".
      ssoIdpHost: "login.microsoftonline.com",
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
      ],
      gradePoints: SHERIDAN_GRADE_POINTS,
      // FNE (Failure, Never-Evaluated) and TM (Enrolment Terminated) count as 0 in the GPA.
      // U (Unsatisfactory) earns no credit and stays out of the GPA.
      failingGrades: ["F", "U", "FNE", "TM"],
      zeroPointGrades: ["FNE", "TM"],
      lms: {
        driver: "brightspace_d2l",
        origin: "https://slate.sheridancollege.ca",
        ssoButtonPattern: "Log into SLATE",
        fiveDigitCourseCodes: true,
      },
      // Manage Classes uses Fluid. Classic Student Center components are unavailable.
      sis: {
        driver: "peoplesoft_cs",
        origin: SHERIDAN_SIS,
        // Direct component navigation shows Oracle's local login instead of Sheridan SAML.
        ssoEntryUrl: SHERIDAN_PORTAL,
        componentBase: "/psc/SHCOCP1D/EMPLOYEE/SA/c/",
        programGrades: "SSR_STUDENT_ACAD_REC_FL.SSR_ACAD_REC_FL.GBL?Page=SSR_VWGD_GRADE_FL",
        courseHistory: "SSR_STUDENT_ACAD_REC_FL.SSR_CRSE_HIST_FL.GBL?Page=SSR_CRSE_HIST_FL",
        classSchedule: "SSR_STUDENT_FL.SSR_COMPONENT_FL.GBL?Page=SSR_VW_CLASS_FL&NavColl=true",
      },
      audit: {
        driver: "peoplesoft_cs",
        origin: SHERIDAN_SIS,
        componentBase: "/psc/SHCOCP1D/EMPLOYEE/SA/c/",
        academicRequirements: "SAA_STUDENT_FL.SAA_ACAD_PROG_FL.GBL?Page=SAA_ACAD_PROG_FL",
      },
    },
    ucalgary: {
      id: "ucalgary",
      name: "University of Calgary",
      shortName: "UCalgary",
      domain: "ucalgary.ca",
      brightspaceOrigin: "https://d2l.ucalgary.ca",
      portalName: "My UCalgary",
      portalUrl: "https://my.ucalgary.ca/",
      gpaMaximum: 4,
      courseExample: "CPSC 217",
      semesters: ["Winter", "Spring", "Summer", "Fall"],
      ssoIdpHost: "login.microsoftonline.com",
      // Undergraduate calendar F.1.1 defines grade points but no universal percentage cutoffs.
      letterGrades: [],
      gradePoints: {
        "A+": 4,
        A: 4,
        "A-": 3.7,
        "B+": 3.3,
        B: 3,
        "B-": 2.7,
        "C+": 2.3,
        C: 2,
        "C-": 1.7,
        "D+": 1.3,
        D: 1,
        F: 0,
      },
      creditGrades: ["CG", "CR"],
      lms: {
        driver: "brightspace_d2l",
        origin: "https://d2l.ucalgary.ca",
      },
      // Classic Student Centre and Academic Requirements components on csprd.
      // Holds box is not shown in Classic Student Centre, so holds sync preserves saved holds.
      // Live sync verified timetable, term grades, program, and degree audit (exam schedule unavailable for current term).
      sis: {
        driver: "peoplesoft_cs",
        origin: "https://csprd.my.ucalgary.ca",
        componentBase: "/psc/csprd/EMPLOYEE/SA/c/",
        studentCenter: "SA_LEARNER_SERVICES.SSS_STUDENT_CENTER.GBL",
        classSchedule: "SA_LEARNER_SERVICES.SSR_SSENRL_LIST.GBL",
        examSchedule: "SA_LEARNER_SERVICES.SSR_SSENRL_EXAM_L.GBL",
        termGrades: "SA_LEARNER_SERVICES.SSR_SSENRL_GRADE.GBL",
        academicProgram: "SA_LEARNER_SERVICES.SSS_MY_ACAD.GBL",
      },
      audit: {
        driver: "peoplesoft_cs",
        origin: "https://csprd.my.ucalgary.ca",
        componentBase: "/psc/csprd/EMPLOYEE/SA/c/",
        academicRequirements: "SA_LEARNER_SERVICES.SAA_SS_DPR_ADB.GBL",
      },
    },
    guelph: {
      id: "guelph",
      name: "University of Guelph",
      shortName: "Guelph",
      domain: "uoguelph.ca",
      brightspaceOrigin: "https://courselink.uoguelph.ca",
      portalName: "WebAdvisor",
      portalUrl: "https://www.uoguelph.ca/webadvisor",
      gpaMaximum: 100,
      courseExample: "BIOL*1080",
      // CourseLink redirects /d2l/login to /shared/login/login.html, then signs in via Microsoft Entra after clicking "Sign In".
      ssoIdpHost: "login.microsoftonline.com",
      letterGrades: [],
      gradePoints: {},
      // Non-numeric alternate grades (OP, P, F, CRD, CR, WF, NCR) stay out of the cumulative percentage average;
      // numeric failing percentages (0–49) count in the average and earn no credit.
      failingGrades: ["F", "WF", "NCR"],
      creditGrades: ["OP", "CRD"],
      percentGrades: { passMark: 50 },
      lms: {
        driver: "brightspace_d2l",
        origin: "https://courselink.uoguelph.ca",
        ssoButtonPattern: "^\\s*Sign In\\s*$",
      },
      // WebAdvisor runs Ellucian Colleague Self-Service, which the current SIS drivers do not support.
    },
    western: {
      id: "western",
      name: "Western University",
      shortName: "Western",
      domain: "uwo.ca",
      brightspaceOrigin: "https://westernu.brightspace.com",
      portalName: "Student Center",
      portalUrl: "https://student.uwo.ca/",
      gpaMaximum: 100,
      courseExample: "CS 1026A",
      ssoIdpHost: "login.microsoftonline.com",
      // Undergraduate progression averages: https://www.registrar.uwo.ca/services/transcripts.html
      letterGrades: [],
      gradePoints: { F: 40 },
      percentGrades: { passMark: 50, averageFloor: 40 },
      lms: {
        driver: "brightspace_d2l",
        origin: "https://westernu.brightspace.com",
        ssoButtonPattern: "Log in with your Western account",
      },
      separateSisSignIn: true,
      examPortalUrl: "https://studentservices.uwo.ca/secure/oneexperience/Examschedule/index.cfm",
      sis: {
        driver: "peoplesoft_cs",
        origin: "https://student.uwo.ca",
        componentBase: "/psc/heprdweb/EMPLOYEE/SA/c/",
        ssoEntryUrl:
          "https://student.uwo.ca/psc/heprdweb/EMPLOYEE/SA/c/NUI_FRAMEWORK.PT_AGSTARTPAGE_NUI.GBL?CONTEXTIDPARAMS=TEMPLATE_ID%3aPTPPNAVCOL&scname=ADMN_MANAGE_MY_CLASSES&PTPPB_GROUPLET_ID=WSA_MANAGE_CLASSES&CRefName=ADMN_NAVCOLL_5",
        classSchedule: "SSR_STUDENT_FL.SSR_COMPONENT_FL.GBL?Page=SSR_VW_CLASS_FL&NavColl=true",
        postedGrades: "UWO_RECORDS_UP2.WSA_ES_GRADE_LIST.GBL",
        academicProgram: "SA_LEARNER_SERVICES.SSS_MY_ACAD.GBL",
        progressionReport: "UWO_RECORDS_UP.WSA_ES_GRADE_LIST.GBL",
        holdsPage: "SCC_TASKS_FL.SCC_TASK_HOLDS_FL.GBL",
      },
    },
    waterloo: {
      id: "waterloo",
      name: "University of Waterloo",
      shortName: "Waterloo",
      domain: "uwaterloo.ca",
      brightspaceOrigin: "https://learn.uwaterloo.ca",
      portalName: "Quest",
      portalUrl: "https://uwaterloo.ca/the-centre/quest",
      gpaMaximum: 100,
      courseExample: "CS 135",
      // LEARN signs in through Duo Single Sign-On, which asks for the password on Waterloo's ADFS.
      ssoIdpHost: "adfs.uwaterloo.ca",
      letterGrades: [],
      // What a grade that is not a percentage counts as in an average. Courses taken at Wilfrid Laurier have letters.
      // Any percentage below 32 also counts as 32:
      // https://uwaterloo.ca/academic-calendar/undergraduate-studies/catalog#/policy/rkrb6r5V6
      gradePoints: {
        "A+": 95,
        A: 89,
        "A-": 83,
        "B+": 78,
        B: 75,
        "B-": 72,
        "C+": 68,
        C: 65,
        "C-": 62,
        "D+": 58,
        D: 55,
        "D-": 52,
        "F+": 46,
        F: 38,
        "F-": 32,
        DNW: 32,
        FTC: 32,
        NMR: 32,
        WF: 32,
      },
      failingGrades: ["F+", "F", "F-", "DNW", "FTC", "NMR", "WF"],
      creditGrades: ["AEG"],
      // Most undergraduate courses pass at 50.
      percentGrades: { passMark: 50, averageFloor: 32 },
      // Co-op work terms, PD courses and work-term reports count in neither the average nor the credits:
      // PD FAQ: https://uwaterloo.ca/centre-for-work-integrated-learning/courses/frequently-asked-questions
      // Engineering rule 14: https://uwaterloo.ca/academic-calendar/undergraduate-studies/catalog#/policy/HyLCpCs4a
      uncountedSubjects: ["COOP", "PD", "PDARCH", "PDPHRM", "WKRPT"],
      semesters: ["Winter", "Spring", "Fall"],
      timetableOmitsOnlineCourses: true,
      lms: {
        driver: "brightspace_d2l",
        origin: "https://learn.uwaterloo.ca",
        // The site redirects straight to single sign-on, so there is no SSO button to click.
      },
      sis: {
        driver: "peoplesoft_cs",
        origin: "https://quest.pecs.uwaterloo.ca",
        componentBase: "/psc/SS/ACADEMIC/SA/c/",
        studentCenter: "SA_LEARNER_SERVICES.SSS_STUDENT_CENTER.GBL",
        classSchedule: "SA_LEARNER_SERVICES.SSR_SSENRL_LIST.GBL",
        termGrades: "UW_SS_MENU.UW_SSR_SSENRL_GRDE.GBL",
        // No `examSchedule`: exam times are in Odyssey. No `courseHistory`: students are not authorized to open it.
      },
      // No `audit` yet: its page name is still to be confirmed.
    },
    bentley: {
      id: "bentley",
      name: "Bentley University",
      shortName: "Bentley",
      domain: "bentley.edu",
      brightspaceOrigin: "https://brightspace.bentley.edu",
      portalName: "Workday Student",
      portalUrl: "https://wd503.myworkday.com/bentley/login.htmld",
      gpaMaximum: 4,
      courseExample: "CS 230",
      semesters: ["Spring", "Summer", "Fall"],
      ssoIdpHost: "login.microsoftonline.com",
      // Undergraduate defaults; a syllabus can set its own ranges:
      // https://catalog.bentley.edu/undergraduate/academic-policies-procedures/grading-standards/
      letterGrades: [
        ["A", 95],
        ["A-", 90],
        ["B+", 87],
        ["B", 83],
        ["B-", 80],
        ["C+", 77],
        ["C", 73],
        ["C-", 70],
        ["D+", 67],
        ["D", 63],
        ["D-", 60],
      ],
      gradePoints: BENTLEY_GRADE_POINTS,
      // U (Unsatisfactory) earns no credit and stays out of the GPA.
      failingGrades: ["F", "U"],
      lms: {
        driver: "brightspace_d2l",
        origin: "https://brightspace.bentley.edu",
        // The site redirects straight to Microsoft Entra, so there is no SSO button to click.
      },
      // No `sis` or `audit`: Bentley runs Workday Student, which has no driver yet.
    },
    washington: {
      id: "washington",
      name: "University of Washington (Seattle)",
      shortName: "UW Seattle",
      domain: "uw.edu",
      portalName: "MyUW",
      portalUrl: "https://my.uw.edu/",
      gpaMaximum: 4,
      courseExample: "MATH 126",
      semesters: ["Winter", "Spring", "Summer", "Fall"],
      // Canvas redirects straight to the UW NetID sign-in page.
      ssoIdpHost: "idp.u.washington.edu",
      // UW sets no campus-wide percentage scale; each instructor maps percentages to the 4.0 scale.
      letterGrades: [],
      gradePoints: UW_GRADE_POINTS,
      // NS (not satisfactory) and NC (no credit) earn no credit and stay out of the GPA.
      failingGrades: ["0.0", "NS", "NC"],
      lms: {
        driver: "canvas_lms",
        origin: "https://canvas.uw.edu",
        timeZone: "America/Los_Angeles",
        leadingThreeDigitCode: true,
      },
      // No `sis` or `audit`: MyUW and MyPlan are UW's own systems, which no driver reads.
    },
    usask: {
      id: "usask",
      name: "University of Saskatchewan",
      shortName: "USask",
      domain: "usask.ca",
      portalName: "PAWS",
      portalUrl: "https://paws.usask.ca/",
      gpaMaximum: 100,
      courseExample: "MATH 110",
      semesters: ["Winter", "Spring", "Summer", "Fall"],
      ssoIdpHost: "idp.usask.ca",
      letterGrades: [],
      gradePoints: {},
      percentGrades: { passMark: 50 },
      lms: {
        driver: "canvas_lms",
        origin: "https://canvas.usask.ca",
        timeZone: "America/Regina",
      },
    },
    seneca: {
      id: "seneca",
      name: "Seneca Polytechnic",
      shortName: "Seneca",
      domain: "senecapolytechnic.ca",
      portalName: "Student Home",
      portalUrl: "https://students.senecapolytechnic.ca/",
      gpaMaximum: 4,
      courseExample: "IPC 144",
      // Learn@Seneca and Student Home both sign in through Seneca's Microsoft Entra tenant.
      ssoIdpHost: "login.microsoftonline.com",
      letterGrades: [
        ["A+", 90],
        ["A", 80],
        ["B+", 75],
        ["B", 70],
        ["C+", 65],
        ["C", 60],
        ["D+", 55],
        ["D", 50],
      ],
      gradePoints: SENECA_GRADE_POINTS,
      // DNA (Did Not Attend) counts as 0.0 in the GPA; DNC (Did Not Complete) and UN earn no credit and stay out of it.
      failingGrades: ["F", "DNA", "DNC", "UN"],
      zeroPointGrades: ["DNA"],
      creditGrades: ["SAT"],
      lms: {
        driver: "blackboard_lms",
        origin: "https://learn.senecapolytechnic.ca",
        timeZone: "America/Toronto",
      },
      // Student Home runs PeopleSoft Campus Solutions Fluid behind an F5 /my.policy gateway.
      // Classic SA_LEARNER_SERVICES.* components return (40,20) "not authorized"; Fluid navigation URLs are used instead.
      sis: {
        driver: "peoplesoft_cs",
        origin: "https://studenterp.senecapolytechnic.ca",
        componentBase: "/psc/ps/EMPLOYEE/SA/c/",
        ssoEntryUrl:
          "https://studenterp.senecapolytechnic.ca/psc/ps/EMPLOYEE/SA/c/SSR_STUDENT_FL.SSR_MD_SP_FL.GBL?Action=U&MD=Y&GMenu=SSR_STUDENT_FL&GComp=SSR_START_PAGE_FL&GPage=SSR_START_PAGE_FL&scname=CS_SSR_MANAGE_CLASSES_NAV",
        classSchedule:
          "SSR_STUDENT_FL.SSR_MD_SP_FL.GBL?Action=U&MD=Y&GMenu=SSR_STUDENT_FL&GComp=SSR_START_PAGE_FL&GPage=SSR_START_PAGE_FL&scname=CS_SSR_MANAGE_CLASSES_NAV",
        courseHistory:
          "SSR_STUDENT_ACAD_REC_FL.SSR_MD_ACAD_REC_FL.GBL?Action=U&MD=Y&GMenu=SSR_STUDENT_ACAD_REC_FL&GComp=SSR_ACADREC_NAV_FL&GPage=SCC_START_PAGE_FL&scname=CS_SSR_ACADEMIC_RECORDS_FL",
      },
    },
    mcmaster: {
      id: "mcmaster",
      name: "McMaster University",
      shortName: "McMaster",
      domain: "mcmaster.ca",
      // avenue.mcmaster.ca is the public login page; Brightspace itself is on avenue.cllmcmaster.ca.
      brightspaceOrigin: "https://avenue.cllmcmaster.ca",
      portalName: "Mosaic",
      portalUrl: "https://mosaic.mcmaster.ca/",
      gpaMaximum: 12,
      courseExample: "COMPSCI 2ME3",
      // Both Avenue to Learn and Mosaic redirect to McMaster's Microsoft Entra tenant.
      ssoIdpHost: "login.microsoftonline.com",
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
      gradePoints: MCMASTER_GRADE_POINTS,
      // Completed courses and transfer credit stay out of the GPA. P and CR are defaults.
      creditGrades: ["COM", "T"],
      lms: {
        driver: "brightspace_d2l",
        origin: "https://avenue.cllmcmaster.ca",
        // /d2l/login links back to avenue.mcmaster.ca, whose "Login with Office 365" link starts SAML.
        ssoEntryUrl: "https://avenue.mcmaster.ca/login.php",
      },
      sis: {
        driver: "peoplesoft_cs",
        // McMaster UTS sends students to csprd.mcmaster.ca.
        origin: "https://csprd.mcmaster.ca",
        componentBase: "/psc/prcsprd/EMPLOYEE/SA/c/",
        studentCenter: "SA_LEARNER_SERVICES.SSS_STUDENT_CENTER.GBL",
        classSchedule: "SA_LEARNER_SERVICES.SSR_SSENRL_LIST.GBL",
        courseHistory: "SA_LEARNER_SERVICES.SSS_MY_CRSEHIST.GBL",
        // Mosaic's custom My Exam Schedule; students are not authorized for the standard component.
        examSchedule: "MCM_CUSTOM_MENU.MCM_DTB_PTT.GBL",
      },
      audit: {
        driver: "peoplesoft_cs",
        origin: "https://csprd.mcmaster.ca",
        componentBase: "/psc/prcsprd/EMPLOYEE/SA/c/",
        academicRequirements: "SA_LEARNER_SERVICES.SAA_SS_DPR_ADB.GBL",
      },
    },
  },
);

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

function assertComponentBase(value: string, field: string): void {
  if (!/^\/[A-Za-z0-9_./-]*\/$/.test(value) || value.includes("..") || value.startsWith("//")) {
    throw new Error(`${field} must be an absolute path ending in /`);
  }
}

/** URLs are built as `${origin}${path}`, so the origin must be bare: no trailing slash or path. */
function assertBareOrigin(value: string, field: string): void {
  assertHttpsUrl(value, field);
  if (new URL(value).origin !== value) {
    throw new Error(`${field} must be a bare origin like https://sis.example.edu`);
  }
}

/** PeopleSoft component names are appended to componentBase, so they must be a single plain segment. */
function assertComponentName(value: unknown, field: string): void {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(value) ||
    value.includes("..")
  ) {
    throw new Error(`${field} must be a PeopleSoft component name like MENU.COMPONENT.GBL`);
  }
}

/** Register a custom or community-contributed university manifest at runtime. */
export function registerUniversity(profile: UniversityProfile): void {
  if (!profile.id || RESERVED_PROTOTYPE_KEYS.has(profile.id) || !/^[a-z0-9-]+$/.test(profile.id)) {
    throw new Error(`Invalid university id: ${String(profile.id)}`);
  }
  if (profile.brightspaceOrigin) assertHttpsUrl(profile.brightspaceOrigin, "brightspaceOrigin");
  assertHttpsUrl(profile.portalUrl, "portalUrl");
  if (
    profile.examPortalUrl !== undefined &&
    profile.examPortalUrl !== getUniversity("western").examPortalUrl
  )
    throw new Error("examPortalUrl must be Western's personal exam schedule URL.");
  if (profile.lms) assertHttpsUrl(profile.lms.origin, "lms.origin");
  if (profile.lms?.driver === "brightspace_d2l" && profile.lms.ssoEntryUrl !== undefined) {
    assertHttpsUrl(profile.lms.ssoEntryUrl, "lms.ssoEntryUrl");
    const entry = new URL(profile.lms.ssoEntryUrl);
    const onDomain =
      entry.hostname === profile.domain || entry.hostname.endsWith("." + profile.domain);
    if (
      (entry.origin !== profile.lms.origin && !onDomain) ||
      (onDomain && entry.port) ||
      entry.username ||
      entry.password ||
      /log-?out/i.test(entry.pathname + entry.search)
    )
      throw new Error(
        "lms.ssoEntryUrl must be a sign-in page on the LMS origin or university domain",
      );
  }
  if (profile.lms && profile.lms.driver !== "brightspace_d2l") {
    assertBareOrigin(profile.lms.origin, "lms.origin");
    if (!isSupportedTimezone(profile.lms.timeZone))
      throw new Error(`${lmsName(profile)} lms.timeZone must be an IANA timezone.`);
    const base = profile.lms.driver === "moodle_lms" ? profile.lms.basePath : undefined;
    if (base !== undefined && !/^(?:\/[A-Za-z0-9_-]+)+$/.test(base))
      throw new Error("Moodle lms.basePath must be a path like /moodle with no trailing slash.");
  } else if (!profile.brightspaceOrigin) {
    throw new Error("brightspaceOrigin is required for a Brightspace manifest.");
  }
  if (profile.percentGrades && (profile.gpaMaximum !== 100 || profile.letterGrades.length > 0))
    throw new Error("percentGrades needs gpaMaximum: 100 and letterGrades: [].");
  if (profile.sis) {
    assertHttpsUrl(profile.sis.origin, "sis.origin");
    if (profile.sis.driver === "ellucian_banner_ssb")
      assertHttpsUrl(profile.sis.ssoEntryUrl, "sis.ssoEntryUrl");
    else {
      assertBareOrigin(profile.sis.origin, "sis.origin");
      assertComponentBase(profile.sis.componentBase, "sis.componentBase");
      if (
        profile.sis.studentCenter !== undefined ||
        profile.sis.examSchedule ||
        (profile.sis.courseHistory && !profile.sis.ssoEntryUrl)
      )
        assertComponentName(profile.sis.studentCenter, "sis.studentCenter");
      assertComponentName(profile.sis.classSchedule.split("?", 1)[0], "sis.classSchedule");
      if (/[#\\\p{Cc}]|[?&]cmd=/iu.test(profile.sis.classSchedule))
        throw new Error("sis.classSchedule must be a PeopleSoft component with an optional query.");
      if (profile.sis.examSchedule !== undefined)
        assertComponentName(profile.sis.examSchedule, "sis.examSchedule");
      if (profile.sis.courseHistory !== undefined) {
        assertComponentName(profile.sis.courseHistory.split("?", 1)[0], "sis.courseHistory");
        if (/[#\\\p{Cc}]|[?&]cmd=/iu.test(profile.sis.courseHistory))
          throw new Error(
            "sis.courseHistory must be a PeopleSoft component with an optional query.",
          );
      }
      if (profile.sis.postedGrades !== undefined)
        assertComponentName(profile.sis.postedGrades, "sis.postedGrades");
      if (profile.sis.termGrades !== undefined)
        assertComponentName(profile.sis.termGrades, "sis.termGrades");
      if (profile.sis.programGrades !== undefined)
        assertComponentName(
          profile.sis.programGrades.replace(/\?Page=[A-Za-z0-9_]+$/, ""),
          "sis.programGrades",
        );
      if (profile.sis.academicProgram !== undefined)
        assertComponentName(profile.sis.academicProgram, "sis.academicProgram");
      if (profile.sis.progressionReport !== undefined)
        assertComponentName(profile.sis.progressionReport, "sis.progressionReport");
      if (profile.sis.holdsPage !== undefined)
        assertComponentName(profile.sis.holdsPage, "sis.holdsPage");
      if (profile.sis.ssoEntryUrl !== undefined) {
        assertHttpsUrl(profile.sis.ssoEntryUrl, "sis.ssoEntryUrl");
        const entry = new URL(profile.sis.ssoEntryUrl);
        const onSis = entry.origin === profile.sis.origin;
        const onIdp = Boolean(profile.ssoIdpHost) && entry.host === profile.ssoIdpHost;
        const sheridanLaunch =
          profile.id === "sheridan" &&
          profile.sis.origin === SHERIDAN_SIS &&
          profile.sis.ssoEntryUrl === SHERIDAN_PORTAL;
        if (
          (!onSis && !onIdp && !sheridanLaunch) ||
          /log-?out|(?:^|[?&])cmd=/i.test(`${entry.pathname}${entry.search}`)
        )
          throw new Error("sis.ssoEntryUrl must be a sign-in page on sis.origin or ssoIdpHost");
      }
    }
  }
  if (profile.audit) {
    assertHttpsUrl(profile.audit.origin, "audit.origin");
    if (profile.audit.driver === "uachieve_audit")
      assertHttpsUrl(profile.audit.dashboardUrl, "audit.dashboardUrl");
    else {
      assertBareOrigin(profile.audit.origin, "audit.origin");
      assertComponentBase(profile.audit.componentBase, "audit.componentBase");
      const component = profile.audit.academicRequirements;
      assertComponentName(
        typeof component === "string" ? component.replace(/\?Page=[A-Za-z0-9_]+$/, "") : component,
        "audit.academicRequirements",
      );
    }
  }
  BUILTIN_UNIVERSITIES[profile.id] = profile;
}

export const deferralGuides: Readonly<Record<string, string>> = {
  carleton: "https://carleton.ca/registrar/deferral/",
  uottawa:
    "https://www.uottawa.ca/about-us/leadership-governance/policies-regulations/a-8-evaluation-student-learning",
};

export function getUniversity(id: UniversityId = "carleton"): UniversityProfile {
  return (
    (Object.hasOwn(BUILTIN_UNIVERSITIES, id) ? BUILTIN_UNIVERSITIES[id] : undefined) ??
    BUILTIN_UNIVERSITIES.carleton!
  );
}

/** What Hayzen can sync at a school, from its manifest. */
export function universityCapabilities(
  uni: UniversityProfile,
): UniversityManifestSummary["capabilities"] {
  return {
    lms: Boolean(uni.lms),
    timetable: Boolean(uni.sis),
    exams: Boolean(
      uni.examPortalUrl ||
      (uni.sis &&
        (uni.sis.driver === "ellucian_banner_ssb" ? uni.sis.examListProc : uni.sis.examSchedule)),
    ),
    officialGrades: Boolean(
      uni.sis &&
      (uni.sis.driver === "ellucian_banner_ssb" ||
        uni.sis.courseHistory ||
        uni.sis.postedGrades ||
        uni.sis.termGrades),
    ),
    degreeAudit: Boolean(uni.audit),
    singleSso: Boolean(uni.ssoIdpHost && uni.lms && uni.sis && !uni.separateSisSignIn),
  };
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
      capabilities: universityCapabilities(u),
    };
  });
}

/**
 * A school with Winter and Spring but no Summer runs Spring from May to August. Elsewhere it may start in January,
 * and on quarters (all four listed) it ends in June.
 */
export function springStartsInMay(uni: UniversityProfile): boolean {
  const { semesters } = uni;
  return Boolean(
    semesters?.includes("Winter") && semesters.includes("Spring") && !semesters.includes("Summer"),
  );
}

/** Whether Spring (May to June) and Summer (July to August) are two terms, each with its own timetable. */
export function hasSeparateSpringSummer({ semesters }: UniversityProfile): boolean {
  return Boolean(
    semesters?.includes("Winter") && semesters.includes("Spring") && semesters.includes("Summer"),
  );
}

/** Letter for a percentage, or null when the school has no common percentage cutoffs. */
export function universityLetterGrade(
  percent: number | null,
  universityId: UniversityId = "carleton",
  finalRounding = false,
): string | null {
  const uni = getUniversity(universityId);
  if (uni.letterGrades.length === 0) return null;
  if (percent === null || !Number.isFinite(percent)) return "—";
  const value = finalRounding && ROUNDS_FINAL_PERCENT.has(uni.id) ? Math.round(percent) : percent;
  const match = uni.letterGrades.find(([, min]) => value >= min);
  return match ? match[0] : "F";
}

/** Canvas and Moodle only read JSON through the session; Brightspace also has files, PDFs and the study browser. */
export function isBrightspaceLms(uni: UniversityProfile): boolean {
  return !uni.lms || uni.lms.driver === "brightspace_d2l";
}

export function lmsOrigin(uni: UniversityProfile): string {
  return uni.lms && !isBrightspaceLms(uni) ? uni.lms.origin : (uni.brightspaceOrigin ?? "");
}

export function lmsName(
  uni: UniversityProfile,
): "Canvas" | "Moodle" | "Blackboard" | "Brightspace" {
  if (uni.lms?.driver === "canvas_lms") return "Canvas";
  if (uni.lms?.driver === "blackboard_lms") return "Blackboard";
  return uni.lms?.driver === "moodle_lms" ? "Moodle" : "Brightspace";
}

export function lmsHomeUrl(uni: UniversityProfile): string {
  if (uni.lms?.driver === "canvas_lms") return `${uni.lms.origin}/courses`;
  if (uni.lms?.driver === "blackboard_lms") return `${uni.lms.origin}/ultra/`;
  if (uni.lms?.driver === "moodle_lms") return `${uni.lms.origin}${uni.lms.basePath ?? ""}/my/`;
  return `${lmsOrigin(uni)}/d2l/home`;
}

/** A Canvas, Moodle, or Blackboard home page on the configured origin. Only an API call proves the session. */
export function isSessionLmsHomeUrl(url: string, uni: UniversityProfile): boolean {
  try {
    const parsed = new URL(url);
    const lms = uni.lms;
    if (!lms || lms.driver === "brightspace_d2l") return false;
    if (parsed.protocol !== "https:" || parsed.origin !== lms.origin) return false;
    if (lms.driver === "canvas_lms")
      return /^\/(?:courses(?:\/\d+)?\/?|dashboard\/?)?$/.test(parsed.pathname);
    if (lms.driver === "blackboard_lms")
      return (
        /^\/ultra(?:\/|$)/.test(parsed.pathname) ||
        /^\/webapps\/portal\/execute\/tabs\/tabAction$/.test(parsed.pathname)
      );
    const base = lms.basePath ?? "";
    return (
      parsed.pathname.startsWith(base) &&
      /^\/my\/(?:index\.php|courses\.php)?$/.test(parsed.pathname.slice(base.length))
    );
  } catch {
    return false;
  }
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

/** Where the SIS sign-in starts: Banner's SSO hand-off URL, or the PeopleSoft Student Center. */
export function sisEntryUrl(uni: UniversityProfile): string | null {
  if (!uni.sis) return null;
  return uni.sis.driver === "ellucian_banner_ssb"
    ? uni.sis.ssoEntryUrl
    : (uni.sis.ssoEntryUrl ??
        `${uni.sis.origin}${uni.sis.componentBase}${uni.sis.studentCenter ?? uni.sis.classSchedule}`);
}

/** Page that opens the student's degree audit (uAchieve audit list or front page, or PeopleSoft My Academic Requirements). */
export function auditEntryUrl(uni: UniversityProfile): string | null {
  if (!uni.audit) return null;
  if (
    uni.audit.driver === "peoplesoft_cs" &&
    uni.sis?.driver === "peoplesoft_cs" &&
    uni.audit.origin === uni.sis.origin &&
    uni.sis.ssoEntryUrl
  )
    return uni.sis.ssoEntryUrl;
  return uni.audit.driver === "uachieve_audit"
    ? `${uni.audit.origin}${uni.audit.entryPath ?? uni.audit.listPath}`
    : `${uni.audit.origin}${uni.audit.componentBase}${uni.audit.academicRequirements}`;
}

/** The notice this school's audit opens with, and whether the student has agreed to its current wording. */
export function auditNoticeStatus(
  uni: UniversityProfile,
  accepted: { readonly universityId: UniversityId; readonly text: string } | null | undefined,
): { readonly notice: AuditNotice; readonly agreed: boolean } | null {
  const notice = uni.audit?.driver === "peoplesoft_cs" ? uni.audit.notice : undefined;
  if (!notice) return null;
  return { notice, agreed: accepted?.universityId === uni.id && accepted.text === notice.text };
}

/** True when the SIS sign-in window has reached an authenticated page of this university's SIS. */
export function isSisHomeUrl(url: string, universityId: UniversityId): boolean {
  const uni = getUniversity(universityId);
  // Fluid can land in the portal servlet before opening a content component.
  if (
    uni.id === "sheridan" &&
    uni.sis?.origin === SHERIDAN_SIS &&
    isPeopleSoftHomeUrl(url, SHERIDAN_SIS, "/psp/SHCOCP1D/EMPLOYEE/SA/c/") &&
    new URL(url).pathname === "/psp/SHCOCP1D/EMPLOYEE/SA/c/NUI_FRAMEWORK.PT_LANDINGPAGE.GBL"
  )
    return true;
  if (uni.sis?.driver === "peoplesoft_cs")
    return isPeopleSoftHomeUrl(url, uni.sis.origin, uni.sis.componentBase);
  return isBannerHomeUrl(url, universityId);
}

/** A PeopleSoft component page (not the sign-on or sign-out page, nor the SAML landing script). */
export function isPeopleSoftHomeUrl(url: string, origin: string, componentBase: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === "https:" &&
      parsed.origin === new URL(origin).origin &&
      matchesPeopleSoftComponentBase(parsed.pathname, componentBase) &&
      !/(?:^|[?&])cmd=(?:login|logout)\b/i.test(parsed.search)
    );
  } catch {
    return false;
  }
}

export function isBannerHomeUrl(url: string, universityId: UniversityId): boolean {
  try {
    const uni = getUniversity(universityId);
    if (uni.sis?.driver !== "ellucian_banner_ssb") return false;
    const parsed = new URL(url);
    const base = uni.sis.basePath.replace(/\/+$/, "");
    const inBasePath = parsed.pathname === base || parsed.pathname.startsWith(`${base}/`);
    const isAuthOrLogout =
      /logout|twbkwbis\.p_(?:www|val)login/i.test(parsed.pathname) ||
      /wsignout1\.0|(?:^|[?&])wa=wsignout/i.test(parsed.search);
    return (
      parsed.protocol === "https:" &&
      parsed.origin === uni.sis.origin &&
      inBasePath &&
      !isAuthOrLogout
    );
  } catch {
    return false;
  }
}
