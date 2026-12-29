import { execFile } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { constants } from "node:fs";
import { access, mkdir, readFile } from "node:fs/promises";
import { isIP } from "node:net";
import { join, resolve } from "node:path";
import { settingFrom } from "@shared/envSettings";
import { z } from "zod";
import { hostEnv } from "../hostEnv";
import { hostPlatform } from "../platform";
import { writePrivateFile } from "../secrets/custody";

/**
 * The Tailscale app on this computer, as the browser door reads it
 * (docs/browser-door.md, "At the computer's Tailscale name"): its own name on
 * the network and the names it gets an HTTPS certificate for, from
 * `tailscale status --json` (`Self.DNSName`, `Self.TailscaleIPs` and
 * `CertDomains`), and that certificate, from `tailscale cert`.
 * It needs no sign-in of the app's: the Tailscale app answers its own
 * computer's user. Nothing it answers leaves this computer.
 */

/** Where the Tailscale app's command line is on each system, first found first. */
const COMMAND_PLACES: Record<string, readonly string[]> = {
  darwin: [
    // The Mac app, from the App Store or Tailscale's own download.
    "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
    "/usr/local/bin/tailscale",
    "/opt/homebrew/bin/tailscale",
  ],
  linux: ["/usr/bin/tailscale", "/usr/sbin/tailscale", "/usr/local/bin/tailscale"],
  // i18n-exempt: the Tailscale program's install path on Windows
  win32: ["C:\\Program Files\\Tailscale\\tailscale.exe"],
};

/**
 * The Tailscale app's command line, or null where none is installed. An
 * unpackaged run reads `INFINITARY_TAILSCALE_APP_BIN` instead (`none` for no
 * app), so no test reads the Tailscale app of the computer it runs on.
 */
export async function tailscaleAppCommand(
  packaged: boolean,
  env: NodeJS.ProcessEnv = process.env,
  platform: string = hostPlatform(),
): Promise<string | null> {
  const standIn = packaged ? undefined : settingFrom(env, "TAILSCALE_APP_BIN")?.trim();
  if (standIn !== undefined && standIn !== "") return standIn === "none" ? null : resolve(standIn);
  for (const place of COMMAND_PLACES[platform] ?? []) {
    try {
      await access(place, platform === "win32" ? constants.F_OK : constants.X_OK);
      return place;
    } catch {
      // Not here; the next place.
    }
  }
  return null;
}

const statusSchema = z.object({
  BackendState: z.string().optional(),
  Self: z
    .object({
      DNSName: z.string().optional(),
      TailscaleIPs: z.array(z.string()).nullish(),
    })
    .nullish(),
  CertDomains: z.array(z.string()).nullish(),
});

/** What the door reads of the Tailscale app: its name, the one it may get a certificate for, and its addresses. */
export type TailscaleAppReading =
  | { state: "none" }
  | { state: "no-certificates" }
  | { state: "ready"; name: string; addresses: string[] };

const STATUS_TIMEOUT_MS = 5_000;
/** `tailscale cert` asks Let's Encrypt through Tailscale's servers, which can take a while. */
const CERT_TIMEOUT_MS = 120_000;

function run(command: string, args: string[], timeout: number): Promise<string> {
  return new Promise((done, fail) => {
    execFile(
      command,
      args,
      { env: hostEnv(), timeout, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        if (error) fail(new Error(String(stderr).trim() || error.message));
        else done(String(stdout));
      },
    );
  });
}

/**
 * Reads the Tailscale app's status: `none` when no app answers or it is not
 * running, `no-certificates` when its network gets no certificate for this
 * computer's own name, and otherwise that name with its addresses.
 */
export async function readTailscaleApp(command: string | null): Promise<TailscaleAppReading> {
  if (!command) return { state: "none" };
  let parsed: z.infer<typeof statusSchema>;
  try {
    parsed = statusSchema.parse(
      JSON.parse(await run(command, ["status", "--json"], STATUS_TIMEOUT_MS)),
    );
  } catch {
    return { state: "none" };
  }
  if (parsed.BackendState !== undefined && parsed.BackendState !== "Running")
    return { state: "none" };
  const name = parsed.Self?.DNSName?.replace(/\.$/, "").toLowerCase();
  const certNames = (parsed.CertDomains ?? []).map((each) => each.replace(/\.$/, "").toLowerCase());
  // The door serves only the computer's own name, and only one Tailscale
  // gets a certificate for, so a browser opens it with no warning.
  if (!name || !certNames.includes(name)) return { state: "no-certificates" };
  const addresses = (parsed.Self?.TailscaleIPs ?? []).filter((address) => isIP(address) !== 0);
  if (addresses.length === 0) return { state: "no-certificates" };
  return { state: "ready", name, addresses };
}

const prefsSchema = z.object({ NetfilterMode: z.number() });

/**
 * Whether this Linux computer's person turned the Tailscale app's own packet
 * rules off (`tailscale set --netfilter-mode=off`), which decides whether ufw
 * is asked about Tailscale's traffic (docs/devices.md, "A home's firewall").
 * `tailscale debug prefs` answers any user, with the mode by the number
 * Tailscale saves it under, which it never renumbers: 0 is off. A setting that
 * cannot be read is not known to be off.
 */
export async function tailscaleRulesOff(command: string | null): Promise<boolean> {
  if (!command) return false;
  try {
    const prefs = await run(command, ["debug", "prefs"], STATUS_TIMEOUT_MS);
    return prefsSchema.parse(JSON.parse(prefs)).NetfilterMode === 0;
  } catch {
    return false;
  }
}

/** A certificate is fetched again once fewer than this many days are left: Let's Encrypt's last 30 of 90. */
const RENEW_BEFORE_MS = 30 * 24 * 60 * 60_000;

export type DoorCertificate = { name: string; key: string; cert: string; validTo: number };

/** Where a certificate and its key are kept in `userData/browsers`. */
export type CertificateFiles = { cert: string; key: string };
/** The Tailscale app's certificate. */
export const APP_CERTIFICATE: CertificateFiles = {
  cert: "tailscale-cert.pem",
  key: "tailscale-key.pem",
};
/** Built-in Tailscale's, for its own name: apart, so turning it on never loses the app's. */
export const BUILT_IN_CERTIFICATE: CertificateFiles = {
  cert: "built-in-cert.pem",
  key: "built-in-key.pem",
};

/** The certificate kept in `dir` for `name`, or null when there is none for it or it has run out. */
export async function keptCertificate(
  dir: string,
  name: string,
  now = Date.now(),
  files = APP_CERTIFICATE,
): Promise<DoorCertificate | null> {
  try {
    const cert = await readFile(join(dir, files.cert), "utf8");
    const key = await readFile(join(dir, files.key), "utf8");
    const read = new X509Certificate(cert);
    const validTo = Date.parse(read.validTo);
    if (!read.checkHost(name) || !(validTo > now)) return null;
    return { name, key, cert, validTo };
  } catch {
    return null;
  }
}

/** Whether a kept certificate is due to be fetched again. */
export function certificateDue(certificate: DoorCertificate, now = Date.now()): boolean {
  return certificate.validTo - now < RENEW_BEFORE_MS;
}

/**
 * Asks the Tailscale app for the certificate of `name`, kept in `dir` only its
 * owner may read. Tailscale gets it from Let's Encrypt, so the name appears in
 * public certificate logs: the door asks only after the captain's press in +
 * A browser, which says so first, and afterwards to renew the one kept.
 */
export async function fetchCertificate(
  command: string,
  name: string,
  dir: string,
): Promise<DoorCertificate> {
  // Both to standard output: the Mac App Store's Tailscale may write no file
  // outside its own folder, and a key never sits in a file others could read.
  const out = await run(
    command,
    ["cert", "--cert-file", "-", "--key-file", "-", name],
    CERT_TIMEOUT_MS,
  );
  const blocks = out.match(/-----BEGIN ([A-Z ]+)-----[\s\S]+?-----END \1-----\n?/g) ?? [];
  const key = blocks.filter((block) => /PRIVATE KEY-----/.test(block)).join("");
  const cert = blocks.filter((block) => block.startsWith("-----BEGIN CERTIFICATE-----")).join("");
  if (!key || !cert) throw new Error("Tailscale answered no certificate.");
  return keepCertificate(dir, name, { cert, key }, APP_CERTIFICATE);
}

/** Keeps a certificate Tailscale gave for `name` in `dir`, only its owner may read, and answers it as kept. */
export async function keepCertificate(
  dir: string,
  name: string,
  given: { cert: string; key: string },
  files: CertificateFiles,
  now = Date.now(),
): Promise<DoorCertificate> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await writePrivateFile(join(dir, files.cert), given.cert);
  // The key lands last, as the device door's own does: a key always has its certificate.
  await writePrivateFile(join(dir, files.key), given.key);
  const kept = await keptCertificate(dir, name, now, files);
  if (!kept) throw new Error(`Tailscale's certificate does not name ${name}.`);
  return kept;
}
