import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElectronSafeStorage } from "./safe-storage.js";

const cipher = vi.hoisted(() => ({
  available: true,
  backend: "gnome_libsecret",
}));

vi.mock("electron", () => ({
  safeStorage: {
    isEncryptionAvailable: () => cipher.available,
    getSelectedStorageBackend: () => cipher.backend,
    // A deterministic fake OS cipher for asserting the store's branch choice; never used by Hayzen.
    encryptString: (value: string) => Buffer.from([...value].reverse().join("")),
    decryptString: (value: Buffer) => [...value.toString()].reverse().join(""),
  },
}));

let dir: string;
const originalPlatform = Object.getOwnPropertyDescriptor(process, "platform")!;
const key = "moodle:service-token:fixture";
const value = "fixture_value_never_used_as_credential";

beforeEach(() => {
  Object.defineProperty(process, "platform", { ...originalPlatform, value: "linux" });
  cipher.available = true;
  cipher.backend = "gnome_libsecret";
  dir = mkdtempSync(join(tmpdir(), "moodle-safe-storage-"));
});
afterEach(() => {
  Object.defineProperty(process, "platform", originalPlatform);
  rmSync(dir, { recursive: true, force: true });
});

describe("strict OS-protected secure storage", () => {
  it("saves the entry as encrypted and can read it after restarting the store", async () => {
    const store = createElectronSafeStorage(dir);
    expect(store.protectedWrites?.available).toBe(true);
    await store.protectedWrites?.set(key, value);
    const contents = readFileSync(join(dir, "secrets.enc.json"), "utf8");
    expect(contents).toContain("enc:");
    expect(contents).not.toContain(value);
    expect(await createElectronSafeStorage(dir).get(key)).toBe(value);
  });

  it("can remove every Moodle secret while the keychain is locked without removing other secrets", async () => {
    const store = createElectronSafeStorage(dir);
    await store.protectedWrites!.set(key, value);
    await store.protectedWrites!.set("moodle:service-token:old-fixture", value);
    await store.protectedWrites!.set("unrelated:secret", "untouched");
    cipher.available = false;
    await store.protectedWrites!.deletePrefix("moodle:service-token:");
    expect(await store.get(key)).toBeNull();
    expect(await store.get("moodle:service-token:old-fixture")).toBeNull();
    expect(await store.get("unrelated:secret")).toBe("untouched");
    cipher.available = true;
    expect(await createElectronSafeStorage(dir).get(key)).toBeNull();
  });

  it("never falls back to plaintext on Linux basic_text or if the keychain is locked after checking status", async () => {
    const store = createElectronSafeStorage(dir);
    cipher.backend = "basic_text";
    expect(store.protectedWrites?.available).toBe(false);
    await expect(store.protectedWrites?.set(key, value)).rejects.toThrow(/keychain/);
    expect(existsSync(join(dir, "secrets.enc.json"))).toBe(false);

    cipher.backend = "gnome_libsecret";
    expect(store.protectedWrites?.available).toBe(true);
    const pending = store.protectedWrites!.set(key, value);
    cipher.available = false;
    await expect(pending).rejects.toThrow(/keychain/);
    expect(existsSync(join(dir, "secrets.enc.json"))).toBe(false);
  });
});
