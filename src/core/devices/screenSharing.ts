import { isIP } from "node:net";
import type { DeviceView } from "@shared/devices";
import { addressParts } from "@shared/remoteLogin";
import { isLoopback } from "../connection/addresses";

/**
 * The `vnc://` address of a Mac, or null for a host Screen Sharing cannot be
 * sent to from another computer: a name with no domain, such as an SSH
 * alias, an address that means something only on one network interface, or a
 * loopback address, which a Mac reached through a tunnel is kept at and which
 * would open the screen of the Mac that asks.
 */
export function screenSharingUrl(host: string): string | null {
  if (isLoopback(host) || /(?:^|\.)localhost\.?$/i.test(host)) return null;
  const ip = isIP(host);
  if (ip === 6) return /%|^fe80:/i.test(host) ? null : `vnc://[${host}]`;
  if (ip === 4 || /^[a-z0-9-]+(?:\.[a-z0-9-]+)+\.?$/i.test(host)) return `vnc://${host}`;
  return null;
}

/**
 * Where this home reaches a Mac that runs work, from what it holds itself:
 * the address its person added it at over Remote Login, else where its live
 * connection comes from. A window never names one.
 */
export function screenSharingAddressOf(
  device: Pick<DeviceView, "remoteLogin" | "onThisMac">,
  livePeer: string | undefined,
): string | null {
  // Another user on the home's own Mac shares its screen.
  if (device.onThisMac) return null;
  const addedAt =
    device.remoteLogin &&
    addressParts(device.remoteLogin)
      .address.replace(/^.*@/, "")
      .replace(/^\[(.*)\]$/, "$1");
  return [addedAt, livePeer].find((host) => host && screenSharingUrl(host)) ?? null;
}
