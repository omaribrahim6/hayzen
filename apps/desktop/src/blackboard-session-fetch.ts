import { isBlackboardApiPath } from "@hayzen/core/blackboard";

// Isolated-world read-only request for Blackboard Learn REST endpoints inside the hidden window.
// No copied cookies, no token headers, no cross-origin redirects, bounded to 4 MiB JSON.
export function buildBlackboardApiScript(origin: string, apiPath: string): string | null {
  if (!isBlackboardApiPath(apiPath, origin)) return null;
  const requestUrl = new URL(apiPath, origin).href;
  const empty = { status: 0, data: null, isJson: false, redirectedToSso: false };
  return `(async () => {
      const noData = ${JSON.stringify(empty)};
      if (location.origin !== ${JSON.stringify(origin)}) return noData;
      try {
        const r = await fetch(${JSON.stringify(requestUrl)}, {
          method: "GET",
          mode: "same-origin",
          credentials: "same-origin",
          redirect: "manual",
          headers: { accept: "application/json" },
          signal: AbortSignal.timeout(20_000),
        });
        if (r.type === "opaqueredirect" || r.status === 401 || (r.status >= 300 && r.status < 400)) {
          return { ...noData, status: r.status || 302, redirectedToSso: true };
        }
        const meta = {
          ...noData,
          status: r.status,
          retryAfter: r.headers.get("retry-after")?.slice(0, 100) ?? undefined,
          rateLimitRemaining: r.headers.get("x-rate-limit-remaining")?.slice(0, 50) ?? undefined,
        };
        if (r.status !== 200) return meta;
        const type = (r.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
        if (!/^application\\/(?:[\\w.+-]+\\+)?json$/.test(type) || !r.body) return meta;
        const reader = r.body.getReader();
        const decoder = new TextDecoder();
        let text = "";
        let bytes = 0;
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          bytes += chunk.value.byteLength;
          if (bytes > 4 * 1024 * 1024) {
            await reader.cancel();
            return meta;
          }
          text += decoder.decode(chunk.value, { stream: true });
        }
        text += decoder.decode();
        try {
          return { ...meta, data: JSON.parse(text), isJson: true };
        } catch {
          return meta;
        }
      } catch {
        return noData;
      }
    })()`;
}
