import type { Connection, ConnectionProvider, UniversityId } from "@hayzen/contracts";
import {
  getUniversity,
  isBrightspaceHomeUrl,
  isBrightspaceLms,
  isSessionLmsHomeUrl,
  isPeopleSoftHomeUrl,
  isSisHomeUrl,
} from "./universities.js";

/**
 * Pure, zero-DOM URL predicates, SSO page classifiers, and connection state transition helpers.
 * Shared across @hayzen/desktop (Electron SSO redirect chain waiter) and @hayzen/server (truthful sync state).
 */

const SSO_BOUNCE_PATH_PATTERN =
  /\/saml\/(?:login|sso)(?:\/|;|$)|\/auth-saml\/saml2?\/(?:login|authenticate)(?:\/|;|$)|\/general\/loginroute(?:\.html)?(?:\/|;|$)|\/d2l\/login(?:\/|;|$)|\/d2l\/lp\/auth\/|twbkwbis\.p_(?:idm_logout|logout|wwwlogin|vallogin)|\/ssomanager\/|IScript_(?:StartPage|LaunchPage)(?:$|[/;?])/i;

const LOGOUT_PATH_PATTERN =
  /twbkwbis\.p_(?:idm_logout|logout)|\/d2l\/logout(?:\/|;|$)|\/cas\/logout(?:\/|;|$)|\/saml\/logout(?:\/|;|$)|\/auth-saml\/saml2?\/logout(?:\/|;|$)|\/learn\/api\/v1\/sessions\/logout(?:\/|;|$)|\/slo(?:\/|;|$)/i;

const LOGOUT_QUERY_PATTERN =
  /wsignout1\.0|(?:^|[?&])wa=wsignout|(?:^|[?&])cmd=logout\b|(?:^|[?&])action=logout\b/i;

/** PeopleSoft's own sign-in form (`?cmd=login`) is a bounce, never an authenticated landing. */
const LOGIN_QUERY_PATTERN = /(?:^|[?&])cmd=login\b/i;

/** Percent-decodes until stable so `%49dm_Logout` or `cmd=%6Cogout` cannot hide a logout target; null when undecodable. */
function decodeRepeatedly(value: string): string | null {
  let current = value;
  for (let i = 0; i < 4; i += 1) {
    let next: string;
    try {
      next = decodeURIComponent(current);
    } catch {
      return null;
    }
    if (next === current) return current;
    current = next;
  }
  return null;
}

/** True when a URL is an intermediate SAML/SSO bounce or logout redirect rather than an authenticated landing page. */
export function isSsoBouncePath(url: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return (
      SSO_BOUNCE_PATH_PATTERN.test(parsed.pathname) ||
      LOGOUT_QUERY_PATTERN.test(parsed.search) ||
      LOGIN_QUERY_PATTERN.test(parsed.search)
    );
  } catch {
    return (
      SSO_BOUNCE_PATH_PATTERN.test(url) ||
      LOGOUT_QUERY_PATTERN.test(url) ||
      LOGIN_QUERY_PATTERN.test(url)
    );
  }
}

/** True when a URL is an SSO/Banner global logout bounce that must never be followed. */
export function isSsoLogoutUrl(url: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    const path = decodeRepeatedly(parsed.pathname);
    const search = decodeRepeatedly(parsed.search.replace(/\+/g, " "));
    return (
      path === null ||
      search === null ||
      LOGOUT_PATH_PATTERN.test(path) ||
      LOGOUT_QUERY_PATTERN.test(search)
    );
  } catch {
    return LOGOUT_PATH_PATTERN.test(url) || LOGOUT_QUERY_PATTERN.test(url);
  }
}

export const UACHIEVE_DENIED_MESSAGE =
  "The degree audit site denied access. Open it in your browser once, then sync again.";

/** uAchieve answers a refused page with HTTP 200 and its "Access Denied" page, which must not read as signed in. */
export function isUAchieveDenied(url: string): boolean {
  try {
    return /\/general\/accessdenied\b/i.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

/** True when a URL is on the expected portal origin and not an intermediate SAML/login/logout bounce. */
export function isPortalOriginReady(url: string, expectedOrigin: string): boolean {
  if (!url || !expectedOrigin) return false;
  try {
    const parsed = new URL(url);
    const expected = new URL(expectedOrigin);
    if (parsed.protocol !== "https:" || expected.protocol !== "https:") return false;
    return parsed.origin === expected.origin && !isSsoBouncePath(url) && !isSsoLogoutUrl(url);
  } catch {
    return false;
  }
}

/**
 * The URL to open when a portal fetch hit SSO and is worth retrying on the target page itself,
 * or null when it is not.
 *
 * Opening the target lets the browser run a SAML flow that the entry page skipped (uAchieve's
 * `/dashboard`). It cannot help when the entry URL is the identity provider's own login (TMU's CAS
 * launch URL): if that stopped at the sign-in form the student is signed out, and a direct hit
 * only starts a gateway session nobody finishes. TMU's gateway then answers the next page with a
 * 404 "Error Page" that hides the real answer, which is "sign in again".
 */
export function portalDirectRetryUrl(
  universityId: UniversityId,
  opts: {
    readonly entryUrl: string;
    readonly expectedOrigin: string;
    readonly path: string;
    readonly method?: "GET" | "POST" | undefined;
    readonly clearOriginCookiesBeforeEntry?: boolean | undefined;
  },
): string | null {
  if ((opts.method ?? "GET") !== "GET" || opts.clearOriginCookiesBeforeEntry) return null;
  const direct = `${opts.expectedOrigin}${opts.path.startsWith("/") ? opts.path : `/${opts.path}`}`;
  if (opts.entryUrl === direct) return null;
  // A direct retry cannot start Sheridan SAML and would fall back to Oracle's login form.
  if (universityId === "sheridan" && opts.entryUrl === getUniversity(universityId).portalUrl)
    return null;
  const idpHost = getUniversity(universityId).ssoIdpHost?.toLowerCase();
  try {
    if (idpHost && new URL(opts.entryUrl).hostname.toLowerCase() === idpHost) return null;
  } catch {
    return null;
  }
  return direct;
}

/** True when a URL is Brightspace's `/d2l/login` or `/shared/login/` entry page for the given university. */
export function isBrightspaceLoginUrl(url: string, universityId: UniversityId): boolean {
  if (!url) return false;
  try {
    const uni = getUniversity(universityId);
    const parsed = new URL(url);
    return (
      parsed.origin === uni.brightspaceOrigin &&
      /^\/(?:d2l\/login|shared\/login)(?:\/|$)/i.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

/** The separate sign-in page to open when a Brightspace login page does not start SSO itself. */
export function brightspaceLoginEntryUrl(url: string, universityId: UniversityId): string | null {
  const lms = getUniversity(universityId).lms;
  if (lms?.driver !== "brightspace_d2l" || !lms.ssoEntryUrl) return null;
  return isBrightspaceLoginUrl(url, universityId) ? lms.ssoEntryUrl : null;
}

/** True when a URL represents an authenticated landing page for a specific university platform. */
export function isPlatformSignInCompleteUrl(
  url: string,
  universityId: UniversityId,
  platform: ConnectionProvider,
): boolean {
  const uni = getUniversity(universityId);
  switch (platform) {
    case "brightspace":
      return isBrightspaceLms(uni)
        ? isBrightspaceHomeUrl(url, universityId)
        : isSessionLmsHomeUrl(url, uni);
    case "banner_sis":
      return isSisHomeUrl(url, universityId);
    case "western_exams": {
      if (!uni.examPortalUrl) return false;
      try {
        const target = new URL(url);
        const expected = new URL(uni.examPortalUrl);
        return (
          target.origin === expected.origin &&
          target.pathname.toLowerCase() === expected.pathname.toLowerCase()
        );
      } catch {
        return false;
      }
    }
    case "uachieve_audit":
      if (!uni.audit) return false;
      if (uni.id === "ucalgary" && isSisHomeUrl(url, universityId)) return true;
      if (
        uni.audit.driver === "peoplesoft_cs" &&
        uni.sis?.driver === "peoplesoft_cs" &&
        uni.audit.origin === uni.sis.origin &&
        uni.sis.ssoEntryUrl &&
        isSisHomeUrl(url, universityId)
      )
        return true;
      return uni.audit.driver === "peoplesoft_cs"
        ? isPeopleSoftHomeUrl(url, uni.audit.origin, uni.audit.componentBase)
        : isPortalOriginReady(url, uni.audit.origin);
  }
}

export type SsoPageClassification =
  | "landed"
  | "logout_bounce"
  | "transit_autopost"
  | "transit_sso_button"
  | "interactive_prompt"
  | "transit_other";

export interface SsoPageSnapshot {
  readonly url: string;
  readonly expectedOrigin: string;
  readonly universityId?: UniversityId | undefined;
  readonly isBrightspace?: boolean | undefined;
  readonly hasSamlAutoPostForm: boolean;
  readonly hasInteractiveLoginPrompt: boolean;
  readonly isSsoButtonPresent?: boolean | undefined;
  readonly ssoButtonAlreadyClicked?: boolean | undefined;
  readonly hasBannerLogoutMarker?: boolean | undefined;
}

/**
 * Classifies the current page during a headless SSO redirect chain.
 * Drives event-based waiting instead of fixed sleeps:
 * - `landed`: reached target origin (caller still verifies Brightspace API auth before settling)
 * - `logout_bounce`: hit Banner `p_idm_logout` / `wsignout1.0` — abort chain and report needs_reauth
 * - `transit_autopost`: ADFS / SAML / WS-Fed auto-POST form in flight — keep waiting for next hop
 * - `transit_sso_button`: Brightspace `/d2l/login` or `/shared/login/` page with unclicked university SSO button — click it
 * - `interactive_prompt`: genuine user login / MFA prompt — settle as needs_reauth
 * - `transit_other`: intermediate redirect / loading page — wait for next navigation
 */
export function classifySsoPageState(snapshot: SsoPageSnapshot): SsoPageClassification {
  if (snapshot.hasBannerLogoutMarker || isSsoLogoutUrl(snapshot.url)) {
    return "logout_bounce";
  }

  if (snapshot.hasSamlAutoPostForm) {
    return "transit_autopost";
  }

  const landed =
    snapshot.isBrightspace && snapshot.universityId
      ? isBrightspaceHomeUrl(snapshot.url, snapshot.universityId)
      : isPortalOriginReady(snapshot.url, snapshot.expectedOrigin);

  if (landed) {
    return "landed";
  }

  if (
    snapshot.isBrightspace &&
    snapshot.universityId &&
    snapshot.isSsoButtonPresent &&
    !snapshot.ssoButtonAlreadyClicked &&
    isBrightspaceLoginUrl(snapshot.url, snapshot.universityId)
  ) {
    return "transit_sso_button";
  }

  if (snapshot.hasInteractiveLoginPrompt) {
    return "interactive_prompt";
  }

  return "transit_other";
}

// ── Truthful Per-Platform Connection State Transitions ───────────────────────

export type PlatformSyncOutcome =
  | { readonly kind: "connected"; readonly syncedAt: string; readonly courseCount: number }
  | { readonly kind: "needs_reauth"; readonly attemptAt: string; readonly error: string }
  | {
      readonly kind: "error";
      readonly attemptAt: string;
      readonly error: string;
      /** See `Connection.unreadable`. */
      readonly unreadable?: boolean;
    }
  | { readonly kind: "not_configured" };

/** Returns all platforms configured in a university's manifest. */
export function configuredProvidersForUniversity(universityId: UniversityId): ConnectionProvider[] {
  const uni = getUniversity(universityId);
  const out: ConnectionProvider[] = [];
  if (uni.lms) out.push("brightspace");
  if (uni.sis) out.push("banner_sis");
  if (uni.audit) out.push("uachieve_audit");
  if (uni.examPortalUrl) out.push("western_exams");
  return out;
}

/** Creates a truthful "syncing" connection state, clearing stale errors while preserving lastSuccessAt. */
export function markConnectionSyncing(
  prev: Connection | undefined,
  provider: ConnectionProvider,
  universityId: UniversityId,
  attemptAt: string,
): Connection {
  return {
    provider,
    universityId,
    state: "syncing",
    ...(prev?.lastSuccessAt ? { lastSuccessAt: prev.lastSuccessAt } : {}),
    lastAttemptAt: attemptAt,
    courseCount: prev?.courseCount ?? 0,
  };
}

/**
 * Computes the next truthful Connection row after a platform sync attempt.
 * Returns `null` for `not_configured` platforms so unconfigured systems never produce bogus rows.
 */
export function transitionConnection(
  prev: Connection | undefined,
  provider: ConnectionProvider,
  universityId: UniversityId,
  outcome: PlatformSyncOutcome,
): Connection | null {
  switch (outcome.kind) {
    case "not_configured":
      return null;
    case "connected":
      return {
        provider,
        universityId,
        state: "connected",
        lastSuccessAt: outcome.syncedAt,
        lastAttemptAt: outcome.syncedAt,
        courseCount: outcome.courseCount,
      };
    case "needs_reauth":
      return {
        provider,
        universityId,
        state: "needs_reauth",
        ...(prev?.lastSuccessAt ? { lastSuccessAt: prev.lastSuccessAt } : {}),
        lastAttemptAt: outcome.attemptAt,
        error: outcome.error,
        courseCount: prev?.courseCount ?? 0,
      };
    case "error":
      return {
        provider,
        universityId,
        state: "error",
        ...(prev?.lastSuccessAt ? { lastSuccessAt: prev.lastSuccessAt } : {}),
        lastAttemptAt: outcome.attemptAt,
        error: outcome.error,
        ...(outcome.unreadable ? { unreadable: true as const } : {}),
        courseCount: prev?.courseCount ?? 0,
      };
  }
}

/**
 * Guarantees no connection row stays stuck in `syncing` or `waiting_for_signin` after an abort or throw.
 * Terminal states (`connected`, `needs_reauth`, `error`, `disconnected`) are returned unchanged.
 */
export function finalizeInterruptedConnection(
  conn: Connection,
  attemptAt: string,
  reason: string,
): Connection {
  if (conn.state !== "syncing" && conn.state !== "waiting_for_signin") {
    return conn;
  }
  return {
    provider: conn.provider,
    universityId: conn.universityId,
    state: "error",
    ...(conn.lastSuccessAt ? { lastSuccessAt: conn.lastSuccessAt } : {}),
    lastAttemptAt: attemptAt,
    error: reason,
    courseCount: conn.courseCount,
  };
}
