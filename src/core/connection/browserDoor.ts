import { constants as cryptoConstants } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import {
  createServer as createHttpServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { createServer as createHttpsServer } from "node:https";
import type { Server as NetServer, Socket } from "node:net";
import { extname, join, normalize, sep } from "node:path";
import type { Duplex } from "node:stream";
import { BROWSER_FRAME_PATH } from "@shared/browserFrames";
import {
  BROWSER_PUSH_SHOWN_PATH,
  BROWSER_PUSH_WORKER_PATH,
  type BrowserPushShown,
  browserPushShownSchema,
} from "@shared/browserPush";
import {
  BROWSER_CHALLENGE_PATH,
  BROWSER_DOOR_PORT,
  BROWSER_LINK_PATH,
  BROWSER_PAIR_PATH,
  BROWSER_UPGRADE_QUERY,
  type BrowserId,
  type BrowserPageFacts,
  browserPairRequestSchema,
  loopbackOrigin,
  tailnetOrigin,
  tailscaleOrigin,
} from "@shared/browsers";
import { CONNECTION_PATH, PAIR_BODY_MAX_BYTES } from "@shared/connection";
import type { BrowserPairing } from "../browsers/browserPairing";
import type { TailnetDoor } from "../browsers/builtInTailscale";
import type { DoorCertificate } from "../browsers/tailscaleApp";
import {
  admitBrowser,
  Challenges,
  type DoorOrigin,
  originIsOwn,
  ownOriginOf,
} from "./browserAdmission";
import { browserPage, type PageEntry, pageEntryOf } from "./browserPage";
import { listenPastStarts } from "./listenPastStarts";
import { TailnetListener } from "./tailnetListener";

/**
 * The browser door (docs/browser-door.md): a listener beside the device door
 * that serves the window's web build to a browser the captain paired, and
 * that browser's connection, which it hands to the connection as a view.
 *
 * It listens only while a browser is paired or a link is open, on one fixed
 * port: plain http on this computer's loopback, which browsers treat as a
 * secure origin at `localhost`, and https at the computer's Tailscale name on
 * the Tailscale app's address, with that app's certificate. The built-in
 * Tailscale device passes it that device's own port 443 (`TailnetListener`),
 * answered by the same handlers under the same rules. Never on a wildcard, a
 * public or another private address, where no browser could reach a secure
 * origin.
 *
 * Every request must name the door's own Host, so a name that resolves to
 * this computer opens nothing (DNS rebinding); every change it answers - a
 * challenge, a pairing, an upgrade - must carry the door's own Origin, so no
 * other page reaches it. The device door keeps refusing every Origin.
 */

export type BrowserDoorFiles = {
  /** The window's built page (`out/renderer`), served as it is but for its `index.html`. */
  renderer: string;
  /** The web bridge's build (`out/web`), served under `/web/`. */
  web: string;
};

export type BrowserDoorOptions = {
  browsers: Pick<BrowserPairing, "any" | "keyOf" | "claim" | "subscribe">;
  files: () => BrowserDoorFiles | null;
  /** Hands an admitted upgrade to the connection, which makes it a view of the first mate. */
  accept: (
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    browser: { id: BrowserId; origin: string },
  ) => void;
  /** Whether the organization's policy allows other computers' windows, which a browser is, here or over Tailscale. */
  allows: () => boolean;
  /** The Tailscale address and certificate to serve, while both are ready. */
  tailscale: () => { addresses: readonly string[]; certificate: DoorCertificate } | null;
  /** The built-in Tailscale device's port and certificate, while both are ready; absent, no such device. */
  tailnet?: () => TailnetDoor | null;
  /** Said each time the door has followed and what it serves is not what it served before. */
  onServed?: () => void;
  /** What the page says this home's build speaks, for the bridge's hello. */
  facts: () => Pick<
    BrowserPageFacts,
    "protocolVersion" | "appVersion" | "changes" | "laterChanges"
  >;
  /**
   * The answer to a path under `/frame/` at the door's origin, or null for a
   * key no paired browser holds (docs/browser-door.md, "Frames"); absent, the
   * door serves no frames.
   */
  frames?: (
    path: string,
    origin: string,
    details: { method: string; range: string | null },
  ) => Promise<Response | null>;
  /** A paired browser says it showed a card's notification; false for one the computer did not send it. */
  shown?: (shown: BrowserPushShown) => boolean;
  port?: number;
  /** How long the door waits before it asks again a built-in device that refused or ended its listen. */
  tailnetRetryMs?: number;
  onProblem?: (text: string) => void;
  now?: () => number;
};

/** The loopback addresses `localhost` may name: a browser may try either. */
const LOOPBACK = ["127.0.0.1", "::1"] as const;

// i18n-exempt: HTTP header values and status lines, which no person reads
const TYPES: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".wasm": "application/wasm",
  ".onnx": "application/octet-stream",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
};

/** Headers on every answer: nothing sniffed, no referrer, nothing read across origins, and no framing by another page. */
const ALWAYS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cross-Origin-Opener-Policy": "same-origin",
} as const;

/** One listener, with the sockets it took, which closing it ends: an upgraded socket would hold `close` open. */
type Listening = { address: string; server: NetServer; secure: boolean; sockets: Set<Socket> };

export type BrowserDoor = {
  /** The origins the door serves now: loopback's, and the Tailscale name's while it is served. */
  origins(): DoorOrigin[];
  /** Where it listens now, as `host:port`; empty while it is closed. */
  listening(): string[];
  /**
   * Whether a browser at `address` reaches this door and nothing else: it
   * listens there, or, for ::1, this computer has no IPv6 loopback, so no
   * other program can listen there either.
   */
  serves(address: string): boolean;
  /** Whether the built-in Tailscale device passes `name`'s connections to the door now. */
  servesName(name: string): boolean;
  /** Follows the pairing, the policy and Tailscale again: opens, moves or closes listeners. */
  reconcile(): Promise<void>;
  close(): Promise<void>;
};

export function startBrowserDoor(options: BrowserDoorOptions): BrowserDoor {
  const port = options.port ?? BROWSER_DOOR_PORT;
  const onProblem = options.onProblem ?? ((text) => console.warn(`[browser door] ${text}`));
  const challenges = new Challenges(options.now);
  let listeners: Listening[] = [];
  let servedCert: string | null = null;
  let tailscaleName: string | null = null;
  let closed = false;
  let tail = Promise.resolve();
  let entry: { renderer: string; read: PageEntry } | null = null;

  const origins = (): DoorOrigin[] => {
    const here = loopbackOrigin(port);
    const own: DoorOrigin[] = [{ origin: here, host: `localhost:${port}` }];
    if (tailscaleName && listeners.some((each) => each.secure))
      own.push({ origin: tailscaleOrigin(tailscaleName, port), host: `${tailscaleName}:${port}` });
    const tailnetName = tailnet.name();
    if (tailnetName) own.push({ origin: tailnetOrigin(tailnetName), host: tailnetName });
    return own;
  };

  const send = (
    response: ServerResponse,
    status: number,
    body: string | Buffer,
    headers: Record<string, string> = {},
  ) => {
    response.writeHead(status, { ...ALWAYS, "Cache-Control": "no-store", ...headers }).end(body);
  };
  const json = (response: ServerResponse, status: number, body: unknown) =>
    send(response, status, JSON.stringify(body), { "Content-Type": "application/json" });

  const readJson = (request: IncomingMessage): Promise<unknown> =>
    new Promise((done, fail) => {
      const parts: Buffer[] = [];
      let size = 0;
      request.on("data", (part: Buffer) => {
        size += part.length;
        if (size > PAIR_BODY_MAX_BYTES) {
          fail(new Error("too large"));
          request.destroy();
        } else parts.push(part);
      });
      request.on("end", () => {
        try {
          done(JSON.parse(Buffer.concat(parts).toString("utf8")));
        } catch (error) {
          fail(error);
        }
      });
      request.on("error", fail);
    });

  /** A file of the window's build, never one outside its folder. */
  const fileIn = async (folder: string, path: string): Promise<Buffer | null> => {
    let decoded: string;
    try {
      decoded = decodeURIComponent(path);
    } catch {
      // A malformed escape such as `/%` names no file.
      return null;
    }
    const at = normalize(join(folder, decoded));
    if (!at.startsWith(folder.endsWith(sep) ? folder : `${folder}${sep}`)) return null;
    try {
      if (!(await stat(at)).isFile()) return null;
      return await readFile(at);
    } catch {
      return null;
    }
  };

  const page = async (response: ServerResponse, own: DoorOrigin) => {
    const files = options.files();
    if (!files) return send(response, 503, "");
    let read = entry?.renderer === files.renderer ? entry.read : null;
    if (!read) {
      try {
        read = pageEntryOf(await readFile(join(files.renderer, "index.html"), "utf8"));
        entry = { renderer: files.renderer, read };
      } catch (error) {
        // i18n-exempt: the home's log line, which only a developer reads
        onProblem(`the window's page could not be read: ${(error as Error).message}`);
        return send(response, 503, "");
      }
    }
    const made = browserPage(read, own.origin, options.facts());
    send(response, 200, made.html, {
      // i18n-exempt: HTTP header values and status lines, which no person reads
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": made.csp,
      "X-Frame-Options": "DENY",
    });
  };

  /** A frame's document, module, picture or font, streamed as the home's frame hosts answer it. */
  const frame = (
    asked: IncomingMessage,
    response: ServerResponse,
    path: string,
    origin: string,
  ) => {
    if (asked.method !== "GET" && asked.method !== "HEAD") return send(response, 405, "");
    if (!options.frames) return send(response, 404, "");
    const details = { method: asked.method, range: asked.headers.range ?? null };
    options.frames(path, origin, details).then(
      async (answer) => {
        if (!answer) return send(response, 404, "");
        const headers: Record<string, string> = {};
        answer.headers.forEach((value, name) => {
          headers[name] = value;
        });
        // Every frame answer is read by the frames' opaque origin, never framed by another page.
        response.writeHead(answer.status, {
          ...ALWAYS,
          "Cross-Origin-Resource-Policy": "cross-origin",
          "Cache-Control": "no-store",
          ...headers,
        });
        if (asked.method === "HEAD" || !answer.body) return void response.end();
        response.end(Buffer.from(await answer.arrayBuffer()));
      },
      (error: unknown) => {
        // i18n-exempt: the home's log line, which only a developer reads
        onProblem(`a frame could not be answered: ${(error as Error).message}`);
        if (!response.headersSent) send(response, 500, "");
        else response.destroy();
      },
    );
  };

  const request = (asked: IncomingMessage, response: ServerResponse) => {
    const seen = { url: asked.url, host: asked.headers.host, origin: asked.headers.origin };
    const own = ownOriginOf(seen, origins());
    // A Host not the door's own is a name pointed at this computer: nothing answers it.
    if (!own) return send(response, 421, "");
    let path: string;
    try {
      path = new URL(asked.url ?? "/", own.origin).pathname;
    } catch {
      return send(response, 400, "");
    }
    // A frame has no origin of its own, so what it loads says `null`; any other page's is refused.
    if (
      path.startsWith(BROWSER_FRAME_PATH) &&
      (seen.origin === "null" || seen.origin === undefined || originIsOwn(seen, own))
    )
      return frame(asked, response, path, own.origin);
    if (seen.origin !== undefined && !originIsOwn(seen, own)) return send(response, 403, "");
    if (path === BROWSER_CHALLENGE_PATH || path === BROWSER_PAIR_PATH) {
      // A change: only the door's own page asks it, so it always says where it runs.
      if (!originIsOwn(seen, own)) return send(response, 403, "");
      if (asked.method !== "POST") return send(response, 405, "");
      if (path === BROWSER_CHALLENGE_PATH) {
        // A page that names a browser the home no longer holds hears so here,
        // since a refused upgrade reads in a browser only as a dropped socket.
        const named = new URL(asked.url ?? "/", own.origin).searchParams.get(
          BROWSER_UPGRADE_QUERY.browser,
        );
        if (named !== null && !options.browsers.keyOf(named))
          return json(response, 404, { refused: "not-paired" });
        return json(response, 200, { nonce: challenges.give(own.origin) });
      }
      if (!String(asked.headers["content-type"] ?? "").startsWith("application/json"))
        return send(response, 415, "");
      void readJson(asked).then(
        (body) => {
          const parsed = browserPairRequestSchema.safeParse(body);
          if (!parsed.success) return json(response, 400, { refused: "malformed" });
          const claim = options.browsers.claim(parsed.data);
          if (claim.ok) return json(response, 201, { browserId: claim.browserId });
          const status =
            claim.refused === "malformed"
              ? 400
              : claim.refused === "paired"
                ? 409
                : claim.refused === "unknown"
                  ? 401
                  : 410;
          return json(response, status, { refused: claim.refused });
        },
        () => json(response, 400, { refused: "malformed" }),
      );
      return;
    }
    if (path === BROWSER_PUSH_SHOWN_PATH) {
      // Said by the worker or the page alone, and taken only with the push's own receipt.
      if (!originIsOwn(seen, own)) return send(response, 403, "");
      if (asked.method !== "POST") return send(response, 405, "");
      if (!String(asked.headers["content-type"] ?? "").startsWith("application/json"))
        return send(response, 415, "");
      void readJson(asked).then(
        (body) => {
          const said = browserPushShownSchema.safeParse(body);
          if (!said.success) return send(response, 400, "");
          return send(response, options.shown?.(said.data) ? 204 : 404, "");
        },
        () => send(response, 400, ""),
      );
      return;
    }
    if (path === CONNECTION_PATH) return send(response, 426, "");
    if (asked.method !== "GET" && asked.method !== "HEAD") return send(response, 405, "");
    if (path === "/" || path === "/index.html" || path === BROWSER_LINK_PATH)
      return void page(response, own).catch((error: unknown) => {
        // i18n-exempt: the home's log line, which only a developer reads
        onProblem(`the window's page could not be answered: ${(error as Error).message}`);
        if (!response.headersSent) send(response, 500, "");
      });
    const files = options.files();
    const reading = !files
      ? Promise.resolve(null)
      : path === BROWSER_PUSH_WORKER_PATH
        ? fileIn(files.web, "notifications.js")
        : path.startsWith("/web/")
          ? fileIn(files.web, path.slice("/web/".length))
          : fileIn(files.renderer, path.slice(1));
    void reading.then((bytes) => {
      if (!bytes) return send(response, 404, "");
      send(response, 200, asked.method === "HEAD" ? "" : bytes, {
        "Content-Type": TYPES[extname(path).toLowerCase()] ?? "application/octet-stream",
        "Cache-Control": "no-cache",
      });
    });
  };

  const upgrade = (asked: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on("error", () => {});
    const admitted = admitBrowser(
      { url: asked.url, host: asked.headers.host, origin: asked.headers.origin },
      { origins: origins(), challenges, keyOf: (id) => options.browsers.keyOf(id) },
    );
    if (!admitted.ok) {
      // i18n-exempt: HTTP header values and status lines, which no person reads
      const words = { 401: "401 Unauthorized", 403: "403 Forbidden", 404: "404 Not Found" }[
        admitted.status
      ];
      // i18n-exempt: HTTP header values and status lines, which no person reads
      socket.end(`HTTP/1.1 ${words}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
      return;
    }
    options.accept(asked, socket, head, { id: admitted.browserId, origin: admitted.origin });
  };

  /** Addresses this computer does not have, which the last follow could not listen at. */
  const absent = new Set<string>();
  /** One server for every way in, so a browser meets the same answers whichever it takes. */
  const serverFor = (certificate: DoorCertificate | null) => {
    const limits = { headersTimeout: 10_000, requestTimeout: 10_000 };
    const server = certificate
      ? createHttpsServer(
          {
            key: certificate.key,
            cert: certificate.cert,
            minVersion: "TLSv1.3",
            secureOptions: cryptoConstants.SSL_OP_NO_TICKET,
            handshakeTimeout: 10_000,
            ...limits,
          },
          request,
        )
      : createHttpServer(limits, request);
    const sockets = new Set<Socket>();
    server.on("upgrade", upgrade);
    // On the https listener these are the raw sockets under each TLS one; ending one ends both.
    server.on("connection", (socket: Socket) => {
      sockets.add(socket);
      socket.once("close", () => sockets.delete(socket));
    });
    return { server, sockets };
  };
  const bind = (address: string, certificate: DoorCertificate | null): Promise<Listening> =>
    new Promise((done, fail) => {
      const { server, sockets } = serverFor(certificate);
      server.once("error", fail);
      server.listen({ host: address, port, exclusive: true }, () => {
        server.off("error", fail);
        // i18n-exempt: the home's log line, which only a developer reads
        server.on("error", (error) => onProblem(`a listener failed: ${error.message}`));
        done({ address, server, secure: certificate !== null, sockets });
      });
    });

  const closeAll = async (which: Listening[]) => {
    await Promise.all(
      which.map(
        ({ server, sockets }) =>
          new Promise<void>((done) => {
            server.close(() => done());
            for (const socket of sockets) socket.destroy();
          }),
      ),
    );
  };

  const tailnet = new TailnetListener({
    serverFor,
    again: () => void reconcile(),
    onProblem,
    ...(options.tailnetRetryMs !== undefined ? { retryMs: options.tailnetRetryMs } : {}),
  });
  const served = () =>
    JSON.stringify([listeners.map((each) => each.address), servedCert, tailnet.name()]);

  const follow = async () => {
    const was = served();
    const open = !closed && options.allows() && options.browsers.any();
    const tailscale = open ? options.tailscale() : null;
    const want = open
      ? [
          ...LOOPBACK.map((address) => ({ address, certificate: null })),
          ...(tailscale?.addresses ?? []).map((address) => ({
            address,
            certificate: tailscale?.certificate ?? null,
          })),
        ]
      : [];
    const cert = tailscale?.certificate.cert ?? null;
    // A new certificate is listened on anew, so every connection shows it.
    const keep = listeners.filter(
      (each) =>
        want.some((wanted) => wanted.address === each.address) &&
        (!each.secure || cert === servedCert),
    );
    // A browser that came in at an address or certificate no longer served dials again.
    const drop = listeners.filter((each) => !keep.includes(each));
    await closeAll(drop);
    listeners = keep;
    servedCert = cert;
    tailscaleName = tailscale?.certificate.name ?? null;
    absent.clear();
    for (const wanted of want) {
      if (listeners.some((each) => each.address === wanted.address)) continue;
      try {
        listeners.push(await listenPastStarts(() => bind(wanted.address, wanted.certificate)));
      } catch (error) {
        // Tried again at the next change; ::1 is absent where IPv6 is off.
        if ((error as NodeJS.ErrnoException).code === "EADDRNOTAVAIL") absent.add(wanted.address);
        // i18n-exempt: the home's log line, which only a developer reads
        else onProblem(`could not listen at ${wanted.address}: ${(error as Error).message}`);
      }
    }
    // Loopback is held whole or not at all: a program holding one loopback address could
    // serve a page at the door's own origin and pass it challenges from the other to sign.
    const loopback = (each: Listening) => (LOOPBACK as readonly string[]).includes(each.address);
    const whole = LOOPBACK.every(
      (address) => absent.has(address) || listeners.some((each) => each.address === address),
    );
    if (open && !whole) {
      await closeAll(listeners.filter(loopback));
      listeners = listeners.filter((each) => !loopback(each));
    }
    await tailnet.follow(open ? (options.tailnet?.() ?? null) : null);
    if (served() !== was) options.onServed?.();
  };

  const reconcile = () => {
    tail = tail
      .then(follow)
      // i18n-exempt: the home's log line, which only a developer reads
      .catch((error) => onProblem(`stopped following: ${(error as Error).message}`));
    return tail;
  };
  const unsubscribe = options.browsers.subscribe(() => void reconcile());
  void reconcile();

  return {
    origins,
    listening: () =>
      listeners.map(({ address }) => `${address.includes(":") ? `[${address}]` : address}:${port}`),
    serves: (address) => absent.has(address) || listeners.some((each) => each.address === address),
    servesName: (name) => tailnet.name() === name,
    reconcile,
    close: async () => {
      closed = true;
      unsubscribe();
      await reconcile();
    },
  };
}
