import { lstatSync } from "node:fs";
import { join } from "node:path";

export const SHA256_RE = /^[a-f0-9]{64}$/;

export function resolveBlobPath(dataDir: string, sha256: string): string | null {
  if (!SHA256_RE.test(sha256)) return null;
  const full = join(dataDir, "blobs", sha256.slice(0, 2), sha256);
  try {
    return lstatSync(full).isFile() ? full : null;
  } catch {
    return null;
  }
}
