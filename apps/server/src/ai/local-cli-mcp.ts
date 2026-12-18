import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SELECTION_IMAGE_MAX_CHARS } from "@hayzen/contracts";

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

export function codexImages(images: readonly CliImage[]): Array<{
  readonly extension: string;
  readonly bytes: Buffer;
}> {
  const decoded: Array<{ extension: string; bytes: Buffer }> = [];
  for (const { data, mediaType } of images.slice(0, 2)) {
    if (data.length > SELECTION_IMAGE_MAX_CHARS || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) continue;
    const bytes = Buffer.from(data, "base64");
    if (mediaType === "image/png" && bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
      decoded.push({ extension: "png", bytes });
    } else if (mediaType === "image/jpeg" && bytes[0] === 0xff && bytes[1] === 0xd8) {
      decoded.push({ extension: "jpg", bytes });
    } else if (
      mediaType === "image/webp" &&
      bytes.toString("ascii", 0, 4) === "RIFF" &&
      bytes.toString("ascii", 8, 12) === "WEBP"
    ) {
      decoded.push({ extension: "webp", bytes });
    }
  }
  return decoded;
}

const PNG_SIGNATURE = Buffer.from("89504e470d0a1a0a", "hex");

type ToolCall = (name: string, args: Record<string, unknown>) => Promise<unknown>;
export interface CodexTurnTransport {
  readonly cwd: string;
  readonly imagePaths: readonly string[];
  readonly url: string;
  readonly secret: string;
  dispose(): Promise<void>;
}

const MAX_REQUEST_BYTES = 256 * 1024;

function parseRequest(request: IncomingMessage): Promise<{
  id?: number | string | null;
  method?: string;
  params?: { name?: string; arguments?: Record<string, unknown> };
}> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("error", reject);
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size <= MAX_REQUEST_BYTES) chunks.push(chunk);
      else reject(new Error("MCP request too large"));
    });
    request.on("end", () => {
      try {
        const message: unknown = JSON.parse(Buffer.concat(chunks).toString());
        if (!message || typeof message !== "object" || Array.isArray(message)) {
          throw new Error("Invalid JSON-RPC request");
        }
        resolve(message);
      } catch (error) {
        reject(error);
      }
    });
  });
}

const PROTOCOL_VERSIONS = new Set(["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]);

/**
 * A separate, stateless MCP listener for one Ask turn. It never enables the student's external
 * MCP server and cannot be reached via desktop or companion RPC. The random capability is
 * app-generated, valid only while this listener is open, and passed to Codex by environment.
 */
export async function openCodexTurnTransport(input: {
  readonly images: ReturnType<typeof codexImages>;
  readonly tools: readonly CliToolDescriptor[];
  readonly call: ToolCall;
  readonly limit: number;
  readonly signal: AbortSignal;
}): Promise<CodexTurnTransport> {
  const cwd = await mkdtemp(join(tmpdir(), "hayzen-ask-"));
  const secret = randomBytes(32).toString("hex");
  const expected = Buffer.from("Bearer " + secret);
  const tools = new Set(input.tools.map((tool) => tool.name));
  let calls = 0;
  let serial: Promise<unknown> = Promise.resolve();
  let port: number;
  let closed = false;

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const presented = Buffer.from(req.headers.authorization ?? "");
    if (req.headers.host !== `127.0.0.1:${port}` || req.headers.origin || req.url !== "/mcp") {
      res.writeHead(403).end();
      return;
    }
    if (presented.length !== expected.length || !timingSafeEqual(expected, presented)) {
      res.writeHead(401).end();
      return;
    }
    if (req.method !== "POST") {
      res.writeHead(405, { allow: "POST" }).end();
      return;
    }
    if (input.signal.aborted || closed) {
      res.writeHead(410).end();
      return;
    }
    let message: Awaited<ReturnType<typeof parseRequest>>;
    try {
      message = await parseRequest(req);
    } catch {
      res.writeHead(400).end();
      return;
    }
    if (
      message.id === undefined &&
      typeof message.method === "string" &&
      message.method.startsWith("notifications/")
    ) {
      res.writeHead(202).end();
      return;
    }
    const reply = (body: { result: unknown } | { error: { code: number; message: string } }) =>
      res
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ jsonrpc: "2.0", id: message.id ?? null, ...body }));
    const toolError = (text: string) =>
      reply({ result: { isError: true, content: [{ type: "text", text }] } });

    switch (message.method) {
      case "initialize": {
        const version = (message.params as { protocolVersion?: unknown } | undefined)
          ?.protocolVersion;
        return reply({
          result: {
            protocolVersion:
              typeof version === "string" && PROTOCOL_VERSIONS.has(version)
                ? version
                : "2025-03-26",
            capabilities: { tools: {} },
            serverInfo: { name: "hayzen-turn", version: "1.0.0" },
          },
        });
      }
      case "ping":
        return reply({ result: {} });
      case "tools/list":
        return reply({ result: { tools: input.tools } });
      case "tools/call": {
        const name = message.params?.name;
        const args = message.params?.arguments ?? {};
        if (typeof name !== "string" || !tools.has(name))
          return toolError("That Hayzen tool is not available in this turn.");
        if (!args || typeof args !== "object" || Array.isArray(args))
          return toolError("Hayzen tool arguments must be an object.");
        if (calls >= input.limit)
          return toolError("Hayzen tool limit reached. Answer from the evidence already gathered.");
        calls++;
        const invocation = serial.then(() => {
          input.signal.throwIfAborted();
          if (closed) throw new Error("Turn ended");
          return input.call(name, args);
        });
        serial = invocation.catch(() => {});
        try {
          const data = await invocation;
          return reply({
            result: {
              content: [{ type: "text", text: JSON.stringify(data) ?? "null" }],
              ...(data && typeof data === "object" && "error" in data ? { isError: true } : {}),
            },
          });
        } catch {
          return toolError("The Hayzen tool did not finish.");
        }
      }
      default:
        return reply({ error: { code: -32601, message: "Unsupported MCP method" } });
    }
  };

  const server = createServer({ requestTimeout: 10_000, headersTimeout: 5_000 }, (req, res) => {
    void handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });

  const dispose = async () => {
    closed = true;
    const stopped = new Promise<void>((resolve) => server.close(() => resolve()));
    server.closeAllConnections();
    await stopped;
    await rm(cwd, { recursive: true, force: true });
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
    port = (server.address() as import("node:net").AddressInfo).port;
    input.signal.throwIfAborted();
    return { cwd, imagePaths, url: `http://127.0.0.1:${port}/mcp`, secret, dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}
