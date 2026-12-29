import { createDecipheriv, createECDH, hkdfSync, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  newVapidKeys,
  PUSH_PLAIN_LIMIT,
  pushTopic,
  sealsFor,
  sealWebPush,
  shownReceipt,
  vapidAuthorization,
} from "./webPush";

/**
 * Web Push as the approved plan for notifications in a paired browser asks:
 * sealed as RFC 8291 says, checked against that RFC's own example (section 5),
 * and signed as RFC 8292 says. The browser's side is opened here by the RFC's
 * steps, never with the sender's code.
 */

const bytes = (text: string) => Buffer.from(text, "base64url");

const EXAMPLE = {
  plain: "When I grow up, I want to be a watermelon",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  browserPrivate: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
  browserPublic:
    "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  senderPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  body: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

/** What a browser does with a push's body, by RFC 8291 section 3.4 and RFC 8188 section 2. */
function opened(body: Buffer, privateKey: Buffer, auth: Buffer): Buffer {
  const browser = createECDH("prime256v1");
  browser.setPrivateKey(privateKey);
  const salt = body.subarray(0, 16);
  const keyLength = body.readUInt8(20);
  const sender = body.subarray(21, 21 + keyLength);
  const info = Buffer.concat([Buffer.from("WebPush: info\0"), browser.getPublicKey(), sender]);
  const input = Buffer.from(hkdfSync("sha256", browser.computeSecret(sender), auth, info, 32));
  const part = (name: string, length: number) =>
    Buffer.from(hkdfSync("sha256", input, salt, `Content-Encoding: ${name}\0`, length));
  const sealed = body.subarray(21 + keyLength);
  const open = createDecipheriv("aes-128-gcm", part("aes128gcm", 16), part("nonce", 12));
  open.setAuthTag(sealed.subarray(-16));
  const plain = Buffer.concat([open.update(sealed.subarray(0, -16)), open.final()]);
  expect(plain.at(-1)).toBe(2);
  return plain.subarray(0, -1);
}

describe("sealing a push", () => {
  it("writes RFC 8291's own example byte for byte", () => {
    const sender = createECDH("prime256v1");
    sender.setPrivateKey(bytes(EXAMPLE.senderPrivate));
    const body = sealWebPush(
      Buffer.from(EXAMPLE.plain),
      { p256dh: EXAMPLE.browserPublic, auth: EXAMPLE.auth },
      { sender, salt: bytes(EXAMPLE.body).subarray(0, 16) },
    );
    expect(body.toString("base64url")).toBe(EXAMPLE.body);
  });

  // The rule: what a browser opens is exactly what was sealed, at every length one push carries.
  it("opens to the same bytes at every length up to the limit, and refuses one byte more", () => {
    const to = { p256dh: EXAMPLE.browserPublic, auth: EXAMPLE.auth };
    const [key, auth] = [bytes(EXAMPLE.browserPrivate), bytes(EXAMPLE.auth)];
    const plain = Buffer.from(Array.from({ length: PUSH_PLAIN_LIMIT + 1 }, (_, at) => at % 251));
    // Every length around the cipher's block, then every 61st, and the limit itself.
    const lengths = [...Array(50).keys()];
    for (let length = 50; length < PUSH_PLAIN_LIMIT; length += 61) lengths.push(length);
    for (const length of [...lengths, PUSH_PLAIN_LIMIT]) {
      const body = sealWebPush(plain.subarray(0, length), to);
      expect(opened(body, key, auth).equals(plain.subarray(0, length))).toBe(true);
    }
    // RFC 8030 section 7.2: a service takes a body of 4,096 bytes and may refuse a longer one.
    expect(sealWebPush(plain.subarray(0, PUSH_PLAIN_LIMIT), to)).toHaveLength(4096);
    expect(() => sealWebPush(plain, to)).toThrow();
  });

  it("takes no key that is not a point on the curve", () => {
    const off = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 7)]).toString("base64url");
    expect(sealsFor({ p256dh: EXAMPLE.browserPublic, auth: EXAMPLE.auth })).toBe(true);
    expect(sealsFor({ p256dh: off, auth: EXAMPLE.auth })).toBe(false);
  });
});

describe("who sends a push", () => {
  it("is signed with the computer's own key, for one service and a set time", () => {
    const keys = newVapidKeys();
    const header = vapidAuthorization(keys, {
      service: "https://fcm.googleapis.com",
      subject: "https://getinfinitary.com",
      expiresAt: 1_800_000_000_000,
    });
    const [, said = "", signature = "", key = ""] =
      /^vapid t=([\w-]+\.[\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(header) ?? [];
    const [head = "", claims = ""] = said.split(".");
    expect(JSON.parse(bytes(head).toString())).toEqual({ typ: "JWT", alg: "ES256" });
    expect(JSON.parse(bytes(claims).toString())).toEqual({
      aud: "https://fcm.googleapis.com",
      exp: 1_800_000_000,
      sub: "https://getinfinitary.com",
    });
    expect(key).toBe(keys.publicKey);
    const point = bytes(key);
    const jwk = {
      kty: "EC",
      crv: "P-256",
      x: point.subarray(1, 33).toString("base64url"),
      y: point.subarray(33).toString("base64url"),
    };
    const checks = (text: string) =>
      verify(
        "sha256",
        Buffer.from(text),
        { key: jwk, format: "jwk", dsaEncoding: "ieee-p1363" },
        bytes(signature),
      );
    expect(checks(said)).toBe(true);
    expect(checks(`${said}x`)).toBe(false);
  });

  // RFC 8030 section 5.4: a topic is at most 32 characters of the URL-safe base64 alphabet.
  it("names a card by a topic that says nothing of it, the same each time for one browser", () => {
    const topic = pushTopic(EXAMPLE.auth, "harbour-choice");
    expect(topic).toMatch(/^[A-Za-z0-9_-]{1,32}$/);
    expect(pushTopic(EXAMPLE.auth, "harbour-choice")).toBe(topic);
    expect(pushTopic(EXAMPLE.auth, "tide-table")).not.toBe(topic);
    expect(shownReceipt(EXAMPLE.auth, 1)).not.toBe(shownReceipt(EXAMPLE.auth, 2));
  });
});
