import type { Socket } from "node:net";
import type { HomeLinkOptions } from "@core/devices/homeLink";
import type { ReachDial } from "@core/homeMove/reach";
import type { Repeat } from "@core/restClock";
import type { ClientTailscaleDialer } from "@core/tailscale/clientDialer";

export type ViewNetworkOptions = {
  /** A work computer can supply its SSH route instead of trying the grant's addresses, then `find`. */
  dial?: HomeLinkOptions["dial"];
  remoteAccessSignal?: AbortSignal;
  /** Local discovery stops when the dial's signal ends (docs/devices.md, "Finding the home again"). */
  find?: (signal?: AbortSignal) => Promise<readonly string[]>;
  /** Dials a Tailscale target through this computer's built-in Tailscale device when saved addresses fail. */
  dialTailscale?: (target: string, timeoutMs: number, signal?: AbortSignal) => Promise<Socket>;
  /** The pre-move reach check uses `pinnedReach` unless a test supplies its own network. */
  reachDial?: ReachDial;
  /** Even a remote toggle must operate this computer's own Tailscale controller. */
  localTailscale?: Pick<ClientTailscaleDialer, "status" | "setEnabled" | "logout" | "subscribe">;
  /** The Tailscale app adds a local address; the built-in helper does not. */
  privateNetwork?: () => boolean;
  /** A local core supplies its rest clock; without one the window uses its own interval. */
  privateNetworkLook?: Repeat;
};
