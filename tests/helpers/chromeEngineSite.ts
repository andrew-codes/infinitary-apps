import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { connect } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, vi } from "vitest";
import {
  type ConnectionGuardHandle,
  startConnectionGuard,
} from "../../src/core/browser/connectionGuard";
import type {
  HostAskKind,
  HostBrowserOpen,
  HostBrowserPage,
  HostBrowserRefusal,
  HostDialogAnswer,
  HostDownloadOutcome,
  HostPageDialog,
  HostPopup,
  InstalledBrowser,
} from "../../src/core/host";
import { type ChromeEngine, createChromeEngine } from "../../src/main/host/chrome/chromeEngine";
import { findInstalledBrowser } from "../../src/main/host/chrome/findChrome";
import { chromiumTempEnv } from "./browserChromiumTemp";
import { scratchDir } from "./scratchDirs";

/**
 * What the Chrome engine's probes share (src/main/host/chrome/
 * chromeEngine*.integration.test.ts): the Chrome installed on this computer,
 * a local site whose pages each case opens, the browser's own connection
 * guard, and the core's side of a browser as a case records it.
 */

/** This computer's own copy of an installed browser, if it has one. */
export const installed = (browser: InstalledBrowser): string | undefined =>
  findInstalledBrowser(browser, process.platform, process.env, homedir());

/** The Chrome to drive: this computer's. On Linux it needs no display, since it draws to none. */
export const chrome = installed("chrome");
/**
 * A Linux computer with no display, as the checks' machines are: a case that
 * fails there by chance for a fault of the engine's waits here for its fix.
 */
export const displaylessLinux =
  process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
export const site = { server: undefined as Server | undefined, port: 0 };
/** What the local site saw: each path it was asked for, and the headers it came with. */
export const seen: { path: string; headers?: IncomingMessage["headers"] }[] = [];
/** Connections the guard made for a browser, each to a public address it checked. */
export const guarded: string[] = [];
/** A name off this computer the guard resolves to a stand-in address, which it reaches on loopback. */
export const PUBLIC_NAME = "shop.example.com";
export const PUBLIC_ADDRESS = "93.184.215.14";
/** No page here pastes or copies: an empty clipboard that keeps nothing, so the Mac's own is never touched. */
export const NO_CLIPBOARD = {
  readText: () => "",
  keep: () => undefined,
  clear: () => undefined,
  empty: () => true,
  read: () => ({ text: "", html: "", png: "" }),
  write: () => undefined,
};

/** Each clipboard call a site makes, by where it takes the call from. */
export const CLIPBOARD_CASES = ["readText", "read", "writeText", "write"].flatMap((call) =>
  ["on the page", "in a window it opened", "in a frame inside a window it opened"].map((route) => ({
    call,
    route,
    name: `${call} ${route}`,
  })),
);

/**
 * Each case's button takes its clipboard function from the case's window or
 * frame the moment it exists, as a site reaching in before a late guard
 * would arrive, and calls it on the page's own clipboard. Each answer names
 * its press, so a later case never reads an earlier answer. A read that
 * succeeds says only "read", never what it read.
 */
const CLIPBOARD_PAGE = `<!doctype html><title>Clipboard</title><style>button{display:block;width:420px}</style>
${CLIPBOARD_CASES.map((each) => `<button data-call="${each.call}" data-route="${each.route}">${each.name}</button>`).join("")}
<button id="permissions">Read the permissions</button><p id="said">nothing answered</p><script>
let presses = 0;
const say = (name, answer) => { document.getElementById("said").textContent = name + " answered " + answer + " " + ++presses; };
const realm = (route) => {
  if (route === "on the page") return [window, () => {}];
  const w = window.open("");
  if (route === "in a window it opened") return [w, () => w.close()];
  w.document.body.appendChild(w.document.createElement("iframe"));
  return [w.frames[0], () => w.close()];
};
const words = "the site's words";
const args = { readText: [], read: [], writeText: [words], write: [[new ClipboardItem({ "text/plain": new Blob([words], { type: "text/plain" }) })]] };
for (const button of document.querySelectorAll("button[data-call]")) button.onclick = () => {
  const [from, done] = realm(button.dataset.route), call = button.dataset.call;
  new Promise((resolve) => resolve(from.Clipboard.prototype[call].apply(navigator.clipboard, args[call])))
    .then(() => (call.startsWith("read") ? "read" : "written"), (error) => "refused " + error.name)
    .then((answer) => { done(); say(button.textContent, answer); });
};
document.getElementById("permissions").onclick = async () => {
  const state = async (name) => (await navigator.permissions.query({ name })).state;
  say("Read the permissions", "read " + (await state("clipboard-read")) + " write " + (await state("clipboard-write")));
};
</script>`;

const PAGES: Record<string, string> = {
  "/": `<!doctype html><title>Sign up</title><h1>Sign up</h1>
<label>Name <input id="name"></label>
<button id="go" onclick="document.getElementById('out').textContent = 'hi ' + document.getElementById('name').value">Go</button>
<p id="out"></p>`,
  "/facts": `<!doctype html><title>Facts</title><p id="facts"></p><script>
document.getElementById('facts').textContent = JSON.stringify({
  webdriver: navigator.webdriver,
  brands: (navigator.userAgentData?.brands ?? []).map((b) => b.brand),
  ua: navigator.userAgent,
  width: innerWidth,
  height: innerHeight,
});</script>`,
  "/picture": `<!doctype html><title>Picture</title><img src="/refused.png"><img src="/allowed.png">`,
  "/dialog": `<!doctype html><title>Dialog</title><button id="ask" onclick="document.getElementById('said').textContent = String(confirm('Pay now?'))">Ask</button><p id="said"></p>`,
  "/dialogs": `<!doctype html><title>Dialogs</title><button onclick="document.getElementById('said').textContent = 'confirm ' + confirm('Are you sure you have reviewed all information?')">Confirm</button><button onclick="document.getElementById('said').textContent = 'prompt ' + prompt('Your name?', 'Sam')">Prompt</button><p id="said"></p>`,
  "/file": `<!doctype html><title>File</title><input type="file" id="f">`,
  "/clipboard": CLIPBOARD_PAGE,
  "/opens": `<!doctype html><title>Opener</title><button id="open" onclick="window.open('/second')">Open</button><button id="other" onclick="window.open('/refused-window')">Other</button>`,
  "/windows": `<!doctype html><title>Windows</title><style>button{display:block}</style><button onclick="window.open('/second')">Second page</button><button onclick="window.open('/check', 'sized', 'width=600,height=500')">Sized popup</button><button onclick="document.getElementById('said').textContent = 'answered ' + confirm('Go on?')">Confirm</button><p id="said"></p><p id="size"></p><script>document.getElementById("size").textContent = "screen " + screen.width + " by " + screen.height</script>`,
  "/webgl": `<!doctype html><title>WebGL</title><p id="said"></p><script>document.getElementById("said").textContent = "webgl " + ["webgl", "webgl2"].map((kind) => document.createElement("canvas").getContext(kind) !== null).join(" ")</script>`,
  "/clip": `<!doctype html><title>Clip</title><style>body{margin:0}button,textarea{display:block;width:300px;height:60px}</style><textarea aria-label="Notes"></textarea><button onclick="navigator.clipboard.writeText('from the button').then(() => { this.textContent = 'Copied' })">Copy the link</button><button onclick="const canvas = document.createElement('canvas'); canvas.width = 7; canvas.height = 5; canvas.toBlob((png) => navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]))">Copy the chart</button><button onclick="navigator.clipboard.read().then(async ([item]) => { await new Promise((later) => setTimeout(later, 200)); document.getElementById('read').textContent = 'read ' + (await (await item.getType('text/plain')).text()) }).catch((error) => { document.getElementById('read').textContent = 'read ' + error })">Paste for me</button><button onclick="navigator.clipboard.readText().then((words) => navigator.clipboard.writeText(words.toUpperCase()))">Capitalize my words</button><p id="pasted"></p><p id="read"></p><script>addEventListener("paste", (event) => { const data = event.clipboardData; document.getElementById("pasted").textContent = "pasted " + [...data.types].sort().join(" ") + ": " + data.getData("text/plain") + " " + data.getData("text/html").includes("<b>") })</script>`,
  "/second": `<!doctype html><title>Second</title><p>second page</p>`,
  "/new-tab": `<!doctype html><title>New tab</title><a id="to" href="/sent">Sent</a><button onclick="document.getElementById('to').dispatchEvent(new MouseEvent('click', { metaKey: true, ctrlKey: true, bubbles: true, cancelable: true }))">New tab</button>`,
  "/audit": `<!doctype html><title>Audit</title><iframe src="/second"></iframe>`,
  "/audit-away": `<!doctype html><title>Away</title><script>location.href = "http://169.254.169.254/latest/"</script>`,
  "/opens-check": `<!doctype html><title>Shop</title><button onclick="window.open('/check', 'bank-check')">Pay</button>`,
  "/check": `<!doctype html><title>Check</title><button onclick="window.close()">Approve</button>`,
  "/download": `<!doctype html><title>Download</title><a id="get" href="/file.txt" download>Get</a>`,
  "/form": `<!doctype html><title>Form</title><form method="post" action="/sent"><button id="send">Send</button></form>`,
  "/form-popup": `<!doctype html><title>Form popup</title><form method="post" action="/sent" target="_blank"><input name="confirmation" value="draft"><button>Send</button></form>`,
  "/asks": `<!doctype html><title>Asks</title><button id="notify" onclick="Notification.requestPermission().then((a) => { document.getElementById('said').textContent = 'answer ' + a + ', now ' + Notification.permission })">Notify</button><p id="said"></p>`,
  "/rules-frames": `<!doctype html><title>Rules</title><img src="/blocked/logo.png"><iframe src="/blocked/frame"></iframe>`,
  "/rules-hop": `<!doctype html><title>Hop</title><img src="/hop-elsewhere">`,
  "/cookie": `<!doctype html><title>Cookie</title><script>document.cookie = "club=member; path=/"</script>`,
  "/stored": `<!doctype html><title>Stored</title><script>localStorage.setItem("session", "sam")</script>`,
  "/long": `<!doctype html><title>Long</title><style>body{margin:0} .band{height:1000px;border-bottom:4px solid #000}</style><div class="band" style="background:#e5484d">top</div>${Array.from({ length: 11 }, (_, at) => `<div class="band">band ${at}</div>`).join("")}<div role="button" aria-label="Green" style="width:300px;height:120px;background:#30a46c"></div>`,
  "/ticking": `<!doctype html><title>Ticking</title><p id="tick"></p><script>let n = 0; (function tick() { document.getElementById("tick").textContent = String(n++); requestAnimationFrame(tick); })();</script>`,
  // A page that rests once drawn and counts every resize it hears.
  "/rests": `<!doctype html><title>Rests</title><h1>Resting</h1><script>window.resizes = 0; addEventListener("resize", () => { window.resizes += 1; }); window.ratios = [devicePixelRatio]; matchMedia("(resolution: 2dppx)").addEventListener("change", () => window.ratios.push(devicePixelRatio));</script>`,
  // A field in a closed shadow root, and one in a frame of the page's own site.
  "/fields": `<!doctype html><title>Fields</title><div id="host"></div><iframe src="/code-field"></iframe><p id="note" contenteditable>note</p><script>window.shut = document.getElementById("host").attachShadow({ mode: "closed" }); window.shut.innerHTML = '<input type="email" name="work-email" value="sam@example.com">';</script>`,
  "/code-field": `<!doctype html><title>Code</title><input id="code" autocomplete="one-time-code" value="314159">`,
  // How many times this window loaded it, so a page brought back whole is told from a new one.
  "/loads": `<!doctype html><title>Loads</title><p id="n"></p><script>const n = Number(sessionStorage.getItem("n") ?? 0) + 1; sessionStorage.setItem("n", String(n)); document.getElementById("n").textContent = "load " + n</script>`,
  "/show": `<!doctype html><title>Show</title><p id="v"></p><script>document.getElementById("v").textContent = "stored " + localStorage.getItem("session")</script>`,
};

/**
 * A button that builds a file in the page and downloads it, as Google Cloud
 * console does with a new service account key. An inline handler reads
 * `URL` as `document.URL`, so it names `window.URL`.
 */
const builds = (label: string, name: string): string =>
  `<button style="display:block;width:400px;height:100px" onclick="const a=document.createElement('a');a.href=window.URL.createObjectURL(new Blob(['{&quot;type&quot;:&quot;service_account&quot;}'],{type:'application/json'}));a.download='${name}';a.click()">${label}</button>`;

/**
 * A button that runs the page's copy command with nothing selected and says
 * what the command answered, counting presses. With nothing selected the
 * command runs only because the page cancels `beforecopy`, and puts nothing
 * on the clipboard, so this computer's own clipboard is never touched.
 */
const copiesNothing = (label: string): string =>
  `<button>${label}</button><p>${label} never pressed</p><script>{
const said = document.currentScript.previousElementSibling;
let presses = 0;
said.previousElementSibling.addEventListener("click", () => {
  getSelection().removeAllRanges();
  addEventListener("beforecopy", (event) => event.preventDefault(), { once: true });
  presses += 1;
  said.textContent = "${label} answered " + document.execCommand("copy") + " " + presses;
});
}</script>`;

/**
 * An address only another app opens: Dictionary claims it on a Mac, so
 * Chrome there asks whether to open Dictionary, in a question that stops
 * the page taking input until someone answers it in Chrome's own window
 * (outside request #743). Nobody answers it here, so no app opens.
 */
export const APP = "dict://word";
/** An address of a scheme no app on any computer claims. */
export const UNCLAIMED = "infinitary-unclaimed-probe://word";
/** A button whose presses the page counts, which only reach it while the page takes input. */
const PROBE = `<button id="probe" onclick="window.pressed=(window.pressed||0)+1;document.getElementById('presses').textContent='presses '+window.pressed">Probe</button><p id="presses">presses 0</p>`;
/** A page with every way it can move itself, or a frame of its own, to another app (INF-10590's lab). */
const APP_PAGES: Record<string, string> = {
  "/app": `<!doctype html><title>App</title>
<a href="${APP}">Link</a>
<button onclick="location.href='${APP}'">Assign</button>
<a href="/app-redirect">Redirect</a>
<button onclick="const f=document.createElement('iframe');f.src='${APP}';document.body.append(f)">Frame</button>
<button onclick="window.open('${APP}')">Window</button>
<a href="${APP}" target="_blank">Blank</a>
<form action="${APP}" method="get"><button>Form</button></form>
${PROBE}`,
  "/app-meta": `<!doctype html><title>Meta</title><meta http-equiv="refresh" content="0;url=${APP}">${PROBE}`,
  "/app-timed": `<!doctype html><title>Timed</title><script>setTimeout(() => { location.href = '${APP}' }, 300)</script>${PROBE}`,
  "/app-frame": `<!doctype html><title>Markup frame</title><iframe src="${APP}"></iframe>${PROBE}`,
  "/app-redirect-frame": `<!doctype html><title>Redirect frame</title><iframe src="/app-redirect"></iframe>${PROBE}`,
  "/unclaimed-frame": `<!doctype html><title>Unclaimed frame</title><iframe src="${UNCLAIMED}"></iframe>${PROBE}`,
  "/app-form": `<!doctype html><title>App form</title><form method="post" action="/app-sent"><button>Send</button></form>`,
};

function serve(request: IncomingMessage, response: ServerResponse): void {
  const path = (request.url ?? "/").replace(/^https?:\/\/[^/]+/, "");
  seen.push({ path, headers: request.headers });
  if (path === "/app-redirect") {
    response.writeHead(302, { location: APP });
    response.end();
    return;
  }
  if (path === "/audit-hop") {
    response.writeHead(302, { location: "/sent" });
    response.end();
    return;
  }
  // A picture of this site that redirects to another one.
  if (path === "/hop-elsewhere") {
    response.writeHead(302, { location: `http://localhost:${site.port}/hopped` });
    response.end();
    return;
  }
  if (path === "/sign-in-box") {
    response.writeHead(401, { "www-authenticate": 'Basic realm="club"' });
    response.end("no");
    return;
  }
  if (path === "/file.txt") {
    response.writeHead(200, {
      "content-type": "text/plain",
      "content-disposition": 'attachment; filename="receipt.txt"',
    });
    response.end("a receipt");
    return;
  }
  // A form's answer whose own markup holds a frame to another app.
  if (path === "/app-sent") {
    response.writeHead(200, { "content-type": "text/html" });
    response.end(`<!doctype html><title>App sent</title><iframe src="${APP}"></iframe>`);
    return;
  }
  if (path === "/sent") {
    response.writeHead(200, { "content-type": "text/html" });
    response.end("<title>Sent</title><p>sent</p>");
    return;
  }
  // A page the site lets the browser keep for an hour, as an account page may.
  if (path === "/kept-an-hour") {
    response.writeHead(200, { "content-type": "text/html", "cache-control": "max-age=3600" });
    response.end("<!doctype html><title>Account</title><p>your account</p>");
    return;
  }
  if (path.endsWith(".png")) {
    response.writeHead(200, { "content-type": "image/png" });
    response.end();
    return;
  }
  // Three sites: a page off this computer, a frame on localhost, and inside
  // it a frame on 127.0.0.1, which Chrome runs in a process of its own
  // under the middle frame's. Its own requests and its worker's reach a
  // loopback address: the core judges each.
  const nested: Record<string, string> = {
    "/nest-top": `<!doctype html><title>Nest</title><iframe src="http://localhost:${site.port}/nest-middle"></iframe>`,
    "/nest-middle": `<!doctype html><title>Middle</title><iframe src="http://127.0.0.1:${site.port}/nest-inner"></iframe>`,
    // The same three sites, each frame's button building a file of its own.
    "/build-top": `<!doctype html><title>Keys</title><style>body{margin:0}iframe{border:0;width:400px;height:200px}</style><iframe src="http://localhost:${site.port}/build-middle"></iframe>`,
    "/build-middle": `<!doctype html><title>Middle</title><style>body{margin:0}iframe{border:0;width:400px;height:100px}</style>${builds("Build middle", "middle.json")}<iframe src="http://127.0.0.1:${site.port}/build-inner"></iframe>`,
    "/build-inner": `<!doctype html><title>Inner</title><style>body{margin:0}</style>${builds("Build inner", "inner.json")}`,
    // A copy button on the page and one in a frame from another site.
    "/copies": `<!doctype html><title>Copies</title><style>body{margin:0}button{display:block;width:300px;height:60px}iframe{border:0;width:400px;height:160px}</style>${copiesNothing("Copy on the page")}<iframe src="http://localhost:${site.port}/copies-frame"></iframe>`,
    "/copies-frame": `<!doctype html><title>Frame</title><style>body{margin:0}button{display:block;width:300px;height:60px}</style>${copiesNothing("Copy in the frame")}`,
    // A sign-in's password field in a frame from another site, 100 points down the page.
    "/signs-in": `<!doctype html><title>Sign in</title><style>body{margin:0}iframe{display:block;margin-top:100px;border:0;width:400px;height:200px}</style><iframe src="http://localhost:${site.port}/password-field"></iframe>`,
    "/password-field": `<!doctype html><title>Password</title><style>body{margin:0}input{display:block;box-sizing:border-box;border:0;padding:0;margin:20px 0 0 30px;width:200px;height:40px}</style><input id="secret" type="password" name="account-secret" aria-label="Your vault password">`,
    "/nest-inner": `<!doctype html><title>Inner</title><script>
fetch("http://127.0.0.1:${site.port}/refused-nested").catch(() => undefined);
new Worker(URL.createObjectURL(new Blob(['fetch("http://127.0.0.1:${site.port}/refused-worker").catch(() => undefined)'], { type: "text/javascript" })));
</script>`,
  };
  // A page that opens a websocket to the site it is on, and one to a port
  // no browser opened, which only the guard can refuse.
  if (path === "/sockets") {
    nested[path] = `<!doctype html><title>Sockets</title><script>
new WebSocket("ws://127.0.0.1:${site.port}/live");
new WebSocket("ws://127.0.0.1:${other.port}/elsewhere");
new WebSocket("ws://localhost:${other.port}/elsewhere");
</script>`;
  }
  const page = nested[path] ?? PAGES[path] ?? APP_PAGES[path];
  response.writeHead(page === undefined ? 404 : 200, { "content-type": "text/html" });
  response.end(page ?? "not here");
}

/** Other ports on this computer a case's browser opened, as a crewmate opening them registers them. */
export const openedPorts = new Set<number>();

/** A server on another port of this computer, which no browser opened: each connection it was asked for. */
export const other = { server: undefined as Server | undefined, port: 0, reached: 0 };

/**
 * Serves the site while a file's cases run, and after each case stops every
 * Chrome it started. A file calls it once, at its top level, so a suite's own
 * hooks run inside these.
 */
export function serveChromeEngineSite(): void {
  beforeAll(async () => {
    const unopened = createServer(() => undefined);
    unopened.on("connection", (socket) => {
      other.reached += 1;
      socket.destroy();
    });
    await new Promise<void>((resolve) => unopened.listen(0, "127.0.0.1", resolve));
    other.server = unopened;
    other.port = (unopened.address() as { port: number }).port;
    // As a site does, it reads what a page sends before it answers: Chrome
    // holds its later requests for seconds behind one answered mid-upload.
    const server = createServer((request, response) => {
      request.resume().once("end", () => serve(request, response));
    });
    // A live-reload socket asks to upgrade; the site notes it and hangs up.
    server.on("upgrade", (request: IncomingMessage, socket) => {
      seen.push({ path: `upgrade ${request.url}` });
      socket.destroy();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    site.server = server;
    site.port = (server.address() as { port: number }).port;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => other.server?.close(() => resolve()) ?? resolve());
    await new Promise<void>((resolve) => site.server?.close(() => resolve()) ?? resolve());
  });

  afterEach(async () => {
    // Chrome lets go of its profile only when it exits, before the scratch folder goes.
    await Promise.all(engines.splice(0).map((engine) => engine.stop()));
    for (const guard of guards.splice(0)) guard.close();
  });
}

type Recorded = {
  refused: HostBrowserRefusal[];
  dialogs: string[];
  choosers: number;
  popups: string[];
  navigated: string[];
  downloads: HostDownloadOutcome[];
  blocked: string[];
  /** How each page that went ended: closed itself, or gone with a reason. */
  ended: string[];
  /** Each ask the page put to the core. */
  asks: HostAskKind[];
};

export const engines: ChromeEngine[] = [];
const guards: ConnectionGuardHandle[] = [];

export function engine(
  dir = scratchDir("chrome-engine-"),
  kept?: { kept: true },
  claims?: (url: string) => boolean,
  ownBrowser?: (url: string | undefined) => void,
): ChromeEngine {
  const made = createChromeEngine({
    ...kept,
    ...(claims ? { claims } : {}),
    ...(ownBrowser ? { ownBrowser } : {}),
    executable: () => chrome,
    platform: process.platform,
    profileDir: join(dir, "profile"),
    downloadsDir: join(dir, "downloads"),
    // What Chrome leaves in its own temporary folder goes with the run's
    // Chromium folder (tests/helpers/browserChromiumTemp.ts).
    env: chromiumTempEnv,
    clipboard: NO_CLIPBOARD,
    log: () => undefined,
  });
  engines.push(made);
  return made;
}

/** A browser open as the core asks for one: its policy refuses `/refused` paths. */
export async function opening(
  options: {
    popups?: boolean;
    downloads?: string;
    ask?: (kind: HostAskKind) => boolean;
    /** The core's answer to a page's dialog; Cancel when absent. */
    dialog?: (dialog: HostPageDialog) => Promise<HostDialogAnswer>;
  } = {},
): Promise<{ open: HostBrowserOpen; recorded: Recorded }> {
  const recorded: Recorded = {
    refused: [],
    dialogs: [],
    choosers: 0,
    popups: [],
    navigated: [],
    downloads: [],
    blocked: [],
    ended: [],
    asks: [],
  };
  const guard = await startConnectionGuard({
    onRefused: () => undefined,
    lookup: async (host) => (host === PUBLIC_NAME ? [PUBLIC_ADDRESS] : []),
    // A plain http page off this computer is carried only for a listed name.
    listed: (host) => host === PUBLIC_NAME,
    // The browser opened the local site, on either of its names: only its
    // port on this computer is the browser's.
    local: (_host, port) => port === site.port || openedPorts.has(port),
    connect: (address, port) => {
      if (address !== PUBLIC_ADDRESS) return connect(port, address);
      // The stand-in public address is the local site.
      guarded.push(address);
      return connect(site.port, "127.0.0.1");
    },
  });
  guards.push(guard);
  const events = (sink: string[]) => ({
    onNavigated: (url: string) => sink.push(url),
    onLoadFailed: () => undefined,
    onDialog: async (dialog: HostPageDialog): Promise<HostDialogAnswer> => {
      recorded.dialogs.push(`${dialog.kind}: ${dialog.message}`);
      return options.dialog?.(dialog) ?? { accept: false };
    },
    onFileChooser: () => {
      recorded.choosers += 1;
    },
    onPicker: () => undefined,
    onPopup: (url: string): HostPopup | undefined => {
      recorded.popups.push(url);
      if (!options.popups || url.includes("refused")) return undefined;
      return {
        events: events([]),
        viewport: { width: 800, height: 600 },
        opened: (page) => secondPages.push(page),
      };
    },
    onPageError: () => undefined,
    onConsole: () => undefined,
    onNetwork: () => undefined,
    onGone: (reason: string) => recorded.ended.push(`gone: ${reason}`),
    onClosed: () => recorded.ended.push("closed itself"),
    onAsk: async ({ kind }: { kind: HostAskKind }) => {
      recorded.asks.push(kind);
      return options.ask?.(kind) ?? false;
    },
  });
  const open: HostBrowserOpen = {
    ...events(recorded.navigated),
    viewport: { width: 1280, height: 800 },
    proxy: {
      host: guard.host,
      port: guard.port,
      username: guard.username,
      password: guard.password,
    },
    allow: ({ url }) => {
      // As the core does, an address the browser cannot load itself is refused.
      if (
        !/^(https?|wss?|data|blob|about):/.test(url) ||
        new URL(url).pathname.startsWith("/refused")
      ) {
        recorded.blocked.push(url);
        return false;
      }
      return true;
    },
    onRefused: (refusal) => recorded.refused.push(refusal),
    onDownload: (offer) =>
      options.downloads
        ? {
            path: join(options.downloads, offer.name),
            done: (outcome) => recorded.downloads.push(outcome),
          }
        : undefined,
  };
  return { open, recorded };
}

export const secondPages: HostBrowserPage[] = [];
export const local = (path: string): string => `http://127.0.0.1:${site.port}${path}`;

/** Reads until the page shows it, for as long as the test's own budget lasts (`waitWindow.ts`). */
export function until<T>(read: () => T | undefined | Promise<T | undefined>): Promise<T> {
  return vi.waitFor(async () => {
    const value = await read();
    if (value === undefined || value === false) throw new Error("the page never showed it");
    return value;
  });
}

/** The page's own words for one element, read from its accessibility tree. */
export async function textOf(page: HostBrowserPage, words: string): Promise<string | undefined> {
  const nodes = await page.nodes();
  return nodes.find((node) => node.name.includes(words))?.name;
}

export async function targetNamed(
  page: HostBrowserPage,
  name: string,
  role?: string,
): Promise<number> {
  const nodes = await page.nodes();
  const node = nodes.find((n) => n.name === name && (!role || n.role === role) && n.target);
  if (!node?.target) throw new Error(`no ${name} on the page`);
  return node.target;
}

export async function press(page: HostBrowserPage, name: string, role = "button"): Promise<void> {
  const box = await page.box(await targetNamed(page, name, role));
  if (!box) throw new Error(`${name} has no box`);
  await page.click({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
}

/**
 * The captain's press on a button, as the view sends it: the pointer moves onto it first. The
 * captain presses what a picture showed, and Chrome drops a press that reaches a new document
 * before its first frame, so the page is drawn before the press.
 */
export async function captainPress(page: HostBrowserPage, name: string): Promise<void> {
  await page.capture({ fullPage: false });
  const box = await page.box(await targetNamed(page, name, "button"));
  if (!box) throw new Error(`${name} has no box`);
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2, modifiers: 0 };
  await page.input({ kind: "pointer", type: "move", ...at, button: "none", clickCount: 0 });
  for (const type of ["down", "up"] as const) {
    await page.input({ kind: "pointer", type, ...at, button: "left", clickCount: 1 });
  }
}
