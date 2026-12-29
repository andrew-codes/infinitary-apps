import type { PushChannel } from "./ipc";

/**
 * The pushes a view shows, with what its Settings follow: a sign-in's steps, the sign-ins where
 * projects live, integrations, Diagnostics, the Private sites a card's links follow, and computers
 * and phones with their sign-ins (`DEVICES_FROM_A_VIEW`); the rest are the other Mac's own.
 */
export const VIEW_PUSHES: ReadonlySet<PushChannel> = new Set<PushChannel>([
  "inf:event",
  "inf:cards",
  "inf:cards:thread",
  "inf:quota",
  "inf:models:changed",
  "inf:tasks",
  "inf:tasks:delta",
  "inf:auth:prompt",
  "inf:auth:notice",
  "inf:forges",
  "inf:integrations",
  "inf:sharing",
  // Settings -> Sharing lists the first mate's card links.
  "inf:card-links",
  "inf:browser:private-sites",
  // A shared card's corner counts the votes and notes from its link.
  "inf:card-link-input",
  "inf:devices",
  // Settings -> Devices' paired browsers (docs/browser-door.md).
  "inf:browsers",
  "inf:devices:addresses",
  "inf:home-move:progress",
  "inf:standby:views",
  "inf:devices:tailscale",
  // The first mate's computer's administrator policy, for Settings' rows Set by your organization.
  "inf:policy",
  "inf:devices:tailscale:devices",
  "inf:devices:nearby",
  "inf:devices:sign-ins",
  "inf:devices:sign-in",
  "inf:computers:presence",
  "inf:computers:resources",
  // Settings -> Secrets follows the first mate's Secrets (`secrets-from-a-view`); the push carries no secret.
  "inf:secrets:changed",
  // Settings' rows of added panels and runbooks follow what the first mate's computer read of the public list.
  "inf:settings:added:changed",
  // The captain's panels, drawn here from the first mate's own files.
  "inf:plugins:personal",
  "inf:plugins:db",
  // A change a card's press started is made, but the first mate's disk did not confirm its save.
  "inf:save:unconfirmed",
]);
