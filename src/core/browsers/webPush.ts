import {
  createCipheriv,
  createECDH,
  createHmac,
  createPrivateKey,
  type ECDH,
  hkdfSync,
  randomBytes,
  sign,
} from "node:crypto";
import type { BrowserPushSubscription } from "@shared/browserPush";

/**
 * Web Push as the browsers' push services take it (docs/browser-door.md,
 * "Notifications"): a message sealed to one browser (RFC 8291 over RFC 8188's
 * `aes128gcm`), and the signed statement of who sends it (VAPID, RFC 8292).
 */

const CURVE = "prime256v1";
const SALT_BYTES = 16;
const TAG_BYTES = 16;
/** The one record's size: every push service takes a body this long (RFC 8030, section 7.2). */
const RECORD_BYTES = 4096;
const HEADER_BYTES = SALT_BYTES + 4 + 1 + 65;

/** The most plain bytes one push carries: the body less its header, its tag and the last record's mark. */
export const PUSH_PLAIN_LIMIT = RECORD_BYTES - HEADER_BYTES - TAG_BYTES - 1;

export type VapidKeys = {
  /** The public key, 65 bytes, base64url, as a browser takes it for `applicationServerKey`. */
  publicKey: string;
  /** The private scalar, 32 bytes, base64url. */
  privateKey: string;
};

export function newVapidKeys(): VapidKeys {
  const pair = createECDH(CURVE);
  pair.generateKeys();
  // The scalar comes without its leading zeros, which a JWK must keep.
  const scalar = Buffer.concat([Buffer.alloc(32), pair.getPrivateKey()]).subarray(-32);
  return {
    publicKey: pair.getPublicKey().toString("base64url"),
    privateKey: scalar.toString("base64url"),
  };
}

const expand = (key: Buffer, salt: Buffer, info: Buffer, length: number): Buffer =>
  Buffer.from(hkdfSync("sha256", key, salt, info, length));

/**
 * Seals `plain` for the browser that holds the subscription's private key.
 * Throws when its public key is no point on the curve. `fixed` gives the
 * sender's one-use key and salt, which only RFC 8291's own example names.
 */
export function sealWebPush(
  plain: Buffer,
  to: Pick<BrowserPushSubscription, "p256dh" | "auth">,
  fixed?: { sender: ECDH; salt: Buffer },
): Buffer {
  if (plain.length > PUSH_PLAIN_LIMIT) throw new Error("the message is too long for one push");
  const browserKey = Buffer.from(to.p256dh, "base64url");
  const sender = fixed?.sender ?? createECDH(CURVE);
  if (!fixed) sender.generateKeys();
  const senderKey = sender.getPublicKey();
  const salt = fixed?.salt ?? randomBytes(SALT_BYTES);
  const input = expand(
    sender.computeSecret(browserKey),
    Buffer.from(to.auth, "base64url"),
    // i18n-exempt: RFC 8291's own label
    Buffer.concat([Buffer.from("WebPush: info\0"), browserKey, senderKey]),
    32,
  );
  // i18n-exempt: RFC 8188's own label
  const key = expand(input, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  // i18n-exempt: RFC 8188's own label
  const nonce = expand(input, salt, Buffer.from("Content-Encoding: nonce\0"), 12);
  const cipher = createCipheriv("aes-128-gcm", key, nonce);
  // 2 marks the last record, and with it the whole message.
  const sealed = Buffer.concat([
    cipher.update(plain),
    cipher.update(Buffer.from([2])),
    cipher.final(),
  ]);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(RECORD_BYTES);
  return Buffer.concat([
    salt,
    size,
    Buffer.from([senderKey.length]),
    senderKey,
    sealed,
    cipher.getAuthTag(),
  ]);
}

/** Whether a message can be sealed for these keys: the public one is a point on the curve. */
export function sealsFor(to: Pick<BrowserPushSubscription, "p256dh" | "auth">): boolean {
  try {
    sealWebPush(Buffer.alloc(0), to);
    return true;
  } catch {
    return false;
  }
}

/**
 * The `Authorization` a push service checks: a statement signed with the
 * computer's own key, for that service's origin alone, until `expiresAt`.
 * `subject` is who a service may contact about it: the product's site, never
 * the person.
 */
export function vapidAuthorization(
  keys: VapidKeys,
  about: { service: string; subject: string; expiresAt: number },
): string {
  const point = Buffer.from(keys.publicKey, "base64url");
  const key = createPrivateKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      x: point.subarray(1, 33).toString("base64url"),
      y: point.subarray(33).toString("base64url"),
      d: keys.privateKey,
    },
  });
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const claims = {
    aud: about.service,
    exp: Math.floor(about.expiresAt / 1000),
    sub: about.subject,
  };
  const said = `${part({ typ: "JWT", alg: "ES256" })}.${part(claims)}`;
  const signature = sign("sha256", Buffer.from(said), { key, dsaEncoding: "ieee-p1363" });
  // i18n-exempt: RFC 8292's own header
  return `vapid t=${said}.${signature.toString("base64url")}, k=${keys.publicKey}`;
}

const authMac = (auth: string, text: string): Buffer =>
  createHmac("sha256", Buffer.from(auth, "base64url")).update(text).digest();

/**
 * What a browser hands back to say it showed the push of `sentAt`: a keyed
 * digest, so the computer keeps nothing per push, and a program that knows
 * only the browser's id cannot say one was shown.
 */
export function shownReceipt(auth: string, sentAt: number): string {
  return authMac(auth, `infinitary-push-receipt 1\n${sentAt}`).toString("base64url");
}

/**
 * A card's `Topic`: a service holding an undelivered push of the card
 * replaces it with the newer one. A keyed digest, so the service never reads
 * which card it is, at most the 32 characters RFC 8030 allows.
 */
export function pushTopic(auth: string, cardId: string): string {
  return authMac(auth, `infinitary-push-topic 1\n${cardId}`).subarray(0, 24).toString("base64url");
}
