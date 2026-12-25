/**
 * Pairing state for the iPad app.
 *
 * The device token lives in this origin's localStorage. iOS keeps a Home Screen web app's storage
 * apart from Safari's, so after pairing in Safari the page asks the desktop for a one-time install
 * ticket and puts it in the URL (and the manifest's start URL). The installed app redeems it on first
 * launch and gets its own token; the Safari copy's token stops working at that moment.
 */

import { forgetOfflineNotebook } from "./offline-notebook-vault";
const TOKEN_KEY = "hayzen.ipad.deviceToken";
const SKIP_INSTALL_KEY = "hayzen.ipad.skipInstall";
const INSTALL_TICKET_KEY = "hayzen.ipad.installTicket";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Private mode: pairing lasts until the tab closes.
  }
}

export const getToken = (): string | null => read(TOKEN_KEY);
export const clearToken = (): void => {
  write(TOKEN_KEY, null);
  write(INSTALL_TICKET_KEY, null);
};

export function isStandalone(): boolean {
  return (
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    window.matchMedia("(display-mode: standalone)").matches
  );
}

/** iPadOS Safari reports itself as a Mac; a touch screen gives it away. */
export function isIos(): boolean {
  const ua = navigator.userAgent;
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

export function shouldOfferInstall(): boolean {
  return isIos() && !isStandalone() && read(SKIP_INSTALL_KEY) !== "1";
}

export const skipInstall = (): void => write(SKIP_INSTALL_KEY, "1");

export function detectCompanionDevice(
  ua: string,
  maxTouchPoints: number,
  narrowScreen: boolean,
): { deviceName: string; platform: string } {
  if (/iPhone|iPod/.test(ua)) return { deviceName: "iPhone", platform: "ios" };
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1)) {
    return { deviceName: "iPad", platform: "ipados" };
  }
  if (/Android/.test(ua)) {
    return {
      deviceName: /Mobile/.test(ua) || narrowScreen ? "Android phone" : "Android tablet",
      platform: "android",
    };
  }
  return { deviceName: narrowScreen ? "Phone" : "Tablet", platform: "web" };
}

function deviceInfo(): { deviceName: string; platform: string } {
  const narrow =
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(max-width: 700px)").matches
      : false;
  return detectCompanionDevice(navigator.userAgent, navigator.maxTouchPoints, narrow);
}

async function postJson<T>(path: string, body: unknown, token?: string): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status}).`);
  return data;
}

/** Checks whether an existing device token is still accepted by this server. */
export async function probeSession(
  token: string,
): Promise<"valid" | "unauthorized" | "unreachable"> {
  try {
    const res = await fetch("/pair/session", {
      headers: { authorization: "Bearer " + token },
      cache: "no-store",
      redirect: "error",
    });
    if (res.ok) return "valid";
    if (res.status === 401) return "unauthorized";
    return "unreachable";
  } catch {
    return "unreachable";
  }
}

/** Redeems a QR pairing code or a Home Screen install ticket and stores the device token. */
export async function redeem(
  input: { readonly code: string } | { readonly installTicket: string },
): Promise<void> {
  const body =
    "code" in input
      ? { code: input.code.trim(), ...deviceInfo() }
      : { installTicket: input.installTicket };
  const res = await postJson<{ deviceToken: string }>("/pair/redeem", body);
  clearToken();
  write("hayzen.ipad.pendingInk", null);
  await forgetOfflineNotebook();
  write(TOKEN_KEY, res.deviceToken);
  write(INSTALL_TICKET_KEY, null);
}

/** The ticket this tab already put in its URL, while it still has 5 minutes left for the saved app to redeem it. */
function savedInstallTicket(): string | null {
  try {
    const saved = JSON.parse(read(INSTALL_TICKET_KEY) ?? "null") as {
      ticket?: unknown;
      expiresAt?: unknown;
    } | null;
    if (
      typeof saved?.ticket === "string" &&
      typeof saved.expiresAt === "string" &&
      Date.parse(saved.expiresAt) - Date.now() > 5 * 60_000
    ) {
      return saved.ticket;
    }
  } catch {
    // Unreadable: mint a fresh one.
  }
  return null;
}

/**
 * Points this page's URL and manifest at a fresh install ticket so "Add to Home Screen" saves an
 * app that can pair itself. Returns false when the desktop refused (e.g. this tab was unpaired).
 */
export async function prepareInstall(token: string, signal: AbortSignal): Promise<boolean> {
  try {
    // Minting a new ticket voids the old one, so a Safari reload must reuse the ticket Add to Home Screen may have saved.
    let ticket = savedInstallTicket();
    if (!ticket) {
      const minted = await postJson<{ ticket: string; expiresAt: string }>(
        "/pair/install",
        {},
        token,
      );
      ticket = minted.ticket;
      write(
        INSTALL_TICKET_KEY,
        JSON.stringify({ ticket: minted.ticket, expiresAt: minted.expiresAt }),
      );
    }
    if (signal.aborted) return false;
    const start = `/ipad/#install=${encodeURIComponent(ticket)}`;
    history.replaceState(null, "", start);
    const link = document.getElementById("hz-manifest");
    if (link instanceof HTMLLinkElement)
      link.href = `/ipad/manifest.webmanifest?start=${encodeURIComponent(start)}`;
    return true;
  } catch {
    return false;
  }
}

export function cleanUrl(): void {
  history.replaceState(null, "", "/ipad/");
}

/** Staying in Safari: take the still-valid install ticket out of the address bar and the manifest. */
export function forgetInstallLink(): void {
  write(INSTALL_TICKET_KEY, null);
  cleanUrl();
  const link = document.getElementById("hz-manifest");
  if (link instanceof HTMLLinkElement) link.href = "./manifest.webmanifest";
}
