import { randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleMcpJsonRpc, safeTokenMatch } from "../mcp/mcp-http.js";

export type CliToolDescriptor = {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  readonly annotations: {
    readonly readOnlyHint: boolean;
    readonly destructiveHint: false;
    readonly openWorldHint: false;
  };
};

export interface CliImage {
  readonly data: string;
  readonly mediaType: string;
}

export type SupportedImageMediaType = "image/png" | "image/jpeg" | "image/webp" | "image/gif";

export const MAX_TURN_IMAGES = 4;
export const MAX_ATTACHED_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_CLI_IMAGE_CHARS = Math.ceil((MAX_ATTACHED_IMAGE_BYTES * 4) / 3) + 4;

const PNG_SIGNATURE = Buffer.from("89504e470d0a1a0a", "hex");

export function detectImageMediaType(bytes: Buffer): SupportedImageMediaType | null {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 12 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }
  if (bytes.length >= 6) {
    const header = bytes.toString("ascii", 0, 6);
    if (header === "GIF87a" || header === "GIF89a") return "image/gif";
  }
  return null;
}

const IMAGE_EXTENSION: Record<SupportedImageMediaType, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

export function codexImages(images: readonly CliImage[]): Array<{
  readonly extension: string;
  readonly bytes: Buffer;
}> {
  const decoded: Array<{ extension: string; bytes: Buffer }> = [];
  for (const { data, mediaType } of images.slice(0, MAX_TURN_IMAGES)) {
    if (data.length > MAX_CLI_IMAGE_CHARS || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) continue;
    const bytes = Buffer.from(data, "base64");
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_ATTACHED_IMAGE_BYTES) continue;
    const detected = detectImageMediaType(bytes);
    if (detected && detected === mediaType) {
      decoded.push({ extension: IMAGE_EXTENSION[detected], bytes });
    }
  }
  return decoded;
}

export interface CodexTurnTransport {
  readonly cwd: string;
  readonly imagePaths: readonly string[];
  readonly url: string;
  readonly secret: string;
  dispose(): Promise<void>;
}

const toolError = (text: string) => ({
  result: { isError: true, content: [{ type: "text", text }] },
});

/**
 * Ephemeral, stateless loopback MCP listener scoped to a single Codex Ask turn.
 * Independent from the opt-in external MCP server and unreachable from browser origins or RPC.
 */
export async function openCodexTurnTransport(input: {
  readonly images: ReturnType<typeof codexImages>;
  readonly tools: readonly CliToolDescriptor[];
  readonly call: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  readonly limit: number;
  readonly signal: AbortSignal;
}): Promise<CodexTurnTransport> {
  const cwd = await mkdtemp(join(tmpdir(), "hayzen-ask-"));
  const secret = randomBytes(32).toString("hex");
  const expectedAuth = `Bearer ${secret}`;
  const allowedTools = new Set(input.tools.map((tool) => tool.name));
  let calls = 0;
  let serial: Promise<unknown> = Promise.resolve();
  let port = 0;
  let closed = false;

  const server = createServer({ requestTimeout: 10_000, headersTimeout: 5_000 }, (req, res) => {
    void (async () => {
      if (req.headers.host !== `127.0.0.1:${port}` || req.headers.origin || req.url !== "/mcp") {
        res.writeHead(403).end();
        return;
      }
      if (!safeTokenMatch(req.headers.authorization ?? "", expectedAuth)) {
        res.writeHead(401).end();
        return;
      }
      if (input.signal.aborted || closed) {
        res.writeHead(410).end();
        return;
      }
      await handleMcpJsonRpc(req, res, {
        serverInfo: { name: "hayzen-turn", version: "1.0.0" },
        defaultProtocolVersion: "2025-03-26",
        listTools: () => input.tools,
        async callTool(name, args) {
          if (typeof name !== "string" || !allowedTools.has(name)) {
            return toolError("That Hayzen tool is not available in this turn.");
          }
          if (!args || typeof args !== "object" || Array.isArray(args)) {
            return toolError("Hayzen tool arguments must be an object.");
          }
          if (calls >= input.limit) {
            return toolError(
              "Hayzen tool limit reached. Answer from the evidence already gathered.",
            );
          }
          calls++;
          const invocation = serial.then(() => {
            input.signal.throwIfAborted();
            if (closed) throw new Error("Turn ended");
            return input.call(name, args as Record<string, unknown>);
          });
          serial = invocation.catch(() => {});
          try {
            const data = await invocation;
            return {
              result: {
                content: [{ type: "text", text: JSON.stringify(data) ?? "null" }],
                ...(data && typeof data === "object" && "error" in data ? { isError: true } : {}),
              },
            };
          } catch {
            return toolError("The Hayzen tool did not finish.");
          }
        },
      });
    })().catch(() => {
      if (!res.headersSent) res.writeHead(500);
      if (!res.writableEnded && !res.destroyed) res.end();
    });
  });

  const dispose = async () => {
    closed = true;
    if (server.listening) {
      const stopped = new Promise<void>((resolve) => server.close(() => resolve()));
      server.closeAllConnections();
      await stopped;
    }
    await rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  };

  try {
    const imagePaths = await Promise.all(
      input.images.map(async ({ extension, bytes }, index) => {
        const path = join(cwd, `selection-${index + 1}.${extension}`);
        await writeFile(path, bytes, { mode: 0o600, flag: "wx" });
        return path;
      }),
    );
    input.signal.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen({ host: "127.0.0.1", port: 0 }, () => {
        server.off("error", reject);
        resolve();
      });
    });
    port = (server.address() as AddressInfo).port;
    input.signal.throwIfAborted();
    return { cwd, imagePaths, url: `http://127.0.0.1:${port}/mcp`, secret, dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}
