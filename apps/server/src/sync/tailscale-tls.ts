import { execFile } from "node:child_process";
import { randomUUID, X509Certificate } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { isIPv4 } from "node:net";
import { join } from "node:path";
import { HayzenRpcError } from "@hayzen/contracts";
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
/** Where it's installed when that isn't on PATH: the Mac app, or Windows until Hayzen restarts. */
const INSTALLED: Partial<Record<NodeJS.Platform, readonly string[]>> = {
  darwin: [
    "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
    "/usr/local/bin/tailscale",
    "/opt/homebrew/bin/tailscale",
  ],
  win32: ["C:\\Program Files\\Tailscale\\tailscale.exe"],
};
export function tailscaleCommand(platform = process.platform, exists = existsSync): string {
  return INSTALLED[platform]?.find((path) => exists(path)) ?? "tailscale";
}
function run(args: string[], timeout: number) {
  return new Promise<string>((resolve, reject) => {
    execFile(
      tailscaleCommand(),
      args,
      {
        timeout,
        windowsHide: true,
        shell: false,
        maxBuffer: 4 * 1024 * 1024,
        encoding: "utf8",
        // The Mac app and its command are the same file. This asks for the command.
        env: { ...process.env, TAILSCALE_BE_CLI: "1" },
      },
      (err, stdout, stderr) => (err ? reject(Object.assign(err, { stderr })) : resolve(stdout)),
    );
  });
}
/** What the student still has to do. Fixed text only: the CLI's own output can include file paths. */
function setupHelp(certReady: boolean, stderr = ""): string {
  // The CLI suggests --operator only when this account isn't allowed to request certificates,
  // which is the default on Linux. It says so even while HTTPS certificates are still off.
  const denied = stderr.includes("--operator=");
  const allow =
    "run this in a terminal so Tailscale lets Hayzen get a certificate: `sudo tailscale set --operator=$USER`";
  if (!certReady)
    return (
      "Turn on HTTPS certificates in Tailscale’s DNS settings" +
      (denied ? ". Then " + allow : ", then retry.")
    );
  return denied
    ? "Before you retry, " + allow
    : "Could not set up HTTPS. Check your internet connection and retry in a minute.";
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
export async function detectTailscale(timeout = 3500): Promise<TailscaleStatus> {
  try {
    const status = JSON.parse(await run(["status", "--json"], timeout));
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
      throw new Error("Invalid saved HTTPS settings.");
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

export async function provisionTailscaleCert(dir: string, expected: string | CompanionTlsConfig) {
  const status = await detectTailscale(10000);
  const { dnsName: hostname, tailscaleIp: bindAddress } = status;
  const approvedName = typeof expected === "string" ? expected : expected.hostname;
  if (hostname && hostname !== approvedName)
    throw new HayzenRpcError(
      "Conflict",
      "Tailscale name changed. Check the new name and try again.",
    );
  if (
    !status.loggedIn ||
    !hostname ||
    !bindAddress ||
    (typeof expected !== "string" && expected.bindAddress !== bindAddress)
  )
    throw new HayzenRpcError(
      "Unavailable",
      status.error ?? "Sign in to Tailscale on this computer first.",
    );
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
  let usable: typeof matching;
  if (matching) {
    try {
      loadCompanionTls(matching);
      if (!renewalDue(matching.certPath)) return matching;
      usable = matching;
    } catch {
      // A missing or invalid pair needs replacement even outside the renewal window.
    }
  }
  const id = randomUUID();
  const config = { managed: true, hostname, bindAddress, ...paths(dir, id) };
  const temp = configFile(dir) + "." + id + ".tmp";
  try {
    mkdirSync(join(dir, "companion-tls"), { recursive: true, mode: 0o700 });
    // Read the pair from the command: the Mac app is sandboxed and can't write to this folder.
    const pem = await run(["cert", "--cert-file", "-", "--key-file", "-", hostname], 30000);
    const key = pem.search(/-----BEGIN [A-Z ]*PRIVATE KEY-----/);
    if (key < 0) throw new Error("Tailscale sent no private key.");
    writeFileSync(config.certPath, pem.slice(0, key), { flag: "wx", mode: 0o600 });
    writeFileSync(config.keyPath, pem.slice(key), { flag: "wx", mode: 0o600 });
    loadCompanionTls(config);
    writeFileSync(temp, JSON.stringify({ id, hostname, bindAddress }), { flag: "wx", mode: 0o600 });
    renameSync(temp, configFile(dir));
  } catch (err) {
    removePair(config);
    rmSync(temp, { force: true });
    if (usable) return usable;
    throw new HayzenRpcError(
      "Unavailable",
      setupHelp(status.certReady, (err as { stderr?: string }).stderr),
    );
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
