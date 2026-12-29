import type { Socket } from "node:net";
import type { TailscaleStatus } from "@shared/tailscale";
import type { TailscaleListen, TailscaleService } from "../tailscale/tailscaleService";
import type { NameReading } from "./doorName";
import type { DoorCertificate } from "./tailscaleApp";

/**
 * This computer's built-in Tailscale device, as the browser door uses it
 * (docs/browser-door.md, "At the built-in Tailscale device"): its name and
 * whether its network gives that name a certificate, the certificate, and the
 * one port it passes to the door.
 */
export type BuiltInTailscale = Pick<
  TailscaleService,
  "status" | "subscribe" | "ensureStarted" | "getCertificate" | "listen"
>;

const plainName = (name: string) => name.replace(/\.$/, "").toLowerCase();

/** `none` while the device is off or not signed in yet, so the Tailscale app's name stands meanwhile. */
export function builtInReading(status: TailscaleStatus): NameReading {
  if (!status.enabled || status.state !== "running") return { state: "none" };
  const name = status.dnsName ? plainName(status.dnsName) : "";
  if (!name || !(status.certDomains ?? []).map(plainName).includes(name))
    return { state: "no-certificates" };
  return { state: "ready", name };
}

/** An attempt that ran this long ended at the helper's own 30-second limit, not at an answer. */
const RAN_OUT_MS = 25_000;
const ATTEMPTS = 4;

/**
 * Asks the device for the certificate of `name`. A first one can take Let's
 * Encrypt longer than the helper waits for one answer; the next ask carries
 * the same order on, so an attempt that ran out of time is made again, and
 * one Tailscale refused is not.
 */
export async function builtInCertificate(
  device: Pick<BuiltInTailscale, "getCertificate">,
  name: string,
  now: () => number = Date.now,
): Promise<{ cert: string; key: string }> {
  for (let attempt = 1; ; attempt += 1) {
    const began = now();
    try {
      const { certPem, keyPem } = await device.getCertificate(name);
      return { cert: certPem, key: keyPem };
    } catch (error) {
      if (attempt === ATTEMPTS || now() - began < RAN_OUT_MS) throw error;
    }
  }
}

/** What the browser door serves at the built-in device: its certificate, and the port the device passes it. */
export type TailnetDoor = {
  certificate: DoorCertificate;
  listen: (accept: (socket: Socket) => void) => Promise<Pick<TailscaleListen, "close" | "ended">>;
};
