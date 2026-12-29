import { standInDnsSd } from "./dnsSdStandIn";

/**
 * What a phone test home's core reads from its process, set before the core starts: the connection's
 * loopback port and a dns-sd stand-in that finds no Mac nearby.
 */
export function setPhoneHomeEnv(port: number): void {
  process.env.INFINITARY_CONNECTION_LOOPBACK_PORT = String(port);
  process.env.INFINITARY_DNS_SD = standInDnsSd([]);
}
