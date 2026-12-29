import { createServer, type Server } from "node:http";
import { type AddressInfo, connect } from "node:net";
import { join } from "node:path";
import { type ConnectionGuardHandle, startConnectionGuard } from "@core/browser/connectionGuard";
import { decidePageRequest, opensAnotherApp } from "@core/browser/destinations";
import type { HostBrowserOpen, HostBrowserPage } from "@core/host";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { chromiumTempEnv } from "../../../../tests/helpers/browserChromiumTemp";
import { chrome, NO_CLIPBOARD } from "../../../../tests/helpers/chromeEngineSite";
import { scratchDir } from "../../../../tests/helpers/scratchDirs";
import { type ChromeEngine, createChromeEngine } from "./chromeEngine";

/**
 * A sign-in page's call to a program on this computer in Google Chrome as
 * the task browser's engine (docs/task-browser.md, "A program on the
 * browser's computer"), driven for real: the Chrome installed on this
 * computer, a local site, a program on another port, and the browser's own
 * connection guard. A computer without Chrome has nothing to drive, so the
 * file is a probe.
 */

vi.setConfig({ testTimeout: 15_000 });

/** A name off this computer the guard resolves to a stand-in address, which it reaches on loopback. */
const PUBLIC_NAME = "shop.example.com";
const PUBLIC_ADDRESS = "93.184.215.14";
const TREE = `const q = new URLSearchParams(location.search);
const me = q.get('me') || 'top';
const at = { A: 'http://${PUBLIC_NAME}:' + location.port, B: 'http://localhost:' + location.port };
const child = { top: 'f1', f1: 'f2' }[me];
if (child) {
  const frame = document.createElement('iframe');
  q.set('me', child);
  frame.src = at[q.get(child)] + '/node?' + q;
  document.body.append(frame);
}
const windows = { top: () => top, f1: () => top.frames[0], f2: () => top.frames[0].frames[0] };
addEventListener('message', (event) => {
  if (event.data === 'loaded') windows[q.get('mover')]().postMessage('go', '*');
  else if (event.data === 'go') {
    try {
      windows[q.get('target')]().location = q.get('to');
      top.postMessage('moved', '*');
    } catch {
      top.postMessage('refused', '*');
    }
  } else if (me === 'top') s.textContent = 'case ' + event.data;
});
if (me === 'f2') top.postMessage('loaded', '*');`;
const PROBE = `fetch('http://127.0.0.1:' + location.hash.slice(1) + '/probe').then((answer) => 'probe ' + answer.status, () => 'probe refused')
  .then((words) => { document.getElementById('probe').textContent = words; });`;
const PAGES: Record<string, string> = {
  "/authenticator": `<!doctype html><title>Verify</title><p id="probe">probe waiting</p><script>${PROBE}</script>`,
  "/framed": `<!doctype html><title>Verify</title><p id="probe">probe waiting</p><iframe id="f"></iframe><script>
f.src = 'http://localhost:' + location.port + '/frame' + location.hash;
${PROBE}</script>`,
  // The frame moves once each of its calls has its answer: a move ends its
  // workers, and on a slow computer they may not have called yet.
  "/frame": `<!doctype html><title>Frame</title><iframe id="n"></iframe><script>
const port = location.hash.slice(1);
const waiting = new Set(['nested', 'dedicated', 'shared', 'frame-fetch']);
const answered = (call) => {
  waiting.delete(call);
  if (waiting.size === 0) location.href = 'http://127.0.0.1:' + port + '/frame-move';
};
const workers = new BroadcastChannel('answered');
workers.onmessage = (event) => answered(event.data);
n.onload = () => answered('nested');
n.src = 'http://127.0.0.1:' + port + '/nested';
new Worker('/worker.js?' + port + '&dedicated');
new SharedWorker('/worker.js?' + port + '&shared');
fetch('http://127.0.0.1:' + port + '/frame-fetch').catch(() => undefined).then(() => answered('frame-fetch'));</script>`,
  "/app-top": `<!doctype html><title>Verify</title><iframe id="o"></iframe><script>
o.src = 'http://localhost:' + location.port + '/app-other';
const f = document.createElement('iframe'); f.setAttribute('src', 'msauth://top-frame'); document.body.append(f);</script>`,
  "/app-other": `<!doctype html><title>Ad</title><iframe src="msauth://other-markup"></iframe><iframe src="/app-redirect"></iframe><script>
setTimeout(() => { location.href = 'msauth://other-script'; }, 300);</script>`,
  // A frame of another site filling the page, whose `target=_top` link moves
  // the whole page. Its links use a scheme no app claims: Chrome then asks
  // nothing that would take the page's input, whatever apps the computer has.
  "/app-whole": `<!doctype html><title>Verify</title><style>body{margin:0}iframe{position:fixed;inset:0;width:100%;height:100%;border:0}</style><p id="s">ad waiting</p><iframe id="o"></iframe><script>
const ad = 'http://localhost:' + location.port;
addEventListener('message', (event) => { if (event.origin === ad) s.textContent = 'ad ' + event.data; });
o.src = ad + '/app-ad' + location.search;</script>`,
  "/app-ad": `<!doctype html><title>Ad</title><style>body{margin:0}a{display:block;height:100vh}</style>
<a id="a" target="_top">Open</a><script>
a.href = location.search === '?redirect' ? '/app-redirect-top' : 'stand-in-authenticator://other-top';
requestAnimationFrame(() => requestAnimationFrame(() => parent.postMessage('drawn', '*')));</script>`,
  // A page, its frame f1 and f1's frame f2, each frame of the site its query
  // names (A the page's, B another); once f2 has loaded, the query's mover
  // moves its target to an app link, and the page shows whether Chrome let it.
  "/tree": `<!doctype html><title>Tree</title><p id="s">case waiting</p><script>${TREE}</script>`,
  "/node": `<!doctype html><title>Node</title><body><script>${TREE}</script>`,
  // Opens the pages its hash lists, one on each press, as a site does.
  "/opens": `<!doctype html><title>Opener</title><style>body{margin:0}button{width:100vw;height:100vh}</style><button>Open</button><script>
const next = location.hash.slice(1).split(',').map(decodeURIComponent);
document.querySelector('button').onclick = () => window.open(next.shift());</script>`,
  // Sends the calls its query lists, each a way and an address, then goes as the query says.
  "/sends": `<!doctype html><title>Sends</title><script>
const q = new URLSearchParams(location.search);
const ways = {
  read: (to) => fetch(to, { mode: 'no-cors', keepalive: true }),
  post: (to) => fetch(to, { mode: 'no-cors', keepalive: true, method: 'POST', body: 'x', referrerPolicy: 'no-referrer' }),
  beacon: (to) => navigator.sendBeacon(to, 'x'),
};
const send = () => q.getAll('call').forEach((call) => {
  const [way, to] = call.split(' ');
  ways[way](to);
});
const go = {
  closes: () => { send(); close(); },
  'leaves and closes': () => { addEventListener('pagehide', send); location.href = '/closes'; },
  'keeps busy and closes': () => { send(); const until = Date.now() + 1000; while (Date.now() < until); close(); },
  stays: send,
}[q.get('then')];
addEventListener('load', () => setTimeout(go, 100));</script>`,
  "/closes": `<!doctype html><title>Closes</title><script>close()</script>`,
};
const WORKER = `const [port, path] = location.search.slice(1).split('&');
fetch('http://127.0.0.1:' + port + '/' + path).catch(() => undefined)
  .then(() => new BroadcastChannel('answered').postMessage(path));`;

const site = { server: undefined as Server | undefined, port: 0 };
const openedPorts = new Set<number>();
/** Each address the site's `/sends-on` answered with. */
const sentOn = new Set<string>();
const engines: ChromeEngine[] = [];
const guards: ConnectionGuardHandle[] = [];

beforeAll(async () => {
  const server = createServer((request, response) => {
    const path = (request.url ?? "/").split("?")[0] ?? "/";
    // A site's own address that sends a call on once the page that made it is long closed.
    if (path === "/sends-on") {
      const location = URL.parse(request.url ?? "", "http://site")?.searchParams.get("to") ?? "";
      setTimeout(() => {
        response.writeHead(302, { location });
        response.end();
        sentOn.add(location);
      }, 600);
      return;
    }
    if (path === "/app-redirect" || path === "/app-redirect-top") {
      response.writeHead(302, {
        location:
          path === "/app-redirect"
            ? "msauth://other-redirect"
            : "stand-in-authenticator://other-top-redirect",
      });
      response.end();
      return;
    }
    if (path === "/worker.js") {
      response.writeHead(200, { "content-type": "text/javascript" });
      response.end(WORKER);
      return;
    }
    response.writeHead(200, { "content-type": "text/html" });
    response.end(PAGES[path] ?? "<!doctype html><title>Other</title>");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  site.server = server;
  site.port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>((resolve) => site.server?.close(() => resolve()) ?? resolve());
});

afterEach(async () => {
  await Promise.all(engines.splice(0).map((engine) => engine.stop()));
  for (const guard of guards.splice(0)) guard.close();
  openedPorts.clear();
  sentOn.clear();
});

function engine(): ChromeEngine {
  const dir = scratchDir("chrome-reach-");
  const made = createChromeEngine({
    executable: () => chrome,
    platform: process.platform,
    profileDir: join(dir, "profile"),
    downloadsDir: join(dir, "downloads"),
    env: chromiumTempEnv,
    clipboard: NO_CLIPBOARD,
    log: () => undefined,
  });
  engines.push(made);
  return made;
}

async function opening(
  allow: HostBrowserOpen["allow"],
): Promise<{ open: HostBrowserOpen; asks: string[] }> {
  const asks: string[] = [];
  const guard = await startConnectionGuard({
    onRefused: () => undefined,
    lookup: async (host) => (host === PUBLIC_NAME ? [PUBLIC_ADDRESS] : []),
    listed: (host) => host === PUBLIC_NAME,
    local: (_host, port) => port === site.port || openedPorts.has(port),
    // Every stand-in listens at 127.0.0.1, whichever of this computer's addresses a page wrote.
    connect: (address, port) => connect(address === PUBLIC_ADDRESS ? site.port : port, "127.0.0.1"),
  });
  guards.push(guard);
  const open: HostBrowserOpen = {
    onNavigated: () => undefined,
    onLoadFailed: () => undefined,
    onDialog: async () => ({ accept: false }),
    onFileChooser: () => undefined,
    onPicker: () => undefined,
    onPopup: () => undefined,
    onPageError: () => undefined,
    onConsole: () => undefined,
    onNetwork: () => undefined,
    onGone: () => undefined,
    onClosed: () => undefined,
    onAsk: async ({ kind }) => {
      asks.push(kind);
      return false;
    },
    viewport: { width: 1280, height: 800 },
    proxy: {
      host: guard.host,
      port: guard.port,
      username: guard.username,
      password: guard.password,
    },
    allow,
    onRefused: () => undefined,
    onDownload: () => undefined,
  };
  return { open, asks };
}

/** A program listening on a port of this computer, such as a sign-in app: each path it was asked for, with the page's origin. */
async function program(): Promise<{ port: number; heard: string[]; close: () => void }> {
  const heard: string[] = [];
  const server = createServer((request, response) => {
    heard.push(`${request.url} ${request.headers.origin ?? "no origin"}`);
    response.setHeader("access-control-allow-origin", "*");
    response.end("{}");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { port: (server.address() as AddressInfo).port, heard, close: () => server.close() };
}

async function until<T>(read: () => T | undefined | Promise<T | undefined>): Promise<T> {
  for (let round = 0; round < 100; round++) {
    const value = await read();
    if (value !== undefined && value !== false) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("the page never showed it");
}

async function textOf(page: HostBrowserPage, words: string): Promise<string | undefined> {
  const nodes = await page.nodes();
  return nodes.find((node) => node.name.includes(words))?.name;
}

describe.skipIf(!chrome)("a program on this computer in Google Chrome", () => {
  /**
   * Intent: the captain's ask to bring back Allow once for a sign-in's call
   * to a desktop authenticator: in Chrome, a public page's call to a
   * program on this computer reaches it only once the browser's guard
   * carries that port, and Chrome's own local network permission is never
   * what decides.
   */
  it("lets a public page reach a program on this computer only at a port the guard carries, never asking for local network access", async () => {
    const listening = await program();
    try {
      const { open, asks } = await opening(() => true);
      const page = await engine().open(open);
      await page.load(`http://${PUBLIC_NAME}:${site.port}/authenticator#${listening.port}`);
      expect(await until(() => textOf(page, "probe r"))).toBe("probe refused");
      openedPorts.add(listening.port);
      await page.reload();
      expect(await until(() => textOf(page, "probe 2"))).toBe("probe 200");
      expect(asks).toEqual([]);
      page.close();
    } finally {
      listening.close();
    }
  });

  /**
   * Intent: the captain's choice that in Chrome, as on the built-in engine,
   * Allow once never reaches a frame from another site inside the page, nor
   * that frame's own moves and workers.
   */
  it("keeps a port Allow once let a page reach from a frame of another site inside that page, its moves and its workers", async () => {
    const listening = await program();
    const allowedPage = `http://${PUBLIC_NAME}:${site.port}`;
    const framed = `http://localhost:${site.port}`;
    try {
      const decided: string[] = [];
      const { open } = await opening((request) => {
        const at = URL.parse(request.url);
        if (at?.port !== String(listening.port)) return true;
        const { allowed } = decidePageRequest(
          request,
          new Set(),
          new Set(),
          () => false,
          new Set(),
          undefined,
          new Set([`${allowedPage} http://127.0.0.1:${listening.port}`]),
        );
        decided.push(`${at.pathname} ${request.page ?? "no page"} ${allowed}`);
        return allowed;
      });
      openedPorts.add(listening.port);
      const page = await engine().open(open);
      await page.load(`${allowedPage}/framed#${listening.port}`);
      await until(() => decided.length >= 6 || undefined);
      expect(decided.sort()).toEqual([
        `/dedicated ${framed} false`,
        `/frame-fetch ${framed} false`,
        `/frame-move ${allowedPage}/framed#${listening.port} false`,
        `/nested ${allowedPage}/framed#${listening.port} false`,
        // Chrome can pause the page's own call before or after it tells of
        // it: the core then hears the site Chrome sent with the call, or
        // the page's whole address (docs/task-browser.md).
        expect.toBeOneOf([
          `/probe ${allowedPage} true`,
          `/probe ${allowedPage}/framed#${listening.port} true`,
        ]),
        `/shared ${framed} false`,
      ]);
      // The core lets the call on before the program hears it.
      await until(() => listening.heard.length > 0 || undefined);
      expect(listening.heard).toEqual([`/probe ${allowedPage}`]);
      page.close();
    } finally {
      listening.close();
    }
  });

  /**
   * Intent: pull request #2381's need, Allow once for a sign-in page's own
   * move to an authenticator's link, with the review's finding that the
   * row names the page's site: Chrome's host names the document that made
   * each move, the page's own for the frame Okta's widget points at the
   * link, and never the page for a frame of another site inside it.
   */
  it("names the document that made each move to another app, never the page for a frame of another site", async () => {
    const top = `http://${PUBLIC_NAME}:${site.port}`;
    const other = `http://localhost:${site.port}`;
    const moves = new Set<string>();
    const { open } = await opening((request) => {
      if (!opensAnotherApp(request.url)) return true;
      moves.add(`${request.url} ${request.topLevel} ${request.page ?? "no page"}`);
      return false;
    });
    const page = await engine().open(open);
    await page.load(`${top}/app-top`);
    await until(() => moves.size >= 4 || undefined);
    expect([...moves].sort()).toEqual([
      "msauth://other-markup false no page",
      `msauth://other-redirect false ${other}/app-redirect`,
      `msauth://other-script false ${other}`,
      `msauth://top-frame false ${top}`,
    ]);
    page.close();
  });

  /**
   * Intent: the review's finding that a frame of another site could move
   * the whole page to an app link after a click, with the row naming the
   * page's site: Chrome's host never names the page as that move's maker,
   * whether the frame's `target=_top` link goes to the link or to an
   * address of its own site that redirects there.
   */
  it("never names the page as the maker of a frame of another site's move of the whole page", async () => {
    const other = `http://localhost:${site.port}`;
    const moves = new Set<string>();
    const { open } = await opening((request) => {
      if (!opensAnotherApp(request.url)) return true;
      moves.add(`${request.url} ${request.topLevel} ${request.page ?? "no page"}`);
      return false;
    });
    const chromeEngine = engine();
    for (const link of ["?direct", "?redirect"]) {
      // Chrome on Linux asks about the first link whatever apps the computer
      // has, and its question takes that page's input, so each has its own.
      const page = await chromeEngine.open(open);
      await page.load(`http://${PUBLIC_NAME}:${site.port}/app-whole${link}`);
      // Chrome hit-tests a frame of another site only once that frame has
      // drawn: a click before that reaches the page around it.
      await until(() => textOf(page, "ad drawn"));
      const before = moves.size;
      await page.click({ x: 200, y: 200 });
      await until(() => moves.size > before || undefined);
      page.close();
    }
    expect([...moves].sort()).toEqual([
      "stand-in-authenticator://other-top true no page",
      `stand-in-authenticator://other-top-redirect true ${other}/app-redirect-top`,
    ]);
  });

  /**
   * Intent: the captain's rule that only a move the sign-in page's own site
   * made raises the Allow once row, with the review's finding that a frame of
   * another site could raise it by moving a frame of the page's site it
   * embeds. A bounded check over every frame tree of the page and two nested
   * frames, each of the page's site or another, and every frame moving each
   * frame under the page: Chrome's host names as a move's maker only the
   * document that made it, or none, and names a document's move of a frame
   * of its own origin.
   */
  it("names only the document that made a frame's move to another app, in every tree of two nested frames", async () => {
    const origin = { A: `http://${PUBLIC_NAME}:${site.port}`, B: `http://localhost:${site.port}` };
    const heard = new Map<string, string[]>();
    const { open } = await opening((request) => {
      if (!opensAnotherApp(request.url)) return true;
      const at = heard.get(request.url) ?? [];
      heard.set(request.url, [...at, `${request.topLevel} ${request.page ?? "no page"}`]);
      return false;
    });
    const page = await engine().open(open);
    const wrong: string[] = [];
    const ran: string[] = [];
    for (const f1 of ["A", "B"] as const) {
      for (const f2 of ["A", "B"] as const) {
        const sites = { top: "A", f1, f2 } as const;
        for (const mover of ["top", "f1", "f2"] as const) {
          for (const target of ["f1", "f2"] as const) {
            const name = `${f1}${f2}-${mover}-${target}`.toLowerCase();
            const to = `stand-in-authenticator://${name}`;
            const query = new URLSearchParams({ f1, f2, mover, target, to });
            await page.load(`${origin.A}/tree?${query}`);
            const status = await until(async () => {
              const words = await textOf(page, "case ");
              return words === "case moved" || words === "case refused" ? words : undefined;
            });
            if (status === "case refused") {
              if (heard.has(to)) wrong.push(`${name}: Chrome refused it, yet ${heard.get(to)}`);
              continue;
            }
            ran.push(name);
            const maker = origin[sites[mover]];
            const made = await until(() => heard.get(to));
            const named =
              sites[mover] === sites[target]
                ? [`false ${maker}`]
                : [`false ${maker}`, "false no page"];
            if (made.length !== 1 || !named.includes(made[0] ?? "")) {
              wrong.push(`${name}: ${maker} made it, heard ${made.join(", ")}`);
            }
          }
        }
      }
    }
    expect(wrong).toEqual([]);
    // The review's case: a frame of another site moving the frame of the page's site it embeds.
    expect(ran).toContain("ba-f1-f2");
    page.close();
  });

  /**
   * Intent: INF-19331's review, that a site the captain never allowed reaches
   * a program by sending a call and closing its window at once, while Allow
   * once lets another site reach it; and INF-19359, the same with a call the
   * app still holds as a busy page closes. Chrome sends a page's calls on
   * once the page is gone, so only the site let through may be heard.
   */
  it("keeps a program Allow once let one site reach from every page of another site that sends a call and closes", async () => {
    const listening = await program();
    const opened = await program();
    const allowed = `http://${PUBLIC_NAME}:${site.port}`;
    const other = `http://localhost:${site.port}`;
    const at = (host: string, path: string) => `http://${host}:${listening.port}/${path}`;
    openedPorts.add(listening.port);
    openedPorts.add(opened.port);
    const allow: HostBrowserOpen["allow"] = (request) => {
      const { port, host, protocol } = URL.parse(request.url) ?? {};
      if (port !== String(listening.port) && port !== String(opened.port)) return true;
      return decidePageRequest(
        request,
        new Set([`http://127.0.0.1:${opened.port}`]),
        new Set(),
        () => false,
        new Set(),
        undefined,
        new Set([`${allowed} ${protocol}//${host}`]),
      ).allowed;
    };
    const sends = (from: string, then: string, ...calls: string[]): string =>
      `${from}/sends?${new URLSearchParams([["then", then], ...calls.map((call) => ["call", call])])}`;
    const late = at("127.0.0.1", "other-sent-on");
    const closing = [
      sends(
        other,
        "closes",
        `read ${at("127.0.0.1", "other-read")}`,
        `post ${at("127.9.8.7", "other-post")}`,
        `beacon ${at("localhost", "other-beacon")}`,
        `read ${at("app.localhost", "other-name")}`,
        `beacon ${at("[::1]", "other-six")}`,
        `read ${other}/sends-on?to=${late}`,
        `read http://127.0.0.1:${opened.port}/opened-read`,
      ),
      sends(other, "leaves and closes", `beacon ${at("127.0.0.1", "other-leaves")}`),
      sends(other, "keeps busy and closes", `read ${at("127.0.0.1", "other-busy")}`),
      sends(allowed, "closes", `beacon ${at("127.0.0.1", "allowed-beacon")}`),
    ];
    const last = sends(allowed, "stays", `read ${at("127.0.0.1", "allowed-read")}`);
    const { open } = await opening(allow);
    let closed = 0;
    open.onPopup = () => ({
      events: { ...open, onClosed: () => (closed += 1) },
      viewport: open.viewport,
      opened: () => undefined,
    });
    try {
      const page = await engine().open(open);
      await page.load(`${other}/opens#${[...closing, last].map(encodeURIComponent).join(",")}`);
      // One popup at a time: a Mac takes about a second to show and close each window, whoever waits.
      for (const [before] of closing.entries()) {
        await page.click({ x: 200, y: 200 });
        await until(() => closed > before || undefined);
      }
      await until(() => sentOn.has(late) || undefined);
      // Sent after every other call, so what Chrome let on before it is heard by then.
      await page.click({ x: 200, y: 200 });
      await until(() => listening.heard.some((each) => each.includes("allowed-read")) || undefined);
      expect(listening.heard.sort()).toEqual([
        `/allowed-beacon ${allowed}`,
        "/allowed-read no origin",
      ]);
      expect(opened.heard).toEqual(["/opened-read no origin"]);
    } finally {
      listening.close();
      opened.close();
    }
  }, 60_000);
});
