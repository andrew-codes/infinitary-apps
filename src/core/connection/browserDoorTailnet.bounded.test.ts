import { generateKeyPairSync, type KeyObject, randomBytes, sign } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { type ClientRequest, request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { createServer, type Socket } from "node:net";
import { join } from "node:path";
import {
  BROWSER_CHALLENGE_PATH,
  BROWSER_PAIR_PATH,
  BROWSER_UPGRADE_QUERY,
  browserProofText,
} from "@shared/browsers";
import { CONNECTION_PATH } from "@shared/connection";
import type { TailscaleCaller } from "@shared/tailscale";
import { afterEach, describe, expect, it } from "vitest";
import { claimedPort } from "../../../tests/helpers/claimedPort";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { BrowserPairing } from "../browsers/browserPairing";
import { createKeyIdentity } from "../devices/identity";
import { tagTailscaleCaller } from "../tailscale/callerTag";
import { startBrowserDoor } from "./browserDoor";

/**
 * The rule the approved plan for opening the first mate in a browser asks to
 * be checked by machine: through the built-in Tailscale device a browser gets
 * in exactly when it would at the door directly, whatever Tailscale says of
 * who calls.
 *
 * A bounded check: every case below is asked over real sockets of one real
 * door with the real pairing, once at this computer's own address and once
 * through the built-in device for each caller, and both must answer what the
 * case's own flags say.
 */

const NAME = "infinitary-studio.tail4f2a9c.ts.net";

/** What Tailscale may say of the device a connection comes from. */
const CALLERS: Record<string, TailscaleCaller> = {
  "the owner's device": {
    nodeName: "alex-ipad",
    dnsName: "alex-ipad.tail4f2a9c.ts.net",
    loginName: "alex@example.com",
    tailscaleIP: "100.101.102.104",
  },
  "someone else's device": {
    nodeName: "guest-laptop",
    loginName: "guest@example.net",
    tailscaleIP: "100.101.102.199",
  },
  "nothing said": {},
};

const HOSTS = ["own", "other-door", "foreign"] as const;
const ORIGIN_CASES = ["own", "other-door", "foreign", "null", "missing"] as const;
const PATHS = ["connection", "other"] as const;
const NONCES = ["fresh", "other-origin", "spent"] as const;
const IDS = ["paired", "removed", "never"] as const;
const SIGNERS = ["own-key", "other-paired-key"] as const;
const CODES = ["open", "used", "unknown"] as const;

type Keys = { publicKey: string; privateKey: KeyObject };
function keys(): Keys {
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  return {
    publicKey: pair.publicKey.export({ format: "der", type: "spki" }).toString("base64url"),
    privateKey: pair.privateKey,
  };
}

/** One way to the door: the origin a browser has there, and how it dials. */
type Way = {
  label: string;
  origin: string;
  host: string;
  dial: (
    path: string,
    options: { method: string; headers: Record<string, string> },
  ) => ClientRequest;
};

type Answer = { status: number; body: string; browser?: string };

function ask(
  way: Way,
  path: string,
  asked: { host: string; origin?: string; body?: string; upgrade?: boolean },
): Promise<Answer> {
  return new Promise((done, fail) => {
    const made = way.dial(path, {
      method: asked.body === undefined ? "GET" : "POST",
      headers: {
        host: asked.host,
        ...(asked.origin === undefined ? {} : { origin: asked.origin }),
        ...(asked.body === undefined ? {} : { "content-type": "application/json" }),
        ...(asked.upgrade ? { connection: "Upgrade", upgrade: "websocket" } : {}),
      },
    });
    made.on("error", fail);
    made.on("upgrade", (response: IncomingMessage, socket: Socket) => {
      socket.destroy();
      done({ status: 101, body: "", browser: String(response.headers["x-let-in"]) });
    });
    made.on("response", (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (part) => {
        body += part;
      });
      response.on("end", () => done({ status: response.statusCode ?? 0, body }));
    });
    made.end(asked.body);
  });
}

const closing: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
});

async function opened() {
  const root = scratchDir("browser-door-tailnet-");
  mkdirSync(join(root, "renderer"));
  writeFileSync(
    join(root, "renderer", "index.html"),
    '<!doctype html><html><head><script type="module" src="./assets/index-Bx1.js"></script></head><body></body></html>',
  );
  const pairing = new BrowserPairing({ dir: join(root, "browsers") });
  closing.push(async () => {
    await pairing.saved();
    pairing.close();
  });
  const port = await claimedPort();
  const { key, cert } = createKeyIdentity(NAME);

  // The built-in device's end: each connection to its port 443 reaches the door over loopback,
  // tagged with what Tailscale said of the caller, as `TailscaleService.listen` hands it on.
  let caller: TailscaleCaller = {};
  let take: ((socket: Socket) => void) | undefined;
  const device = createServer((socket) => {
    tagTailscaleCaller(socket, caller);
    if (take) take(socket);
    else socket.destroy();
  });
  await new Promise<void>((done) => device.listen(0, "127.0.0.1", done));
  closing.push(() => new Promise((done) => device.close(() => done())));
  const devicePort = (device.address() as { port: number }).port;

  const door = startBrowserDoor({
    browsers: pairing,
    files: () => ({ renderer: join(root, "renderer"), web: join(root, "web") }),
    // The connection's own end is connection.test.ts's; here being handed over is getting in.
    accept: (_request, socket, _head, browser) =>
      socket.end(
        `HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nX-Let-In: ${browser.id}\r\n\r\n`,
      ),
    allows: () => true,
    tailscale: () => null,
    tailnet: () => ({
      certificate: { name: NAME, key, cert, validTo: Date.now() + 90 * 24 * 60 * 60_000 },
      listen: async (accept) => {
        take = accept;
        return { close: () => (take = undefined), ended: new Promise<void>(() => {}) };
      },
    }),
    facts: () => ({ protocolVersion: "1.0.0", appVersion: "0.8.23" }),
    port,
    onProblem: () => {},
  });
  closing.push(() => door.close());

  const direct: Way = {
    label: "directly",
    origin: `http://localhost:${port}`,
    host: `localhost:${port}`,
    dial: (path, options) =>
      httpRequest({ ...options, host: "127.0.0.1", port, path, agent: false }),
  };
  const through = Object.entries(CALLERS).map(
    ([label, said]): Way => ({
      label: `through the built-in device from ${label}`,
      origin: `https://${NAME}`,
      host: NAME,
      dial: (path, options) => {
        caller = said;
        // The door's certificate is checked for the name, as a browser checks it.
        return httpsRequest({
          ...options,
          host: "127.0.0.1",
          port: devicePort,
          path,
          agent: false,
          servername: NAME,
          ca: cert,
        });
      },
    }),
  );
  return { door, pairing, direct, through };
}

describe("the browser door through the built-in Tailscale device, every case up to the bound", () => {
  it("lets a browser in exactly when it would directly, whatever Tailscale says of the caller", async () => {
    const { door, pairing, direct, through } = await opened();
    const pair = (name: string, k: Keys) => {
      const claim = pairing.claim({
        code: pairing.invite().code,
        publicKey: k.publicKey,
        name,
      });
      if (!claim.ok) throw new Error(`pairing ${name} refused: ${claim.refused}`);
      return claim.browserId;
    };
    const mine = keys();
    const other = keys();
    const removed = keys();
    const ids: Record<(typeof IDS)[number], string> = {
      paired: pair("Chrome on a Mac", mine),
      removed: pair("Firefox on a PC", removed),
      never: "browser-00000000-0000-4000-8000-000000000000",
    };
    pair("Safari on an iPad", other);
    expect(pairing.remove(ids.removed)).toBe(true);
    await door.reconcile();

    const nonceAt = async (way: Way) => {
      const answer = await ask(way, BROWSER_CHALLENGE_PATH, {
        host: way.host,
        origin: way.origin,
        body: "{}",
      });
      expect(answer.status, `a challenge ${way.label}`).toBe(200);
      return (JSON.parse(answer.body) as { nonce: string }).nonce;
    };
    const upgrade = (
      way: Way,
      path: string,
      id: string,
      nonce: string,
      key: KeyObject,
      at: { host: string; origin?: string },
    ) => {
      const proof = sign("sha256", Buffer.from(browserProofText(way.origin, nonce)), {
        key,
        dsaEncoding: "ieee-p1363",
      }).toString("base64url");
      const query = new URLSearchParams({
        [BROWSER_UPGRADE_QUERY.browser]: id,
        [BROWSER_UPGRADE_QUERY.nonce]: nonce,
        [BROWSER_UPGRADE_QUERY.proof]: proof,
      });
      return ask(way, `${path}?${query}`, { ...at, upgrade: true });
    };

    let cases = 0;
    let admitted = 0;
    for (const host of HOSTS)
      for (const origin of ORIGIN_CASES)
        for (const path of PATHS)
          for (const nonceCase of NONCES)
            for (const id of IDS)
              for (const signer of SIGNERS) {
                cases += 1;
                const letIn =
                  host === "own" &&
                  origin === "own" &&
                  path === "connection" &&
                  nonceCase === "fresh" &&
                  id === "paired" &&
                  signer === "own-key";
                if (letIn) admitted += 1;
                const answers: Answer[] = [];
                for (const way of [direct, ...through]) {
                  const otherWay = way === direct ? (through[0] as Way) : direct;
                  const nonce = await nonceAt(nonceCase === "other-origin" ? otherWay : way);
                  if (nonceCase === "spent")
                    await upgrade(way, CONNECTION_PATH, ids.paired, nonce, mine.privateKey, way);
                  const key =
                    signer === "other-paired-key" ? other : id === "removed" ? removed : mine;
                  const answer = await upgrade(
                    way,
                    path === "connection" ? CONNECTION_PATH : "/web/bridge.js",
                    ids[id],
                    nonce,
                    key.privateKey,
                    {
                      host:
                        host === "own"
                          ? way.host
                          : host === "other-door"
                            ? otherWay.host
                            : "evil.example",
                      ...(origin === "missing"
                        ? {}
                        : {
                            origin:
                              origin === "own"
                                ? way.origin
                                : origin === "other-door"
                                  ? otherWay.origin
                                  : origin === "foreign"
                                    ? "https://evil.example"
                                    : "null",
                          }),
                    },
                  );
                  const label = `${host} ${origin} ${path} ${nonceCase} ${id} ${signer} ${way.label}`;
                  expect(answer.status === 101, label).toBe(letIn);
                  if (letIn) expect(answer.browser, label).toBe(ids.paired);
                  answers.push(answer);
                }
                for (const answer of answers) expect(answer).toEqual(answers[0]);
              }
    expect(cases).toBe(3 * 5 * 2 * 3 * 3 * 2);
    expect(admitted).toBe(1);
  }, 60_000);

  it("pairs a browser exactly when it would directly", async () => {
    const { door, pairing, direct, through } = await opened();
    pairing.invite();
    await door.reconcile();
    let paired = 0;
    for (const host of HOSTS)
      for (const origin of ORIGIN_CASES)
        for (const code of CODES) {
          // Both of the door's names are its own on every way in (docs/browser-door.md, "Who gets
          // in"): a pairing needs one of them as the Host, that Host's own Origin and an open code.
          const pairs = host !== "foreign" && origin === host && code === "open";
          const statuses: number[] = [];
          for (const way of [direct, ...through]) {
            const otherWay = way === direct ? (through[0] as Way) : direct;
            const link =
              code === "unknown" ? randomBytes(32).toString("base64url") : pairing.invite().code;
            const claim = (publicKey: string) => ({
              code: link,
              publicKey,
              name: "Chrome on a Mac",
            });
            if (code === "used") expect(pairing.claim(claim(keys().publicKey)).ok).toBe(true);
            const before = pairing.list().length;
            const answer = await ask(way, BROWSER_PAIR_PATH, {
              host:
                host === "own" ? way.host : host === "other-door" ? otherWay.host : "evil.example",
              ...(origin === "missing"
                ? {}
                : {
                    origin:
                      origin === "own"
                        ? way.origin
                        : origin === "other-door"
                          ? otherWay.origin
                          : origin === "foreign"
                            ? "https://evil.example"
                            : "null",
                  }),
              body: JSON.stringify(claim(keys().publicKey)),
            });
            const label = `${host} ${origin} ${code} ${way.label}`;
            expect(answer.status === 201, label).toBe(pairs);
            expect(pairing.list().length - before, label).toBe(pairs ? 1 : 0);
            if (pairs) paired += 1;
            statuses.push(answer.status);
          }
          expect(new Set(statuses).size, `${host} ${origin} ${code}`).toBe(1);
        }
    // Each of the door's two names, on each way in: directly, and through the device for each caller.
    expect(paired).toBe(2 * 4);
  }, 60_000);
});
