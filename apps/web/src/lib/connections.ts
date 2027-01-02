import type {
  AppSettings,
  Connection,
  ConnectionProvider,
  ConnectionState,
  UniversityId,
} from "@hayzen/contracts";
import {
  auditNoticeStatus,
  lmsName,
  universityCapabilities,
  type UniversityProfile,
} from "@hayzen/core";

export const CONNECTION_WORD: Readonly<Record<ConnectionState, string>> = {
  disconnected: "Not connected",
  waiting_for_signin: "Waiting for sign-in…",
  connected: "Connected",
  syncing: "Syncing…",
  needs_reauth: "Needs sign-in again",
  error: "Sync problem",
};

export const PROVIDER_LABEL: Readonly<
  Record<ConnectionProvider, { readonly name: string; readonly what: string }>
> = {
  brightspace: { name: "Brightspace", what: "Courses, assessments, grades, announcements" },
  banner_sis: { name: "SIS Portal", what: "Timetable, exams, official grades, holds" },
  uachieve_audit: { name: "Degree Audit", what: "Program requirements and remaining courses" },
  western_exams: { name: "Western Exam Schedule", what: "Personal exam dates, times, and rooms" },
};

/** What the student system syncs at this school. Exams with their own sign-in have their own row. */
export function sisContents(uni: UniversityProfile): string {
  const { exams, officialGrades } = universityCapabilities(uni);
  return [
    "Timetable",
    exams && !uni.examPortalUrl && "exams",
    officialGrades && "official grades",
    "holds",
  ]
    .filter(Boolean)
    .join(", ");
}

export const PROVIDER_ORDER: readonly ConnectionProvider[] = [
  "brightspace",
  "banner_sis",
  "uachieve_audit",
  "western_exams",
];

/** Connection rows to show for a school. A saved SIS or audit row stays until its summary has loaded. */
export function visibleProviders(
  uni: UniversityProfile,
  capabilities: { readonly timetable: boolean; readonly degreeAudit: boolean } | undefined,
  connections: readonly Connection[] | undefined,
): ConnectionProvider[] {
  const shown: Readonly<Record<ConnectionProvider, boolean>> = {
    brightspace: true,
    banner_sis: capabilities?.timetable ?? Boolean(connectionOf(connections, "banner_sis")),
    uachieve_audit:
      capabilities?.degreeAudit ?? Boolean(connectionOf(connections, "uachieve_audit")),
    western_exams: Boolean(uni.examPortalUrl),
  };
  return PROVIDER_ORDER.filter((p) => shown[p]);
}

export function emptyCoursesMessage(connections: readonly Connection[] | undefined): string {
  const state = connectionOf(connections, "brightspace")?.state;
  return state === "connected"
    ? "No current-term courses to show."
    : state === "syncing"
      ? "Course sync is running."
      : state === "needs_reauth"
        ? "Sign in again to sync your courses."
        : state === "error"
          ? "Course sync failed. Open University settings for details."
          : "Courses appear here after your first sync.";
}

/** Platform name for this school: the LMS slot is Canvas or Moodle at some of them. */
export function platformName(provider: ConnectionProvider, uni: UniversityProfile): string {
  return provider === "brightspace" ? lmsName(uni) : PROVIDER_LABEL[provider].name;
}

/** What to do after a partial sync. Signing in again only helps a platform that lost its session. */
export function partialSyncDetail(
  problems: ReadonlyArray<Connection>,
  uni: UniversityProfile,
): string {
  const names = (state: ConnectionState) =>
    problems
      .filter((c) => c.state === state)
      .map((c) => platformName(c.provider, uni))
      .join(" and ");
  const expired = names("needs_reauth");
  const failed = names("error");
  return [
    expired && `${expired} couldn't finish. Click Sign in on the row above to refresh.`,
    failed && `${failed} couldn't finish. See the error above and try Sync all again later.`,
  ]
    .filter(Boolean)
    .join(" ");
}

export function connectionOf(
  connections: ReadonlyArray<Connection> | undefined,
  provider: ConnectionProvider,
): Connection | undefined {
  return connections?.find((c) => c.provider === provider);
}

/** True while this platform waits for the student to agree to the school's notice. Signing in cannot help. */
export function awaitsNotice(
  provider: ConnectionProvider,
  uni: UniversityProfile,
  settings: Pick<AppSettings, "acceptedAuditNotice"> | null | undefined,
): boolean {
  return (
    provider === "uachieve_audit" &&
    auditNoticeStatus(uni, settings?.acceptedAuditNotice)?.agreed === false
  );
}

/** Dot colour class for a connection state. Always shown next to a word. */
export function stateDot(state: ConnectionState | undefined): string {
  switch (state) {
    case "connected":
      return "bg-ok";
    case "syncing":
      return "pulse-dot bg-brand";
    case "waiting_for_signin":
      return "pulse-dot bg-warn";
    case "needs_reauth":
    case "error":
      return "bg-bad";
    default:
      return "border border-fg-subtle";
  }
}

/** Most recent successful sync across every platform. */
export function lastSyncAt(connections: ReadonlyArray<Connection> | undefined): string | undefined {
  let best: string | undefined;
  for (const c of connections ?? []) {
    if (c.lastSuccessAt && (!best || Date.parse(c.lastSuccessAt) > Date.parse(best)))
      best = c.lastSuccessAt;
  }
  return best;
}

/** Overall state: the "worst" actionable state wins so problems are never hidden behind a green dot. */
export function overallState(connections: ReadonlyArray<Connection> | undefined): ConnectionState {
  const states = (connections ?? []).map((c) => c.state);
  for (const s of [
    "syncing",
    "waiting_for_signin",
    "needs_reauth",
    "error",
    "connected",
  ] as const) {
    if (states.includes(s)) return s;
  }
  return "disconnected";
}

/**
 * What a general "Sign in" button should open. When the LMS session is fine and only another platform lost its own,
 * signing in to the LMS again changes nothing (its window closes at once), so open that platform instead. UIUC's
 * degree audit needs this: it asks for MFA that a Canvas sign-in does not carry over.
 */
export function signInRequest(
  universityId: UniversityId | undefined,
  connections: ReadonlyArray<Connection> | undefined,
): { readonly universityId?: UniversityId; readonly platform?: ConnectionProvider } {
  // Until the first sync at a new school, the stored connections still belong to the old one.
  const own = connections?.filter((c) => !universityId || c.universityId === universityId);
  const platform =
    connectionOf(own, "brightspace")?.state === "connected"
      ? PROVIDER_ORDER.find((p) => connectionOf(own, p)?.state === "needs_reauth")
      : undefined;
  return { ...(universityId ? { universityId } : {}), ...(platform ? { platform } : {}) };
}
