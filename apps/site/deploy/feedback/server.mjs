import { updateDemand } from "./demand.mjs";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import tls from "node:tls";

const PORT = Number(process.env.PORT || 3001);
const MAX_BODY_BYTES = 16 * 1024;
const IP_WINDOW_MS = 60 * 60 * 1000;
const IP_MAX_REQUESTS = Number(process.env.RATE_LIMIT_PER_HOUR || 5);
const GLOBAL_WINDOW_MS = 24 * 60 * 60 * 1000;
const GLOBAL_MAX_REQUESTS = Number(process.env.RATE_LIMIT_PER_DAY || 100);
const MIN_FILL_MS = 1500;

const ALLOWED_KINDS = new Set(["university", "bug", "idea", "general"]);
const EMAIL_RE = /^[\w.!#$%&'*+/=?^`{|}~-]+@(?:[a-z0-9-]+\.)+[a-z0-9-]{2,}$/i;

const ALLOWED_ORIGINS = new Set(
  (process.env.ALLOWED_ORIGINS || "https://hayzen.ca,https://www.hayzen.ca")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
);

/** Strip CR/LF and control characters to prevent SMTP header injection. */
export function sanitizeHeader(value, maxLen = 160) {
  return String(value ?? "")
    .replace(/[\p{Cc}\s]+/gu, " ")
    .trim()
    .slice(0, maxLen);
}

export function sanitizeBodyText(value, maxLen = 3000) {
  return String(value ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\0/g, "")
    .trim()
    .slice(0, maxLen);
}

/** RFC 2047: non-ASCII header text becomes UTF-8 base64 words of at most 75 characters. */
function encodeHeaderText(value) {
  if (/^[\x20-\x7e]*$/.test(value)) return value;
  const words = [""];
  for (const char of value) {
    if (Buffer.byteLength(words.at(-1) + char) > 45) words.push("");
    words[words.length - 1] += char;
  }
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w).toString("base64")}?=`).join("\r\n ");
}

/** Validate and normalize an incoming feedback submission payload. */
export function validatePayload(raw, now = Date.now()) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { error: "Invalid request payload." };
  }

  // Hidden honeypot: pretend success so bots don't retry.
  if (typeof raw.website === "string" && raw.website.trim().length > 0) {
    return { honeypot: true };
  }

  if (typeof raw.startedAt === "number" && Number.isFinite(raw.startedAt)) {
    const elapsed = now - raw.startedAt;
    if (elapsed >= 0 && elapsed < MIN_FILL_MS) {
      return { error: "Please take a moment before submitting." };
    }
  }

  const kind = typeof raw.kind === "string" ? raw.kind.trim().toLowerCase() : "";
  if (!ALLOWED_KINDS.has(kind)) {
    return { error: "Unsupported submission category." };
  }

  const replyEmail = sanitizeHeader(raw.email, 120);
  if (replyEmail && !EMAIL_RE.test(replyEmail)) {
    return { error: "Please enter a valid email address (or leave it blank)." };
  }

  if (kind === "university") {
    const school = sanitizeHeader(raw.school, 120);
    if (school.length < 2) {
      return { error: "Please enter your university name." };
    }
    const lms = sanitizeHeader(raw.lms, 60) || "Not specified";
    const sis = sanitizeHeader(raw.sis, 60) || "Not specified";
    const notes = sanitizeBodyText(raw.message, 2000);
    return {
      data: {
        replyEmail: replyEmail || null,
        subject: `[Hayzen University] ${school}`,
        body: [
          `Category: University request`,
          `University: ${school}`,
          `LMS platform: ${lms}`,
          `Student portal (SIS): ${sis}`,
          `Reply email: ${replyEmail || "(not provided)"}`,
          "",
          "Notes:",
          notes || "(none)",
        ].join("\n"),
      },
    };
  }

  const message = sanitizeBodyText(raw.message, 3000);
  if (message.length < 5) {
    return { error: "Please include a short message (at least 5 characters)." };
  }
  const summary = sanitizeHeader(raw.subject, 120);
  const platform = sanitizeHeader(raw.platform, 40);
  const tag = kind === "bug" ? "Bug" : kind === "idea" ? "Idea" : "Feedback";

  return {
    data: {
      replyEmail: replyEmail || null,
      subject: summary ? `[Hayzen ${tag}] ${summary}` : `[Hayzen ${tag}] New submission`,
      body: [
        `Category: ${tag}`,
        platform ? `Device / OS: ${platform}` : null,
        `Reply email: ${replyEmail || "(not provided)"}`,
        "",
        "Message:",
        message,
      ]
        .filter((line) => line !== null)
        .join("\n"),
    },
  };
}

/** Sliding-window rate limiter keyed by client IP + global 24h cap. */
export function createRateLimiter({
  ipWindowMs = IP_WINDOW_MS,
  ipMax = IP_MAX_REQUESTS,
  globalWindowMs = GLOBAL_WINDOW_MS,
  globalMax = GLOBAL_MAX_REQUESTS,
} = {}) {
  const byIp = new Map();
  let globalHits = [];

  return {
    check(ip, now = Date.now()) {
      globalHits = globalHits.filter((t) => now - t < globalWindowMs);
      if (globalHits.length >= globalMax) {
        return { allowed: false, retryAfterSec: 3600 };
      }

      const prev = (byIp.get(ip) || []).filter((t) => now - t < ipWindowMs);
      if (prev.length >= ipMax) {
        const oldest = prev[0] ?? now;
        const retryAfterSec = Math.max(60, Math.ceil((ipWindowMs - (now - oldest)) / 1000));
        byIp.set(ip, prev);
        return { allowed: false, retryAfterSec };
      }

      prev.push(now);
      byIp.set(ip, prev);
      globalHits.push(now);

      // Bound memory even under wide IP scans.
      if (byIp.size > 5000) {
        for (const [key, list] of byIp) {
          const fresh = list.filter((t) => now - t < ipWindowMs);
          if (fresh.length === 0) byIp.delete(key);
          else byIp.set(key, fresh);
        }
      }

      return { allowed: true, retryAfterSec: 0 };
    },
  };
}

/** Minimal RFC 5321/4954 SMTP-over-TLS client for Gmail port 465 (zero external dependencies). */
export function sendViaSmtp({
  host = "smtp.gmail.com",
  port = 465,
  user,
  password,
  to,
  replyTo,
  subject,
  text,
  connect = tls.connect,
}) {
  const cleanUser = sanitizeHeader(user, 160);
  const cleanPass = String(password ?? "").replace(/\s+/g, "");
  const cleanTo = sanitizeHeader(to, 160);
  const cleanReplyTo = replyTo ? sanitizeHeader(replyTo, 160) : "";
  const cleanSubject = sanitizeHeader(subject, 180);

  if (!cleanUser || !cleanPass || !cleanTo) {
    return Promise.reject(new Error("SMTP credentials are not configured."));
  }

  return new Promise((resolve, reject) => {
    const socket = connect({ host, port, servername: host });

    socket.setTimeout(15000);
    let buffer = "";
    let pending = null;
    let finished = false;

    const fail = (err) => {
      if (finished) return;
      finished = true;
      socket.destroy();
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    socket.on("timeout", () => fail(new Error("SMTP connection timed out.")));
    socket.on("error", fail);
    socket.on("close", () => {
      if (!finished) fail(new Error("SMTP connection closed unexpectedly."));
    });

    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      while (pending) {
        const lines = buffer.split("\r\n");
        if (lines.length < 2) break;
        const complete = [];
        let consumed = 0;
        let done = false;
        for (let i = 0; i < lines.length - 1; i++) {
          const line = lines[i];
          consumed += line.length + 2;
          complete.push(line);
          if (/^\d{3} /.test(line)) {
            done = true;
            break;
          }
        }
        if (!done) break;
        buffer = buffer.slice(consumed);
        const { expectedCode, resolveStep } = pending;
        pending = null;
        const lastLine = complete[complete.length - 1] || "";
        const code = Number(lastLine.slice(0, 3));
        if (code !== expectedCode) {
          fail(new Error(`SMTP error (expected ${expectedCode}, got ${code}): ${lastLine}`));
          return;
        }
        resolveStep(complete);
      }
    });

    const expect = (expectedCode) =>
      new Promise((resolveStep) => {
        pending = { expectedCode, resolveStep };
      });

    const sendCmd = async (cmd, expectedCode) => {
      const wait = expect(expectedCode);
      socket.write(`${cmd}\r\n`);
      return wait;
    };

    const run = async () => {
      await expect(220);
      await sendCmd("EHLO hayzen.ca", 250);
      const authToken = Buffer.from(`\0${cleanUser}\0${cleanPass}`, "utf8").toString("base64");
      await sendCmd(`AUTH PLAIN ${authToken}`, 235);
      await sendCmd(`MAIL FROM:<${cleanUser}>`, 250);
      await sendCmd(`RCPT TO:<${cleanTo}>`, 250);
      await sendCmd("DATA", 354);

      const messageId = `<${Date.now()}.${randomBytes(8).toString("hex")}@hayzen.ca>`;
      const headers = [
        `From: Hayzen Website <${cleanUser}>`,
        `To: <${cleanTo}>`,
        cleanReplyTo ? `Reply-To: <${cleanReplyTo}>` : null,
        `Subject: ${encodeHeaderText(cleanSubject)}`,
        `Date: ${new Date().toUTCString()}`,
        `Message-ID: ${messageId}`,
        "MIME-Version: 1.0",
        "Content-Type: text/plain; charset=utf-8",
        "Content-Transfer-Encoding: base64",
      ]
        .filter(Boolean)
        .join("\r\n");

      // Base64 keeps every line short and dot-free, so no RFC 5321 line limit or dot-stuffing applies.
      const encodedBody = Buffer.from(sanitizeBodyText(text, 6000).replace(/\n/g, "\r\n"))
        .toString("base64")
        .replace(/.{76}(?=.)/g, "$&\r\n");

      const waitData = expect(250);
      socket.write(`${headers}\r\n\r\n${encodedBody}\r\n.\r\n`);
      await waitData;

      // Gmail owns the message after this 250; nothing that happens to the socket can undo that.
      finished = true;
      socket.end("QUIT\r\n");
      resolve({ messageId });
    };

    void run().catch(fail);
  });
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        chunks.length = 0;
        reject(Object.assign(new Error("Payload too large."), { status: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(Object.assign(new Error("Invalid JSON body."), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function getClientIp(req) {
  const xReal = req.headers["x-real-ip"];
  if (typeof xReal === "string" && xReal.trim()) return xReal.trim();
  return req.socket.remoteAddress || "unknown";
}

export function createFeedbackServer({
  sendMail = sendViaSmtp,
  recordDemand = updateDemand,
  limiter = createRateLimiter(),
  env = process.env,
} = {}) {
  return createServer(async (req, res) => {
    const path = (req.url || "/").split("?")[0];

    if (req.method !== "POST" || path !== "/api/feedback") {
      return sendJson(res, 404, { ok: false, error: "Not found." });
    }

    const origin = req.headers.origin;
    if (
      origin &&
      !ALLOWED_ORIGINS.has(origin) &&
      !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
    ) {
      return sendJson(res, 403, { ok: false, error: "Origin not allowed." });
    }

    let raw;
    try {
      raw = await readJsonBody(req);
    } catch (err) {
      const status = typeof err?.status === "number" ? err.status : 400;
      return sendJson(res, status, { ok: false, error: err?.message || "Invalid request." });
    }

    const validated = validatePayload(raw);
    if (validated.honeypot) {
      return sendJson(res, 200, { ok: true });
    }
    if (validated.error) {
      return sendJson(res, 400, { ok: false, error: validated.error });
    }

    if (!env.GMAIL_USER || !env.GMAIL_APP_PASSWORD || !env.FEEDBACK_TO) {
      return sendJson(res, 503, {
        ok: false,
        error: "Email delivery is not configured right now. Please use the GitHub link below.",
      });
    }

    // Counted last, so typos and bot traffic never use up a visitor's or the day's allowance.
    const rate = limiter.check(getClientIp(req));
    if (!rate.allowed) {
      return sendJson(
        res,
        429,
        {
          ok: false,
          error: "Too many submissions right now. Please try again later or use GitHub.",
        },
        { "Retry-After": String(rate.retryAfterSec) },
      );
    }

    try {
      const metaFooter = `\n\n---\nSource: hayzen.ca\nTime (UTC): ${new Date().toISOString()}`;
      await sendMail({
        user: env.GMAIL_USER,
        password: env.GMAIL_APP_PASSWORD,
        to: env.FEEDBACK_TO,
        replyTo: validated.data.replyEmail || undefined,
        subject: validated.data.subject,
        text: `${validated.data.body}${metaFooter}`,
      });
      if (
        raw.kind === "university" &&
        raw.countRequest === true &&
        typeof raw.school === "string"
      ) {
        try {
          recordDemand(raw.school);
        } catch {
          console.error("Could not count a university request.");
        }
      }
      return sendJson(res, 200, { ok: true });
    } catch {
      console.error("[hayzen-feedback] SMTP delivery failed.");
      return sendJson(res, 502, {
        ok: false,
        error: "Could not deliver your message right now. Please try again or use GitHub.",
      });
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const server = createFeedbackServer();
  const prune = () => {
    try {
      updateDemand();
    } catch {
      console.error("Could not prune university counts.");
    }
  };
  prune();
  setInterval(prune, 3600000).unref();
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`[hayzen-feedback] listening on :${PORT}`);
  });
}
