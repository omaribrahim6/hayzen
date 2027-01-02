import { connect } from "node:tls";
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { cleanupTempDirs, makeTempDir, startTestServer } from "../test-support.js";
import * as tls from "./companion-tls.js";
import {
  detectTailscale,
  loadSavedCompanionTls,
  provisionTailscaleCert,
  renewTailscaleCert,
  tailscaleCommand,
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
// What Tailscale 1.106 prints on Linux until this account is allowed to request certificates.
const refused = `Access denied: cert access denied

Use 'sudo tailscale cert --cert-file /home/student/private.crt'.
To not require root, use 'sudo tailscale set --operator=$USER' once.
`;
type Reply = (error: Error | null, stdout?: string, stderr?: string) => void;
function makeTestCertificate(hostname: string, days = 1) {
  const gitSsl = "C:/Program Files/Git/usr/bin/openssl.exe";
  const openssl = process.platform === "win32" && existsSync(gitSsl) ? gitSsl : "openssl";
  const dir = makeTempDir("hayzen-cert-test-");
  const certPath = join(dir, "cert.pem");
  const keyPath = join(dir, "key.pem");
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
      certPath,
      "-keyout",
      keyPath,
    ],
    { stdio: "pipe" },
  );
  return { certPath, keyPath };
}

function mockCli(status: unknown, days = 30, stderr = "") {
  cli.mockImplementation((_cmd: string, args: string[], _options: unknown, done: Reply) => {
    if (args[0] === "status") {
      done(null, JSON.stringify(status));
      return;
    }
    if (!days) return done(new Error("Certificate unavailable"), "", stderr);
    const { certPath, keyPath } = makeTestCertificate(args.at(-1)!, days);
    done(null, readFileSync(certPath, "utf8") + readFileSync(keyPath, "utf8"));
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
    tailscaleCommand(),
    ["status", "--json"],
    expect.objectContaining({ shell: false, timeout: 3500 }),
    expect.any(Function),
  );
});
it("finds the Mac app and a fresh Windows install that aren't on PATH", () => {
  const app = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";
  expect(tailscaleCommand("darwin", (path) => path === app)).toBe(app);
  expect(tailscaleCommand("win32", () => true)).toMatch(/^C:.*\\tailscale\.exe$/);
  expect(tailscaleCommand("darwin", () => false)).toBe("tailscale");
  expect(tailscaleCommand("linux", () => true)).toBe("tailscale");
});
it.each(["-flag.synthetic.ts.net", "bad/name.ts.net", "example.com", "x.test.ts.net;echo"])(
  "rejects unsafe or unrelated name %s before invoking cert",
  async (name) => {
    mockCli({ ...connected, Self: { ...connected.Self, DNSName: name } });
    await expect(provisionTailscaleCert(makeTempDir(), name)).rejects.toThrow();
    expect(cli).toHaveBeenCalledTimes(1);
  },
);
// Anchored to one line, so the CLI's own output (which has file paths) can't slip through.
it.each([
  [
    "HTTPS is off",
    null,
    "not enabled",
    /^Turn on HTTPS certificates in .* settings, then retry\.$/,
  ],
  [
    "HTTPS is off and this account isn't allowed",
    null,
    refused,
    /^Turn on HTTPS certificates in .* `sudo tailscale set --operator=\$USER`$/,
  ],
  [
    "this account isn't allowed",
    [hostname],
    refused,
    /^Before you retry, .* `sudo tailscale set --operator=\$USER`$/,
  ],
  ["the request fails", [hostname], "acme: timeout", /^Could not set up HTTPS\. Check .*\.$/],
])("says what to do when %s", async (_when, CertDomains, stderr, help) => {
  mockCli({ ...connected, CertDomains }, 0, stderr);
  await expect(provisionTailscaleCert(makeTempDir(), hostname)).rejects.toThrow(help);
});
it("saves a validated private pair, renews near expiry and fails closed on broken files", async () => {
  const dir = makeTempDir();
  mockCli(connected, 2);
  const config = await provisionTailscaleCert(dir, hostname);
  expect(loadSavedCompanionTls(dir)).toEqual(config);
  // Tailscale can be slow to answer. Setting up waits longer than a look at the status does.
  expect(cli.mock.calls[0]?.[2]).toMatchObject({ timeout: 10000 });
  expect(cli.mock.calls[1]?.[1]).toEqual(["cert", "--cert-file", "-", "--key-file", "-", hostname]);
  expect(readFileSync(config.certPath, "utf8")).not.toContain("PRIVATE KEY");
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
    expect(cli.mock.calls[0]?.[2]).toMatchObject({ timeout: 10000 });
    const response = await fetch(url + "/enable", {
      headers,
      method: "POST",
      body: JSON.stringify({ hostname }),
    });
    expect(await response.json()).toMatchObject({
      lanEnabled: true,
      lanTransport: "https",
      lanUrls: [`https://${hostname}:${rpc.getLanPort()}`],
      tailscale: { active: true, saved: true },
    });
    expect(rpc.getLanPort()).toBeTruthy();
    const saved = loadSavedCompanionTls(dir)!;
    expect(existsSync(saved.keyPath!)).toBe(true);
    const again = await fetch(url + "/enable", {
      headers,
      method: "POST",
      body: JSON.stringify({ hostname }),
    });
    expect(await again.json()).toMatchObject({ tailscale: { active: true } });
    expect(loadSavedCompanionTls(dir)).toEqual(saved);
    expect(cli.mock.calls.filter(([, args]) => args[0] === "cert")).toHaveLength(1);
    const off = await fetch(url + "/disable", { headers, method: "POST" });
    expect(await off.json()).toMatchObject({
      lanEnabled: false,
      lanTransport: "http",
      lanUrls: [],
      tailscale: { active: false, saved: false },
    });
    expect(loadSavedCompanionTls(dir)).toBeUndefined();
    expect(existsSync(saved.keyPath!)).toBe(false);
    expect(rpc.getLanPort()).toBeNull();
  } finally {
    await server.close();
  }
});

it("names the missing step when the first setup fails, then finishes it on a retry", async () => {
  mockCli({ ...connected, CertDomains: null }, 0, refused);
  const validate = tls.loadCompanionTls;
  vi.spyOn(tls, "loadCompanionTls").mockImplementation((config) => ({
    ...validate(config),
    bindAddress: "127.0.0.1",
  }));
  const server = await startTestServer({ lanPort: 0 });
  const { httpUrl, token } = server.rpc;
  const headers = { authorization: "Bearer " + token };
  const enable = () =>
    fetch(httpUrl + "/pair/tailscale/enable", {
      headers,
      method: "POST",
      body: JSON.stringify({ hostname }),
    });
  try {
    expect((await enable()).status).toBe(503);
    expect(await (await fetch(httpUrl + "/pair/status", { headers })).json()).toMatchObject({
      lanEnabled: false,
      lanTransport: "https",
      lanTransportError: expect.stringMatching(/^Turn on HTTPS .* --operator=\$USER`$/),
    });
    mockCli(connected);
    expect(await (await enable()).json()).toMatchObject({
      lanEnabled: true,
      lanTransportError: null,
      tailscale: { active: true, saved: true },
    });
  } finally {
    await server.close();
  }
});

it("notices a new Tailscale name, and gets a certificate for it only when asked", async () => {
  mockCli(connected);
  const validate = tls.loadCompanionTls;
  vi.spyOn(tls, "loadCompanionTls").mockImplementation((config) => ({
    ...validate(config),
    bindAddress: "127.0.0.1",
  }));
  const server = await startTestServer({ lanPort: 0 });
  const url = server.rpc.httpUrl + "/pair/tailscale";
  const headers = { authorization: "Bearer " + server.rpc.token };
  const enable = async (name = hostname) =>
    (
      await fetch(url + "/enable", {
        headers,
        method: "POST",
        body: JSON.stringify({ hostname: name }),
      })
    ).json() as Promise<object>;
  const status = async () => (await fetch(url, { headers })).json() as Promise<object>;
  const requests = () => cli.mock.calls.filter(([, args]) => args[0] === "cert").length;
  try {
    expect(await enable()).toMatchObject({ tailscale: { saved: true, outdated: false } });
    cli.mockImplementationOnce((_cmd, _args, _opts, done: Reply) => done(new Error("timeout")));
    expect(await status()).toMatchObject({ saved: true, loggedIn: false, outdated: false });
    expect(requests()).toBe(1);
    // Signed out or not answering says nothing about the name.
    mockCli({ BackendState: "NeedsLogin" });
    expect(await status()).toMatchObject({ saved: true, outdated: false });
    const renamed = "renamed.synthetic.ts.net";
    mockCli({
      ...connected,
      Self: { ...connected.Self, DNSName: renamed + "." },
      CertDomains: [renamed],
    });
    expect(await status()).toMatchObject({ saved: true, outdated: true, active: true });
    // A failed status probe must never authorize issuance for a different name.
    expect((await fetch(url + "/enable", { headers, method: "POST" })).status).toBe(400);
    expect(await enable()).toMatchObject({ error: expect.stringContaining("name changed") });
    expect(requests()).toBe(1);
    expect(await enable(renamed)).toMatchObject({
      lanUrls: [`https://${renamed}:${server.rpc.getLanPort()}`],
      tailscale: { saved: true, outdated: false },
    });
    expect(requests()).toBe(2);
  } finally {
    await server.close();
  }
});

it("replaces a saved pair that no longer loads when HTTPS is set up again", async () => {
  mockCli(connected);
  const validate = tls.loadCompanionTls;
  vi.spyOn(tls, "loadCompanionTls").mockImplementation((config) => ({
    ...validate(config),
    bindAddress: "127.0.0.1",
  }));
  const server = await startTestServer({ lanPort: 0 });
  const post = (path: string, body: object) =>
    fetch(server.rpc.httpUrl + path, {
      headers: { authorization: "Bearer " + server.rpc.token },
      method: "POST",
      body: JSON.stringify(body),
    });
  try {
    expect((await post("/pair/tailscale/enable", { hostname })).ok).toBe(true);
    rmSync(loadSavedCompanionTls(server.dir)!.keyPath!);
    await post("/pair/lan", { enabled: false });
    // Only turning it on again keeps the broken pair.
    expect((await post("/pair/lan", { enabled: true, requireHttps: true })).status).toBe(503);
    expect(await (await post("/pair/tailscale/enable", { hostname })).json()).toMatchObject({
      lanEnabled: true,
      lanTransport: "https",
      lanTransportError: null,
    });
  } finally {
    await server.close();
  }
});

it("keeps a still-valid pair on a failed renewal and says why a broken one can't be replaced", async () => {
  const dir = makeTempDir();
  mockCli(connected, 2);
  const config = await provisionTailscaleCert(dir, hostname);
  mockCli(connected, 0);
  expect(await renewTailscaleCert(dir, config)).toEqual(config);
  expect(cli).toHaveBeenCalledTimes(4);
  expect(loadSavedCompanionTls(dir)).toEqual(config);
  expect(tls.loadCompanionTls(config).hostname).toBe(hostname);
  rmSync(config.keyPath);
  mockCli(connected, 0, refused);
  await expect(provisionTailscaleCert(dir, hostname)).rejects.toThrow("--operator=$USER");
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
    expect(
      (await fetch(url + "/enable", { ...options, body: JSON.stringify({ hostname }) })).ok,
    ).toBe(true);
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
