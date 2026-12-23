import { HayzenRpcError } from "@hayzen/contracts/protocol";

/** SQLITE_BUSY, SQLITE_LOCKED, SQLITE_IOERR and SQLITE_FULL: the write did not land and a retry can. */
const RETRYABLE = new Set([5, 6, 10, 13]);

/** Reports a write the database could not take right now as Unavailable, so callers keep it and retry. */
export function toStoreError(err: unknown): unknown {
  const errcode = (err as { errcode?: unknown } | null)?.errcode;
  return err instanceof Error && typeof errcode === "number" && RETRYABLE.has(errcode & 0xff)
    ? new HayzenRpcError("Unavailable", `Hayzen could not save this yet: ${err.message}.`)
    : err;
}
