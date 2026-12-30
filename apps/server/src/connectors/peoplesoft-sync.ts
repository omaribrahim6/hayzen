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
  buildPeopleSoftPostback,
  computeCgpaSummary,
  findFluidTargetPath,
  findPeopleSoftAction,
  isPeopleSoftNotAuthorized,
  isPeopleSoftSessionExpired,
  isSsoLogoutUrl,
  isUpcomingPeopleSoftTerm,
  MCMASTER_EXAM_COMPONENT,
  matchesPeopleSoftComponentBase,
  parseMcMasterExamEvents,
  parseMcMasterExamSchedule,
  parsePeopleSoftAcademicRequirements,
  parsePeopleSoftAcademicProgram,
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
  PEOPLESOFT_SESSION_ACTION,
  PEOPLESOFT_SESSION_FIELD,
  type PeopleSoftGradingRules,
  rankPeopleSoftTerms,
  springStartsInMay,
  transitionConnection,
  type PeopleSoftAdvisementDriverConfig,
  type PeopleSoftCsDriverConfig,
  type PeopleSoftTermOption,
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
  opts: { readonly preferredCode?: string | undefined; readonly maxTerms: number },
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
  const options = parsePeopleSoftTermOptions(page.html);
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
    let list = await portal(component);
    const options = parsePeopleSoftTermOptions(list.html);
    // Students with a single term go straight to its grades.
    if (options.length === 0) {
      const only = parsePeopleSoftTermGrades(list.html, rules);
      if (!only) throw new Error(`Could not read your grades (${gradesProblem(list)}).`);
      return { grades: only.grades, unread };
    }
    const started = rankPeopleSoftTerms(
      options.filter((o) => !o.term || !isUpcomingPeopleSoftTerm(o.term)),
    );
    let tried = 0;
    let why = "";
    for (const option of started.slice(0, MAX_GRADE_TERMS)) {
      // Each postback needs the state number of a fresh term list.
      if (tried > 0) list = await portal(component);
      tried++;
      const posted = await postTerm(portal, component, list.html, option);
      const res = posted ?? list;
      const shown = parsePeopleSoftTermGrades(res.html, rules);
      // Never file one term's grades under another.
      if (shown && shown.term.code === option.term?.code) grades.push(...shown.grades);
      else {
        why = shown ? "the page showed another term" : gradesProblem(res);
        unread.push(`${option.label} (${why})`);
      }
      // Without an answer or a usable form, trying every other term would only delay the timetable.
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
  const fail = (why: string): never => {
    throw new HayzenRpcError(
      "Unavailable",
      "Could not read " + portalName + " exam schedule: " + why + ".",
    );
  };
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
      action = selected!.action;
    }
    const form = parsePeopleSoftForm(page.html);
    if (!form) fail("the exam event has no form");
    const res = check(
      await portal(form!.action ?? component, buildPeopleSoftPostback(form!, action)),
    );
    const parsed = parseMcMasterExamSchedule(res.html, { ...opts, eventLabel: event.label });
    if (!parsed.tableFound) fail("an exam event did not return an exam table");
    if (parsed.unreadableRows > 0)
      fail(
        parsed.unreadableRows +
          (parsed.unreadableRows === 1 ? " exam row" : " exam rows") +
          " could not be read",
      );
    for (const exam of parsed.exams) {
      const existing = exams.get(exam.id);
      if (!existing) exams.set(exam.id, exam);
      else if (exam.location && !existing.location?.split(", ").includes(exam.location)) {
        exams.set(exam.id, {
          ...existing,
          location: [existing.location, exam.location].filter(Boolean).join(", ").slice(0, 180),
          delivery: existing.location ? existing.delivery : exam.delivery,
        });
      }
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
    const timetableOnly = !sis.courseHistory && !sis.examSchedule && !sis.studentCenter;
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
        (html) => parsePeopleSoftClassSchedule(html, resolveCourseId),
        (p) =>
          timetableOnly || uni.timetableOmitsOnlineCourses
            ? p.courses.length > 0
            : p.courses.some((c) => c.meetings.length > 0),
        opts,
      );
    type Schedule = NonNullable<Awaited<ReturnType<typeof openSchedule>>>;
    const readSchedule = ({ parsed: { courses, term }, option }: Schedule) => {
      const label = termName(term?.label ?? option?.term?.label ?? "") || undefined;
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
    if (!schedule && timetableOnly && !sis.postedGrades && !sis.termGrades && !sis.holdsPage) {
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
            }),
          (list) => list.length > 0,
          { preferredCode: termCode, maxTerms: 1 },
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
    const gradeRules = {
      gradePoints: uni.gradePoints,
      failingGrades: uni.failingGrades ?? ["F"],
      zeroPointGrades: uni.zeroPointGrades ?? [],
      creditGrades: uni.creditGrades ?? [],
      percentGrades: uni.percentGrades,
      uncountedSubjects: uni.uncountedSubjects,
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
        ? parsePeopleSoftCourseHistory(history.html, gradeRules).map((c) => ({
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
      const program = page?.status === 200 ? parsePeopleSoftAcademicProgram(page.html) : null;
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

    if (ctx.signal?.aborted) throw new HayzenRpcError("Unavailable", "Sync cancelled.");
    const saved = await store.applySisSync({
      universityId,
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

/** Degree audit from PeopleSoft Academic Advisement ("My Academic Requirements"). */
export async function syncPeopleSoftAudit(
  ctx: PeopleSoftSyncContext,
  audit: PeopleSoftAdvisementDriverConfig,
  prevAudit: Connection | undefined,
): Promise<void> {
  const { uni, universityId, syncedAt, emit, store } = ctx;
  const portal = makePortal(ctx, audit, audit.academicRequirements);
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
    let html = first.html;
    const form = parsePeopleSoftForm(html);
    const expand = findPeopleSoftAction(html, "_EXPAND_ALL");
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
      html = expanded.html;
    }
    const sourceId = "src_ps_audit" as SourceId;
    const summary = parsePeopleSoftAcademicRequirements(html, sourceId);
    if (summary.requirements.length === 0) {
      return await save(
        { kind: "connected", syncedAt, courseCount: 0 },
        "Connected to academic requirements (no report found yet).",
        "done",
        2,
      );
    }
    if (ctx.signal?.aborted) throw new HayzenRpcError("Unavailable", "Sync cancelled.");
    await store.applyAuditSync({
      universityId,
      degreeAudit: summary,
      sources: [
        {
          id: sourceId,
          kind: "uachieve_audit",
          title: `Academic Requirements (${uni.shortName})`,
          quote: `Units: ${summary.earnedCredits ?? "?"}/${summary.requiredCredits ?? "?"} · ${summary.requirements.filter((r) => r.status !== "complete").length} requirements still open.`,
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
      await save({ kind: "error", attemptAt: syncedAt, error: msg }, msg, "error", 0);
    }
  }
}
