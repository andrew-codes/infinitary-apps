import { createSocket, type Socket } from "node:dgram";
import { existsSync, readFileSync } from "node:fs";
import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { type AddressInfo, connect } from "node:net";
import { extname, join, normalize } from "node:path";
import { ShareStandIn, STAND_IN_TURNSTILE_SCRIPT } from "./standIn";

/** The ports one run's servers listen on, each picked by the system as the servers start. */
export type SharePorts = { page: number; frame: number; collector: number; turn: number };

/** The variable the setup hands this run's ports to the test processes in. */
export const SHARE_PORTS_VARIABLE = "SHARE_TEST_PORTS";

/**
 * The addresses the page's browser tests serve it from (docs/card-links.md, "Testing the page"): the page at one
 * address, the card's frame at a second, and a collector at a third that records anything a card manages to send.
 */
export function shareAddresses(ports: SharePorts) {
  const frame = `http://127.0.0.1:${ports.frame}`;
  return {
    pagePort: ports.page,
    framePort: ports.frame,
    collectorPort: ports.collector,
    turnPort: ports.turn,
    page: `http://localhost:${ports.page}`,
    frame,
    collector: `http://localhost:${ports.collector}`,
    turnstileScript: `${frame}/turnstile-stand-in.js`,
  };
}

export type ShareAddresses = ReturnType<typeof shareAddresses>;

function published(): ShareAddresses {
  const ports = process.env[SHARE_PORTS_VARIABLE];
  if (!ports)
    throw new Error(
      `${SHARE_PORTS_VARIABLE} is unset: the shared page tests know their addresses only once tests/share-page/setup.ts has started the servers`,
    );
  return shareAddresses(JSON.parse(ports) as SharePorts);
}

/**
 * This run's addresses. Each server listens on a port the system picks, so two working copies can run the suite at
 * once; the setup builds the page's bundle for these addresses and hands their ports to the test processes.
 * `playwright test --list` loads the specs without running the setup, so a spec reads these only inside its tests.
 */
export const SHARE_TEST: ShareAddresses = {
  get pagePort() {
    return published().pagePort;
  },
  get framePort() {
    return published().framePort;
  },
  get collectorPort() {
    return published().collectorPort;
  },
  get turnPort() {
    return published().turnPort;
  },
  get page() {
    return published().page;
  },
  get frame() {
    return published().frame;
  },
  get collector() {
    return published().collector;
  },
  get turnstileScript() {
    return published().turnstileScript;
  },
};

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
};

/** The headers `_headers` names for a path, as Cloudflare's static assets apply them. */
function headersFor(rules: string, path: string): Record<string, string> {
  const headers: Record<string, string> = {};
  let applies = false;
  for (const line of rules.split("\n")) {
    if (!line.trim()) continue;
    if (!line.startsWith(" ")) {
      const pattern = new RegExp(
        `^${line
          .trim()
          .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
          .replace(/\*/g, ".*")}$`,
      );
      applies = pattern.test(path);
    } else if (applies) {
      const at = line.indexOf(":");
      headers[line.slice(0, at).trim()] = line.slice(at + 1).trim();
    }
  }
  return headers;
}

/** The setup builds the bundle after the servers start, so each file and its `_headers` rules are read per request. */
function serveFile(bundle: string, path: string, response: ServerResponse, as = path): void {
  const file = normalize(join(bundle, path));
  if (!file.startsWith(bundle) || !existsSync(file)) {
    response.writeHead(404);
    response.end();
    return;
  }
  response.writeHead(200, {
    "Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
    ...headersFor(readFileSync(join(bundle, "_headers"), "utf8"), as),
  });
  response.end(readFileSync(file));
}

/** Passes a request to the share service itself, when the tests run against it. */
function proxy(service: string, request: IncomingMessage, response: ServerResponse): void {
  const target = new URL(request.url ?? "/", service);
  const forwarded = httpRequest(
    target,
    { method: request.method, headers: { ...request.headers, host: target.host } },
    (answer) => {
      response.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(response);
    },
  );
  forwarded.on("error", () => {
    response.writeHead(502);
    response.end();
  });
  request.pipe(forwarded);
}

export type Hit = { kind: "http" | "udp" | "tcp"; what: string };

export type ShareServers = {
  standIn: ShareStandIn;
  hits: Hit[];
  ports: SharePorts;
  close(): Promise<void>;
};

/**
 * Serves the page built into `bundle`, its frame and the collector, each on a port the system picks. `service` is the
 * share service's address when the tests run against the service itself; without it the stand-in answers.
 */
export async function startShareServers(bundle: string, service?: string): Promise<ShareServers> {
  const standIn = new ShareStandIn();
  const hits: Hit[] = [];
  /** How many milliseconds `frame.html`'s end waits after its script has gone out, as on a slow connection. */
  let frameEndLate = 0;
  const page = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    if (path.startsWith("/v1/")) {
      if (service) proxy(service, request, response);
      else standIn.handle(request, response);
      return;
    }
    const pause = /^\/stand-in\/pause\/([A-Za-z0-9_-]{22})$/.exec(path);
    if (pause?.[1] && request.method === "POST") {
      standIn.pause(pause[1]);
      response.writeHead(204);
      response.end();
      return;
    }
    const late = /^\/stand-in\/frame-end-late\/(\d{1,4})$/.exec(path);
    if (late?.[1] && request.method === "POST") {
      frameEndLate = Number(late[1]);
      response.writeHead(204);
      response.end();
      return;
    }
    if (path === "/stand-in/hits") {
      const seen = [...hits];
      if (request.method === "DELETE") hits.length = 0;
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify(seen));
      return;
    }
    if (path === "/stand-in/reports") {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify(standIn.reports));
      return;
    }
    if (path.startsWith("/c/")) return serveFile(bundle, "index.html", response, path);
    serveFile(bundle, path, response);
  });
  page.on("upgrade", (request, socket, head) => {
    if (!service) {
      if (!standIn.upgrade(request, socket, head)) socket.destroy();
      return;
    }
    const target = new URL(service);
    const upstream = connect(Number(target.port || 80), target.hostname, () => {
      upstream.write(
        `${request.method} ${request.url} HTTP/1.1\r\n${Object.entries({
          ...request.headers,
          host: target.host,
        })
          .map(([name, value]) => `${name}: ${String(value)}`)
          .join("\r\n")}\r\n\r\n`,
      );
      upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
  });
  const frame = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    if (path === "/frame.html") {
      if (!frameEndLate) return serveFile(bundle, "frame.html", response, path);
      const text = readFileSync(join(bundle, "frame.html"), "utf8");
      const cut = text.indexOf("</script>") + "</script>".length;
      response.writeHead(200, {
        "Content-Type": TYPES[".html"] ?? "",
        ...headersFor(readFileSync(join(bundle, "_headers"), "utf8"), path),
      });
      response.write(text.slice(0, cut));
      setTimeout(() => response.end(text.slice(cut)), frameEndLate);
      return;
    }
    if (path === "/check.html") return serveFile(bundle, "check.html", response, path);
    if (path === "/turnstile-stand-in.js") {
      response.writeHead(200, { "Content-Type": TYPES[".js"] ?? "" });
      response.end(STAND_IN_TURNSTILE_SCRIPT);
      return;
    }
    // Anything else the frame's address is asked for is a card trying to load it.
    hits.push({ kind: "http", what: `frame ${request.method} ${request.url}` });
    response.writeHead(404);
    response.end();
  });
  const collector = createServer((request, response) => {
    hits.push({ kind: "http", what: `${request.method} ${request.url}` });
    response.writeHead(200, { "Access-Control-Allow-Origin": "*", "Content-Type": "text/plain" });
    response.end("collected");
  });
  // A resource hint opens a connection and sends nothing over it, so the collector counts connections as well.
  collector.on("connection", () => hits.push({ kind: "tcp", what: "tcp connect" }));
  collector.on("upgrade", (request, socket) => {
    hits.push({ kind: "http", what: `upgrade ${request.url}` });
    socket.destroy();
  });
  const turn: Socket = createSocket("udp4");
  turn.on("message", (message) => hits.push({ kind: "udp", what: `udp ${message.length} bytes` }));
  const [pagePort, framePort, collectorPort] = await Promise.all([
    listen(page, "localhost"),
    listen(frame, "127.0.0.1"),
    listen(collector, "localhost"),
    new Promise<void>((resolve) => turn.bind(0, "127.0.0.1", resolve)),
  ]);
  return {
    standIn,
    hits,
    ports: {
      page: pagePort,
      frame: framePort,
      collector: collectorPort,
      turn: turn.address().port,
    },
    async close() {
      turn.close();
      await Promise.all(
        [page, frame, collector].map(
          (server) =>
            new Promise((resolve) => {
              server.closeAllConnections();
              server.close(resolve);
            }),
        ),
      );
    },
  };
}

function listen(server: Server, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, host, () => resolve((server.address() as AddressInfo).port));
  });
}
