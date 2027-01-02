import {
  HayzenRpcError,
  type ClassMeeting,
  type Connection,
  type Course,
  type CourseId,
  type ExamEvent,
  type Source,
  type SourceId,
  type StudentProfile,
  type SyncProgressEvent,
  type TranscriptCourse,
  type UniversityId,
} from "@hayzen/contracts";
import {
  addMcMasterExam,
  auditEntryUrl,
  auditNoticePage,
  countTmuAuditStatuses,
  auditNoticeStatus,
  buildPeopleSoftPostback,
  computeCgpaSummary,
  concordiaStudentCentrePage,
  findConcordiaAuditExpandAction,
  findFluidTargetPath,
  findConcordiaAuditGenerateAction,
  hasConcordiaAuditCareerSelector,
  hasCollapsedPeopleSoftAuditSections,
  findPeopleSoftAction,
  hasSeparateSpringSummer,
  findTmuAuditViewAllActions,
  isPeopleSoftNotAuthorized,
  isPeopleSoftSessionExpired,
  isSsoLogoutUrl,
  isUpcomingPeopleSoftTerm,
  MCMASTER_EXAM_COMPONENT,
  matchesPeopleSoftComponentBase,
  parseMcMasterExamEvents,
  parseConcordiaAuditCareer,
  parseMcMasterExamSchedule,
  parsePeopleSoftAcademicRequirements,
  parsePeopleSoftAcademicProgram,
  parseConcordiaAcademicProgram,
  parsePeopleSoftClassSchedule,
  parsePeopleSoftCourseHistory,
  parsePeopleSoftExamSchedule,
  parsePeopleSoftForm,
  parsePeopleSoftHoldsPage,
  parsePeopleSoftPostedGrades,
  parsePeopleSoftSessionOptions,
  parsePeopleSoftProgression,
  parsePeopleSoftStudentCenterHolds,
  parsePeopleSoftTermGrades,
  parsePeopleSoftTermOptions,
  parseSheridanProgramGrades,
  parseSheridanCourseHistory,
  parseTmuAdvisementReport,
  sheridanRegistrations,
  PEOPLESOFT_SESSION_ACTION,
  PEOPLESOFT_SESSION_FIELD,
  type PeopleSoftGradingRules,
  rankPeopleSoftTerms,
  springStartsInMay,
  transitionConnection,
  type PeopleSoftAdvisementDriverConfig,
  type PeopleSoftCsDriverConfig,
  type PeopleSoftTermOption,
  tmuAdvisementPage,
  tmuAuditOutline,
  type UniversityProfile,
} from "@hayzen/core";
import type {
  BrightspaceBridge,
  HeldSisTerm,
  PortalFetchResult,
  SemesterStore,
  UpcomingSisTerm,
} from "../interfaces.js";

/**
 * Oracle PeopleSoft Campus Solutions sync (uOttawa uoCampus), the PeopleSoft counterpart of the
 * Banner phase in `university-sync.ts`. It reuses the SIS (`banner_sis`) and degree-audit
 * (`uachieve_audit`) connection rows, which the UI labels "SIS Portal" and "Degree Audit".
 *
 * PeopleSoft keeps page state on the server (ICStateNum), so every request runs strictly in
 * sequence: GET a component, then post its own form back. Term grids are re-opened with a fresh
 * GET before each new postback.
 */

export interface PeopleSoftSyncContext {
  readonly store: SemesterStore;
  readonly fetchPortalPage: NonNullable<BrightspaceBridge["fetchPortalPage"]>;
  readonly universityId: UniversityId;
  readonly uni: UniversityProfile;
  readonly syncedAt: string;
  readonly emit: (event: SyncProgressEvent) => void;
  readonly signal?: AbortSignal | undefined;
  readonly lookupCourseId: (code: string) => CourseId | undefined;
  readonly normCode: (code: string) => string;
}

type Origin = {
  readonly origin: string;
  readonly componentBase: string;
  readonly ssoEntryUrl?: string;
};

/** Same-origin path under `componentBase` for a component name or a form action; null when it points anywhere else. */
export function peopleSoftPath(cfg: Origin, target: string): string | null {
  const raw = target.trim();
  if (!raw || /\p{Cc}/u.test(raw) || /^(?:\/\/|\/\\|\\)/.test(raw)) return null;
  let url: URL;
  try {
    url =
      /^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith("/")
        ? new URL(raw, cfg.origin)
        : new URL(`${cfg.componentBase}${raw}`, cfg.origin);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.origin !== new URL(cfg.origin).origin) return null;
  if (!matchesPeopleSoftComponentBase(url.pathname, cfg.componentBase) || isSsoLogoutUrl(url.href))
    return null;
  return `${url.pathname}${url.search}`;
}

const SIS_STEPS = 5;

class SessionLost extends Error {}

/** The school's page is not one Hayzen knows, which signing in again cannot change. */
class UnreadablePage extends HayzenRpcError {
  constructor(message: string) {
    super("Unavailable", message);
  }
}

function makePortal(ctx: PeopleSoftSyncContext, cfg: Origin, entryComponent: string) {
  const entryUrl = cfg.ssoEntryUrl ?? `${cfg.origin}${cfg.componentBase}${entryComponent}`;
  return async (target: string, post?: string): Promise<PortalFetchResult> => {
    if (ctx.signal?.aborted)
      throw new HayzenRpcError("Unavailable", `${ctx.uni.portalName} sync cancelled.`);
    const path = peopleSoftPath(cfg, target);
    if (!path) throw new HayzenRpcError("Invalid", "Blocked unsafe or cross-origin portal target.");
    const res = await ctx.fetchPortalPage(
      ctx.universityId,
      {
        entryUrl,
        expectedOrigin: cfg.origin,
        path,
        method: post === undefined ? "GET" : "POST",
        ...(post === undefined ? {} : { body: post }),
      },
      ctx.signal,
    );
    if (res.redirectedToSso || res.status === 401 || isPeopleSoftSessionExpired(res.html))
      throw new SessionLost();
    return res;
  };
}

type Portal = ReturnType<typeof makePortal>;

/** A document that starts but never ends would read as a shorter, valid report. */
const isCutOff = (html: string): boolean => /<html\b/i.test(html) && !/<\/html\s*>/i.test(html);

/** Opens one term from the term grid in `html`. Null when that page has no form to post. */
async function postTerm(
  portal: Portal,
  component: string,
  html: string,
  option: PeopleSoftTermOption,
): Promise<PortalFetchResult | null> {
  const form = parsePeopleSoftForm(html);
  if (!form) return null;
  if (option.action) {
    return portal(form.action ?? component, buildPeopleSoftPostback(form, option.action));
  }
  const go = findPeopleSoftAction(html, "SSR_PB_GO") ?? "DERIVED_SSS_SCT_SSR_PB_GO";
  return portal(
    form.action ?? component,
    buildPeopleSoftPostback(form, go, { [option.radioName]: option.value }),
  );
}

/**
 * Opens a component that starts with a term grid and returns the page for one term. Tries the
 * ranked terms in order (at most `maxTerms`) until `accept` says the page has what we need.
 */
async function openTermPage<T>(
  portal: Portal,
  component: string,
  parse: (html: string) => T,
  accept: (parsed: T) => boolean,
  opts: {
    readonly preferredCode?: string | undefined;
    readonly maxTerms: number;
    readonly separateSpringSummer: boolean;
  },
): Promise<{
  parsed: T;
  option: PeopleSoftTermOption | null;
  /** The nearest listed term after `option`. */
  later: PeopleSoftTermOption | null;
} | null> {
  const open = async (): Promise<PortalFetchResult> => {
    const res = await portal(component);
    if (res.status !== 200)
      throw new HayzenRpcError(
        "Unavailable",
        res.status
          ? `${component} returned HTTP ${res.status}.`
          : `Could not reach ${component} (connection reset or timed out).`,
      );
    if (isPeopleSoftNotAuthorized(res.html))
      throw new HayzenRpcError("Unavailable", `${component} is not available to this account.`);
    return res;
  };
  let page = await open();
  const options = parsePeopleSoftTermOptions(page.html, opts.separateSpringSummer);
  // Students with a single term go straight to the results page.
  if (options.length === 0) {
    const parsed = parse(page.html);
    return accept(parsed) ? { parsed, option: null, later: null } : null;
  }
  const ranked = rankPeopleSoftTerms(options);
  if (opts.preferredCode) {
    const i = ranked.findIndex((o) => o.term?.code === opts.preferredCode);
    if (i > 0) ranked.unshift(...ranked.splice(i, 1));
  }
  for (const [n, option] of ranked.slice(0, opts.maxTerms).entries()) {
    if (n > 0) page = await open(); // fresh ICStateNum for the next postback
    const res = await postTerm(portal, component, page.html, option);
    if (!res) return null;
    if (res.status !== 200 || isPeopleSoftNotAuthorized(res.html)) {
      const why =
        res.status === 200 ? "not authorized" : res.status ? `HTTP ${res.status}` : "no answer";
      throw new HayzenRpcError("Unavailable", `${component} returned ${why} for ${option.label}.`);
    }
    const parsed = parse(res.html);
    if (accept(parsed)) {
      const code = option.term?.code;
      const later = options
        .filter((o) => code && o.term && o.term.code > code)
        .sort((a, b) => a.term!.code.localeCompare(b.term!.code))[0];
      return { parsed, option, later: later ?? null };
    }
  }
  return null;
}

/** Longest session list worth reading, so an odd page cannot cause endless requests. */
const MAX_GRADE_SESSIONS = 20;
/** The same for a term list. Three terms a year fill it in 13 years. */
const MAX_GRADE_TERMS = 40;

interface PostedGrades {
  readonly grades: ReadonlyArray<TranscriptCourse>;
  /** Terms or sessions that were not read. Their saved grades stay. */
  readonly unread: ReadonlyArray<string>;
  /** Why grades are missing. Thrown after the save, so what was read is kept. */
  readonly problem?: unknown;
}

/** Why a page gave no grades, for the sync message. */
function gradesProblem(res: PortalFetchResult): string {
  if (res.status === 0) return "no answer";
  if (res.status !== 200) return `HTTP ${res.status}`;
  return isPeopleSoftNotAuthorized(res.html) ? "not authorized" : "the grades page was unreadable";
}

/**
 * Posted grades from every session in the grades page dropdown, starting from the session already
 * open in `first`. A session that cannot be read is named in `unread` with the reason, so its saved grades stay.
 */
async function readPostedGradeSessions(
  portal: Portal,
  component: string,
  first: { readonly html: string; readonly grades: TranscriptCourse[] },
  rules: PeopleSoftGradingRules,
): Promise<{ grades: TranscriptCourse[]; unread: string[] }> {
  const fingerprint = (rows: ReadonlyArray<TranscriptCourse>) =>
    JSON.stringify(rows.map((c) => [c.courseCode, c.section, c.finalGrade]));
  const grades = [...first.grades];
  const seen = new Set(first.grades.length > 0 ? [fingerprint(first.grades)] : []);
  const unread: string[] = [];
  const others = parsePeopleSoftSessionOptions(first.html).filter((o) => !o.selected);
  let html: string | undefined = first.html;
  for (const option of others.slice(-MAX_GRADE_SESSIONS)) {
    try {
      // Each postback needs the state number of the page before it.
      html ??= (await portal(component)).html;
      const form = parsePeopleSoftForm(html);
      html = undefined;
      if (!form) throw new Error("the page had no form");
      const res = await portal(
        form.action ?? component,
        buildPeopleSoftPostback(form, PEOPLESOFT_SESSION_ACTION, {
          [PEOPLESOFT_SESSION_FIELD]: option.value,
        }),
      );
      const rows =
        res.status === 200 && !isPeopleSoftNotAuthorized(res.html)
          ? parsePeopleSoftPostedGrades(res.html, rules)
          : null;
      const shown = parsePeopleSoftSessionOptions(res.html).find((o) => o.selected);
      // Never file one session's grades under another: the page must show the requested session,
      // and must not repeat rows already read.
      if (!rows) throw new Error(gradesProblem(res));
      if (shown?.value !== option.value) throw new Error("the page stayed on another session");
      if (rows.length > 0 && seen.has(fingerprint(rows)))
        throw new Error("the page repeated another session's grades");
      seen.add(fingerprint(rows));
      grades.push(...rows);
      html = res.html;
    } catch (error) {
      if (error instanceof SessionLost) throw error;
      unread.push(`${option.label} (${error instanceof Error ? error.message : "unknown error"})`);
      html = undefined;
    }
  }
  return { grades, unread };
}

const changeTermAction = (html: string): string | null =>
  findPeopleSoftAction(html, "SSS_TERM_LINK") ??
  /<(?:a|button|input)\b[^<>]*\bid\s*=\s*["'](DERIVED_SSS_SCT_SSS_TERM_LINK)["']/i.exec(
    html,
  )?.[1] ??
  null;

const hasTermList = (res: PortalFetchResult): boolean =>
  res.status === 200 &&
  !isPeopleSoftNotAuthorized(res.html) &&
  parsePeopleSoftTermOptions(res.html).length > 0;

/** The answer to "Change Term" when `page` shows one term's grades, or `page` itself when it has no such button. */
async function openTermList(
  portal: Portal,
  component: string,
  page: PortalFetchResult,
): Promise<PortalFetchResult> {
  if (hasTermList(page)) return page;
  const action = changeTermAction(page.html);
  const form = action ? parsePeopleSoftForm(page.html) : null;
  if (!action || !form) return page;
  return portal(form.action ?? component, buildPeopleSoftPostback(form, action));
}

/**
 * Posted grades from the standard View My Grades page, for every listed term that has started.
 * Returns what it could read. If a page fails or the session ends, `problem` says so.
 */
async function readTermGrades(
  portal: Portal,
  component: string,
  rules: PeopleSoftGradingRules,
): Promise<PostedGrades> {
  const grades: TranscriptCourse[] = [];
  const unread: string[] = [];
  try {
    const first = await portal(component);
    let list = await openTermList(portal, component, first);
    const options = parsePeopleSoftTermOptions(list.html, rules.separateSpringSummer);
    // Students with a single term go straight to its grades.
    if (options.length === 0) {
      const failed = list.status !== 200 || isPeopleSoftNotAuthorized(list.html);
      const only = failed ? null : parsePeopleSoftTermGrades(first.html, rules);
      if (!only) throw new Error(`Could not read your grades (${gradesProblem(list)}).`);
      if (list !== first) unread.push("other terms (Change Term listed none)");
      return { grades: only.grades, unread };
    }
    const started = rankPeopleSoftTerms(
      options.filter((o) => !o.term || !isUpcomingPeopleSoftTerm(o.term)),
    );
    let tried = 0;
    let why = "";
    let prev: PortalFetchResult | undefined;
    for (const option of started.slice(0, MAX_GRADE_TERMS)) {
      // Each postback needs the state number of a fresh term list.
      if (tried > 0) {
        const reuse = prev?.status === 200 && changeTermAction(prev.html) ? prev : undefined;
        list = await openTermList(portal, component, reuse ?? (await portal(component)));
      }
      tried++;
      const posted = hasTermList(list)
        ? await postTerm(portal, component, list.html, option)
        : null;
      const res = posted ?? list;
      prev = res;
      const shown = parsePeopleSoftTermGrades(res.html, rules);
      // Never file one term's grades under another.
      if (posted && shown && shown.term.code === option.term?.code) grades.push(...shown.grades);
      else {
        why = posted && shown ? "the page showed another term" : gradesProblem(res);
        unread.push(`${option.label} (${why})`);
      }
      // Without an answer or a usable term list, trying every other term would only delay the timetable.
      if (!posted || res.status === 0) break;
    }
    unread.push(...started.slice(tried).map((o) => o.label));
    if (why) {
      throw new Error(
        grades.length > 0
          ? `Could not read grades for ${unread.join(", ")}.`.slice(0, 500)
          : `Could not read your grades (${why}).`,
      );
    }
    return { grades, unread };
  } catch (problem) {
    return { grades, unread, problem };
  }
}

/** What the SIS row says when the timetable belongs to a term that has not started yet. */
export const heldTermNote = (held: HeldSisTerm): string =>
  `${held.label} classes start ${held.firstClassDate}. Hayzen switches to that term on ${held.switchDate}.`;

const MAX_MCMASTER_EXAM_EVENTS = 20;

/** Mosaic's exam landing page lists events; each event must be opened to read its exam table. */
async function readMcMasterExams(
  portal: Portal,
  component: string,
  opts: {
    readonly sourceId: SourceId;
    readonly courseIdLookup: (code: string) => CourseId | undefined;
  },
  portalName: string,
): Promise<{ exams: ExamEvent[]; note: string }> {
  function fail(why: string): never {
    throw new HayzenRpcError(
      "Unavailable",
      "Could not read " + portalName + " exam schedule: " + why + ".",
    );
  }
  const check = (res: PortalFetchResult): PortalFetchResult => {
    if (res.status !== 200)
      fail(res.status ? "HTTP " + res.status : "connection reset or timed out");
    if (isPeopleSoftNotAuthorized(res.html)) fail("not available to this account");
    return res;
  };
  let page = check(await portal(component));
  const events = parseMcMasterExamEvents(page.html);
  if (events.length === 0)
    return {
      exams: [],
      note: " " + portalName + " listed no exam events; previously saved exams were kept.",
    };
  if (events.length > MAX_MCMASTER_EXAM_EVENTS)
    fail("too many exam events (more than " + MAX_MCMASTER_EXAM_EVENTS + ")");

  const exams = new Map<ExamEvent["id"], ExamEvent>();
  for (const [n, event] of events.entries()) {
    let action = event.action;
    if (n > 0) {
      // Reopen the landing page for fresh PeopleSoft state before the next event.
      page = check(await portal(component));
      const current = parseMcMasterExamEvents(page.html);
      const same = current.find((e) => e.action === event.action && e.label === event.label);
      const matches = current.filter((e) => e.label === event.label);
      const selected = same ?? (matches.length === 1 ? matches[0] : undefined);
      if (!selected) fail("an exam event is no longer listed");
      action = selected.action;
    }
    const form = parsePeopleSoftForm(page.html);
    if (!form) fail("the exam event has no form");
    const res = check(
      await portal(form.action ?? component, buildPeopleSoftPostback(form, action)),
    );
    const parsed = parseMcMasterExamSchedule(res.html, { ...opts, eventLabel: event.label });
    if (!parsed.tableFound) fail("an exam event did not return an exam table");
    if (parsed.unreadableRows > 0)
      fail(
        parsed.unreadableRows +
          (parsed.unreadableRows === 1 ? " exam row" : " exam rows") +
          " could not be read",
      );
    if (!parsed.exams.length && events.length > 1) fail("an event returned an empty exam table");
    for (const exam of parsed.exams) {
      if (!addMcMasterExam(exams, exam)) fail("conflicting end times for the same exam");
    }
  }
  return {
    exams: [...exams.values()],
    note:
      exams.size === 0
        ? " " + portalName + " listed no exams; previously saved exams were kept."
        : "",
  };
}

/** Timetable, exams, transcript/CGPA and holds from PeopleSoft Student Self Service. */
export async function syncPeopleSoftSis(
  ctx: PeopleSoftSyncContext,
  sis: PeopleSoftCsDriverConfig,
  prevSis: Connection | undefined,
): Promise<{ meetingsSynced: number; examsSynced: number; transcriptCoursesSynced: number }> {
  const { uni, universityId, syncedAt, emit, store } = ctx;
  const portal = makePortal(ctx, sis, sis.studentCenter ?? sis.classSchedule);
  const urlOf = (component: string) => `${sis.origin}${sis.componentBase}${component}`;
  /** A school whose Spring runs May to August calls it "Spring", as its LMS courses do. */
  const termName = (label: string) =>
    springStartsInMay(uni) ? label.replace(/^Spring\/Summer\b/, "Spring") : label;
  const separateSpringSummer = hasSeparateSpringSummer(uni);
  let synced = { meetingsSynced: 0, examsSynced: 0, transcriptCoursesSynced: 0 };
  let examNote = "";
  let examProblem: { error: unknown } | undefined;
  const saveState = async (kind: "needs_reauth" | "error", error: string, done: number) => {
    await store.saveConnection(
      transitionConnection(prevSis, "banner_sis", universityId, {
        kind,
        attemptAt: syncedAt,
        error,
      })!,
    );
    emit({ platform: "banner_sis", phase: kind, message: error, done, total: SIS_STEPS });
  };

  const sources: Source[] = [];
  let meetings: ClassMeeting[] = [];
  let courseTitles: Array<Pick<Course, "id" | "name">> = [];
  let termLabel: string | undefined;
  let termCode: string | undefined;
  let nextTerm: UpcomingSisTerm | undefined;
  let nextTermSynced = true;
  const scheduled: Array<{ term: string; code: string; name: string }> = [];
  let step = 0;
  try {
    // 1. Timetable: the current term, or the next one when the current one lists no classes.
    emit({
      platform: "banner_sis",
      phase: "fetching",
      message: `Syncing ${uni.portalName} timetable…`,
      done: 0,
      total: SIS_STEPS,
    });
    const resolveCourseId = (code: string): CourseId =>
      ctx.lookupCourseId(code) ?? (`course_banner_${ctx.normCode(code).toLowerCase()}` as CourseId);
    const timetableOnly =
      (!sis.courseHistory || !!sis.programGrades) && !sis.examSchedule && !sis.studentCenter;
    const schedulePortal: Portal = async (target, post) => {
      let res = await portal(target, post);
      if (post === undefined && res.status === 200 && !isPeopleSoftNotAuthorized(res.html)) {
        const inner = findFluidTargetPath(res.html, "SSR_VW_CLASS_FL");
        const innerPath = inner ? peopleSoftPath(sis, inner) : null;
        if (
          innerPath &&
          innerPath !== peopleSoftPath(sis, target) &&
          !res.html.includes("SSR_SBJCT_LVL1_row$") &&
          !res.html.includes("DERIVED_SSR_FL_SSR_VW_CLSCHD_OPT")
        ) {
          res = await portal(innerPath);
        }
      }
      const byClass = "DERIVED_SSR_FL_SSR_VW_CLSCHD_OPT";
      const button = /<input\b[^>]*\bid=["']DERIVED_SSR_FL_SSR_VW_CLSCHD_OPT["'][^>]*>/i.exec(
        res.html,
      )?.[0];
      if (res.status !== 200 || !button || /\schecked\b/i.test(button)) return res;
      const form = parsePeopleSoftForm(res.html);
      if (!form) return res;
      return portal(
        form.action ?? target,
        buildPeopleSoftPostback(form, byClass, { [byClass]: "L" }),
      );
    };
    const openSchedule = (opts: { preferredCode?: string | undefined; maxTerms: number }) =>
      openTermPage(
        schedulePortal,
        sis.classSchedule,
        (html) => parsePeopleSoftClassSchedule(html, resolveCourseId, separateSpringSummer),
        (p) =>
          timetableOnly || uni.timetableOmitsOnlineCourses
            ? p.courses.length > 0
            : p.courses.some((c) => c.meetings.length > 0),
        { ...opts, separateSpringSummer },
      );
    type Schedule = NonNullable<Awaited<ReturnType<typeof openSchedule>>>;
    const readSchedule = ({ parsed: { courses, term }, option }: Schedule) => {
      const label = termName(term?.label ?? option?.term?.label ?? "") || undefined;
      if (label && universityId === "sheridan") {
        for (const c of courses) scheduled.push({ term: label, code: c.courseCode, name: c.title });
      }
      const code = term?.code ?? option?.term?.code;
      sources.push({
        id: `src_ps_sched_${code ?? "cur"}` as SourceId,
        kind: "banner_schedule",
        title: `${uni.portalName} Class Schedule (${label ?? "Current Term"})`,
        quote: courses
          .map(
            (c) =>
              `${c.courseCode}: ${c.meetings.map((m) => `${m.day} ${m.startTime}-${m.endTime} ${m.location ?? ""}`.trim()).join(", ")}`,
          )
          .join(" | ")
          .slice(0, 3000),
        location: `${uni.portalName} · My Class Schedule`,
        url: urlOf(sis.classSchedule),
        observedAt: syncedAt,
        authority: "official",
      });
      return {
        label,
        code,
        meetings: courses.flatMap((c) => c.meetings),
        // For a heading without a title, the parser repeats the code.
        courseTitles: courses
          .filter((c) => c.title !== c.courseCode)
          .map((c) => ({ id: resolveCourseId(c.courseCode), name: c.title.slice(0, 180) })),
      };
    };
    const schedule = await openSchedule({ maxTerms: 2 });
    if (
      !schedule &&
      timetableOnly &&
      !sis.courseHistory &&
      !sis.postedGrades &&
      !sis.termGrades &&
      !sis.holdsPage
    ) {
      throw new HayzenRpcError(
        "Unavailable",
        `Could not read class details from ${uni.portalName}.`,
      );
    }
    if (schedule) {
      ({ meetings, courseTitles, label: termLabel, code: termCode } = readSchedule(schedule));
      // uoCampus keeps listing the finished term, so the next one is read too once it has classes.
      const laterCode = schedule.later?.term?.code;
      const following = laterCode
        ? await openSchedule({ preferredCode: laterCode, maxTerms: 1 }).catch((err: unknown) => {
            if (err instanceof SessionLost) throw err;
            nextTermSynced = false;
            return null;
          })
        : null;
      if (following) {
        const { label, meetings: upcoming } = readSchedule(following);
        if (label) nextTerm = { label, meetings: upcoming };
      }
    }

    // 2. Exams for the same term (midterms included when the university publishes them).
    step = 1;
    let exams: ExamEvent[] = [];
    if (sis.examSchedule) {
      emit({
        platform: "banner_sis",
        phase: "fetching",
        message: `Syncing official exam schedule from ${uni.portalName}…`,
        done: 1,
        total: SIS_STEPS,
      });
      const examSourceId = `src_ps_exams_${termCode ?? "cur"}` as SourceId;
      if (sis.examSchedule === MCMASTER_EXAM_COMPONENT) {
        try {
          const found = await readMcMasterExams(
            portal,
            sis.examSchedule,
            { sourceId: examSourceId, courseIdLookup: ctx.lookupCourseId },
            uni.portalName,
          );
          exams = found.exams;
          examNote = found.note;
        } catch (err) {
          if (
            err instanceof SessionLost ||
            ctx.signal?.aborted ||
            (err instanceof HayzenRpcError && err.code === "Invalid")
          )
            throw err;
          // Saved exams are replaced only by a complete result. Keep them and still save the
          // timetable and grades, then report the exam problem after the save.
          examProblem = { error: err };
          exams = [];
        }
      } else {
        const found = await openTermPage(
          portal,
          sis.examSchedule,
          (html) =>
            parsePeopleSoftExamSchedule(html, {
              sourceId: examSourceId,
              courseIdLookup: ctx.lookupCourseId,
              separateSpringSummer,
            }),
          (list) => list.length > 0,
          { preferredCode: termCode, maxTerms: 1, separateSpringSummer },
        );
        exams = found?.parsed ?? [];
      }
      if (exams.length > 0) {
        sources.push({
          id: examSourceId,
          kind: "banner_exam",
          title: `${uni.portalName} Official Exam Schedule`,
          quote: exams
            .map(
              (e) =>
                `${e.courseCode} (${e.examType}): ${e.date} ${e.startTime}-${e.endTime} @ ${e.location ?? "TBA"}`,
            )
            .join(" | ")
            .slice(0, 3000),
          location: `${uni.portalName} · My Exam Schedule`,
          url: urlOf(sis.examSchedule),
          observedAt: syncedAt,
          authority: "official",
        });
      }
    }

    // 3. Transcript and CGPA from My Course History (one page, every term), or posted grades term by term.
    step = 2;
    const historyComponent = sis.courseHistory ?? sis.postedGrades;
    const gradeComponent = historyComponent ?? sis.termGrades;
    const gradePage = sis.courseHistory ? "My Course History" : `${uni.portalName} Grades`;
    if (gradeComponent) {
      emit({
        platform: "banner_sis",
        phase: "fetching",
        message: `Syncing official grades${sis.courseHistory ? " & CGPA" : ""} from ${uni.portalName}…`,
        done: 2,
        total: SIS_STEPS,
      });
    }
    let history = historyComponent ? await portal(historyComponent) : undefined;
    if (
      history &&
      sis.courseHistory &&
      history.status === 200 &&
      !isPeopleSoftNotAuthorized(history.html)
    ) {
      const innerHistory = findFluidTargetPath(history.html, "SSR_CRSE_HIST_FL");
      const innerHistoryPath = innerHistory ? peopleSoftPath(sis, innerHistory) : null;
      if (
        innerHistoryPath &&
        innerHistoryPath !== peopleSoftPath(sis, sis.courseHistory) &&
        !history.html.includes("CRSE_NAME$0") &&
        !history.html.includes("DERIVED_SSS_HST_SSR_STATUS_LONG$") &&
        !history.html.includes("ps_grid-flex")
      ) {
        history = await portal(innerHistoryPath);
      }
    }
    if (history && (history.status !== 200 || isPeopleSoftNotAuthorized(history.html))) {
      const why =
        history.status === 200
          ? "not authorized"
          : history.status
            ? `HTTP ${history.status}`
            : "no answer";
      throw new HayzenRpcError("Unavailable", `${gradePage} returned ${why}.`);
    }
    if (history && universityId === "sheridan" && isCutOff(history.html))
      throw new HayzenRpcError("Unavailable", `${gradePage} arrived incomplete.`);
    const gradeRules = {
      gradePoints: uni.gradePoints,
      failingGrades: uni.failingGrades ?? ["F"],
      zeroPointGrades: uni.zeroPointGrades ?? [],
      creditGrades: uni.creditGrades ?? [],
      percentGrades: uni.percentGrades,
      uncountedSubjects: uni.uncountedSubjects,
      separateSpringSummer,
    };
    const firstSession =
      history && !sis.courseHistory
        ? parsePeopleSoftPostedGrades(history.html, gradeRules)
        : undefined;
    if (firstSession === null) {
      throw new HayzenRpcError(
        "Unavailable",
        `Could not identify the selected grades session in ${uni.portalName}.`,
      );
    }
    const sessions: PostedGrades | undefined =
      firstSession && history && sis.postedGrades
        ? await readPostedGradeSessions(
            portal,
            sis.postedGrades,
            { html: history.html, grades: firstSession },
            gradeRules,
          )
        : !historyComponent && sis.termGrades
          ? await readTermGrades(portal, sis.termGrades, gradeRules)
          : undefined;
    const posted = sessions?.grades.map((c) => ({ ...c, termLabel: termName(c.termLabel) }));
    const transcript =
      posted ??
      (history
        ? (sis.programGrades ? parseSheridanCourseHistory : parsePeopleSoftCourseHistory)(
            history.html,
            gradeRules,
          ).map((c) => ({
            ...c,
            termLabel: termName(c.termLabel),
          }))
        : []);
    let profile: StudentProfile | undefined;
    if (sis.courseHistory && transcript.length > 0) {
      const cgpa = computeCgpaSummary(transcript, universityId);
      profile = {
        registrationWindows: [],
        ...(cgpa.cumulativeGpa !== null ? { cumulativeGpa: cgpa.cumulativeGpa } : {}),
        gpaScale: cgpa.gpaScale,
        totalEarnedCredits: cgpa.totalEarnedCredits,
      };
      sources.push({
        id: "src_ps_grades" as SourceId,
        kind: "banner_grades",
        title: `${uni.portalName} Official Final Grades`,
        quote: `Cumulative GPA: ${cgpa.cumulativeGpa ?? "N/A"}/${cgpa.gpaScale} · Earned credits: ${cgpa.totalEarnedCredits} across ${transcript.length} graded courses.`,
        location: `${uni.portalName} · My Course History`,
        url: urlOf(sis.courseHistory),
        observedAt: syncedAt,
        authority: "official",
      });
    }
    for (const { termCode, termLabel } of new Map(posted?.map((c) => [c.termCode, c])).values()) {
      if (!posted || !gradeComponent) break;
      sources.push({
        id: `src_ps_grades_${termCode}` as SourceId,
        kind: "banner_grades",
        title: `${uni.portalName} Official Final Grades (${termLabel})`,
        quote: `${posted.filter((c) => c.termCode === termCode).length} posted grades for ${termLabel}.`,
        location: `${uni.portalName} · Grades`,
        url: urlOf(gradeComponent),
        observedAt: syncedAt,
        authority: "official",
      });
    }

    // 4. Holds from the Student Center. `null` (page missing or unreadable) keeps the holds Hayzen already has.
    step = 3;
    const signedOut = sessions?.problem instanceof SessionLost;
    if (!signedOut && sis.programGrades) {
      const grades = await portal(sis.programGrades).catch((error) => {
        if (error instanceof SessionLost) throw error;
        return undefined;
      });
      const official = grades?.status === 200 ? parseSheridanProgramGrades(grades.html) : null;
      if (official) {
        profile = { ...profile, ...official };
        sources.push({
          id: "src_ps_program_gpa" as SourceId,
          kind: "banner_grades",
          title: "Program cumulative GPA",
          quote: `Program cumulative GPA: ${official.cumulativeGpa}/4`,
          location: `${uni.portalName} · View Grades`,
          url: urlOf(sis.programGrades),
          observedAt: syncedAt,
          authority: "official",
        });
      }
    }
    const holdsComponent = signedOut ? undefined : (sis.holdsPage ?? sis.studentCenter);
    if (holdsComponent) {
      emit({
        platform: "banner_sis",
        phase: "fetching",
        message: `Checking holds on ${uni.portalName}…`,
        done: 3,
        total: SIS_STEPS,
      });
    }
    const center = holdsComponent ? await portal(holdsComponent) : undefined;
    const holds =
      center?.status === 200
        ? sis.holdsPage
          ? parsePeopleSoftHoldsPage(center.html)
          : parsePeopleSoftStudentCenterHolds(center.html)
        : null;

    // These profile pages supplement the SIS import. An unavailable page must not erase saved fields,
    // but an expired session must still report needs_reauth rather than a false connected state.
    if (!signedOut && sis.academicProgram) {
      const page = await portal(sis.academicProgram).catch((err) => {
        if (err instanceof SessionLost) throw err;
        return undefined;
      });
      const parseProgram =
        universityId === "concordia"
          ? parseConcordiaAcademicProgram
          : parsePeopleSoftAcademicProgram;
      const program = page?.status === 200 ? parseProgram(page.html) : null;
      if (program) {
        profile = { registrationWindows: [], ...profile, ...program };
        sources.push({
          id: "src_ps_academic_program" as SourceId,
          kind: "banner_status",
          title: `${uni.portalName} Academic Program`,
          quote: [program.program, program.college, program.level].filter(Boolean).join(" · "),
          location: `${uni.portalName} · Academic Program`,
          url: urlOf(sis.academicProgram),
          observedAt: syncedAt,
          authority: "official",
        });
      }
    }
    if (!signedOut && sis.progressionReport) {
      const page = await portal(sis.progressionReport).catch((err) => {
        if (err instanceof SessionLost) throw err;
        return undefined;
      });
      const progression = page?.status === 200 ? parsePeopleSoftProgression(page.html) : null;
      if (progression) {
        profile = { registrationWindows: [], ...profile, progression };
        const quote = [
          progression.termLabel,
          progression.effectiveDate,
          progression.termAverage === undefined
            ? undefined
            : `Session average ${progression.termAverage}%`,
          progression.cumulativeAverage === undefined
            ? undefined
            : `Cumulative average ${progression.cumulativeAverage}%`,
          progression.reviewCode ? `Grade review ${progression.reviewCode}` : undefined,
        ]
          .filter(Boolean)
          .join(" · ");
        sources.push({
          id: "src_ps_progression" as SourceId,
          kind: "banner_status",
          title: `${uni.portalName} Grade Report – Progression`,
          quote,
          location: `${uni.portalName} · Program Status`,
          url: urlOf(sis.progressionReport),
          observedAt: syncedAt,
          authority: "official",
        });
      }
    }

    // Without readable history rows, the registrations Hayzen already has stay.
    const enrolled =
      universityId === "sheridan" && history ? sheridanRegistrations(history.html) : null;
    if (ctx.signal?.aborted) throw new HayzenRpcError("Unavailable", "Sync cancelled.");
    const saved = await store.applySisSync({
      universityId,
      ...(enrolled
        ? {
            registrations: [
              ...new Map([...enrolled, ...scheduled].map((c) => [c.term + c.code, c])).values(),
            ],
          }
        : {}),
      meetings,
      courseTitles,
      exams,
      transcript,
      holds: holds ?? [],
      holdsSynced: holds !== null,
      ...(profile ? { profile } : {}),
      sources,
      termLabel,
      nextTerm,
      nextTermSynced,
      syncedAt,
    });
    synced = saved;
    if (sessions?.problem) throw sessions.problem;
    if (examProblem) throw examProblem.error;
    const unreadNote = sessions?.unread.length
      ? ` Could not read grades for ${sessions.unread.join(", ")}.`
      : "";
    emit({
      platform: "banner_sis",
      phase: "done",
      message:
        (saved.heldTerm
          ? heldTermNote(saved.heldTerm)
          : `Synced ${saved.meetingsSynced} class meetings${termLabel ? ` (${termLabel})` : ""} and ${saved.examsSynced} exams from ${uni.portalName}.`) +
        unreadNote +
        examNote,
      done: SIS_STEPS,
      total: SIS_STEPS,
    });
    return saved;
  } catch (err) {
    if (err instanceof SessionLost) {
      await saveState(
        "needs_reauth",
        `Could not auto-authenticate ${uni.portalName}. Sign in again to refresh SSO.`,
        step,
      );
    } else {
      await saveState(
        "error",
        err instanceof Error ? err.message : `${uni.portalName} sync failed.`,
        step,
      );
    }
    return synced;
  }
}

/** More paged course lists than any report should have, so an odd page cannot cause endless requests. */
const MAX_COURSE_LISTS = 30;

/**
 * Opens every paged course list ("1-10 of 11") in full, one request each. Stops at the first answer
 * that is not the whole report and returns the last good page; the parser marks lists still cut off.
 */
async function loadWholeCourseLists(
  portal: Portal,
  component: string,
  html: string,
  readPage: (page: string) => string,
): Promise<string> {
  const shape = (page: string) =>
    [countTmuAuditStatuses(page), ...tmuAuditOutline(page).sort()].join("\n");
  const expected = shape(html);
  const tried = new Set<string>();
  while (tried.size < MAX_COURSE_LISTS) {
    const action = findTmuAuditViewAllActions(html).find((id) => !tried.has(id));
    const form = parsePeopleSoftForm(html);
    if (!action || !form) break;
    tried.add(action);
    const res = await portal(form.action ?? component, buildPeopleSoftPostback(form, action));
    if (res.status !== 200 || isPeopleSoftNotAuthorized(res.html)) break;
    const page = readPage(res.html);
    if (
      hasCollapsedPeopleSoftAuditSections(page) ||
      shape(page) !== expected ||
      !parseTmuAdvisementReport(page)
    )
      break;
    html = page;
  }
  return html;
}

/**
 * The school's button accepts a notice in the student's name, so without their agreement open nothing.
 * Returns the connection saved instead, or null when the audit may be opened.
 */
export async function holdAuditForNotice(
  store: PeopleSoftSyncContext["store"],
  uni: UniversityProfile,
  prevAudit: Connection | undefined,
): Promise<Connection | null> {
  if (!auditNoticeStatus(uni, null)) return null;
  if (auditNoticeStatus(uni, (await store.getSettings()).acceptedAuditNotice)?.agreed) return null;
  return store.saveConnection({
    provider: "uachieve_audit",
    universityId: uni.id,
    state: "disconnected",
    ...(prevAudit?.lastSuccessAt ? { lastSuccessAt: prevAudit.lastSuccessAt } : {}),
    courseCount: prevAudit?.courseCount ?? 0,
  });
}

/** Degree audit from PeopleSoft Academic Advisement ("My Academic Requirements"). */
export async function syncPeopleSoftAudit(
  ctx: PeopleSoftSyncContext,
  audit: PeopleSoftAdvisementDriverConfig,
  prevAudit: Connection | undefined,
): Promise<void> {
  const { uni, universityId, syncedAt, emit, store } = ctx;
  const notice = audit.notice;
  const skipWithoutAgreement = async (): Promise<boolean> => {
    if (!(await holdAuditForNotice(store, uni, prevAudit))) return false;
    emit({
      platform: "uachieve_audit",
      phase: "done",
      message: `Skipped the degree audit until you agree to ${uni.shortName}'s notice.`,
      done: 2,
      total: 2,
    });
    return true;
  };
  if (await skipWithoutAgreement()) return;
  const portal = makePortal(
    ctx,
    { ...audit, ssoEntryUrl: auditEntryUrl(uni)! },
    audit.academicRequirements,
  );
  const save = async (
    outcome: Parameters<typeof transitionConnection>[3],
    message: string,
    phase: SyncProgressEvent["phase"],
    done: number,
  ) => {
    await store.saveConnection(
      transitionConnection(prevAudit, "uachieve_audit", universityId, outcome)!,
    );
    emit({ platform: "uachieve_audit", phase, message, done, total: 2 });
  };
  emit({
    platform: "uachieve_audit",
    phase: "connecting",
    message: `Reading academic requirements from ${uni.portalName}…`,
    done: 0,
    total: 2,
  });
  try {
    const first = await portal(audit.academicRequirements);
    if (first.status !== 200 || isPeopleSoftNotAuthorized(first.html)) {
      const why =
        first.status === 200 ? "no report" : first.status ? `HTTP ${first.status}` : "no answer";
      const msg = `Academic requirements returned ${why}.`;
      return await save({ kind: "error", attemptAt: syncedAt, error: msg }, msg, "error", 0);
    }
    // Satisfied groups arrive collapsed without a status; "Expand All" shows every one.
    const concordia = universityId === "concordia";
    const tmu = universityId === "tmu";
    const readPage = (page: string) => {
      if (!concordia && !tmu) return page;
      const report = tmu ? tmuAdvisementPage(page) : concordiaStudentCentrePage(page);
      const target = parsePeopleSoftForm(report)?.action;
      if (
        target &&
        !peopleSoftPath(audit, target)
          ?.split("?")[0]
          ?.endsWith("/" + audit.academicRequirements)
      )
        throw new HayzenRpcError("Invalid", "Unexpected academic requirements form target.");
      return report;
    };
    let html = readPage(first.html);
    const asked = notice && auditNoticePage(first.html, notice);
    if (notice && asked) {
      const noticeForm = parsePeopleSoftForm(html);
      if (asked === "changed" || !noticeForm)
        throw new UnreadablePage(
          `${uni.shortName}'s page before the degree audit shows something Hayzen does not recognize, so Hayzen did not accept its notice. Open the report in ${uni.portalName} yourself, and check for a Hayzen update.`,
        );
      // Again, because the student can withdraw it while the page loads.
      if (await skipWithoutAgreement()) return;
      const opened = await portal(
        noticeForm.action ?? audit.academicRequirements,
        buildPeopleSoftPostback(noticeForm, notice.button),
      );
      html = readPage(opened.html);
      if (
        opened.status !== 200 ||
        isPeopleSoftNotAuthorized(opened.html) ||
        auditNoticePage(opened.html, notice)
      )
        throw new HayzenRpcError("Unavailable", `${uni.portalName} did not open the degree audit.`);
    }
    let expectedCareerValue: string | undefined;
    if (concordia && hasConcordiaAuditCareerSelector(html)) {
      const ambiguous = () =>
        new HayzenRpcError(
          "Unavailable",
          "Could not identify one degree-bearing academic career. Open your report in Student Centre.",
        );
      let choice = parseConcordiaAuditCareer(html);
      if (!choice) throw ambiguous();
      const selectedValue = choice.value;
      expectedCareerValue = selectedValue;
      if (!choice.alreadySelected) {
        // An open report associated with another career cannot be trusted. Only switch before generation.
        if (findConcordiaAuditExpandAction(html)) throw ambiguous();
        const selectorForm = parsePeopleSoftForm(html);
        if (!choice.selectAction || !selectorForm) throw ambiguous();
        const selected = await portal(
          selectorForm.action ?? audit.academicRequirements,
          buildPeopleSoftPostback(selectorForm, choice.selectAction, {
            [choice.field]: choice.value,
          }),
        );
        if (selected.status !== 200 || isPeopleSoftNotAuthorized(selected.html))
          throw new HayzenRpcError(
            "Unavailable",
            "Could not select the degree-bearing academic career.",
          );
        html = readPage(selected.html);
        choice = parseConcordiaAuditCareer(html);
        if (!choice?.alreadySelected || choice.value !== selectedValue) throw ambiguous();
      }
      if (!findConcordiaAuditExpandAction(html)) {
        const generate = findConcordiaAuditGenerateAction(html);
        const generateForm = parsePeopleSoftForm(html);
        if (!generate || !generateForm)
          throw new HayzenRpcError(
            "Unavailable",
            "Could not find the enabled Generate academic requirements action.",
          );
        const report = await portal(
          generateForm.action ?? audit.academicRequirements,
          buildPeopleSoftPostback(generateForm, generate, { [choice.field]: choice.value }),
        );
        if (report.status !== 200 || isPeopleSoftNotAuthorized(report.html))
          throw new HayzenRpcError("Unavailable", "Generating academic requirements failed.");
        html = readPage(report.html);
        if (hasConcordiaAuditCareerSelector(html)) {
          const reportedCareer = parseConcordiaAuditCareer(html);
          if (!reportedCareer?.alreadySelected || reportedCareer.value !== selectedValue)
            throw ambiguous();
        }
      }
    } else if (
      concordia &&
      findConcordiaAuditGenerateAction(html) &&
      !findConcordiaAuditExpandAction(html)
    ) {
      throw new HayzenRpcError(
        "Unavailable",
        "Could not identify a career selector for academic requirements.",
      );
    }
    const form = parsePeopleSoftForm(html);
    const expand = concordia
      ? findConcordiaAuditExpandAction(html)
      : findPeopleSoftAction(html, "_EXPAND_ALL");
    if (concordia && expand && !form)
      throw new HayzenRpcError("Unavailable", "Academic requirements expansion form is missing.");
    if (form && expand) {
      emit({
        platform: "uachieve_audit",
        phase: "fetching",
        message: "Expanding every requirement…",
        done: 1,
        total: 2,
      });
      const expanded = await portal(
        form.action ?? audit.academicRequirements,
        buildPeopleSoftPostback(form, expand),
      );
      // A collapsed report hides the status of satisfied groups, so never save it as the audit.
      if (expanded.status !== 200 || isPeopleSoftNotAuthorized(expanded.html)) {
        const why =
          expanded.status === 200
            ? "not authorized"
            : expanded.status
              ? `HTTP ${expanded.status}`
              : "no answer";
        throw new HayzenRpcError("Unavailable", `Expanding academic requirements returned ${why}.`);
      }
      const before = tmu ? tmuAuditOutline(html) : [];
      html = readPage(expanded.html);
      const after = tmu ? tmuAuditOutline(html) : [];
      for (const title of before) {
        const at = after.indexOf(title);
        if (at === -1)
          throw new HayzenRpcError("Unavailable", "The expanded report is missing requirements.");
        after.splice(at, 1);
      }
    }
    const finalCareer =
      concordia && hasConcordiaAuditCareerSelector(html)
        ? parseConcordiaAuditCareer(html)
        : undefined;
    if (
      finalCareer !== undefined &&
      (!finalCareer?.alreadySelected ||
        (expectedCareerValue !== undefined && finalCareer.value !== expectedCareerValue))
    )
      throw new HayzenRpcError(
        "Unavailable",
        "Could not confirm the degree-bearing academic career of the report.",
      );
    if ((concordia || tmu) && hasCollapsedPeopleSoftAuditSections(html))
      throw new HayzenRpcError(
        "Unavailable",
        "Academic requirements report still contains collapsed sections.",
      );
    if (universityId === "sheridan" && isCutOff(html))
      throw new HayzenRpcError("Unavailable", "Academic Progress arrived incomplete.");
    const sourceId = "src_ps_audit" as SourceId;
    const summary = tmu
      ? parseTmuAdvisementReport(
          await loadWholeCourseLists(portal, audit.academicRequirements, html, readPage),
          sourceId,
        )
      : parsePeopleSoftAcademicRequirements(html, sourceId, {
          inferStatusFromCreditProgress: concordia,
        });
    if (!summary)
      throw new UnreadablePage(
        `${uni.shortName}'s report is written in a way Hayzen does not recognize, so it kept your saved audit. Open the report in ${uni.portalName}, and check for a Hayzen update.`,
      );
    if (summary.requirements.length === 0) {
      if (universityId === "sheridan")
        throw new HayzenRpcError(
          "Unavailable",
          "No readable semester statuses found in Academic Progress. Check the report in myStudentCentre.",
        );
      if (universityId === "concordia")
        throw new HayzenRpcError(
          "Unavailable",
          "No readable requirements were found in the Concordia audit.",
        );
      if (tmu)
        throw new HayzenRpcError(
          "Unavailable",
          "No readable requirements were found in the Advisement Report.",
        );
      return await save(
        { kind: "connected", syncedAt, courseCount: 0 },
        "Connected to academic requirements (no report found yet).",
        "done",
        2,
      );
    }
    if (ctx.signal?.aborted) throw new HayzenRpcError("Unavailable", "Sync cancelled.");
    const open = summary.requirements.filter((r) => r.status !== "complete").length;
    const progress = [
      summary.earnedCredits !== undefined && summary.requiredCredits !== undefined
        ? `Units: ${summary.earnedCredits}/${summary.requiredCredits}`
        : summary.unitsCompletedPercent !== undefined
          ? `${summary.unitsCompletedPercent}% of units completed`
          : undefined,
      summary.coursesCompletedPercent !== undefined
        ? `${summary.coursesCompletedPercent}% of courses completed`
        : undefined,
      `${open} requirement${open === 1 ? "" : "s"} still open.`,
    ]
      .filter(Boolean)
      .join(" · ");
    await store.applyAuditSync({
      universityId,
      degreeAudit: summary,
      sources: [
        {
          id: sourceId,
          kind: "uachieve_audit",
          title: `Academic Requirements (${uni.shortName})`,
          quote: progress,
          location: `${uni.portalName} · My Academic Requirements`,
          url: `${audit.origin}${audit.componentBase}${audit.academicRequirements}`,
          observedAt: syncedAt,
          authority: "official",
        },
      ],
      syncedAt,
    });
    emit({
      platform: "uachieve_audit",
      phase: "done",
      message: `Synced degree audit (${summary.requirements.length} requirements).`,
      done: 2,
      total: 2,
    });
  } catch (err) {
    if (err instanceof SessionLost) {
      const msg =
        "Could not auto-authenticate academic requirements. Sign in again to refresh SSO.";
      await save({ kind: "needs_reauth", attemptAt: syncedAt, error: msg }, msg, "needs_reauth", 0);
    } else {
      const msg = err instanceof Error ? err.message : "Degree audit sync failed.";
      const unreadable = err instanceof UnreadablePage;
      await save({ kind: "error", attemptAt: syncedAt, error: msg, unreadable }, msg, "error", 0);
    }
  }
}
