import {
  createDecipheriv,
  createECDH,
  hkdfSync,
  randomBytes,
  randomUUID,
  verify,
} from "node:crypto";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import type { BrowserPushSubscription } from "@shared/browserPush";

/**
 * A stand-in for a browser's push service (docs/browser-door.md,
 * "Notifications"): it takes a push as Chrome's, Firefox's and Safari's do,
 * refusing one that is not signed for it (RFC 8292) or not of the one coding
 * browsers read (RFC 8291), and keeps what it was posted. The keys of the
 * browsers it stands for live here, so a test opens a push by the RFCs' own
 * steps, never with the sender's code. A run names its address in
 * `INFINITARY_BROWSER_PUSH_SERVICE`.
 */
export type PushPost = {
  path: string;
  headers: IncomingHttpHeaders;
  body: Buffer;
  /** The public key the push was signed with, checked against its signature. */
  signedBy: string;
};

/** The longest a signed statement may last (RFC 8292, section 2). */
const STATEMENT_MAX_SECONDS = 24 * 3600;

function signer(authorization: string, origin: string, now: number): string {
  const [, said = "", signature = "", key = ""] =
    /^vapid t=([\w-]+\.[\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(authorization) ?? [];
  const claims = JSON.parse(
    Buffer.from(said.split(".")[1] ?? "", "base64url").toString() || "{}",
  ) as { aud?: string; exp?: number; sub?: string };
  if (claims.aud !== origin) throw new Error("the statement is for another service");
  if (!claims.sub) throw new Error("the statement names nobody to contact");
  const left = (claims.exp ?? 0) - now / 1000;
  if (left <= 0 || left > STATEMENT_MAX_SECONDS) throw new Error("the statement's time is wrong");
  const point = Buffer.from(key, "base64url");
  const jwk = {
    kty: "EC",
    crv: "P-256",
    x: point.subarray(1, 33).toString("base64url"),
    y: point.subarray(33).toString("base64url"),
  };
  const holds = verify(
    "sha256",
    Buffer.from(said),
    { key: jwk, format: "jwk", dsaEncoding: "ieee-p1363" },
    Buffer.from(signature, "base64url"),
  );
  if (!holds) throw new Error("the statement's signature does not hold");
  return key;
}

function open(body: Buffer, keys: ReturnType<typeof createECDH>, auth: Buffer): string {
  const salt = body.subarray(0, 16);
  const sender = body.subarray(21, 21 + body.readUInt8(20));
  const info = Buffer.concat([Buffer.from("WebPush: info\0"), keys.getPublicKey(), sender]);
  const input = Buffer.from(hkdfSync("sha256", keys.computeSecret(sender), auth, info, 32));
  const part = (name: string, length: number) =>
    Buffer.from(hkdfSync("sha256", input, salt, `Content-Encoding: ${name}\0`, length));
  const sealed = body.subarray(21 + sender.length);
  const cipher = createDecipheriv("aes-128-gcm", part("aes128gcm", 16), part("nonce", 12));
  cipher.setAuthTag(sealed.subarray(-16));
  const plain = Buffer.concat([cipher.update(sealed.subarray(0, -16)), cipher.final()]);
  return plain.subarray(0, plain.lastIndexOf(2)).toString();
}

/** `now` is the service's clock, for a sender on a clock the test moves. */
export async function startedPushService(now: () => number = Date.now) {
  const posts: PushPost[] = [];
  const refusals: string[] = [];
  let next: { status: number; headers: Record<string, string> } = { status: 201, headers: {} };
  const server = createServer(async (request, response) => {
    try {
      const parts: Buffer[] = [];
      for await (const part of request) parts.push(part as Buffer);
      const body = Buffer.concat(parts);
      if (request.method !== "POST" || request.headers["content-encoding"] !== "aes128gcm")
        throw new Error("not a push");
      if (body.length > 4096) throw new Error("a push is at most 4,096 bytes");
      if (!/^\d+$/.test(String(request.headers.ttl ?? ""))) throw new Error("a push names its TTL");
      const signedBy = signer(request.headers.authorization ?? "", origin, now());
      posts.push({ path: request.url ?? "", headers: request.headers, body, signedBy });
      response.writeHead(next.status, next.headers).end();
    } catch (error) {
      refusals.push((error as Error).message);
      response.writeHead(400).end();
    }
  });
  await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    posts,
    /** Each push it would not take, by why. */
    refusals,
    /** What it answers from now on. */
    answer(status: number, headers: Record<string, string> = {}) {
      next = { status, headers };
    },
    /** One more browser's subscription here, and the browser's own reading of a push. */
    browser() {
      const keys = createECDH("prime256v1");
      const auth = randomBytes(16);
      const subscription: BrowserPushSubscription = {
        endpoint: `${origin}/push/${randomUUID()}`,
        p256dh: keys.generateKeys().toString("base64url"),
        auth: auth.toString("base64url"),
      };
      return {
        subscription,
        opened: (body: Buffer) => JSON.parse(open(body, keys, auth)) as Record<string, unknown>,
      };
    },
    async close() {
      server.closeAllConnections();
      await new Promise((closed) => server.close(closed));
    },
  };
}
