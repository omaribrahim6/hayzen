import { execFileSync } from "node:child_process";
import { connect } from "node:tls";
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { cleanupTempDirs, makeTempDir, startTestServer } from "../test-support.js";
import * as tls from "./companion-tls.js";
import {
  detectTailscale,
  loadSavedCompanionTls,
  provisionTailscaleCert,
  renewTailscaleCert,
} from "./tailscale-tls.js";

const cli = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  execFile: cli,
}));
const hostname = "computer.synthetic.ts.net";
const ip = "100.64.12.1";
const connected = {
  BackendState: "Running",
  Self: { DNSName: hostname + ".", TailscaleIPs: [ip] },
  CertDomains: [hostname],
};
type Reply = (error: Error | null, result?: string) => void;
function mockCli(status: unknown, days = 30) {
  cli.mockImplementation((_cmd: string, args: string[], _options: unknown, done: Reply) => {
    if (args[0] === "status") {
      done(null, JSON.stringify(status));
      return;
    }
    if (!days) return done(new Error("Certificate unavailable"));
    const gitSsl = "C:/Program Files/Git/usr/bin/openssl.exe";
    const openssl = process.platform === "win32" && existsSync(gitSsl) ? gitSsl : "openssl";
    execFileSync(
      openssl,
      [
        "req",
        "-x509",
        "-newkey",
        "ec",
        "-pkeyopt",
        "ec_paramgen_curve:P-256",
        "-nodes",
        "-subj",
        "/CN=fixture",
        "-addext",
        "basicConstraints=critical,CA:FALSE",
        "-addext",
        "subjectAltName=DNS:" + hostname,
        "-days",
        String(days),
        "-out",
        args[2]!,
        "-keyout",
        args[4]!,
      ],
      { stdio: "pipe" },
    );
    done(null, "");
  });
}
afterEach(() => {
  cli.mockReset();
  vi.restoreAllMocks();
  cleanupTempDirs();
});

it("probes locally without a shell and handles missing or signed-out clients", async () => {
  cli.mockImplementationOnce((_cmd, _args, _opts, done: Reply) =>
    done(Object.assign(new Error("missing"), { code: "ENOENT" })),
  );
  expect(await detectTailscale()).toMatchObject({ available: false, loggedIn: false });
  mockCli({ BackendState: "NeedsLogin" });
  expect(await detectTailscale()).toMatchObject({ available: true, loggedIn: false });
  mockCli(connected);
  expect(await detectTailscale()).toEqual({
    available: true,
    loggedIn: true,
    dnsName: hostname,
    tailscaleIp: ip,
    certReady: true,
  });
  expect(cli).toHaveBeenCalledWith(
    "tailscale",
    ["status", "--json"],
    expect.objectContaining({ shell: false, timeout: 3500 }),
    expect.any(Function),
  );
});
it.each(["-flag.synthetic.ts.net", "bad/name.ts.net", "example.com", "x.test.ts.net;echo"])(
  "rejects unsafe or unrelated name %s before invoking cert",
  async (name) => {
    mockCli({ ...connected, Self: { ...connected.Self, DNSName: name } });
    await expect(provisionTailscaleCert(makeTempDir())).rejects.toThrow();
    expect(cli).toHaveBeenCalledTimes(1);
  },
);
it("saves a validated private pair, renews near expiry and fails closed on broken files", async () => {
  const dir = makeTempDir();
  mockCli(connected, 2);
  const config = await provisionTailscaleCert(dir);
  expect(loadSavedCompanionTls(dir)).toEqual(config);
  expect(cli.mock.calls[1]?.[1]).toEqual([
    "cert",
    "--cert-file",
    config.certPath,
    "--key-file",
    config.keyPath,
    hostname,
  ]);
  if (process.platform !== "win32")
    for (const path of [config.keyPath, join(dir, "companion-tls.json")])
      expect(statSync(path).mode & 0o777).toBe(0o600);
  mockCli(connected);
  const fresh = await renewTailscaleCert(dir, config);
  expect(fresh.keyPath).not.toBe(config.keyPath);
  expect(await renewTailscaleCert(dir, fresh)).toEqual(fresh);
  expect(cli).toHaveBeenCalledTimes(4);
  rmSync(fresh.keyPath!);
  expect(() => tls.loadCompanionTls(loadSavedCompanionTls(dir)!)).toThrow("Secure pairing");
  writeFileSync(join(dir, "companion-tls.json"), "{");
  expect(() => tls.loadCompanionTls(loadSavedCompanionTls(dir)!)).toThrow("Secure pairing");
});

it("requires desktop auth, enables the HTTPS listener, then clears the preference and stops", async () => {
  mockCli(connected);
  const validate = tls.loadCompanionTls;
  vi.spyOn(tls, "loadCompanionTls").mockImplementation((config) => ({
    ...validate(config),
    bindAddress: "127.0.0.1",
  }));
  const server = await startTestServer({ lanPort: 0 });
  const { rpc, dir } = server;
  const url = rpc.httpUrl + "/pair/tailscale";
  const headers = { authorization: "Bearer " + rpc.token };
  try {
    expect((await fetch(url)).status).toBe(401);
    expect(await (await fetch(url, { headers })).json()).toMatchObject({
      saved: false,
      active: false,
      loggedIn: true,
    });
    const response = await fetch(url + "/enable", { headers, method: "POST" });
    expect(await response.json()).toMatchObject({
      lanEnabled: true,
      lanTransport: "https",
      tailscale: { active: true, saved: true },
    });
    expect(rpc.getLanPort()).toBeTruthy();
    const saved = loadSavedCompanionTls(dir)!;
    expect(existsSync(saved.keyPath!)).toBe(true);
    const again = await fetch(url + "/enable", { headers, method: "POST" });
    expect(await again.json()).toMatchObject({ tailscale: { active: true } });
    expect(loadSavedCompanionTls(dir)).toEqual(saved);
    expect(cli.mock.calls.filter(([, args]) => args[0] === "cert")).toHaveLength(1);
    const off = await fetch(url + "/disable", { headers, method: "POST" });
    expect(await off.json()).toMatchObject({
      lanEnabled: false,
      lanTransport: "http",
      tailscale: { active: false, saved: false },
    });
    expect(loadSavedCompanionTls(dir)).toBeUndefined();
    expect(existsSync(saved.keyPath!)).toBe(false);
    expect(rpc.getLanPort()).toBeNull();
  } finally {
    await server.close();
  }
});

it("keeps a still-valid pair on a failed renewal", async () => {
  const dir = makeTempDir();
  mockCli(connected, 2);
  const config = await provisionTailscaleCert(dir);
  mockCli(connected, 0);
  expect(await renewTailscaleCert(dir, config)).toEqual(config);
  expect(cli).toHaveBeenCalledTimes(4);
  expect(loadSavedCompanionTls(dir)).toEqual(config);
  expect(tls.loadCompanionTls(config).hostname).toBe(hostname);
});

it("checks daily, serves a renewed certificate on the same port and stops checking when disabled", async () => {
  mockCli(connected, 2);
  const validate = tls.loadCompanionTls;
  vi.spyOn(tls, "loadCompanionTls").mockImplementation((config) => ({
    ...validate(config),
    bindAddress: "127.0.0.1",
  }));
  const server = await startTestServer({ lanPort: 0 });
  const { rpc, dir } = server;
  const url = rpc.httpUrl + "/pair/tailscale";
  const options = { headers: { authorization: "Bearer " + rpc.token }, method: "POST" };
  const intervals = vi.spyOn(globalThis, "setInterval");
  const clear = vi.spyOn(globalThis, "clearInterval");
  try {
    expect((await fetch(url + "/enable", options)).ok).toBe(true);
    const port = rpc.getLanPort()!;
    const original = loadSavedCompanionTls(dir)!;
    const index = intervals.mock.calls.findIndex(([, ms]) => ms === 86400000);
    expect(index).toBeGreaterThanOrEqual(0);
    const timer = intervals.mock.results[index]!.value;
    expect(timer.hasRef()).toBe(false);
    mockCli(connected);
    intervals.mock.calls[index]![0]();
    await vi.waitFor(() =>
      expect(loadSavedCompanionTls(dir)?.certPath).not.toBe(original.certPath),
    );
    const renewed = loadSavedCompanionTls(dir)!;
    await new Promise<void>((resolve, reject) => {
      const socket = connect(
        { host: "127.0.0.1", port, servername: hostname, ca: readFileSync(renewed.certPath!) },
        () => {
          socket.destroy();
          resolve();
        },
      );
      socket.once("error", reject);
    });
    expect((await fetch(url + "/disable", options)).ok).toBe(true);
    expect(clear).toHaveBeenCalledWith(timer);
  } finally {
    await server.close();
  }
});
