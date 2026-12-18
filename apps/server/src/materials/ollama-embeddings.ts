import { request } from "node:http";

export const EMBEDDING_MODEL = "nomic-embed-text:v1.5";
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_BATCH = 49;
const TIMEOUT_MS = 12_000;

export type LocalEmbedder = (input: readonly string[]) => Promise<readonly Float32Array[]>;

export function parseEmbeddingBatch(value: unknown, count: number): Float32Array[] {
  const rows = (value as { embeddings?: unknown } | null)?.embeddings;
  if (!Array.isArray(rows) || rows.length !== count || !count || count > MAX_BATCH)
    throw new Error("Invalid local embedding response");
  const dimensions = Array.isArray(rows[0]) ? rows[0].length : 0;
  if (!dimensions || dimensions > 1024) throw new Error("Invalid local embedding dimensions");
  return rows.map((row) => {
    if (
      !Array.isArray(row) ||
      row.length !== dimensions ||
      row.some((n) => typeof n !== "number" || !Number.isFinite(n))
    )
      throw new Error("Invalid local embedding vector");
    const norm = Math.hypot(...row);
    if (!Number.isFinite(norm) || norm <= 0) throw new Error("Invalid local embedding norm");
    return Float32Array.from(row, (n) => n / norm);
  });
}

/** No host setting, proxy, redirect, chat provider, or model pull is used. */
export const embedWithOllama: LocalEmbedder = (input) => {
  if (!input.length || input.length > MAX_BATCH || input.some((x) => x.length > 1024))
    return Promise.reject(new Error("Local embedding input budget exceeded"));
  const data = Buffer.from(
    JSON.stringify({ model: EMBEDDING_MODEL, input, truncate: true, keep_alive: "30s" }),
  );
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: "127.0.0.1",
        port: 11434,
        path: "/api/embed",
        method: "POST",
        agent: false,
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { "content-type": "application/json", "content-length": data.byteLength },
      },
      (res) => {
        res.on("error", reject);
        res.on("aborted", () => reject(new Error("Local embedding response aborted")));
        if (res.statusCode !== 200) {
          res.destroy();
          reject(new Error("Local embedding model unavailable"));
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.byteLength;
          if (size > MAX_RESPONSE_BYTES) {
            res.destroy();
            reject(new Error("Local embedding response budget exceeded"));
          } else chunks.push(chunk);
        });
        res.on("end", () => {
          try {
            resolve(
              parseEmbeddingBatch(JSON.parse(Buffer.concat(chunks).toString("utf8")), input.length),
            );
          } catch (e) {
            reject(e);
          }
        });
      },
    );
    req.on("error", reject);
    req.end(data);
  });
};
