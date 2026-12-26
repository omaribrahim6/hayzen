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
  const response = await fetch("/pair/redeem", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    redirect: "error",
  }).catch(() => {
    throw new Error("Couldn’t reach your computer. Open Hayzen there and try again.");
  });
  const res = await response.json();
  if (!response.ok) {
    if ("installTicket" in input && response.status === 401)
      throw new Error("This install link expired or was already used. Scan a new QR code.");
    throw new Error(res.error ?? "Pairing failed. Try again.");
  }
  clearToken();
  write("hayzen.ipad.pendingInk", null);
  await forgetOfflineNotebook();
  write(TOKEN_KEY, res.deviceToken);
  write(INSTALL_TICKET_KEY, null);
}

export async function unpair(token: string): Promise<boolean> {
  try {
    const response = await fetch("/pair/session", {
      method: "DELETE",
      headers: { authorization: "Bearer " + token },
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    return response.ok || response.status === 401;
  } catch {
    return false;
  }
}

export type InstallResult = "ready" | "refreshed" | "unauthorized" | "unreachable" | "failed";

export async function prepareInstall(token: string, signal: AbortSignal): Promise<InstallResult> {
  let saved: string | undefined;
  try {
    const value = JSON.parse(read(INSTALL_TICKET_KEY) ?? "null");
    if (typeof value?.ticket === "string") saved = value.ticket;
  } catch {
    // Ignore a damaged install link.
  }
  try {
    const response = await fetch("/pair/install", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + token },
      body: JSON.stringify({ ticket: saved }),
      redirect: "error",
      signal,
    });
    if (signal.aborted || getToken() !== token) return "failed";
    if (response.status === 401) {
      clearToken();
      forgetInstallLink();
      return "unauthorized";
    }
    if (!response.ok) return "failed";
    const { ticket, expiresAt } = await response.json();
    if (signal.aborted || getToken() !== token || !ticket || !expiresAt) return "failed";
    write(INSTALL_TICKET_KEY, JSON.stringify({ ticket, expiresAt }));
    const start = `/ipad/#install=${encodeURIComponent(ticket)}`;
    history.replaceState(null, "", start);
    const link = document.getElementById("hz-manifest");
    if (link instanceof HTMLLinkElement)
      link.href = `/ipad/manifest.webmanifest?start=${encodeURIComponent(start)}`;
    return saved && saved !== ticket ? "refreshed" : "ready";
  } catch {
    return "unreachable";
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
