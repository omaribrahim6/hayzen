import type { BrightspaceFetchResult } from "@hayzen/server";

const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 20_000;

const failed = (status: number, redirectedToSso = false): BrightspaceFetchResult => ({
  status,
  data: null,
  isJson: false,
  redirectedToSso,
});

type SessionFetch = (url: string, init: RequestInit) => Promise<Response>;

/** Fetch through the already-selected Chromium session; never navigate a window or follow SSO. */
export async function readBackgroundBrightspaceJson(
  origin: string,
  apiPath: string,
  fetchFromSession: SessionFetch,
  signal?: AbortSignal,
): Promise<BrightspaceFetchResult> {
  if (!/^\/d2l\/api\/(?:versions\/$|(?:lp|le)\/\d+\.\d+\/)/.test(apiPath)) {
    return failed(403);
  }
  let expected: URL;
  let target: URL;
  try {
    expected = new URL(origin);
    target = new URL(apiPath, expected);
  } catch {
    return failed(403);
  }
  if (
    expected.protocol !== "https:" ||
    target.origin !== expected.origin ||
    !/^\/d2l\/api\/(?:versions\/$|(?:lp|le)\/\d+\.\d+\/)/.test(target.pathname)
  ) {
    return failed(403);
  }
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let response: Response;
  try {
    requestSignal.throwIfAborted();
    response = await fetchFromSession(target.href, {
      method: "GET",
      credentials: "include",
      redirect: "manual",
      headers: { accept: "application/json", "cache-control": "no-cache" },
      signal: requestSignal,
    });
  } catch {
    return failed(0);
  }
  if (
    response.redirected ||
    response.type === "opaqueredirect" ||
    (response.status >= 300 && response.status < 400)
  ) {
    await response.body?.cancel().catch(() => undefined);
    return failed(401, true);
  }
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel().catch(() => undefined);
    return failed(response.status);
  }
  const contentType = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (contentType !== "application/json" && !contentType?.endsWith("+json")) {
    await response.body.cancel().catch(() => undefined);
    return failed(200);
  }
  if (Number(response.headers.get("content-length")) > MAX_RESPONSE_BYTES) {
    await response.body.cancel().catch(() => undefined);
    return failed(413);
  }
  let total = 0;
  const parts: string[] = [];
  const decoder = new TextDecoder();
  const reader = response.body.getReader();
  try {
    while (true) {
      requestSignal.throwIfAborted();
      const chunk = await reader.read();
      if (chunk.done) break;
      total += chunk.value.byteLength;
      if (total > MAX_RESPONSE_BYTES) return failed(413);
      parts.push(decoder.decode(chunk.value, { stream: true }));
    }
    parts.push(decoder.decode());
    try {
      return {
        status: 200,
        data: JSON.parse(parts.join("")),
        isJson: true,
        redirectedToSso: false,
      };
    } catch {
      return failed(502);
    }
  } catch {
    return failed(0);
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}
