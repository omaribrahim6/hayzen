import { request } from "node:http";
import net from "node:net";
import { describe, expect, it } from "vitest";
import {
  createFeedbackServer,
  createRateLimiter,
  sanitizeHeader,
  sendViaSmtp,
  validatePayload,
} from "./server.mjs";

const env = {
  GMAIL_USER: "relay@example.com",
  GMAIL_APP_PASSWORD: "abcd efgh ijkl mnop",
  FEEDBACK_TO: "inbox@example.com",
};

async function withServer(options, run) {
  const server = createFeedbackServer({ env, ...options });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const post = (body, ip = "203.0.113.9") =>
    fetch(`http://127.0.0.1:${port}/api/feedback`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://hayzen.ca",
        "X-Real-IP": ip,
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  try {
    await run({ port, post });
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

/** Plain-TCP stand-in for Gmail. `onQuit` decides what happens once the message is accepted. */
async function withSmtp(onQuit, run) {
  const received = { message: "" };
  const server = net.createServer((socket) => {
    let inData = false;
    let buffer = "";
    socket.on("error", () => {});
    socket.write("220 ready\r\n");
    socket.on("data", (chunk) => {
      buffer += chunk.toString("latin1");
      if (inData) {
        if (!buffer.endsWith("\r\n.\r\n")) return;
        received.message = buffer.slice(0, -5);
        buffer = "";
        inData = false;
        socket.write("250 accepted\r\n");
        return;
      }
      if (!buffer.endsWith("\r\n")) return;
      const command = buffer;
      buffer = "";
      if (command.startsWith("AUTH")) socket.write("235 ok\r\n");
      else if (command.startsWith("DATA")) {
        inData = true;
        socket.write("354 go\r\n");
      } else if (command.startsWith("QUIT")) onQuit(socket);
      else socket.write("250 ok\r\n");
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await run({
      received,
      send: (mail) =>
        sendViaSmtp({
          host: "127.0.0.1",
          port: server.address().port,
          user: env.GMAIL_USER,
          password: env.GMAIL_APP_PASSWORD,
          to: env.FEEDBACK_TO,
          connect: net.connect,
          ...mail,
        }),
    });
  } finally {
    server.close();
  }
}

describe("sendViaSmtp", () => {
  it("reports success once Gmail accepts the message, even if QUIT is never answered", async () => {
    await withSmtp(
      (socket) => socket.destroy(),
      async ({ send }) => {
        await expect(send({ subject: "Hi", text: "Body" })).resolves.toHaveProperty("messageId");
      },
    );
  });

  it("encodes accented names, long lines and leading dots so the mail survives transit", async () => {
    await withSmtp(
      (socket) => socket.end("221 bye\r\n"),
      async ({ send, received }) => {
        const subject = `[Hayzen University] Université Laval, École d'été ${"é".repeat(40)}`;
        const text = `.leading dot\n${"a".repeat(2500)}\nQuébec 🎓`;
        await send({ subject, text });

        expect(received.message).toMatch(/^[\x20-\x7e\r\n]*$/);
        for (const line of received.message.split("\r\n")) {
          expect(line.length).toBeLessThanOrEqual(998);
        }
        const [head, body] = received.message.split("\r\n\r\n");
        const words = /^Subject: (.*(?:\r\n .*)*)/m.exec(head)[1].split("\r\n ");
        for (const word of words) expect(word.length).toBeLessThanOrEqual(75);
        expect(
          words
            .map((w) => Buffer.from(/^=\?UTF-8\?B\?(.+)\?=$/.exec(w)[1], "base64").toString())
            .join(""),
        ).toBe(subject);
        expect(head).toContain("Content-Transfer-Encoding: base64");
        expect(Buffer.from(body, "base64").toString()).toBe(text.replaceAll("\n", "\r\n"));
      },
    );
  });
});

describe("sanitizeHeader", () => {
  it("strips CRLF and control characters to prevent header injection", () => {
    expect(sanitizeHeader("Hello\r\nBcc: evil@example.com\nWorld")).toBe(
      "Hello Bcc: evil@example.com World",
    );
    expect(sanitizeHeader("a\u001b[31mb\u007fc")).toBe("a [31mb c");
  });
});

describe("validatePayload", () => {
  it("accepts a valid university request", () => {
    const res = validatePayload(
      {
        kind: "university",
        school: "University of Waterloo",
        lms: "Brightspace",
        sis: "PeopleSoft / Quest",
        email: "student@uwaterloo.ca",
        message: "Uses Learn + Quest.",
        startedAt: 1000,
      },
      5000,
    );
    expect(res.error).toBeUndefined();
    expect(res.data?.subject).toBe("[Hayzen University] University of Waterloo");
    expect(res.data?.replyEmail).toBe("student@uwaterloo.ca");
    expect(res.data?.body).toMatch(/LMS platform: Brightspace/);
  });

  it("flags honeypot submissions silently", () => {
    const res = validatePayload({ kind: "bug", message: "spam", website: "http://spam.invalid" });
    expect(res.honeypot).toBe(true);
  });

  it("rejects submissions faster than the minimum fill time", () => {
    const res = validatePayload({ kind: "bug", message: "too fast bot", startedAt: 4500 }, 5000);
    expect(res.error).toMatch(/take a moment/i);
  });

  it("rejects malformed email addresses", () => {
    const res = validatePayload(
      { kind: "idea", message: "Add dark mode schedule", email: "not-an-email", startedAt: 0 },
      5000,
    );
    expect(res.error).toMatch(/valid email/i);
  });
});

describe("createRateLimiter", () => {
  it("blocks after exceeding per-IP hourly limit", () => {
    const limiter = createRateLimiter({ ipMax: 2, ipWindowMs: 60_000 });
    expect(limiter.check("1.2.3.4", 1000).allowed).toBe(true);
    expect(limiter.check("1.2.3.4", 2000).allowed).toBe(true);
    const blocked = limiter.check("1.2.3.4", 3000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThanOrEqual(60);
    expect(limiter.check("5.6.7.8", 3000).allowed).toBe(true);
  });
});

describe("createFeedbackServer HTTP integration", () => {
  const bug = (extra = {}) => ({
    kind: "bug",
    subject: "Sync button froze",
    platform: "Windows",
    message: "Clicked sync twice and the progress spinner stayed up.",
    startedAt: Date.now() - 5000,
    ...extra,
  });

  it("delivers validated requests without the sender's IP and enforces rate limits", async () => {
    const sent = [];
    await withServer(
      {
        limiter: createRateLimiter({ ipMax: 1, ipWindowMs: 60_000 }),
        sendMail: async (mail) => sent.push(mail),
      },
      async ({ post }) => {
        expect((await post(bug({ email: "student@carleton.ca" }))).status).toBe(200);
        expect(sent).toHaveLength(1);
        expect(sent[0].subject).toBe("[Hayzen Bug] Sync button froze");
        expect(sent[0].replyTo).toBe("student@carleton.ca");
        expect(sent[0].text).not.toContain("203.0.113.9");

        expect((await post(bug())).status).toBe(429);
        expect((await post(bug(), "198.51.100.7")).status).toBe(200);
      },
    );
  });

  it("does not spend anyone's quota on rejected submissions", async () => {
    await withServer(
      {
        limiter: createRateLimiter({ ipMax: 1, globalMax: 1 }),
        sendMail: async () => {},
      },
      async ({ post }) => {
        for (let i = 0; i < 3; i++) {
          expect((await post(bug({ email: "not-an-email" }))).status).toBe(400);
          expect((await post(bug({ website: "http://spam.invalid" }))).status).toBe(200);
        }
        expect((await post(bug())).status).toBe(200);
      },
    );
  });

  it("answers an oversized body with 413 instead of dropping the connection", async () => {
    await withServer({ sendMail: async () => {} }, async ({ post }) => {
      expect((await post(bug({ message: "x".repeat(200_000) }))).status).toBe(413);
    });
  });

  it("survives a request path that is not a valid URL", async () => {
    await withServer({ sendMail: async () => {} }, async ({ port, post }) => {
      const status = await new Promise((resolve, reject) => {
        request({ port, host: "127.0.0.1", path: "//", timeout: 2000 }, (res) => {
          res.resume();
          resolve(res.statusCode);
        })
          .on("timeout", () => reject(new Error("no response")))
          .on("error", reject)
          .end();
      });
      expect(status).toBe(404);
      expect((await post(bug())).status).toBe(200);
    });
  });
});

it("counts only opted-in delivered requests and expires the private daily totals", async () => {
  const { mkdtempSync, readFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { demand, updateDemand } = await import("./demand.mjs");
  const dir = mkdtempSync(join(tmpdir(), "hayzen-demand-"));
  const file = join(dir, "counts.json");
  const now = Date.UTC(2026, 11, 1);
  try {
    const request = {
      kind: "university",
      school: "Sample University",
      email: "student@example.org",
      message: "private notes",
    };
    await withServer(
      { sendMail: async () => {}, recordDemand: (name) => updateDemand(name, file, now) },
      async ({ post }) => {
        expect((await post(request)).status).toBe(200);
        expect(demand(file, now)).toEqual([]);
        expect((await post({ ...request, countRequest: true })).status).toBe(200);
        expect((await post({ ...request, countRequest: true, website: "bot" })).status).toBe(200);
      },
    );
    updateDemand("SAMPLE  University", file, now);
    updateDemand("<script>", file, now);
    updateDemand("private@example.org", file, now);
    expect(demand(file, now)).toEqual([["sample university", 2]]);
    expect(readFileSync(file, "utf8")).not.toMatch(/student|private|notes|script/);
    updateDemand(undefined, file, now + 30 * 86400000);
    expect(readFileSync(file, "utf8")).toBe("[]");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
