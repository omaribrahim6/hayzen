import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { createElectronSafeStorage, electronSessionCookieCipher } from "./safe-storage.js";

const storage = vi.hoisted(() => ({
  isEncryptionAvailable: vi.fn(() => true),
  getSelectedStorageBackend: vi.fn(() => "basic_text"),
  encryptString: (s: string) => Buffer.from("sealed-" + s),
  decryptString: (b: Buffer) => b.toString().slice(7),
}));
vi.mock("electron", () => ({ safeStorage: storage }));

it("requires a keyring for both stores and upgrades legacy entries atomically", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hayzen-keys-"));
  vi.stubGlobal("process", Object.create(process, { platform: { value: "linux" } }));
  try {
    const path = join(dir, "secrets.enc.json");
    writeFileSync(
      path,
      JSON.stringify({ encrypted: false, entries: { old: "plain:YQ==", older: "Yg==" } }),
    );
    const store = createElectronSafeStorage(dir);
    expect(store.isEncrypted).toBe(false);
    expect(electronSessionCookieCipher.isAvailable()).toBe(false);
    await expect(store.set("new", "x")).rejects.toThrow(/keyring/);
    expect(await store.get("old")).toBeNull();
    storage.getSelectedStorageBackend.mockReturnValue("gnome_libsecret");
    expect(store.isEncrypted).toBe(true);
    expect(electronSessionCookieCipher.isAvailable()).toBe(true);
    expect(await store.get("old")).toBe("a");
    expect(await createElectronSafeStorage(dir).get("older")).toBe("b");
    expect(Object.values(JSON.parse(readFileSync(path, "utf8")).entries)).toEqual([
      expect.stringMatching(/^enc:/),
      expect.stringMatching(/^enc:/),
    ]);
    storage.isEncryptionAvailable.mockReturnValue(false);
    expect(await store.get("old")).toBeNull();
  } finally {
    vi.unstubAllGlobals();
    rmSync(dir, { recursive: true, force: true });
  }
});
