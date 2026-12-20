import { execFile } from "node:child_process";
import { randomUUID, X509Certificate } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { isIPv4 } from "node:net";
import { join } from "node:path";
import { loadCompanionTls, type CompanionTlsConfig } from "./companion-tls.js";

export interface TailscaleStatus {
  available: boolean;
  loggedIn: boolean;
  dnsName: string | null;
  tailscaleIp: string | null;
  certReady: boolean;
  error?: string;
}
const empty = {
  available: false,
  loggedIn: false,
  dnsName: null,
  tailscaleIp: null,
  certReady: false,
};
const noCert = "Check that HTTPS certificates are enabled in Tailscale and try again.";
function run(args: string[], timeout: number) {
  return new Promise<string>((resolve, reject) => {
    execFile(
      "tailscale",
      args,
      { timeout, windowsHide: true, shell: false, maxBuffer: 4 * 1024 * 1024, encoding: "utf8" },
      (err, stdout) => (err ? reject(err) : resolve(stdout)),
    );
  });
}
function validName(name: unknown): name is string {
  return (
    typeof name === "string" &&
    name.length <= 253 &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){2,}ts\.net$/.test(name)
  );
}
function validIp(ip: unknown): ip is string {
  return (
    typeof ip === "string" && isIPv4(ip) && /^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip)
  );
}
export async function detectTailscale(): Promise<TailscaleStatus> {
  try {
    const status = JSON.parse(await run(["status", "--json"], 3500));
    const name = String(status.Self?.DNSName ?? "")
      .toLowerCase()
      .replace(/\.$/, "");
    const dnsName = validName(name) ? name : null;
    const ips = status.Self?.TailscaleIPs ?? status.TailscaleIPs;
    const tailscaleIp = Array.isArray(ips) ? (ips.find(validIp) ?? null) : null;
    const loggedIn = status.BackendState === "Running";
    return {
      available: true,
      loggedIn,
      dnsName,
      tailscaleIp,
      certReady: !!(
        loggedIn &&
        dnsName &&
        tailscaleIp &&
        Array.isArray(status.CertDomains) &&
        status.CertDomains.includes(dnsName)
      ),
      ...(loggedIn && (!dnsName || !tailscaleIp)
        ? { error: "Check MagicDNS and your Tailscale connection." }
        : {}),
    };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return empty;
    return { ...empty, available: true, error: "Open Tailscale and check that you’re signed in." };
  }
}

const configFile = (dir: string) => join(dir, "companion-tls.json");
function paths(dir: string, id: string) {
  return {
    certPath: join(dir, "companion-tls", id + ".crt"),
    keyPath: join(dir, "companion-tls", id + ".key"),
  };
}
export function loadSavedCompanionTls(dir: string): CompanionTlsConfig | undefined {
  try {
    const { hostname, bindAddress, id } = JSON.parse(readFileSync(configFile(dir), "utf8"));
    if (
      !validName(hostname) ||
      !validIp(bindAddress) ||
      typeof id !== "string" ||
      !/^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/.test(id)
    )
      throw new Error(noCert);
    return { managed: true, hostname, bindAddress, ...paths(dir, id) };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    return {
      managed: true,
      hostname: undefined,
      bindAddress: undefined,
      certPath: undefined,
      keyPath: undefined,
    };
  }
}
function removePair(config: CompanionTlsConfig | undefined) {
  if (!config?.managed) return;
  for (const path of [config.certPath, config.keyPath]) if (path) rmSync(path, { force: true });
}
export function disableTailscale(dir: string) {
  const previous = loadSavedCompanionTls(dir);
  rmSync(configFile(dir), { force: true });
  removePair(previous);
}

function renewalDue(path: string) {
  const expires = Date.parse(new X509Certificate(readFileSync(path)).validTo);
  return expires - Date.now() <= 14 * 86400000;
}

export async function provisionTailscaleCert(dir: string, expected?: CompanionTlsConfig) {
  const status = await detectTailscale();
  const { dnsName: hostname, tailscaleIp: bindAddress } = status;
  if (
    !status.loggedIn ||
    !hostname ||
    !bindAddress ||
    (expected && (expected.hostname !== hostname || expected.bindAddress !== bindAddress))
  )
    throw new Error(status.error ?? "Sign in to Tailscale on this computer first.");
  const previous = loadSavedCompanionTls(dir);
  const matching =
    previous?.hostname === hostname &&
    previous.bindAddress === bindAddress &&
    previous.certPath &&
    previous.keyPath
      ? {
          managed: true,
          hostname,
          bindAddress,
          certPath: previous.certPath,
          keyPath: previous.keyPath,
        }
      : undefined;
  if (matching) {
    try {
      loadCompanionTls(matching);
      if (!renewalDue(matching.certPath)) return matching;
    } catch {
      // A missing or invalid pair needs replacement even outside the renewal window.
    }
  }
  const id = randomUUID();
  const config = { managed: true, hostname, bindAddress, ...paths(dir, id) };
  const temp = configFile(dir) + "." + id + ".tmp";
  try {
    mkdirSync(join(dir, "companion-tls"), { recursive: true, mode: 0o700 });
    await run(
      ["cert", "--cert-file", config.certPath, "--key-file", config.keyPath, hostname],
      30000,
    );
    chmodSync(config.keyPath, 0o600);
    loadCompanionTls(config);
    writeFileSync(temp, JSON.stringify({ id, hostname, bindAddress }), { flag: "wx", mode: 0o600 });
    renameSync(temp, configFile(dir));
  } catch {
    removePair(config);
    rmSync(temp, { force: true });
    if (matching) {
      loadCompanionTls(matching);
      return matching;
    }
    throw new Error(noCert);
  }
  try {
    removePair(previous);
  } catch {
    /* The new pair is already active. */
  }
  return config;
}

export async function renewTailscaleCert(dir: string, config: CompanionTlsConfig) {
  if (!config.managed || !config.certPath) return config;
  try {
    if (renewalDue(config.certPath)) return await provisionTailscaleCert(dir, config);
  } catch {
    /* Validation at bind time decides whether the original pair is still usable. */
  }
  return config;
}
