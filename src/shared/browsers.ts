import { z } from "zod";
import type { NotificationsHere } from "./browserPush";

/**
 * A browser the captain pairs with the first mate's computer (docs/browser-door.md):
 * the shapes the browser door, the core, Settings -> Devices and the page in the
 * browser all read, so what one side writes is what the other parses.
 */

/**
 * The browser door's one port on every address it listens on, beside the device
 * door's `CONNECTION_PORT` (47623). Fixed, because a browser keeps its key per
 * origin, and an origin names its port: another port would be another origin
 * whose browsers must pair again.
 */
export const BROWSER_DOOR_PORT = 47_624;

/**
 * The browser door's port on this computer's built-in Tailscale device: https's
 * own, so the address names none. The device holds it on the Tailscale network
 * alone, never on this computer, so it needs no administrator there.
 */
export const TAILNET_DOOR_PORT = 443;

/** Where the page in the browser asks for a fresh challenge to sign, by POST. */
export const BROWSER_CHALLENGE_PATH = "/browser/challenge";
/** Where the page uses a link once, by POST, with its public key. */
export const BROWSER_PAIR_PATH = "/browser/pair";
/** The page a link opens: the link's code rides its fragment, which no request carries. */
export const BROWSER_LINK_PATH = "/pair";
/** The query parts an upgrade to `/connection` carries, since a browser's WebSocket sends no header of its own. */
export const BROWSER_UPGRADE_QUERY = {
  browser: "browser",
  nonce: "nonce",
  proof: "proof",
} as const;

/** A browser's id: `browser-` and a UUID, never the id of a device on pairing's list. */
export const browserIdSchema = z
  .string()
  .regex(/^browser-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
export type BrowserId = z.infer<typeof browserIdSchema>;

/** A challenge's random part: 32 bytes, base64url. */
export const challengeNonceSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/**
 * A P-256 public key as WebCrypto exports it in `spki` form, base64url: 91
 * bytes, so 122 characters. The door reads it with Node's own crypto.
 */
export const browserPublicKeySchema = z.string().regex(/^[A-Za-z0-9_-]{100,200}$/);

/** What the page sends to `BROWSER_PAIR_PATH`. */
export const browserPairRequestSchema = z.strictObject({
  code: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  publicKey: browserPublicKeySchema,
  /** The browser's own words for itself, such as "Chrome on a Mac", which Settings -> Devices shows. */
  name: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u),
});
export type BrowserPairRequest = z.infer<typeof browserPairRequestSchema>;

export const browserPairGrantSchema = z.strictObject({ browserId: browserIdSchema });

/** Why the door refused a pairing, as `{ refused }` in its answer. */
export const BROWSER_PAIR_REFUSALS = ["malformed", "unknown", "used", "expired", "paired"] as const;
export const browserPairRefusalSchema = z.strictObject({
  refused: z.enum(BROWSER_PAIR_REFUSALS),
});
export type BrowserPairRefusal = (typeof BROWSER_PAIR_REFUSALS)[number];

export const browserChallengeSchema = z.strictObject({ nonce: challengeNonceSchema });

/**
 * The words a browser signs to connect: what they are for, the origin the
 * page runs at and the door's fresh challenge, so a signature made for one
 * door or one origin opens no other, and a seen one opens nothing again.
 */
export function browserProofText(origin: string, nonce: string): string {
  return `infinitary-browser-door 1\n${origin}\n${nonce}`;
}

/** A paired browser as Settings -> Devices lists it. */
export const browserViewSchema = z.strictObject({
  id: browserIdSchema,
  name: z.string().min(1).max(64),
  /** When it paired, ms since the epoch. */
  pairedAt: z.number().int().nonnegative(),
  /** Whether a tab of it is connected now. */
  connected: z.boolean(),
  /**
   * The Tailscale device its newest tab is open from, as built-in Tailscale
   * names it: shown beside the browser, and never read to let one in.
   */
  tailscaleCaller: z.string().min(1).max(255).optional(),
  /**
   * Whether cards notify it, and when one last showed there, ms since the
   * epoch (docs/browser-door.md, "Notifications"); absent from a home before
   * contract change `browser-push`.
   */
  notifications: z
    .strictObject({ on: z.boolean(), shownAt: z.number().int().nonnegative().optional() })
    .optional(),
});
export type BrowserView = z.infer<typeof browserViewSchema>;

/**
 * Whether a browser on another device can reach this computer at its
 * Tailscale name (docs/browser-door.md, "At the computer's Tailscale name"),
 * as built-in Tailscale answers while it is on, and else the Tailscale app on
 * this computer:
 * - `none`: neither runs here;
 * - `no-certificates`: it runs, but its network has no HTTPS certificates
 *   (MagicDNS and HTTPS off in Tailscale's admin console);
 * - `ask`: it offers a certificate for `name`, and none was fetched yet, so
 *   the panel says the name will appear in public certificate logs first;
 * - `fetching`: the certificate is being fetched;
 * - `ready`: the door serves that certificate at `name`;
 * - `failed`: Tailscale did not give the certificate.
 */
export const browserTailscaleSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("none") }),
  z.strictObject({ state: z.literal("no-certificates") }),
  z.strictObject({ state: z.literal("ask"), name: z.string().min(1).max(253) }),
  z.strictObject({ state: z.literal("fetching"), name: z.string().min(1).max(253) }),
  z.strictObject({ state: z.literal("ready"), name: z.string().min(1).max(253) }),
  z.strictObject({ state: z.literal("failed"), name: z.string().min(1).max(253) }),
]);
export type BrowserTailscale = z.infer<typeof browserTailscaleSchema>;

/** Settings -> Devices' browsers: each paired one, and where a browser finds this computer. */
export const browsersViewSchema = z.strictObject({
  browsers: z.array(browserViewSchema).max(256),
  tailscale: browserTailscaleSchema,
  /** Whether the organization's policy allows a browser at all. */
  allowed: z.boolean(),
});
export type BrowsersView = z.infer<typeof browsersViewSchema>;

/** A browser's one-use link: one code, at each origin the door serves now. */
export const browserInviteSchema = z.strictObject({
  handle: z.string().uuid(),
  expiresAt: z.number().int().nonnegative(),
  /**
   * The link on the first mate's own computer, at `http://localhost:<port>`;
   * absent while another program holds that port on this computer.
   */
  here: z.string().url().optional(),
  /** The link at the computer's Tailscale name, while the door serves it. */
  tailscale: z.string().url().optional(),
});
export type BrowserInvite = z.infer<typeof browserInviteSchema>;

/** The origin the door answers on this computer itself: browsers treat `localhost` as secure over plain http. */
export function loopbackOrigin(port: number = BROWSER_DOOR_PORT): string {
  return `http://localhost:${port}`;
}

/** The origin the door answers at a Tailscale name, over https with the Tailscale app's certificate. */
export function tailscaleOrigin(name: string, port: number = BROWSER_DOOR_PORT): string {
  return `https://${name}:${port}`;
}

/** The origin the door answers at the built-in Tailscale device's name, whose port https leaves out. */
export function tailnetOrigin(name: string): string {
  return `https://${name}`;
}

/** A link to pair a browser at `origin`: the page opens at `BROWSER_LINK_PATH`, its code in the fragment. */
export function browserLink(origin: string, code: string): string {
  return `${origin}${BROWSER_LINK_PATH}#${code}`;
}

/**
 * What the door's page tells the bridge (docs/browser-door.md, "The page"):
 * the origin it runs at, the window's own built scripts and style sheets to
 * load once connected, and what this home's build says in a hello, since the
 * page in the browser is that very build.
 */
export const browserPageFactsSchema = z.strictObject({
  origin: z.string().url(),
  scripts: z
    .array(z.string().regex(/^\/[A-Za-z0-9_./-]+$/))
    .min(1)
    .max(16),
  styles: z.array(z.string().regex(/^\/[A-Za-z0-9_./-]+$/)).max(16),
  protocolVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  appVersion: z.string().min(1).max(64),
  /** The hello's two lists of change names, as `changeLists` splits them (docs/contract.md, "Two lists of names"). */
  changes: z.array(z.string().min(1).max(64)).max(256).optional(),
  laterChanges: z.array(z.string().min(1).max(64)).max(4096).optional(),
});
export type BrowserPageFacts = z.infer<typeof browserPageFactsSchema>;

/** The window's own calls for them, part of `window.infinitary.devices`. */
export interface PairedBrowsersApi {
  /** The browsers paired at this home's browser door (docs/browser-door.md). */
  browsers: {
    list: () => Promise<BrowsersView>;
    /** A browser's one-use link at each address the door serves. */
    invite: () => Promise<BrowserInvite>;
    stop: (handle: string) => Promise<{ ok: true }>;
    /** Removes a browser; its tabs are cut at once. */
    remove: (browserId: string) => Promise<{ ok: true }>;
    /** Get the certificate: asks the Tailscale app here for the computer's HTTPS certificate. */
    tailscaleCertificate: () => Promise<BrowsersView>;
    onBrowsers: (listener: (view: BrowsersView) => void) => () => void;
    /** Whether cards notify the browser this window runs in (docs/browser-door.md, "Notifications"). */
    notificationsHere: () => Promise<NotificationsHere>;
    /** Turn on notifications: the browser asks the person, then subscribes. */
    notifyHere: () => Promise<NotificationsHere>;
  };
}
