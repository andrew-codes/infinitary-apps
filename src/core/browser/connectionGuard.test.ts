import { createServer as createHttpServer } from "node:http";
import { createServer, connect as netConnect, type Server, type Socket } from "node:net";
import { Duplex, PassThrough } from "node:stream";
import { listsPrivateSite } from "@shared/privateSites";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type ConnectionGuardHandle,
  GUARD_SIGN_IN_HOST,
  type GuardRefusal,
  hostsLookup,
  startConnectionGuard,
} from "./connectionGuard";

/**
 * A task browser's connection guard: the page's every connection to the
 * internet goes through it, and it connects only to a public address it
 * resolved and checked itself. A stand-in "site" on loopback plays the
 * public server, reached only through the guard's own connect, so nothing
 * here touches a real network.
 */

const open: { close: () => void }[] = [];

afterEach(() => {
  for (const item of open.splice(0)) item.close();
});

/** An echo server standing in for a public site: it answers "pong" to "ping". */
async function site(): Promise<{ port: number; server: Server }> {
  const server = createServer((socket) => {
    socket.on("data", (data) => {
      if (data.toString() === "ping") socket.write("pong");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  open.push({ close: () => server.close() });
  const address = server.address();
  return { port: typeof address === "object" && address ? address.port : 0, server };
}

type Started = {
  guard: ConnectionGuardHandle;
  refused: GuardRefusal[];
  lookups: string[];
  connects: string[];
};

/** A plain http server standing in for a private site: it answers with what it was asked. */
async function webSite(): Promise<{ port: number }> {
  const server = createHttpServer((request, response) => {
    response.writeHead(200, { "content-type": "text/plain" });
    response.end(
      `${request.method} ${request.url} host=${request.headers.host} proxy=${request.headers["proxy-authorization"] ?? "none"}`,
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  open.push({ close: () => server.close() });
  const address = server.address();
  return { port: typeof address === "object" && address ? address.port : 0 };
}

async function guarded(
  hosts: Record<string, string[]>,
  sitePort?: number,
  /** The captain's private sites list (INF-3116, answer A). */
  sites: readonly string[] = [],
  /** Hosts and ports the captain allowed with Open over http, as `host:port` (INF-8676, part 2). */
  allowed: readonly string[] = [],
): Promise<Started> {
  const refused: GuardRefusal[] = [];
  const lookups: string[] = [];
  const connects: string[] = [];
  const lookup = hostsLookup(hosts);
  const guard = await startConnectionGuard({
    onRefused: (refusal) => refused.push(refusal),
    listed: (host) => listsPrivateSite(sites, host),
    insecure: (host, port) => allowed.includes(`${host}:${port}`),
    lookup: (host) => {
      lookups.push(host);
      return lookup(host);
    },
    // The checked address is where the guard connects; the stand-in site
    // answers for it, so the test sees exactly which address that was.
    connect: (address, port) => {
      connects.push(`${address}:${port}`);
      if (sitePort === undefined) {
        const socket = netConnect({ host: "127.0.0.1", port: 1 });
        return socket;
      }
      return netConnect({ host: "127.0.0.1", port: sitePort });
    },
  });
  open.push(guard);
  return { guard, refused, lookups, connects };
}

function exchange(
  guard: ConnectionGuardHandle,
  request: string,
  options: { until?: RegExp; afterHead?: (socket: Socket) => void } = {},
): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = netConnect({ host: guard.host, port: guard.port });
    open.push({ close: () => socket.destroy() });
    let text = "";
    let followed = false;
    socket.on("connect", () => socket.write(request));
    socket.on("data", (data) => {
      text += data.toString();
      if (!followed && options.afterHead && text.includes("\r\n\r\n")) {
        followed = true;
        options.afterHead(socket);
      }
      if (options.until?.test(text)) {
        socket.destroy();
        resolve(text);
      }
    });
    socket.on("close", () => resolve(text));
    socket.on("error", reject);
  });
}

const signIn = (guard: ConnectionGuardHandle): string =>
  `Proxy-Authorization: Basic ${Buffer.from(`${guard.username}:${guard.password}`).toString("base64")}\r\n`;

const connectTo = (target: string, guard?: ConnectionGuardHandle): string =>
  `CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n${guard ? signIn(guard) : ""}\r\n`;

/**
 * The order IPv6 and IPv4 take turns in, for up to three addresses: only
 * where the first two are alike and the third is not does one move.
 */
function inTurns(addresses: string[]): string[] {
  const [first, second, third] = addresses;
  if (first === undefined || second === undefined || third === undefined) return addresses;
  const six = (address: string): boolean => address.includes(":");
  return six(first) === six(second) && six(second) !== six(third)
    ? [first, third, second]
    : addresses;
}

describe("the task browser's connection guard", () => {
  it("listens on loopback alone and answers only its own browser's sign-in", async () => {
    const { guard, lookups } = await guarded({ "skyfare.example": ["93.184.215.14"] });
    expect(guard.host).toBe("127.0.0.1");
    const anyone = await exchange(guard, connectTo("skyfare.example:443"));
    expect(anyone).toMatch(/^HTTP\/1\.1 407 /);
    expect(anyone).toContain('Proxy-Authenticate: Basic realm="task browser"');
    const wrong = await exchange(
      guard,
      `CONNECT skyfare.example:443 HTTP/1.1\r\nProxy-Authorization: Basic ${Buffer.from("task:guess").toString("base64")}\r\n\r\n`,
    );
    expect(wrong).toMatch(/^HTTP\/1\.1 407 /);
    // Nothing is resolved for a caller that is not the browser.
    expect(lookups).toEqual([]);
  });

  it("answers its browser's sign-in at once, resolving and reporting nothing", async () => {
    const { guard, lookups, connects, refused } = await guarded({});
    expect(await exchange(guard, connectTo(`${GUARD_SIGN_IN_HOST}:443`))).toMatch(
      /^HTTP\/1\.1 407 /,
    );
    expect(await exchange(guard, connectTo(`${GUARD_SIGN_IN_HOST}:443`, guard))).toMatch(
      /^HTTP\/1\.1 204 /,
    );
    expect([lookups, connects, refused]).toEqual([[], [], []]);
  });

  // The captain's choice on INF-10824: while an installed browser under the
  // organization's policy key installs its forced extensions, whose
  // installer never answers the sign-in, the guard carries it unsigned for
  // a bounded window, every address check still holding.
  it("carries a caller without the sign-in only inside its install window, checking every address", async () => {
    const { port } = await site();
    const { guard, refused } = await guarded(
      { "skyfare.example": ["93.184.215.14"], "intranet.example": ["10.1.2.3"] },
      port,
    );
    const close = guard.admitUnsigned?.(30_000);
    const text = await exchange(guard, connectTo("skyfare.example:443"), {
      until: /pong/,
      afterHead: (socket) => socket.write("ping"),
    });
    expect(text).toMatch(/^HTTP\/1\.1 200 Connection Established\r\n\r\n/);
    expect(await exchange(guard, connectTo("intranet.example:443"))).toMatch(/^HTTP\/1\.1 403 /);
    expect(refused.map((refusal) => [refusal.host, refusal.kind])).toEqual([
      ["intranet.example", "private"],
    ]);
    // The sign-in host still asks, so a browser that signs in once is told to.
    expect(await exchange(guard, connectTo(`${GUARD_SIGN_IN_HOST}:443`))).toMatch(
      /^HTTP\/1\.1 407 /,
    );
    close?.();
    expect(await exchange(guard, connectTo("skyfare.example:443"))).toMatch(/^HTTP\/1\.1 407 /);
    expect(
      await exchange(
        guard,
        "GET http://skyfare.example/ HTTP/1.1\r\nHost: skyfare.example\r\n\r\n",
      ),
    ).toMatch(/^HTTP\/1\.1 407 /);
  });

  it("asks for the sign-in again once its install window has run out, though nothing closed it", async () => {
    const { guard } = await guarded({ "skyfare.example": ["93.184.215.14"] });
    guard.admitUnsigned?.(0);
    expect(await exchange(guard, connectTo("skyfare.example:443"))).toMatch(/^HTTP\/1\.1 407 /);
  });

  it("tunnels a public name to the one address it checked, resolving it once", async () => {
    const { port } = await site();
    const { guard, lookups, connects, refused } = await guarded(
      { "skyfare.example": ["93.184.215.14"] },
      port,
    );
    const text = await exchange(guard, connectTo("skyfare.example:443", guard), {
      until: /pong/,
      afterHead: (socket) => socket.write("ping"),
    });
    expect(text).toMatch(/^HTTP\/1\.1 200 Connection Established\r\n\r\n/);
    expect(text.endsWith("pong")).toBe(true);
    expect(lookups).toEqual(["skyfare.example"]);
    expect(connects).toEqual(["93.184.215.14:443"]);
    expect(refused).toEqual([]);
  });

  it("refuses a public name that leads only to this Mac or a private network, before any connection", async () => {
    const { guard, connects, refused } = await guarded({
      "rebind.example": ["127.0.0.1"],
      "router.example": ["192.168.1.1"],
      "mapped.example": ["::ffff:10.0.0.7"],
      "wiki.corp.example": ["10.20.30.40", "fd00::5"],
    });
    for (const host of [
      "rebind.example",
      "router.example",
      "mapped.example",
      "wiki.corp.example",
    ]) {
      const text = await exchange(guard, connectTo(`${host}:443`, guard));
      expect(text, host).toMatch(/^HTTP\/1\.1 403 /);
    }
    expect(connects).toEqual([]);
    expect(refused).toEqual([
      {
        host: "rebind.example",
        kind: "private",
        answers: [{ address: "127.0.0.1", kind: "this-computer" }],
      },
      {
        host: "router.example",
        kind: "private",
        answers: [{ address: "192.168.1.1", kind: "private" }],
      },
      {
        host: "mapped.example",
        kind: "private",
        answers: [{ address: "::ffff:10.0.0.7", kind: "private" }],
      },
      {
        host: "wiki.corp.example",
        kind: "private",
        answers: [
          { address: "10.20.30.40", kind: "private" },
          { address: "fd00::5", kind: "private" },
        ],
      },
    ]);
  });

  // INF-3116, answer 1: a name with public and private answers connects
  // through its public answers only; the private ones are never dialed.
  it("tunnels a name with public and private answers to its public ones alone", async () => {
    const { port } = await site();
    const { guard, connects, refused } = await guarded(
      { "mixed.example": ["10.0.0.7", "93.184.215.14", "127.0.0.1"] },
      port,
    );
    const text = await exchange(guard, connectTo("mixed.example:443", guard), {
      until: /pong/,
      afterHead: (socket) => socket.write("ping"),
    });
    expect(text).toMatch(/^HTTP\/1\.1 200 Connection Established\r\n\r\n/);
    expect(connects).toEqual(["93.184.215.14:443"]);
    expect(refused).toEqual([]);
  });

  it("says which answers it skipped when a mixed name's public ones do not answer", async () => {
    const { guard, connects, refused } = await guarded({
      "portal.corp.example": ["2606:4700:10::6814:2011", "10.0.0.5"],
    });
    expect(await exchange(guard, connectTo("portal.corp.example:443", guard))).toMatch(
      /^HTTP\/1\.1 502 /,
    );
    expect(connects).toEqual(["2606:4700:10::6814:2011:443"]);
    expect(refused).toEqual([
      {
        host: "portal.corp.example",
        kind: "unreachable",
        answers: [
          { address: "2606:4700:10::6814:2011", kind: "public" },
          { address: "10.0.0.5", kind: "private" },
        ],
      },
    ]);
  });

  // INF-3116, answer A: a listed name reaches its answers on a private network.
  it("tunnels a listed name and a name under a listed suffix to their private answers", async () => {
    const { port } = await site();
    const { guard, connects, refused } = await guarded(
      {
        "wiki.corp.example": ["10.20.30.40"],
        "build.eng.corp.example.com": ["fd00::7", "100.101.102.103"],
        "corp.example.com": ["10.0.0.9"],
      },
      port,
      ["wiki.corp.example", ".corp.example.com"],
    );
    for (const host of ["wiki.corp.example", "build.eng.corp.example.com"]) {
      const text = await exchange(guard, connectTo(`${host}:443`, guard), {
        until: /pong/,
        afterHead: (socket) => socket.write("ping"),
      });
      expect(text, host).toMatch(/^HTTP\/1\.1 200 Connection Established\r\n\r\n/);
    }
    // A suffix covers the names under it, never the bare name itself (answer 3).
    expect(await exchange(guard, connectTo("corp.example.com:443", guard))).toMatch(
      /^HTTP\/1\.1 403 /,
    );
    expect(connects).toEqual(["10.20.30.40:443", "fd00::7:443"]);
    expect(refused).toEqual([
      {
        host: "corp.example.com",
        kind: "private",
        answers: [{ address: "10.0.0.9", kind: "private" }],
      },
    ]);
  });

  // INF-3129 review, the captain's ruling: a Remove stops every open task browser at once.
  it("ends a listed name's open tunnel once the name is removed, and keeps a public one", async () => {
    const { port } = await site();
    const sites = ["wiki.corp.example"];
    const { guard } = await guarded(
      { "wiki.corp.example": ["10.20.30.40"], "skyfare.example": ["93.184.215.14"] },
      port,
      sites,
    );
    const tunnel = (host: string) =>
      new Promise<{ closed: Promise<void> }>((resolve, reject) => {
        const socket = netConnect({ host: guard.host, port: guard.port });
        open.push({ close: () => socket.destroy() });
        const closed = new Promise<void>((done) => socket.once("close", () => done()));
        let text = "";
        socket.on("connect", () => socket.write(connectTo(`${host}:443`, guard)));
        socket.on("data", (data) => {
          text += data.toString();
          if (text.endsWith("\r\n\r\n")) socket.write("ping");
          if (text.endsWith("pong")) resolve({ closed });
        });
        socket.on("error", reject);
      });
    const listed = await tunnel("wiki.corp.example");
    const publicSite = await tunnel("skyfare.example");
    let publicClosed = false;
    void publicSite.closed.then(() => {
      publicClosed = true;
    });
    // The list the guard reads changes, as the captain's Remove changes it.
    sites.length = 0;
    guard.recheck?.();
    await listed.closed;
    expect(await exchange(guard, connectTo("wiki.corp.example:443", guard))).toMatch(
      /^HTTP\/1\.1 403 /,
    );
    // A whole exchange later, the public tunnel is still open.
    expect(publicClosed).toBe(false);
  });

  it("refuses a listed name whose Remove lands while it is being dialed", async () => {
    const { port } = await site();
    const sites = ["wiki.corp.example"];
    const refused: GuardRefusal[] = [];
    const guard = await startConnectionGuard({
      onRefused: (refusal) => refused.push(refusal),
      listed: (host) => listsPrivateSite(sites, host),
      lookup: hostsLookup({ "wiki.corp.example": ["10.20.30.40"] }),
      // The captain's Remove lands as the guard dials the checked address.
      connect: () => {
        sites.length = 0;
        return netConnect({ host: "127.0.0.1", port });
      },
    });
    open.push(guard);
    expect(await exchange(guard, connectTo("wiki.corp.example:443", guard))).toMatch(
      /^HTTP\/1\.1 403 /,
    );
    expect(refused).toMatchObject([{ host: "wiki.corp.example", kind: "private", listed: true }]);
  });

  it("never dials this computer, link-local or metadata answers of a listed name", async () => {
    const { port } = await site();
    const { guard, connects, refused } = await guarded(
      {
        "rebind.corp.example": ["127.0.0.1", "::ffff:169.254.169.254"],
        "meta.corp.example": ["100.100.100.200", "fd00:ec2::254", "64:ff9b::a9fe:a9fe"],
        "portal.corp.example": ["169.254.169.254", "10.0.0.5"],
      },
      port,
      [".corp.example"],
    );
    for (const host of ["rebind.corp.example", "meta.corp.example"]) {
      expect(await exchange(guard, connectTo(`${host}:443`, guard)), host).toMatch(
        /^HTTP\/1\.1 403 /,
      );
    }
    // Among them a private answer it may reach is still dialed, alone.
    const text = await exchange(guard, connectTo("portal.corp.example:443", guard), {
      until: /pong/,
      afterHead: (socket) => socket.write("ping"),
    });
    expect(text).toMatch(/^HTTP\/1\.1 200 /);
    expect(connects).toEqual(["10.0.0.5:443"]);
    expect(refused.map(({ host, kind, listed }) => ({ host, kind, listed }))).toEqual([
      { host: "rebind.corp.example", kind: "private", listed: true },
      { host: "meta.corp.example", kind: "private", listed: true },
    ]);
  });

  // INF-9453, part 3: Azure's 168.63.129.16 is on the never-reach list and
  // must be refused even when a listed private name resolves to it.
  it("refuses a listed name that resolves to Azure's never-reach address", async () => {
    const { port } = await site();
    const { guard, connects, refused } = await guarded(
      {
        "azure.corp.example": ["168.63.129.16", "::ffff:168.63.129.16", "64:ff9b::a83f:8110"],
      },
      port,
      [".corp.example"],
    );
    expect(await exchange(guard, connectTo("azure.corp.example:443", guard))).toMatch(
      /^HTTP\/1\.1 403 /,
    );
    expect(connects).toEqual([]);
    expect(refused.map(({ host, kind, listed }) => ({ host, kind, listed }))).toEqual([
      { host: "azure.corp.example", kind: "private", listed: true },
    ]);
  });

  // INF-3116, answer 4: a listed site opens over plain http too.
  it("carries a plain http request for a listed name to the address it checked", async () => {
    const { port } = await webSite();
    const { guard, connects, lookups } = await guarded(
      { "wiki.corp.example": ["10.20.30.40"] },
      port,
      ["wiki.corp.example"],
    );
    const text = await exchange(
      guard,
      `GET http://wiki.corp.example/pages?id=7 HTTP/1.1\r\nHost: wiki.corp.example\r\n${signIn(guard)}Proxy-Connection: keep-alive\r\n\r\n`,
      { until: /proxy=none/ },
    );
    expect(text).toMatch(/^HTTP\/1\.1 200 /);
    // The site reads the request as a browser sent it, with no word of the guard's sign-in.
    expect(text).toContain("GET /pages?id=7 host=wiki.corp.example proxy=none");
    expect(lookups).toEqual(["wiki.corp.example"]);
    expect(connects).toEqual(["10.20.30.40:80"]);
  });

  it("asks a plain http request without its sign-in to sign in, resolving nothing", async () => {
    const { guard, lookups } = await guarded({ "wiki.corp.example": ["10.20.30.40"] }, undefined, [
      "wiki.corp.example",
    ]);
    const text = await exchange(
      guard,
      "GET http://wiki.corp.example/ HTTP/1.1\r\nHost: wiki.corp.example\r\n\r\n",
    );
    expect(text).toMatch(/^HTTP\/1\.1 407 /);
    expect(lookups).toEqual([]);
  });

  it("refuses a private address written out, without resolving anything", async () => {
    const { guard, lookups, connects, refused } = await guarded({});
    for (const target of ["10.0.0.7:443", "[fe80::1]:443", "127.0.0.1:5173"]) {
      expect(await exchange(guard, connectTo(target, guard)), target).toMatch(/^HTTP\/1\.1 403 /);
    }
    expect(lookups).toEqual([]);
    expect(connects).toEqual([]);
    expect(refused.map((refusal) => refusal.host)).toEqual(["10.0.0.7", "fe80::1", "127.0.0.1"]);
  });

  // An engine that sends loopback to its guard (Google Chrome, whose
  // websockets skip the request pausing) reaches only the origins its
  // browser registered: the captain chose to close that gap at the guard.
  it("carries this Mac's loopback only to a host and port its browser registered, resolving nothing", async () => {
    const echo = await site();
    const web = await webSite();
    const refused: GuardRefusal[] = [];
    const lookups: string[] = [];
    const connects: string[] = [];
    const registered = new Set([`localhost:${echo.port}`, `127.0.0.1:${web.port}`]);
    const guard = await startConnectionGuard({
      onRefused: (refusal) => refused.push(refusal),
      lookup: async (host) => {
        lookups.push(host);
        return [];
      },
      local: (host, port) => registered.has(`${host}:${port}`),
      connect: (address, port) => {
        connects.push(`${address}:${port}`);
        return netConnect({ host: address, port });
      },
    });
    open.push(guard);
    const tunnel = await exchange(guard, connectTo(`localhost:${echo.port}`, guard), {
      until: /pong/,
      afterHead: (socket) => socket.write("ping"),
    });
    expect(tunnel).toMatch(/^HTTP\/1\.1 200 Connection Established\r\n\r\n/);
    expect(tunnel.endsWith("pong")).toBe(true);
    const page = await exchange(
      guard,
      `GET http://127.0.0.1:${web.port}/live HTTP/1.1\r\nHost: 127.0.0.1:${web.port}\r\n${signIn(guard)}\r\n`,
      { until: /proxy=none/ },
    );
    expect(page).toMatch(/^HTTP\/1\.1 200 /);
    expect(page).toContain(`GET /live host=127.0.0.1:${web.port} proxy=none`);
    expect(connects).toEqual([`127.0.0.1:${echo.port}`, `127.0.0.1:${web.port}`]);
    // Another port on this Mac, or the same one by another name, is refused undialed.
    for (const target of [
      `127.0.0.1:${echo.port}`,
      `localhost:${web.port}`,
      `[::1]:${echo.port}`,
    ]) {
      expect(await exchange(guard, connectTo(target, guard)), target).toMatch(/^HTTP\/1\.1 403 /);
    }
    expect(
      await exchange(
        guard,
        `GET http://localhost:${echo.port + 1}/ HTTP/1.1\r\nHost: localhost\r\n${signIn(guard)}\r\n`,
      ),
    ).toMatch(/^HTTP\/1\.1 403 /);
    expect(connects).toHaveLength(2);
    expect(lookups).toEqual([]);
    expect(refused.map(({ host, kind }) => `${kind} ${host}`)).toEqual([
      "private 127.0.0.1",
      "private localhost",
      "private ::1",
      "private localhost",
    ]);
  });

  // INF-18976's goal: a contained task's "browser opens a page inside", where this computer may
  // serve another program on the same port.
  it("carries a registered port into the task's container, and to this computer only where it serves the port itself", async () => {
    const here = await webSite();
    const project = await webSite();
    const containers = await webSite();
    const asked: number[] = [];
    const guard = await startConnectionGuard({
      onRefused: () => undefined,
      local: (_host, port) => port !== containers.port,
      inside: (port) =>
        port === project.port
          ? undefined
          : netConnect({ host: "127.0.0.1", port: containers.port }).on("connect", () =>
              asked.push(port),
            ),
    });
    open.push(guard);
    const get = (port: number) =>
      exchange(
        guard,
        `GET http://127.0.0.1:${port}/ HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n${signIn(guard)}\r\n`,
        { until: /proxy=none/ },
      );
    expect(await get(here.port)).toMatch(/^HTTP\/1\.1 200 /);
    expect(await get(project.port)).toMatch(/^HTTP\/1\.1 200 /);
    expect(asked).toEqual([here.port]);
    // A port its browser did not register is refused inside as well.
    expect(await get(containers.port)).toMatch(/^HTTP\/1\.1 403 /);
    expect(asked).toEqual([here.port]);
  });

  it("drops the browser's request when the server it reached drops the connection or nothing listens, never answering for it", async () => {
    const dropping = createHttpServer((request) => request.socket.destroy());
    await new Promise<void>((resolve) => dropping.listen(0, "127.0.0.1", resolve));
    open.push({ close: () => dropping.close() });
    const port = (dropping.address() as { port: number }).port;
    const guard = await startConnectionGuard({
      onRefused: () => undefined,
      local: (host, asked) => host === "127.0.0.1" && asked === port,
    });
    open.push(guard);
    const answer = await exchange(
      guard,
      `GET http://127.0.0.1:${port}/failed HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n${signIn(guard)}\r\n`,
    );
    expect(answer).toBe("");
    // A registered port with nothing listening reads the same way.
    dropping.close();
    await new Promise((resolve) => dropping.once("close", resolve));
    const down = await exchange(
      guard,
      `GET http://127.0.0.1:${port}/ HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n${signIn(guard)}\r\n`,
    );
    expect(down).toBe("");
  });

  it("says when a name was not found or its server did not answer", async () => {
    const { guard, refused } = await guarded({ "down.example": ["93.184.215.14"] });
    expect(await exchange(guard, connectTo("nowhere.example:443", guard))).toMatch(
      /^HTTP\/1\.1 502 /,
    );
    expect(await exchange(guard, connectTo("down.example:443", guard))).toMatch(/^HTTP\/1\.1 502 /);
    expect(refused).toEqual([
      { host: "nowhere.example", kind: "unresolved", answers: [] },
      {
        host: "down.example",
        kind: "unreachable",
        answers: [{ address: "93.184.215.14", kind: "public" }],
      },
    ]);
  });

  it("says when the network has no route to any of a name's addresses, as with IPv6 alone", async () => {
    const refused: GuardRefusal[] = [];
    const guard = await startConnectionGuard({
      onRefused: (refusal) => refused.push(refusal),
      lookup: hostsLookup({
        "v6only.example": ["2606:4700:10::6814:2011"],
        "down.example": ["93.184.215.14"],
      }),
      // A network with no IPv6 answers at once that it has no route there;
      // a public IPv4 server here refuses the connection.
      connect: (address) => {
        const socket = new PassThrough();
        const code = address.includes(":") ? "ENETUNREACH" : "ECONNREFUSED";
        setImmediate(() => socket.emit("error", Object.assign(new Error(code), { code })));
        return socket;
      },
    });
    open.push(guard);
    for (const name of ["v6only.example", "down.example"]) {
      expect(await exchange(guard, connectTo(`${name}:443`, guard))).toMatch(/^HTTP\/1\.1 502 /);
    }
    expect(refused).toEqual([
      {
        host: "v6only.example",
        kind: "unreachable",
        answers: [{ address: "2606:4700:10::6814:2011", kind: "public" }],
        noRoute: true,
      },
      {
        host: "down.example",
        kind: "unreachable",
        answers: [{ address: "93.184.215.14", kind: "public" }],
      },
    ]);
  });

  it("carries no plain request, even signed in", async () => {
    const { guard, lookups } = await guarded({ "skyfare.example": ["93.184.215.14"] });
    const text = await exchange(
      guard,
      `GET http://skyfare.example/ HTTP/1.1\r\nHost: skyfare.example\r\n${signIn(guard)}\r\n`,
    );
    expect(text).toMatch(/^HTTP\/1\.1 403 /);
    expect(lookups).toEqual([]);
  });

  it("ends its open tunnels and stops listening when its browser closes", async () => {
    const { port } = await site();
    const { guard } = await guarded({ "skyfare.example": ["93.184.215.14"] }, port);
    const tunnel = exchange(guard, connectTo("skyfare.example:443", guard), {
      afterHead: () => guard.close(),
    });
    expect(await tunnel).toMatch(/^HTTP\/1\.1 200 /);
    const refused = await new Promise<string>((resolve) => {
      const socket = netConnect({ host: guard.host, port: guard.port });
      socket.on("error", (error: NodeJS.ErrnoException) => resolve(error.code ?? "error"));
      socket.on("connect", () => {
        socket.destroy();
        resolve("connected");
      });
    });
    expect(refused).toBe("ECONNREFUSED");
  });
});

/**
 * Intent: the captain's approved plan for Open over http (INF-8676, part 2):
 * the guard forwards plain http for an allowed name to its public answers
 * only, never a private one.
 */
describe('Open over http through the guard (docs/task-browser.md, "Open over http")', () => {
  const get = (guard: ConnectionGuardHandle, host: string, path = "/") =>
    `GET http://${host}${path} HTTP/1.1\r\nHost: ${host}\r\n${signIn(guard)}\r\n`;

  it("carries plain http for an allowed host and port to the public answer it checked", async () => {
    const { port } = await webSite();
    const { guard, connects } = await guarded(
      { "plain.example": ["10.1.2.3", "93.184.215.14"] },
      port,
      [],
      ["plain.example:80"],
    );
    const text = await exchange(guard, get(guard, "plain.example", "/verify?code=1"), {
      until: /proxy=none/,
    });
    expect(text).toMatch(/^HTTP\/1\.1 200 /);
    expect(text).toContain("GET /verify?code=1 host=plain.example proxy=none");
    // The private answer comes first and is skipped, never dialed.
    expect(connects).toEqual(["93.184.215.14:80"]);
  });

  it("refuses an allowed name whose only answers are private, before any connection", async () => {
    const { port } = await webSite();
    const { guard, connects, refused } = await guarded(
      { "plain.example": ["127.0.0.1", "192.168.1.1", "169.254.169.254"] },
      port,
      [],
      ["plain.example:80"],
    );
    expect(await exchange(guard, get(guard, "plain.example"))).toMatch(/^HTTP\/1\.1 403 /);
    expect(connects).toEqual([]);
    expect(refused).toMatchObject([{ host: "plain.example", kind: "private" }]);
  });

  it("refuses another port of the allowed name and a name not allowed, resolving nothing", async () => {
    const { guard, lookups } = await guarded(
      { "plain.example": ["93.184.215.14"], "other.example": ["93.184.215.15"] },
      undefined,
      [],
      ["plain.example:80"],
    );
    for (const host of ["plain.example:8080", "other.example"]) {
      expect(await exchange(guard, get(guard, host)), host).toMatch(/^HTTP\/1\.1 403 /);
    }
    expect(lookups).toEqual([]);
  });

  it("ends a connection the allowance carried once the allowance goes", async () => {
    // A server that answers with its head and keeps the body open, as a long page does.
    const server = createHttpServer((_request, response) => {
      response.writeHead(200, { "content-type": "text/plain" });
      response.write("streaming");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    open.push({ close: () => server.closeAllConnections() });
    open.push({ close: () => server.close() });
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const allowed = ["plain.example:80"];
    const { guard } = await guarded({ "plain.example": ["93.184.215.14"] }, port, [], allowed);
    const text = await exchange(guard, get(guard, "plain.example"), {
      afterHead: () => {
        // Return control takes the allowance back while the page is still loading.
        allowed.length = 0;
        guard.recheck?.();
      },
    });
    expect(text).toMatch(/^HTTP\/1\.1 200 /);
    expect(await exchange(guard, get(guard, "plain.example"))).toMatch(/^HTTP\/1\.1 403 /);
  });

  /**
   * Formal verification, bounded check: for every list of one to three
   * answers drawn from the kinds a name server gives, an allowed name's plain
   * http is dialed only at its public answers, IPv6 and IPv4 taking turns
   * (outside request #2882), and refused with no dial when it has none.
   */
  it("dials only public answers, IPv6 and IPv4 in turns, for every answer list up to three long", async () => {
    const kinds: Record<string, "public" | "never"> = {
      "93.184.215.14": "public",
      "2606:2800:220:1:248:1893:25c8:1946": "public",
      "10.1.2.3": "never",
      "192.168.1.1": "never",
      "172.16.0.9": "never",
      "127.0.0.1": "never",
      "::1": "never",
      "169.254.169.254": "never",
      "fd00:ec2::254": "never",
      "::ffff:10.0.0.1": "never",
      "100.64.0.1": "never",
      "0.0.0.0": "never",
      "203.0.113.5": "never",
    };
    const addresses = Object.keys(kinds);
    const lists: string[][] = [];
    for (const a of addresses) {
      lists.push([a]);
      for (const b of addresses) {
        lists.push([a, b]);
        for (const c of addresses) lists.push([a, b, c]);
      }
    }
    let answer: string[] = [];
    const connects: string[] = [];
    const guard = await startConnectionGuard({
      onRefused: () => undefined,
      insecure: (host, port) => host === "plain.example" && port === 80,
      lookup: async () => answer,
      // Every dial fails at once, so the guard tries each answer it may reach in turn.
      connect: (address, port) => {
        connects.push(`${address}:${port}`);
        const socket = new PassThrough();
        setImmediate(() =>
          socket.emit("error", Object.assign(new Error("refused"), { code: "ECONNREFUSED" })),
        );
        return socket;
      },
    });
    open.push(guard);
    for (const list of lists) {
      answer = list;
      connects.length = 0;
      const text = await exchange(guard, get(guard, "plain.example"));
      const reachable = list.filter((address) => kinds[address] === "public");
      expect(connects, list.join(",")).toEqual(
        inTurns(reachable).map((address) => `${address}:80`),
      );
      expect(text, list.join(",")).toMatch(
        reachable.length === 0 ? /^HTTP\/1\.1 403 / : /^HTTP\/1\.1 502 /,
      );
    }
    expect(lists).toHaveLength(13 + 13 ** 2 + 13 ** 3);
  }, 120_000);
});

/**
 * Intent: outside request #2882, where a network hands out IPv6 addresses
 * and drops their traffic, so a site with several of them never opened; and
 * the rules its reproduction (INF-19503, section 5) says a fix must hold.
 *
 * The guard, its server and the browser's end are real. The addresses are
 * stand-ins that connect or fail at a moment of a clock the test moves by
 * hand, so no case waits and none depends on how fast a computer is.
 */
describe("a name with several addresses, dialed through the guard", () => {
  /** What an address does once dialed: at `at` milliseconds it connects, or fails with `code`. */
  type Behaviour = { at: number; code?: string };
  type Try = {
    address: string;
    /** When it was dialed and when the guard closed it, on the test's clock. */
    at: number;
    closedAt?: number;
    closed: Promise<void>;
    /** What the browser wrote reached it, which it echoes. */
    carried: boolean;
  };

  const SIX = ["2606:4700:20::6814:2010", "2606:4700:20::6814:2011", "2606:4700:20::6814:2012"];
  const FOUR = ["93.184.215.14", "93.184.215.15", "93.184.215.16"];
  /** How long an address has to answer in. */
  const OWN_TIME = 10_000;
  /** Silent for its own ten seconds; it connects just after, while a later address may still be trying. */
  const DROPPED: Behaviour = { at: 10_100 };
  const ANSWERS: Behaviour = { at: 0 };

  afterEach(() => {
    vi.useRealTimers();
  });

  /** Lets everything due at this moment of the clock happen. */
  const breathe = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

  /** Moves the clock one timer at a time until `there`, letting each one's effects land before the next. */
  async function advance(there: () => boolean): Promise<void> {
    await breathe();
    while (!there()) {
      vi.advanceTimersToNextTimer();
      await breathe();
    }
  }
  const runOut = (): Promise<void> => advance(() => vi.getTimerCount() === 0);
  async function pass(ms: number): Promise<void> {
    let passed = false;
    setTimeout(() => {
      passed = true;
    }, ms);
    await advance(() => passed);
  }

  async function several(
    addresses: () => string[],
    behaviour: (address: string) => Behaviour,
    options: { listed?: () => boolean; insecure?: () => boolean } = {},
  ) {
    vi.useFakeTimers({ now: 0, toFake: ["setTimeout", "clearTimeout", "Date"] });
    const tries: Try[] = [];
    const refused: GuardRefusal[] = [];
    let heard = (): void => undefined;
    const guard = await startConnectionGuard({
      onRefused: (refusal) => refused.push(refusal),
      lookup: async () => addresses(),
      ...options,
      connect: (address) => {
        let ended = (): void => undefined;
        const entry: Try = {
          address,
          at: Date.now(),
          closed: new Promise((resolve) => {
            ended = resolve;
          }),
          carried: false,
        };
        const socket = new Duplex({
          read: () => undefined,
          write(chunk, _encoding, done) {
            entry.carried = true;
            this.push(chunk);
            done();
          },
          destroy(error, done) {
            entry.closedAt = Date.now();
            ended();
            done(error);
          },
        });
        const { at, code } = behaviour(address);
        const act = (): void => {
          if (code === undefined) socket.emit("connect");
          else socket.emit("error", Object.assign(new Error(code), { code }));
        };
        if (at === 0) process.nextTick(act);
        else setTimeout(act, at);
        tries.push(entry);
        heard();
        return socket;
      },
    });
    open.push(guard);
    /** Settles at the next dial, since the request reaches the guard in real time. */
    const dialed = (): Promise<void> =>
      new Promise((resolve) => {
        heard = resolve;
      });
    return { guard, tries, refused, dialed };
  }

  /** Opens a tunnel, writes "ping" through it once it is up, and answers what came back. */
  const tunnel = (guard: ConnectionGuardHandle): Promise<string> =>
    exchange(guard, connectTo("many.example:443", guard), {
      until: /ping$/,
      afterHead: (socket) => socket.write("ping"),
    });

  /** Every list of one to three of the choices. */
  function upToThree<T>(choices: readonly T[]): T[][] {
    const one = choices.map((choice) => [choice]);
    const two = one.flatMap((list) => choices.map((choice) => [...list, choice]));
    return [...one, ...two, ...two.flatMap((list) => choices.map((choice) => [...list, choice]))];
  }
  /** Three different addresses of the two kinds, in the order the resolver gives them. */
  const named = (kinds: readonly ("six" | "four")[]): string[] =>
    kinds.map((kind, index) => (kind === "six" ? SIX : FOUR)[index] ?? "");

  it("dials IPv4 a quarter second after the first of eight dropped IPv6 addresses", async () => {
    const eight = Array.from({ length: 8 }, (_, index) => `2606:4700:20::6814:20${10 + index}`);
    const { guard, tries, dialed } = await several(
      () => [...eight, "93.184.215.14"],
      (address) => (address.includes(":") ? DROPPED : ANSWERS),
    );
    const first = dialed();
    const answer = tunnel(guard);
    await first;
    await runOut();
    expect(await answer).toMatch(/^HTTP\/1\.1 200 /);
    expect(tries.map(({ address, at }) => [address, at])).toEqual([
      ["2606:4700:20::6814:2010", 0],
      ["93.184.215.14", 250],
    ]);
  });

  /**
   * Formal verification, bounded check: for every list of one to three
   * addresses of either kind, each connecting or failing in every way below,
   *
   * 1. the next address is dialed a quarter second after the last, or at
   *    once when one fails, IPv6 and IPv4 in turns;
   * 2. the first to answer carries the page alone: every other try is closed
   *    by then, nothing is dialed after, and a later answer is never used;
   * 3. an address keeps its own ten seconds while nothing else answers;
   * 4. the name reads as having no route only when every address had none.
   */
  it("gives the page the first address to answer and closes every other, for every list up to three long", async () => {
    const behaviours: Behaviour[] = [
      ANSWERS,
      { at: 400 },
      { at: 9_000 },
      DROPPED,
      { at: 0, code: "ENETUNREACH" },
      { at: 400, code: "ECONNREFUSED" },
    ];
    const cases = upToThree(
      (["six", "four"] as const).flatMap((kind) => behaviours.map((does) => ({ kind, does }))),
    );
    let does = new Map<string, Behaviour>();
    const { guard, tries, refused, dialed } = await several(
      () => [...does.keys()],
      (address) => does.get(address) ?? DROPPED,
    );
    for (const list of cases) {
      const addresses = named(list.map(({ kind }) => kind));
      does = new Map(addresses.map((address, index) => [address, list[index]?.does ?? DROPPED]));
      tries.length = 0;
      refused.length = 0;
      const start = Date.now();
      const first = dialed();
      const answer = tunnel(guard);
      await first;
      await runOut();
      const text = await answer;

      const label = list
        .map(({ kind, does: { at, code } }) => `${kind} ${code ?? "connects"} ${at}`)
        .join(", ");
      const ends = tries.map(({ address, at }) => {
        const { at: after, code } = does.get(address) ?? DROPPED;
        const answers = code === undefined && after < OWN_TIME;
        return {
          answersAt: answers ? at + after : Number.POSITIVE_INFINITY,
          failsAt: answers ? Number.POSITIVE_INFINITY : at + Math.min(after, OWN_TIME),
        };
      });
      const won = Math.min(...ends.map(({ answersAt }) => answersAt));
      const winner = ends.findIndex(
        ({ answersAt }) => answersAt === won && won < Number.POSITIVE_INFINITY,
      );

      const turns = inTurns(addresses);
      expect(
        tries.map(({ address }) => address),
        label,
      ).toEqual(turns.slice(0, tries.length));
      for (const [index, { at }] of tries.entries()) {
        const last = tries[index - 1];
        // A failure at or before the last dial already had its own next dial.
        const failures = ends
          .slice(0, index)
          .filter(({ failsAt }, earlier) => earlier === index - 1 || failsAt > (last?.at ?? 0))
          .map(({ failsAt }) => failsAt);
        expect(at, `${label}: dial ${index + 1}`).toBe(
          last ? Math.min(last.at + 250, ...failures) : start,
        );
      }
      if (winner >= 0) {
        expect(text, label).toMatch(/^HTTP\/1\.1 200 .*ping$/s);
        expect(
          tries.map(({ carried }) => carried),
          label,
        ).toEqual(tries.map((_, index) => index === winner));
        expect(Math.max(...tries.map(({ at }) => at)), label).toBeLessThanOrEqual(won);
        expect(refused, label).toEqual([]);
      } else {
        expect(text, label).toMatch(/^HTTP\/1\.1 502 /);
        expect(tries, label).toHaveLength(list.length);
        const noRoute = list.every(({ does: { code } }) => code === "ENETUNREACH");
        expect(refused, label).toEqual([
          {
            host: "many.example",
            kind: "unreachable",
            answers: addresses.map((address) => ({ address, kind: "public" })),
            ...(noRoute ? { noRoute: true } : {}),
          },
        ]);
      }
      for (const [index, { closedAt }] of tries.entries()) {
        if (index === winner) continue;
        expect(closedAt, `${label}: close ${index + 1}`).toBe(
          Math.min(won, ends[index]?.failsAt ?? 0),
        );
      }
    }
    expect(cases).toHaveLength(12 + 12 ** 2 + 12 ** 3);
  }, 20_000);

  /**
   * Formal verification, bounded check: whichever moment the browser lets go
   * of a connection or its guard closes, for every mix of one to three
   * dropped addresses, over a tunnel or plain http, every try ends then,
   * nothing is dialed after, and nothing is said of the site.
   */
  it("ends every try and dials nothing more once the browser lets go or its guard closes", async () => {
    let cases = 0;
    for (const kinds of upToThree(["six", "four"] as const)) {
      for (const moment of [100, 300, 600, 9_900]) {
        for (const over of ["a tunnel", "plain http"]) {
          for (const ending of ["the browser lets go", "the guard closes"]) {
            const label = `${kinds.join(", ")}: ${ending} of ${over} at ${moment}`;
            const { guard, tries, refused, dialed } = await several(
              () => named(kinds),
              () => DROPPED,
              { insecure: () => true },
            );
            const first = dialed();
            const browser = netConnect({ host: guard.host, port: guard.port });
            open.push({ close: () => browser.destroy() });
            browser.on("error", () => undefined);
            browser.write(
              over === "a tunnel"
                ? connectTo("many.example:443", guard)
                : `GET http://many.example/ HTTP/1.1\r\nHost: many.example\r\n${signIn(guard)}\r\n`,
            );
            await first;
            await pass(moment);
            const before = tries.length;
            if (ending === "the guard closes") guard.close();
            else browser.destroy();
            await Promise.all(tries.map(({ closed }) => closed));
            await runOut();
            expect(
              tries.map(({ closedAt }) => closedAt),
              label,
            ).toEqual(Array.from({ length: before }, () => moment));
            expect(refused, label).toEqual([]);
            cases += 1;
          }
        }
      }
    }
    expect(cases).toBe((2 + 2 ** 2 + 2 ** 3) * 4 * 2 * 2);
  }, 20_000);

  it.each([
    { what: "a private site's Remove", addresses: ["fd00::7", "10.20.30.40"], port: 443 },
    { what: "the end of Open over http", addresses: [SIX[0] ?? "", FOUR[0] ?? ""], port: 80 },
  ])(
    "refuses the page whichever address answers after $what, and closes both",
    async ({ addresses, port }) => {
      for (const answering of addresses) {
        let allowed = true;
        const { guard, tries, dialed } = await several(
          () => addresses,
          (address) => (address === answering ? { at: 400 } : DROPPED),
          port === 443 ? { listed: () => allowed } : { insecure: () => allowed },
        );
        const first = dialed();
        const answer =
          port === 443
            ? tunnel(guard)
            : exchange(
                guard,
                `GET http://many.example/ HTTP/1.1\r\nHost: many.example\r\n${signIn(guard)}\r\n`,
              );
        await first;
        await pass(300);
        allowed = false;
        guard.recheck?.();
        await runOut();
        expect(await answer, answering).toMatch(/^HTTP\/1\.1 403 /);
        await Promise.all(tries.map(({ closed }) => closed));
        expect(
          tries.map(({ address, carried }) => [address, carried]),
          answering,
        ).toEqual(addresses.map((address) => [address, false]));
      }
    },
  );
});
