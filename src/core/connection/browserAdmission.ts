import { createPublicKey, randomBytes, verify } from "node:crypto";
import {
  BROWSER_UPGRADE_QUERY,
  type BrowserId,
  browserIdSchema,
  browserProofText,
  challengeNonceSchema,
} from "@shared/browsers";
import { CONNECTION_PATH } from "@shared/connection";

/**
 * Who the browser door lets in (docs/browser-door.md, "Who gets in"): the one
 * rule every upgrade to `/connection` passes before any frame, kept apart from
 * the listener so a check can run it over every case.
 *
 * A browser gets in exactly when its request names this door's own Host, its
 * Origin is the origin of that Host, it signs a challenge this door gave that
 * origin and has not spent, and it signs with the key of a browser paired now.
 */

/** One origin the door serves, with the Host header a request to it carries. */
export type DoorOrigin = { origin: string; host: string };

/** How long a challenge stays good: the page signs and dials at once. */
export const CHALLENGE_MS = 30_000;
/** The most challenges open at once; the oldest goes when a new one would pass it. */
export const CHALLENGES_MAX = 64;

/**
 * The door's open challenges, each for the origin that asked it. A challenge
 * is spent by the first upgrade that names it, whatever its signature, so a
 * signature seen once opens nothing again.
 */
export class Challenges {
  private readonly open = new Map<string, { origin: string; until: number }>();
  constructor(private readonly now: () => number = Date.now) {}

  give(origin: string): string {
    const nonce = randomBytes(32).toString("base64url");
    for (const [kept, { until }] of this.open) if (until <= this.now()) this.open.delete(kept);
    while (this.open.size >= CHALLENGES_MAX) {
      const oldest = this.open.keys().next().value;
      if (oldest === undefined) break;
      this.open.delete(oldest);
    }
    this.open.set(nonce, { origin, until: this.now() + CHALLENGE_MS });
    return nonce;
  }

  /** Spends `nonce`: whether it was open, given to `origin` and still good. */
  spend(nonce: string, origin: string): boolean {
    const kept = this.open.get(nonce);
    if (!kept) return false;
    this.open.delete(nonce);
    return kept.origin === origin && kept.until > this.now();
  }
}

/** Why the door refused, as the status it answers before any frame. */
export type BrowserRefusal = 403 | 404 | 401;

export type BrowserAsked = {
  url: string | undefined;
  host: string | string[] | undefined;
  origin: string | string[] | undefined;
};

/** The door's origin for a request, or null: its Host must be one of the door's own, with nothing added. */
export function ownOriginOf(
  asked: Pick<BrowserAsked, "host">,
  origins: readonly DoorOrigin[],
): DoorOrigin | null {
  const host = typeof asked.host === "string" ? asked.host.toLowerCase() : undefined;
  return origins.find((each) => each.host === host) ?? null;
}

/**
 * Whether a request that carries an Origin carries this door's own for its
 * Host. A request with none is a page loading its own files, never one of the
 * door's changes, which each require it.
 */
export function originIsOwn(asked: BrowserAsked, own: DoorOrigin): boolean {
  return typeof asked.origin === "string" && asked.origin === own.origin;
}

/** Whether `signature` (WebCrypto's ECDSA P-256 SHA-256, r and s as 64 bytes) signs `text` with the SPKI key `publicKey`. */
export function signs(publicKey: string, text: string, signature: string): boolean {
  try {
    const key = createPublicKey({
      key: Buffer.from(publicKey, "base64url"),
      format: "der",
      type: "spki",
    });
    const bytes = Buffer.from(signature, "base64url");
    if (bytes.length !== 64) return false;
    return verify("sha256", Buffer.from(text, "utf8"), { key, dsaEncoding: "ieee-p1363" }, bytes);
  } catch {
    return false;
  }
}

/**
 * The browser an upgrade proves to be, or why it is refused: 403 for a Host
 * or Origin not the door's own, 404 for another path, and 401 for a challenge
 * not open for that origin, a browser not paired now or a signature its key
 * did not make.
 */
export function admitBrowser(
  asked: BrowserAsked,
  door: {
    origins: readonly DoorOrigin[];
    challenges: Pick<Challenges, "spend">;
    keyOf: (id: BrowserId) => string | undefined;
  },
): { ok: true; browserId: BrowserId; origin: string } | { ok: false; status: BrowserRefusal } {
  const own = ownOriginOf(asked, door.origins);
  if (!own || !originIsOwn(asked, own)) return { ok: false, status: 403 };
  let url: URL;
  try {
    url = new URL(asked.url ?? "/", own.origin);
  } catch {
    return { ok: false, status: 404 };
  }
  if (url.pathname !== CONNECTION_PATH) return { ok: false, status: 404 };
  const id = browserIdSchema.safeParse(url.searchParams.get(BROWSER_UPGRADE_QUERY.browser));
  const nonce = challengeNonceSchema.safeParse(url.searchParams.get(BROWSER_UPGRADE_QUERY.nonce));
  const proof = url.searchParams.get(BROWSER_UPGRADE_QUERY.proof) ?? "";
  if (!nonce.success || !door.challenges.spend(nonce.data, own.origin))
    return { ok: false, status: 401 };
  if (!id.success) return { ok: false, status: 401 };
  const key = door.keyOf(id.data);
  if (!key || !signs(key, browserProofText(own.origin, nonce.data), proof))
    return { ok: false, status: 401 };
  return { ok: true, browserId: id.data, origin: own.origin };
}
