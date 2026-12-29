import { execFileSync } from "node:child_process";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hostEnv } from "../../src/core/hostEnv";
import { scratchDir } from "./scratchDirs";

/**
 * The Tailscale app the browser door reads (`src/core/browsers/tailscaleApp.ts`),
 * stood in for by a shell script an unpackaged run is pointed at with
 * `INFINITARY_TAILSCALE_APP_BIN`. Its status is the real app's; its
 * certificate is a real one for the name, made here. `tailscaleStandIn.ts`
 * is the app's own Tailscale helper instead.
 */

/** The computer's own name on its Tailscale network. */
export const TAILSCALE_NAME = "studio-mac.tail4f2a9c.ts.net";

/** `tailscale status --json` as the Tailscale app 1.98 writes it, cut to the fields the door reads and a few beside them. */
export function tailscaleStatus(
  overrides: { backend?: string; certDomains?: string[] | null; addresses?: string[] } = {},
): string {
  const addresses = overrides.addresses ?? ["100.101.102.103", "fd7a:115c:a1e0::1"];
  return JSON.stringify({
    Version: "1.98.10-t1a2b3c4d",
    BackendState: overrides.backend ?? "Running",
    TailscaleIPs: addresses,
    Self: {
      ID: "nAbCdEf1CNTRL",
      HostName: "studio-mac",
      DNSName: `${TAILSCALE_NAME}.`,
      OS: "macOS",
      TailscaleIPs: addresses,
      Online: true,
    },
    MagicDNSSuffix: "tail4f2a9c.ts.net",
    CertDomains: overrides.certDomains === undefined ? [TAILSCALE_NAME] : overrides.certDomains,
  });
}

/** `tailscale debug prefs` as the Tailscale app 1.106 writes it on Linux, cut to the setting the door reads and a few beside it. */
export function tailscalePrefs(setting: { NetfilterMode?: number }): string {
  return JSON.stringify({
    ControlURL: "https://controlplane.tailscale.com",
    RouteAll: false,
    WantRunning: true,
    LoggedOut: false,
    ShieldsUp: false,
    NoSNAT: false,
    ...setting,
  });
}

/** An executable shell script of that name in a folder of its own, by its path. */
export function shellStandIn(name: string, script: string): string {
  const path = join(scratchDir("shell-stand-in-"), name);
  writeFileSync(path, `#!/bin/sh\n${script}\n`);
  chmodSync(path, 0o755);
  return path;
}

/** A folder with a real certificate and key for `TAILSCALE_NAME`, as Let's Encrypt issues one through Tailscale: P-256, 90 days. */
export function disposableCertificate(): string {
  const made = scratchDir("tailscale-cert-");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:prime256v1",
      "-nodes",
      "-keyout",
      "key.pem",
      "-out",
      "cert.pem",
      "-days",
      "90",
      "-subj",
      `/CN=${TAILSCALE_NAME}`,
      "-addext",
      `subjectAltName=DNS:${TAILSCALE_NAME}`,
    ],
    { cwd: made, env: { ...hostEnv(), HOME: made }, stdio: "pipe" },
  );
  return made;
}
