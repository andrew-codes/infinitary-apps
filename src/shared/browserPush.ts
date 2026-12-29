import { z } from "zod";
import { browserIdSchema } from "./browsers";

/**
 * Card notifications to a paired browser (docs/browser-door.md,
 * "Notifications"): the shapes the home, the door, the page and its worker
 * all read, and the one rule on where a card may be posted.
 */

/** The page's worker, served at the door's root so its scope is the whole page. */
export const BROWSER_PUSH_WORKER_PATH = "/browser-notifications.js";
/** Where the worker, or the page after it, says a notification was shown, by POST. */
export const BROWSER_PUSH_SHOWN_PATH = "/browser/shown";
/** The query part naming the card a pressed notification opens in a new tab. */
export const BROWSER_PUSH_CARD_QUERY = "card";

/** The push services of Chrome and the browsers built on it, of Firefox and of Safari, by exact host. */
const PUSH_HOSTS: ReadonlySet<string> = new Set([
  "fcm.googleapis.com",
  "updates.push.services.mozilla.com",
]);
/** Edge's and Safari's, which name a server under one domain of theirs. */
const PUSH_DOMAINS = [".notify.windows.com", ".push.apple.com"] as const;

/**
 * The origin of the browser push service `endpoint` names, or null for any
 * other address. A browser hands its endpoint, so the computer would post
 * wherever a dishonest one said: only https, at the default port, with no
 * sign-in in the address, at a service named here. The address must be
 * written exactly as a URL parser writes it, so no two readers of it can
 * disagree on its host. A development run's `standIn` takes the place of them
 * all, so a run with one never posts to a real service.
 */
export function pushServiceOf(endpoint: string, standIn?: string): string | null {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return null;
  }
  if (url.href !== endpoint || url.username || url.password || url.hash) return null;
  if (standIn !== undefined) return url.origin === standIn ? url.origin : null;
  if (url.protocol !== "https:" || url.port) return null;
  const known =
    PUSH_HOSTS.has(url.hostname) ||
    PUSH_DOMAINS.some(
      (domain) => url.hostname.endsWith(domain) && url.hostname.length > domain.length,
    );
  return known ? url.origin : null;
}

/** What a browser's `PushSubscription` says: where to post, and the keys to seal for it (RFC 8291). */
export const browserPushSubscriptionSchema = z.strictObject({
  endpoint: z.string().url().max(2048),
  /** Its P-256 public key, 65 bytes, base64url. */
  p256dh: z.string().regex(/^[A-Za-z0-9_-]{87}$/),
  /** Its 16-byte authentication secret, base64url. */
  auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
});
export type BrowserPushSubscription = z.infer<typeof browserPushSubscriptionSchema>;

/** The computer's own public key, which a browser's subscription is bound to (RFC 8292). */
export const browserPushKeySchema = z.strictObject({
  key: z.string().regex(/^[A-Za-z0-9_-]{87}$/),
});

/**
 * Whether the computer keeps a subscription: `service` when it names no push
 * service the computer posts to, `gone` when that service already said the
 * subscription ended, so the page makes a new one.
 */
export const browserPushAnswerSchema = z.discriminatedUnion("kept", [
  z.strictObject({ kept: z.literal(true) }),
  z.strictObject({ kept: z.literal(false), why: z.enum(["off", "service", "gone"]) }),
]);
export type BrowserPushAnswer = z.infer<typeof browserPushAnswerSchema>;

const receiptSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/** One card as it is sealed for a browser; only that browser can read it. */
export const browserPushCardSchema = z.object({
  v: z.literal(1),
  kind: z.enum(["card", "reply"]),
  cardId: z.string().min(1),
  title: z.string(),
  body: z.string(),
  /** When the computer sent it, ms since the epoch. */
  sentAt: z.number().int().nonnegative(),
  /** What the browser hands back once it showed it, which only this push carried. */
  receipt: receiptSchema,
});
export type BrowserPushCard = z.infer<typeof browserPushCardSchema>;

/** What the browser posts to `BROWSER_PUSH_SHOWN_PATH`. */
export const browserPushShownSchema = z.strictObject({
  browserId: browserIdSchema,
  sentAt: z.number().int().nonnegative(),
  receipt: receiptSchema,
  shownAt: z.number().int().nonnegative(),
});
export type BrowserPushShown = z.infer<typeof browserPushShownSchema>;

/**
 * Where notifications stand in the browser a window runs in: `ask` before the
 * person chose, `blocked` once they refused it in the browser, `failed` when
 * the browser's push service gave no subscription, and `unsupported` where
 * the browser offers none, as on an iPhone outside the Home Screen.
 */
export const notificationsHereSchema = z.strictObject({
  state: z.enum(["on", "ask", "blocked", "failed", "unsupported"]),
});
export type NotificationsHere = z.infer<typeof notificationsHereSchema>;
