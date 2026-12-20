import { randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { safeStorage } from "electron";
import type { SecretStore } from "@hayzen/server";
import type { SessionCookieCipher } from "./session-cookie-vault.js";

interface EncryptedSecretFile {
  readonly encrypted: boolean;
  readonly entries: Record<string, string>;
}

const ENC_PREFIX = "enc:";
const PLAIN_PREFIX = "plain:";

function encryptionAvailable(): boolean {
  try {
    if (!safeStorage.isEncryptionAvailable()) return false;
    if (process.platform !== "linux") return true;
    const backend = safeStorage.getSelectedStorageBackend();
    return backend !== "basic_text" && backend !== "unknown";
  } catch {
    return false;
  }
}

function seal(value: string): string {
  return ENC_PREFIX + safeStorage.encryptString(value).toString("base64");
}

/** OS-backed cipher for the university session cookie vault. */
export const electronSessionCookieCipher: SessionCookieCipher = {
  isAvailable: encryptionAvailable,
  encrypt: (plain) => safeStorage.encryptString(plain),
  decrypt: (data) => safeStorage.decryptString(data),
};

/**
 * OS keychain / DPAPI encrypted secret storage backed by Electron safeStorage
 * (fixes t3code's plaintext ServerSecretStore trap identified in U04).
 * Uses per-entry encryption prefixes (`enc:` / `plain:`) so mixed availability states
 * never corrupt existing entries or return raw ciphertext as plaintext.
 */
export function createElectronSafeStorage(dataDir: string): SecretStore {
  const filePath = join(dataDir, "secrets.enc.json");
  let writeChain: Promise<void> = Promise.resolve();
  let cachedStore: EncryptedSecretFile | null = null;
  const decryptedCache = new Map<string, string | null>();

  const readStore = (): EncryptedSecretFile => {
    if (cachedStore) return cachedStore;
    const emptyEntries: Record<string, string> = Object.create(null) as Record<string, string>;
    if (!existsSync(filePath)) {
      cachedStore = { encrypted: true, entries: emptyEntries };
      return cachedStore;
    }
    try {
      const parsed = JSON.parse(readFileSync(filePath, "utf8")) as Partial<EncryptedSecretFile>;
      if (parsed.entries && typeof parsed.entries === "object" && !Array.isArray(parsed.entries)) {
        for (const [k, v] of Object.entries(parsed.entries)) {
          if (typeof v === "string") emptyEntries[k] = v;
        }
      }
      cachedStore = {
        encrypted: Boolean(parsed.encrypted),
        entries: emptyEntries,
      };
      return cachedStore;
    } catch {
      cachedStore = { encrypted: true, entries: emptyEntries };
      return cachedStore;
    }
  };

  const writeStore = (data: EncryptedSecretFile): void => {
    mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
    const tmp = `${filePath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
    try {
      writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
      try {
        chmodSync(tmp, 0o600);
      } catch {
        // Windows ignores POSIX chmod
      }
      renameSync(tmp, filePath);
      cachedStore = data;
    } catch (err) {
      rmSync(tmp, { force: true });
      throw err;
    }
  };

  const encryptedStore = (): EncryptedSecretFile => {
    const store = readStore();
    if (store.encrypted && Object.values(store.entries).every((v) => v.startsWith(ENC_PREFIX)))
      return store;
    const entries = Object.create(null) as Record<string, string>;
    for (const [key, raw] of Object.entries(store.entries)) {
      if (raw.startsWith(ENC_PREFIX)) entries[key] = raw;
      else if (store.encrypted && !raw.startsWith(PLAIN_PREFIX)) entries[key] = ENC_PREFIX + raw;
      else {
        const data = raw.startsWith(PLAIN_PREFIX) ? raw.slice(PLAIN_PREFIX.length) : raw;
        entries[key] = seal(Buffer.from(data, "base64").toString("utf8"));
      }
    }
    const next = { encrypted: true, entries };
    writeStore(next);
    return next;
  };

  const enqueueWrite = (fn: () => void): Promise<void> => {
    const next = writeChain.then(fn, fn);
    writeChain = next.catch(() => undefined);
    return next;
  };

  return {
    get isEncrypted() {
      return encryptionAvailable();
    },

    async get(key) {
      await writeChain;
      if (!encryptionAvailable()) return null;
      if (decryptedCache.has(key)) return decryptedCache.get(key) ?? null;
      const store = encryptedStore();
      const raw = Object.hasOwn(store.entries, key) ? store.entries[key] : undefined;
      if (!raw) {
        decryptedCache.set(key, null);
        return null;
      }

      let plain: string;
      try {
        plain = safeStorage.decryptString(Buffer.from(raw.slice(ENC_PREFIX.length), "base64"));
      } catch {
        return null;
      }
      decryptedCache.set(key, plain);
      return plain;
    },

    async set(key, value) {
      await enqueueWrite(() => {
        if (!encryptionAvailable()) throw new Error("Enable an OS keyring to save credentials.");
        const store = encryptedStore();
        const encoded = seal(value);
        const nextEntries: Record<string, string> = Object.assign(
          Object.create(null) as Record<string, string>,
          store.entries,
          { [key]: encoded },
        );
        writeStore({
          encrypted: true,
          entries: nextEntries,
        });
        decryptedCache.set(key, value);
      });
    },

    async delete(key) {
      await enqueueWrite(() => {
        const store = readStore();
        if (!Object.hasOwn(store.entries, key)) {
          decryptedCache.delete(key);
          return;
        }
        const next = Object.assign(Object.create(null) as Record<string, string>, store.entries);
        delete next[key];
        writeStore({ encrypted: store.encrypted, entries: next });
        decryptedCache.set(key, null);
      });
    },
  };
}
