import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { GUARD_SIGN_IN_HOST } from "@core/browser/connectionGuard";
import {
  FORM_RESEND,
  FRESH_PROFILES_FOLDER,
  type HostBrowserCookies,
  type HostBrowserOpen,
  type HostBrowserPage,
  type HostBrowserProxy,
  type HostBrowserRefusal,
  type HostBrowserViewport,
  type HostCookie,
  type HostLoadOutcome,
  type HostPageEvents,
  type HostPopup,
  type HostTaskBrowser,
  type InstalledBrowser,
} from "@core/host";
import { hostEnv } from "@core/hostEnv";
import { keptBrowserFolder } from "@core/keptProfiles";
import { hostPlatform, hostPlatformProfile } from "@core/platform";
import { systemPolicyIo } from "@core/policy/readPolicy";
import { settingFrom } from "@shared/envSettings";
import { KEPT_PARTITION } from "@shared/taskBrowser";
import {
  app,
  BrowserWindow,
  type BrowserWindowConstructorOptions,
  session as electronSession,
  net,
  type Session,
  type WebContents,
  type WebPreferences,
  webFrameMain,
} from "electron";
import { deferCoreDisposal } from "../lifecycle";
import {
  type ChromeEngine,
  ChromeUnavailable,
  createChromeEngine,
  removeCachesOutside,
} from "./chrome/chromeEngine";
import { readInstalledBrowserPolicy } from "./chrome/chromePolicy";
import { findInstalledBrowser, hideAppArguments, ownBrowserArguments } from "./chrome/findChrome";
import { endingWithFrame } from "./endingWithFrame";
import { installedEngineOrder, openInEngine } from "./engineChoice";
import { inputThroughFrames } from "./offscreenInput";
import { OpeningWindows } from "./openingWindows";
import { systemClipboard } from "./pageClipboard";
import { givePagePrompt } from "./pagePrompt";
import {
  AskGrants,
  type AskPermission,
  cookieUrl,
  endAsks,
  firstFrame,
  layOut,
  type ProtocolPage,
  pageSend,
  pageStorage,
  prepareProtocolPage,
  protocolCommands,
  protocolMessage,
  protocolState,
  restream,
  screencast,
  streamCapture,
  withinCapture,
} from "./pageProtocol";
import { besideStill, stillDone } from "./pageStill";

/**
 * The task browser's pages (docs/task-browser.md; docs/architecture.md
 * section 4, "The task browser"): one hidden window per task browser, each
 * with its own in-memory site data, sandboxed, with no preload and so no
 * app bridge, every permission and download refused, and no other window
 * it may open but a second page the core lets in. Every request the page
 * makes asks the core's `allow` before it leaves, and every connection that
 * is not to this Mac's own loopback goes through the browser's connection
 * guard (`src/core/browser/connectionGuard.ts`), the session's one proxy,
 * which it signs in to with the guard's own secret. A certificate that does
 * not verify, a site's sign-in box and a request for a client certificate
 * are refused and told to the core; nothing ever goes to the person's own
 * browser.
 *
 * The page is driven over the browser's own protocol, attached to this one
 * page and nothing else: its accessibility tree, real mouse and keyboard
 * input at a point, and its picture. Nothing the crewmate sends reaches
 * that protocol directly; the host runs a fixed list of commands for the
 * core. A hidden window, not a view in the app's window, because only a
 * window's own page paints and takes input while nobody can see it.
 *
 * The captain watches it the same way (docs/task-browser.md, "The view"):
 * the protocol's own picture stream of the page, one picture whenever it
 * changes, which the app's window draws. The page itself never enters the
 * app's window, so nothing native covers the app's own menus.
 *
 * These windows are not the app's: `appWindows()` (../windows.ts) leaves
 * them out, so no app push, reload or focus ever reaches one.
 */

const taskWindows = new WeakSet<BrowserWindow>();

export function isTaskBrowserWindow(win: BrowserWindow): boolean {
  return taskWindows.has(win);
}

/** Each open browser's guard sign-in, by the guard's port: its session's proxy challenge. */
const guardSignIns = new Map<number, { username: string; password: string }>();
/** Where each task page's refusals go, for the app-wide sign-in event. */
const pageRefusals = new WeakMap<WebContents, (refusal: HostBrowserRefusal) => void>();
/** The last document request and whether the page answers a sent form. */
const documentRequests = new WeakMap<WebContents, { method: string; formAnswer: boolean }>();

/**
 * Track from the session's request hook, before the document can commit.
 * A popup without an opener can commit before did-create-window gives it
 * to drivePage; installing these listeners there misses its first POST.
 */
function noteDocumentRequest(contents: WebContents, method: string): void {
  const previous = documentRequests.get(contents);
  if (previous) {
    previous.method = method;
    return;
  }
  const state = { method, formAnswer: false };
  documentRequests.set(contents, state);
  contents.on("did-navigate", () => {
    // A redirect that changes POST to GET is an ordinary page again.
    state.formAnswer = state.method === "POST";
  });
  contents.on("did-fail-load", (_event, code, _description, _url, isMainFrame) => {
    // A load replaced by another (-3) leaves the page where it was.
    if (isMainFrame && code !== -3) state.formAnswer = state.method === "POST";
  });
}
let signInsAnswered = false;

/** An address a page's navigation reaches over the network, where its request is judged. */
const WEB_NAVIGATION = /^https?:/i;

/**
 * The address of the document a request came from: a page's own requests to
 * a server on this computer its top-level move reached go through, and no
 * other's. The browser names the document that started a request (its
 * initiator, which no page sets and no referrer policy hides), and that
 * decides; a frame's recorded address can still read the page before a new
 * document, or nothing, while that document asks for its parts, so it
 * decides only a request the browser started with no initiator. An opaque
 * initiator ("null") names no page.
 */
function topPageOf(details: { initiatorOrigin?: string; frame?: Electron.WebFrameMain | null }): {
  page?: string;
} {
  if (details.initiatorOrigin !== undefined) {
    return details.initiatorOrigin && details.initiatorOrigin !== "null"
      ? { page: details.initiatorOrigin }
      : {};
  }
  try {
    const page = details.frame?.top?.url;
    return page ? { page } : {};
  } catch {
    // A frame that went away mid-request has no address to read.
    return {};
  }
}

/** An identity without this app's name and version: an ordinary Chrome's. */
function ordinaryUserAgent(userAgent: string): string {
  return userAgent
    .split(" ")
    .filter((part) => !/^(Electron|firstmate|infinitary)/i.test(part))
    .join(" ");
}

/**
 * Answer a task browser's session when its guard asks it to sign in, and
 * refuse a site's own sign-in box on a task page. Any other sign-in is not
 * a task browser's and is left as it was.
 */
function answerSignIns(): void {
  if (signInsAnswered) return;
  signInsAnswered = true;
  app.on("login", (event, contents, details, authInfo, callback) => {
    if (authInfo.isProxy) {
      const signIn = authInfo.host === "127.0.0.1" ? guardSignIns.get(authInfo.port) : undefined;
      if (!signIn) return;
      event.preventDefault();
      callback(signIn.username, signIn.password);
      return;
    }
    const refuse = contents ? pageRefusals.get(contents) : undefined;
    if (!refuse) return;
    event.preventDefault();
    callback();
    refuse({ kind: "sign-in-box", url: details.url });
  });
}

/** How long the session's sign-in to its guard may take before the page loads anyway. */
const SIGN_IN_MS = 5_000;

/**
 * Sign a browser's session in to its guard before its page loads. The
 * browser never answers a sign-in challenge for a page's cross-origin
 * picture, which may be its first connection off this Mac; signed in once,
 * the session sends the guard's sign-in with every connection after.
 */
function signInToGuard(ses: Session, proxy: HostBrowserProxy): Promise<void> {
  return new Promise((resolve) => {
    const request = net.request({ url: `https://${GUARD_SIGN_IN_HOST}/`, session: ses });
    const timer = setTimeout(() => request.abort(), SIGN_IN_MS);
    const done = (): void => {
      clearTimeout(timer);
      resolve();
    };
    request.on("login", (_authInfo, callback) => callback(proxy.username, proxy.password));
    // The guard answers with no tunnel, so this ends in an error, as it should.
    request.on("response", (response) => {
      response.on("data", () => undefined);
      response.on("end", done);
      response.on("error", done);
    });
    request.on("error", done);
    request.on("abort", done);
    request.end();
  });
}

/** Without the `persist:` prefix a partition's site data lives in memory only. */
const PARTITION_PREFIX = "fm-task-browser-";
/** How long a load the page started on its own is waited for. */
const SETTLE_MS = 10_000;

function codeOf(error: unknown): string {
  const code = (error as { code?: unknown } | undefined)?.code;
  if (typeof code === "string" && code) return code;
  return error instanceof Error ? error.message : String(error);
}

function nextLoad(contents: WebContents, bound: number): Promise<HostLoadOutcome> {
  return new Promise((resolve) => {
    let failed: string | undefined;
    const onFail = (
      _event: unknown,
      _code: number,
      description: string,
      _url: string,
      isMainFrame: boolean,
    ): void => {
      if (isMainFrame) failed = description;
    };
    const finish = (): void => {
      clearTimeout(timer);
      contents.off("did-fail-load", onFail);
      contents.off("did-stop-loading", finish);
      resolve(failed ? { ok: false, code: failed } : { ok: true });
    };
    const timer = setTimeout(finish, bound);
    contents.on("did-fail-load", onFail);
    contents.on("did-stop-loading", finish);
  });
}

/**
 * A task page's window: hidden, at the page's own size, never the app's.
 * Only the core resizes it, to the room the captain's maximized view gives
 * the page (docs/task-browser.md, "The view").
 */
function windowOptions(width: number, height: number): BrowserWindowConstructorOptions {
  return {
    show: false,
    width,
    height,
    useContentSize: true,
    frame: false,
    resizable: false,
    focusable: false,
    skipTaskbar: true,
    paintWhenInitiallyHidden: true,
  };
}

/**
 * Linux and Windows take a task page's picture from its picture stream, as
 * the Chrome engine does there. A window there that is never shown never
 * presents the frame the browser's screenshot waits for, so it answered
 * every other screenshot only when the next one made it draw again, with
 * an older frame, half drawn after a scroll (outside issues #540, #828 and
 * #1606). A Mac's hidden window answers every screenshot.
 */
const PICTURES_FROM_STREAM = ["linux", "windows"].includes(hostPlatformProfile().system ?? "");

const PAGE_PREFERENCES = {
  contextIsolation: true,
  nodeIntegration: false,
  nodeIntegrationInSubFrames: false,
  nodeIntegrationInWorker: false,
  sandbox: true,
  webSecurity: true,
  webviewTag: false,
  backgroundThrottling: false,
  spellcheck: false,
  navigateOnDragDrop: false,
  safeDialogs: true,
} as const;

/**
 * A Wayland compositor never gives a window that is never shown a frame, so
 * there no picture, live view or wheel of a hidden page is ever answered: the
 * page is drawn offscreen instead, into memory. Everywhere else the window
 * stays an ordinary hidden one, since the browser finds the frame under a
 * click only in such a window (`inputThroughFrames`). Chromium's own switch
 * says which it is, set by Electron as it starts.
 */
function pagePreferences(): WebPreferences {
  const wayland = app.commandLine.getSwitchValue("ozone-platform") === "wayland";
  return { ...PAGE_PREFERENCES, offscreen: wayland };
}

/**
 * Leave a page's alert and confirm to its protocol alone (docs/task-browser.md,
 * "The page itself"). Electron answers each with a message box of its own,
 * attached to the page's window: a Mac shows the hidden window to hold it,
 * every system disables the window under it, and the box stays after the
 * protocol's answer reached the page. Electron's handler listens on a private
 * event, so the dialog journey, which checks that the page's window stays
 * hidden, is what tells an Electron that renamed it.
 *
 * Chromium tells the protocol of a dialog before Electron, in the same call,
 * so a dialog the protocol did not hear by then, such as one a second page
 * raises before its protocol is enabled, would wait for nobody: it is
 * answered Cancel at once. Returns what the protocol calls on hearing one.
 */
function leaveDialogsToProtocol(contents: WebContents): () => void {
  let heard = false;
  // Electron's typing lists only its public events.
  const emitter = contents as unknown as NodeJS.EventEmitter;
  emitter.removeAllListeners("-run-dialog");
  emitter.on("-run-dialog", (_info: unknown, answer: (accept: boolean, text: string) => void) => {
    if (!heard) answer(false, "");
    heard = false;
  });
  return () => {
    heard = true;
  };
}

/**
 * Each page in the built-in engine's kept profile (`KEPT_PARTITION`), by its
 * contents' id: the browser it belongs to. Every browser opened in the
 * profile shares it; its hooks are set once and ask, for each request, the
 * browser whose page made it; a request no page of a browser made, such as a
 * service worker's, goes only where some browser in it would let it.
 */
const keptPages = new Map<number, HostBrowserOpen>();
let keptSession: { ses: Session; proxy?: string } | undefined;

function keptOpenOf(contents: WebContents | undefined | null): HostBrowserOpen | undefined {
  return contents ? keptPages.get(contents.id) : undefined;
}

/** The kept profile's session, its hooks set and its proxy the kept guard's. */
async function keptProfileSession(proxy: HostBrowserOpen["proxy"]): Promise<Session> {
  if (!keptSession) {
    const ses = electronSession.fromPartition(KEPT_PARTITION);
    refuseEveryPermission(ses);
    ses.on("will-download", (event, item, contents) => {
      const open = keptOpenOf(contents);
      const target = open?.onDownload({
        url: item.getURL(),
        name: item.getFilename(),
        bytes: Math.max(0, item.getTotalBytes()),
      });
      if (!target) {
        event.preventDefault();
        return;
      }
      item.setSavePath(target.path);
      item.once("done", (_event, state) => target.done({ state, bytes: item.getReceivedBytes() }));
    });
    ses.webRequest.onBeforeRequest({ urls: ["<all_urls>"] }, (details, callback) => {
      if (details.resourceType === "mainFrame" && details.webContents) {
        noteDocumentRequest(details.webContents, details.method);
      }
      const request = {
        url: details.url,
        topLevel: details.resourceType === "mainFrame",
        frame: details.resourceType === "subFrame",
        ...topPageOf(details),
      };
      const open = keptOpenOf(details.webContents);
      const allowed = open
        ? open.allow(request)
        : [...new Set(keptPages.values())].some((each) => each.allow(request));
      callback({ cancel: !allowed });
    });
    // Every browser in the profile runs under this computer's one policy, so
    // a request no page made takes the headers any of them would add.
    ses.webRequest.onBeforeSendHeaders({ urls: ["<all_urls>"] }, (details, callback) => {
      const open = keptOpenOf(details.webContents) ?? keptPages.values().next().value;
      callback({ requestHeaders: withHeaders(details, open) });
    });
    ses.setSpellCheckerEnabled(false);
    keptSession = { ses };
  }
  const rules = `${proxy.host}:${proxy.port}`;
  if (keptSession.proxy !== rules) {
    answerSignIns();
    guardSignIns.set(proxy.port, { username: proxy.username, password: proxy.password });
    await keptSession.ses.setProxy({ mode: "fixed_servers", proxyRules: rules });
    await signInToGuard(keptSession.ses, proxy);
    keptSession.proxy = rules;
  }
  return keptSession.ses;
}

/** What each page's browser was let use (docs/task-browser.md, "A site's asks"), by page. */
const pageGrants = new WeakMap<WebContents, AskGrants>();
/** Each session's browsers' grants: a permission check may name no page. */
const sessionGrants = new WeakMap<Session, Set<AskGrants>>();

/** Whether grants let a site use a permission: a camera and microphone together need both. */
function grantsAllow(
  grants: AskGrants,
  permission: string,
  origin: string,
  media: readonly string[],
): boolean {
  if (permission === "notifications" || permission === "clipboard-read") {
    return grants.has(permission, origin);
  }
  // A site's plain-text write, granted while the captain holds the browser (`AskGrants.allowWrites`).
  if (permission === "clipboard-sanitized-write") return grants.has("clipboard-write", origin);
  if (permission !== "media" || media.length === 0) return false;
  return media.every((type) => {
    const device = DEVICE_OF[type];
    return device !== undefined && grants.has(device, origin);
  });
}

/** The permission each media type of the engine's needs. */
const DEVICE_OF: Partial<Record<string, AskPermission>> = { video: "camera", audio: "microphone" };

/** Whether the page's browser, or with no page any browser of the session, was let use it. */
function granted(
  ses: Session,
  contents: WebContents | null,
  permission: string,
  origin: string,
  media: readonly string[],
): boolean {
  const own = contents ? pageGrants.get(contents) : undefined;
  const each = own ? [own] : contents ? [] : [...(sessionGrants.get(ses) ?? [])];
  return each.some((grants) => grantsAllow(grants, permission, origin, media));
}

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return "";
  }
}

/**
 * Every permission and device permission refused, as a task page's always
 * are, but what the captain let a site use for now (`pageGrants`).
 */
function refuseEveryPermission(ses: Session): void {
  ses.setPermissionRequestHandler((contents, permission, callback, details) => {
    const origin = originOf(details.requestingUrl);
    const media = "mediaTypes" in details ? (details.mediaTypes ?? []) : [];
    const devices = media.flatMap((type) => DEVICE_OF[type] ?? []);
    callback(
      granted(ses, contents, permission, origin, media) &&
        (permission !== "media" || pageGrants.get(contents)?.takeCapture(origin, devices) === true),
    );
  });
  // The check names the origin as a URL ("http://site/"), not an origin.
  ses.setPermissionCheckHandler((contents, permission, origin, details) =>
    granted(
      ses,
      contents,
      permission,
      originOf(origin),
      details.mediaType ? [details.mediaType] : [],
    ),
  );
  ses.setDevicePermissionHandler(() => false);
}

async function forgetAllInKeptProfile(): Promise<void> {
  const ses = keptSession?.ses ?? electronSession.fromPartition(KEPT_PARTITION);
  const jar = cookieJar(ses);
  await jar.remove(await jar.all());
  await ses.clearStorageData({
    storages: ["cookies", "localstorage", "indexdb", "cachestorage", "serviceworkers"],
  });
  await ses.clearCache();
}

/**
 * The built-in engine's kept profile, signed out of sites: the cookies the
 * core picks, and each origin's own site data.
 */
async function forgetInKeptProfile(
  pick: (cookies: readonly HostCookie[]) => HostCookie[],
  origins: readonly string[],
): Promise<void> {
  const ses = keptSession?.ses ?? electronSession.fromPartition(KEPT_PARTITION);
  const jar = cookieJar(ses);
  await jar.remove(pick(await jar.all()));
  for (const origin of origins) {
    await ses.clearStorageData({
      origin,
      storages: ["localstorage", "indexdb", "cachestorage", "serviceworkers"],
    });
  }
}

async function openKeptPage(input: HostBrowserOpen): Promise<HostBrowserPage> {
  await keptProfileSession(input.proxy);
  const win = new BrowserWindow({
    ...windowOptions(input.viewport.width, input.viewport.height),
    webPreferences: { partition: KEPT_PARTITION, ...pagePreferences() },
  });
  keptPages.set(win.webContents.id, input);
  const mine = new Set<number>([win.webContents.id]);
  let ended = false;
  // The browser goes, and nothing of the profile with it.
  const end = (): void => {
    if (ended) return;
    ended = true;
    for (const id of mine) keptPages.delete(id);
  };
  await win.webContents.loadURL("about:blank");
  try {
    return await drivePage(win, input, input, input.viewport, end, (contents) => {
      keptPages.set(contents.id, input);
      mine.add(contents.id);
    });
  } catch (error) {
    if (!win.isDestroyed()) win.destroy();
    end();
    throw error;
  }
}

/**
 * A request's headers with the organization's added (`HostBrowserOpen.headers`),
 * each replacing one of the same name in any case the page set.
 */
function withHeaders(
  details: { url: string; requestHeaders: Record<string, string> },
  open: HostBrowserOpen | undefined,
): Record<string, string> {
  const added = open?.headers?.(details.url) ?? [];
  if (added.length === 0) return details.requestHeaders;
  const names = new Set(added.map((header) => header.name.toLowerCase()));
  const headers = Object.fromEntries(
    Object.entries(details.requestHeaders).filter(([name]) => !names.has(name.toLowerCase())),
  );
  for (const header of added) headers[header.name] = header.value;
  return headers;
}

async function openTaskPage(input: HostBrowserOpen): Promise<HostBrowserPage> {
  if (input.kept) return openKeptPage(input);
  const { width, height } = input.viewport;
  const partition = `${PARTITION_PREFIX}${randomUUID()}`;
  const ses = electronSession.fromPartition(partition);
  refuseEveryPermission(ses);
  // A download goes where the core says, in the task's evidence folder, or
  // nowhere (docs/task-browser.md, "A download"); one still running when
  // the browser goes is cancelled.
  const downloads = new Set<Electron.DownloadItem>();
  ses.on("will-download", (event, item) => {
    const target = input.onDownload({
      url: item.getURL(),
      name: item.getFilename(),
      bytes: Math.max(0, item.getTotalBytes()),
    });
    if (!target) {
      event.preventDefault();
      return;
    }
    item.setSavePath(target.path);
    downloads.add(item);
    item.once("done", (_event, state) => {
      downloads.delete(item);
      target.done({ state, bytes: item.getReceivedBytes() });
    });
  });
  ses.webRequest.onBeforeRequest({ urls: ["<all_urls>"] }, (details, callback) => {
    if (details.resourceType === "mainFrame" && details.webContents) {
      noteDocumentRequest(details.webContents, details.method);
    }
    callback({
      cancel: !input.allow({
        url: details.url,
        topLevel: details.resourceType === "mainFrame",
        frame: details.resourceType === "subFrame",
        ...topPageOf(details),
      }),
    });
  });
  ses.webRequest.onBeforeSendHeaders({ urls: ["<all_urls>"] }, (details, callback) => {
    callback({ requestHeaders: withHeaders(details, input) });
  });
  // Every connection off this Mac's loopback goes through the browser's own
  // guard, which connects only to a public address it checked; loopback,
  // which the browser never resolves through a name server, goes direct,
  // unless the browser asks for that to go through its guard as well.
  answerSignIns();
  const { port } = input.proxy;
  guardSignIns.set(port, { username: input.proxy.username, password: input.proxy.password });
  await ses.setProxy({
    mode: "fixed_servers",
    proxyRules: `${input.proxy.host}:${port}`,
    ...(input.guardsLoopback ? { proxyBypassRules: "<-loopback>" } : {}),
  });
  await signInToGuard(ses, input.proxy);
  ses.setSpellCheckerEnabled(false);

  const win = new BrowserWindow({
    ...windowOptions(width, height),
    webPreferences: { partition, ...pagePreferences() },
  });
  let ended = false;
  const end = (): void => {
    if (ended) return;
    ended = true;
    guardSignIns.delete(port);
    for (const item of [...downloads]) item.cancel();
    ses.webRequest.onBeforeRequest(null);
    ses.webRequest.onBeforeSendHeaders(null);
    void ses.clearStorageData().catch(() => undefined);
    void ses.clearCache().catch(() => undefined);
    void ses.clearAuthCache().catch(() => undefined);
  };
  await win.webContents.loadURL("about:blank");
  try {
    return await drivePage(win, input, input, input.viewport, end);
  } catch (error) {
    if (!win.isDestroyed()) win.destroy();
    end();
    throw error;
  }
}

/**
 * Drive one page of a task browser: its first, or a second one a page
 * opened (`end` absent). Its events go to the core; its session's policy,
 * proxy and refusals are the browser's (`open`).
 */
async function drivePage(
  win: BrowserWindow,
  events: HostPageEvents,
  open: HostBrowserOpen,
  viewport: HostBrowserViewport,
  end?: () => void,
  joined?: (contents: WebContents) => void,
  grants: AskGrants = new AskGrants(),
  opening: OpeningWindows = new OpeningWindows(),
): Promise<HostBrowserPage> {
  taskWindows.add(win);
  const contents = win.webContents;
  // From here, so no camera or microphone call let run from now on is missed.
  const endUnfollowed = unfollowedCaptures(contents, grants);
  pageRefusals.set(contents, open.onRefused);
  // A page another page opened is let use what its browser was.
  pageGrants.set(contents, grants);
  const inSession = sessionGrants.get(contents.session) ?? new Set<AskGrants>();
  inSession.add(grants);
  sessionGrants.set(contents.session, inSession);
  // The browser's grants leave its session with its first page.
  const leaveSession = (): void => {
    if (end) inSession.delete(grants);
  };
  // The page sees an ordinary browser, not this app's name and version.
  contents.setUserAgent(ordinaryUserAgent(contents.getUserAgent()));
  // WebRTC reaches its peers only through the proxy, so never around the guard.
  contents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
  // A web address the policy refuses is refused by its request
  // (`onBeforeRequest`), so the page shows the browser's own refusal at that
  // address, as Google Chrome's does, and never stays put as if nothing was
  // asked (docs/task-browser.md, "A page on a refused address"); any other
  // scheme never reaches the network, so it is refused here, with the
  // move's maker when this engine names it, which decides whether an app
  // link's move asks Allow once (docs/task-browser.md, "A program on the
  // browser's computer").
  const refuse = (
    event: { preventDefault: () => void },
    url: string,
    topLevel: boolean,
    page?: string,
  ): void => {
    if (WEB_NAVIGATION.test(url)) return;
    if (!open.allow({ url, topLevel, frame: !topLevel, ...(page ? { page } : {}) })) {
      event.preventDefault();
    }
  };
  // The address each frame's unfinished load is at, by its frame tree node,
  // which Electron never gives another frame: a redirect's maker is the
  // address whose answer made it, since Electron's redirect event names only
  // where it goes. A frame's commit ends its load, and the page's ends the
  // old document's frames, so a load that failed is kept no longer.
  const loading = new Map<number, string>();
  contents.on("did-start-navigation", (event) => {
    if (!event.isSameDocument && event.frame) loading.set(event.frame.frameTreeNodeId, event.url);
  });
  contents.on(
    "did-frame-navigate",
    (_event, _url, _code, _status, isMainFrame, process, routing) => {
      if (isMainFrame) loading.clear();
      else loading.delete(webFrameMain.fromId(process, routing)?.frameTreeNodeId ?? -1);
    },
  );
  // The frame that started a move of the whole page names its maker: the
  // page's guard never hears one another origin's frame made, such as by
  // its `target=_top` link, since the navigate event fires only for a
  // same-origin maker.
  contents.on("will-navigate", (event) => {
    let maker = "";
    try {
      maker = event.initiator?.origin ?? "";
    } catch {
      // Electron throws on reading a frame whose document already went: it names no maker.
    }
    refuse(event, event.url, true, originOf(maker));
  });
  // Electron emits a redirect for every frame, so a frame's own redirect is
  // a frame's move, never the page's.
  contents.on("will-redirect", (event) => {
    const node = event.frame?.frameTreeNodeId;
    const from = node === undefined ? undefined : loading.get(node);
    if (node !== undefined) loading.set(node, event.url);
    refuse(event, event.url, event.isMainFrame, from);
  });
  // The page's own move fires both events; it is asked once, as `will-navigate`,
  // so the policy hears one page (docs/audit-stream.md).
  contents.on("will-frame-navigate", (event) => {
    if (!event.isMainFrame) refuse(event, event.url, false);
  });
  contents.on("certificate-error", (event, url, error, _certificate, callback) => {
    event.preventDefault();
    callback(false);
    open.onRefused({ kind: "certificate", url, code: error });
  });
  contents.on("select-client-certificate", (event, url, _list, callback) => {
    event.preventDefault();
    // No certificate: Electron's typing asks for one, its behavior takes none.
    (callback as (certificate?: Electron.Certificate) => void)();
    open.onRefused({ kind: "client-certificate", url: url.toString() });
  });
  // A page another page opens joins the browser when the core lets it: a
  // hidden window of the same session, so its opener and sign-in carry.
  const popups: HostPopup[] = [];
  contents.setWindowOpenHandler(({ url }) => {
    const popup = events.onPopup(url);
    if (!popup) return { action: "deny" };
    popups.push(popup);
    grants.openedWindow = true;
    return {
      action: "allow",
      overrideBrowserWindowOptions: {
        ...windowOptions(popup.viewport.width, popup.viewport.height),
        webPreferences: pagePreferences(),
      },
    };
  });
  contents.on("did-create-window", (child) => {
    const popup = popups.shift();
    if (!popup) {
      child.destroy();
      return;
    }
    // A page of a browser in the kept profile is that browser's too.
    joined?.(child.webContents);
    opening.opened(child);
    void drivePage(
      child,
      popup.events,
      open,
      popup.viewport,
      undefined,
      joined,
      grants,
      opening,
    ).then(
      (page) => popup.opened(page),
      () => {
        if (!child.isDestroyed()) child.destroy();
      },
    );
  });

  const dialogHeard = leaveDialogsToProtocol(contents);
  const protocol = contents.debugger;
  protocol.attach("1.3");
  // A frame from another site is a target of its own, reached through its own session.
  const { send: reach, ended: framesEnded } = endingWithFrame(
    async <T = Record<string, unknown>>(
      method: string,
      params?: Record<string, unknown>,
      sessionId?: string,
    ): Promise<T> => (await protocol.sendCommand(method, params, sessionId)) as T,
  );
  const shared: ProtocolPage = {
    sendTo: contents.isOffscreen() ? inputThroughFrames(reach, () => state.frames) : reach,
    events,
    onRefused: open.onRefused,
    allow: open.allow,
    grants,
    alive: () => !contents.isDestroyed(),
    url: () => (contents.isDestroyed() ? "" : contents.getURL()),
    clipboard: systemClipboard,
    windowsReady: () => opening.allReady(),
  };
  const send = pageSend(shared);
  // The size it lays out at now: its own, until the core resizes it.
  const state = protocolState(shared, viewport);
  protocol.on("message", (_event, method, params: Record<string, unknown>, sessionId?: string) => {
    if (method === "Target.attachedToTarget" || method === "Target.detachedFromTarget") {
      void state.frames.onEvent(method, params, sessionId || undefined).catch(() => undefined);
      if (method === "Target.detachedFromTarget") framesEnded(state.frames.sessions());
      return;
    }
    // A page leaving goes to Electron's own beforeunload handler instead.
    if (method === "Page.javascriptDialogOpening" && params.type !== "beforeunload") dialogHeard();
    protocolMessage(shared, state, method, params, sessionId || undefined);
  });
  await prepareProtocolPage(shared, state, () => opening.guarded(win));
  await givePagePrompt(shared.sendTo);

  let lastStatus: number | undefined;
  const watchAgain = (): void => {
    if (state.watcher) screencast(send, state);
  };
  const drawn = firstFrame(send);
  let lastNav = "";
  contents.on("did-navigate", (_event, url, status) => {
    drawn.renewed();
    lastStatus = status > 0 ? status : undefined;
    // A full load is a new document even at the same address, so refs from
    // before a reload are gone.
    lastNav = url;
    events.onNavigated(url);
    watchAgain();
  });
  // A same-document move (history.pushState, a site's own navigation) does
  // not load a new document, and did-navigate does not fire for it. The
  // same address twice is one move.
  // A load the browser refused or could not make shows its own error page at
  // that address; a load replaced by another (-3) leaves the page where it was.
  contents.on("did-fail-load", (_event, code, _description, url, isMainFrame) => {
    if (isMainFrame && code !== -3) events.onLoadFailed(url);
  });
  contents.on("did-navigate-in-page", (_event, url, isMainFrame) => {
    if (!isMainFrame || url === lastNav) return;
    lastNav = url;
    events.onNavigated(url, true);
  });
  contents.on("did-finish-load", watchAgain);
  contents.on("render-process-gone", (_event, details) => events.onGone(details.reason));
  let closed = false;
  // A page another page opened may close itself, as a bank's check does once
  // it is answered; the first page goes with its browser.
  win.on("closed", () => {
    if (!closed && !end) events.onClosed();
    closed = true;
    endAsks(state);
    leaveSession();
  });

  const commands = protocolCommands(shared, state);
  return {
    cookies: cookieJar(contents.session),
    storage: pageStorage(send, true, (origin) =>
      contents.session.clearStorageData({ origin, storages: ["localstorage"] }),
    ),
    session: pageStorage(send, false, async () => undefined),
    url: () => (contents.isDestroyed() ? "" : contents.getURL()),
    title: () => (contents.isDestroyed() ? "" : contents.getTitle()),
    load: async (url) => {
      lastStatus = undefined;
      try {
        await contents.loadURL(url);
        return lastStatus === undefined ? { ok: true } : { ok: true, status: lastStatus };
      } catch (error) {
        return { ok: false, code: codeOf(error) };
      }
    },
    history: async (direction) => {
      const history = contents.navigationHistory;
      const can = direction === "back" ? history.canGoBack() : history.canGoForward();
      if (!can) return { ok: false, code: "no-history" };
      const done = nextLoad(contents, SETTLE_MS);
      if (direction === "back") history.goBack();
      else history.goForward();
      return done;
    },
    reload: async () => {
      if (documentRequests.get(contents)?.formAnswer) return { ok: false, code: FORM_RESEND };
      const done = nextLoad(contents, SETTLE_MS);
      contents.reload();
      return done;
    },
    settle: async () => {
      // A page that closed itself during the wait, as a bank's check does
      // once it is answered, has nothing left to settle.
      if (contents.isDestroyed() || !contents.isLoading()) return;
      await nextLoad(contents, SETTLE_MS);
    },
    ...commands,
    revokeAsks: async () => {
      const unfollowed = endUnfollowed();
      await commands.revokeAsks();
      await unfollowed?.();
    },
    click: async (point) => {
      await drawn.wait();
      await commands.click(point);
    },
    hover: async (point) => {
      await drawn.wait();
      await commands.hover(point);
    },
    drag: async (source, destination) => {
      await drawn.wait();
      return commands.drag(source, destination);
    },
    capture: (options) =>
      besideStill(state, () =>
        withinCapture((signal) =>
          PICTURES_FROM_STREAM
            ? streamCapture(send, state, commands.box, options, signal)
            : commands.capture(options),
        ),
      ),
    // Where the browser may never answer a screenshot of a hidden window, nothing asks for one.
    still: async () => (PICTURES_FROM_STREAM ? undefined : commands.still()),
    watch: (onFrame) => {
      state.watcher = onFrame;
      screencast(send, state);
      return () => {
        if (state.watcher !== onFrame) return;
        state.watcher = undefined;
        if (!closed && protocol.isAttached()) {
          void send("Page.stopScreencast").catch(() => undefined);
        }
      };
    },
    resize: async (next) => {
      const still = stillDone(state);
      if (still) await still;
      if (closed || contents.isDestroyed()) return;
      if (next.width === state.size.width && next.height === state.size.height) return;
      state.size = { width: next.width, height: next.height };
      // The hidden window and the page's own viewport take the size together,
      // and a watched page streams its pictures at it.
      if (!win.isDestroyed()) win.setContentSize(state.size.width, state.size.height);
      await layOut(send, state);
      if (!closed) await restream(send, state);
    },
    close: () => {
      if (closed) return;
      closed = true;
      state.watcher = undefined;
      endAsks(state);
      leaveSession();
      try {
        if (!contents.isDestroyed() && protocol.isAttached()) protocol.detach();
      } catch {
        // A page that is already gone has no protocol left to detach.
      }
      if (!win.isDestroyed()) win.destroy();
      end?.();
    },
  };
}

/**
 * What Return control does beyond ending the guard's own tracks. A track's
 * copy can outlive the window it was made in, and only a load ends every
 * track of a document whether or not a guard keeps it. So once a page of the
 * browser has opened a window, each page of a site that was let use a camera
 * or microphone since the last return is loaded again. Read as the return
 * begins, it answers that load, or nothing.
 */
function unfollowedCaptures(
  contents: WebContents,
  grants: AskGrants,
): () => (() => Promise<void>) | undefined {
  let seen = grants.captured.calls;
  return () => {
    const { calls, last } = grants.captured;
    const since = seen;
    seen = calls;
    if (calls === since || !grants.openedWindow || contents.isDestroyed()) return undefined;
    const used = (frame: Electron.WebFrameMain): boolean => (last.get(frame.origin) ?? 0) > since;
    if (!contents.mainFrame.framesInSubtree.some(used)) return undefined;
    return async () => {
      if (contents.isDestroyed()) return;
      let gone = false;
      const left = (): void => {
        gone = true;
      };
      const failed = (_event: unknown, code: number, _why: string, _url: string, main: boolean) => {
        // A load replaced by another (-3) leaves the page where it was.
        if (main && code !== -3) gone = true;
      };
      // The page's own "Leave site?" may not keep its document.
      const leave = (event: Electron.Event): void => event.preventDefault();
      contents.on("did-navigate", left);
      contents.on("did-fail-load", failed);
      contents.on("will-prevent-unload", leave);
      try {
        const url = contents.getURL().split("#", 1)[0] ?? "";
        // Chromium loads no window again that never left its first blank page.
        if (url && url !== "about:blank") {
          const done = nextLoad(contents, SETTLE_MS);
          // Its address alone, so a form is not sent again; one with a
          // fragment would stay on its document.
          if (documentRequests.get(contents)?.formAnswer)
            void contents.loadURL(url).catch(() => undefined);
          else contents.reload();
          await done;
        }
        // A site that answers slowly keeps the old document until it does.
        if (!gone && !contents.isDestroyed()) {
          await contents.loadURL("about:blank").catch(() => contents.forcefullyCrashRenderer());
        }
      } finally {
        if (!contents.isDestroyed()) {
          contents.off("did-navigate", left);
          contents.off("did-fail-load", failed);
          contents.off("will-prevent-unload", leave);
        }
      }
    };
  };
}

/**
 * A task browser's cookies (docs/task-browser.md, "Signed-in sites"): its
 * in-memory session's own, read whole, written and removed as the core
 * asks. A cookie for one name is written without a domain, so it stays that
 * name's alone. A cookie the browser will not take is skipped; a write that
 * takes none fails.
 */
function cookieJar(ses: Session): HostBrowserCookies {
  return {
    all: async () =>
      (await ses.cookies.get({})).map((cookie) => ({
        name: cookie.name,
        value: cookie.value,
        domain: cookie.domain ?? "",
        hostOnly: cookie.hostOnly ?? false,
        path: cookie.path ?? "/",
        secure: cookie.secure ?? false,
        httpOnly: cookie.httpOnly ?? false,
        ...(cookie.session || cookie.expirationDate === undefined
          ? {}
          : { expirationDate: cookie.expirationDate }),
        sameSite: cookie.sameSite,
      })),
    set: async (cookies) => {
      let taken = 0;
      for (const cookie of cookies) {
        try {
          await ses.cookies.set({
            url: cookieUrl(cookie),
            name: cookie.name,
            value: cookie.value,
            ...(cookie.hostOnly ? {} : { domain: cookie.domain }),
            path: cookie.path,
            secure: cookie.secure,
            httpOnly: cookie.httpOnly,
            ...(cookie.expirationDate === undefined
              ? {}
              : { expirationDate: cookie.expirationDate }),
            sameSite: cookie.sameSite,
          });
          taken += 1;
        } catch {
          // The browser refused this one; the site may still take the rest.
        }
      }
      if (cookies.length > 0 && taken === 0) throw new Error("the browser took none of them");
    },
    remove: async (cookies) => {
      for (const cookie of cookies) {
        await ses.cookies.remove(cookieUrl(cookie), cookie.name).catch(() => undefined);
      }
    },
  };
}

/**
 * The desktop's task browser: a fresh page per open, in the engine this
 * computer chooses for it ("./engineChoice.ts"): the built-in engine's
 * hidden window, or Google Chrome's when the switch asks for it and Chrome
 * can open it. `chooseFiles` is the captain's own picker, over the app's
 * window, and `openApp` opens an app link the captain allowed; a computer
 * that runs work with no window of the app's has neither.
 */
export function createTaskBrowserHost(
  chooseFiles?: HostTaskBrowser["chooseFiles"],
  openApp?: HostTaskBrowser["openApp"],
): HostTaskBrowser {
  // A page a website opens loads its first document with the identity its
  // renderer and session start from: Electron's per-page override does not
  // reach it (electron/electron#45897), and the page's protocol reaches a
  // page with no opener only after that document commits. So the ordinary
  // identity is Electron's fallback, set before any page opens. The app's
  // own windows show only its own files, which do not read it.
  app.userAgentFallback = ordinaryUserAgent(app.userAgentFallback);
  // Leftovers of browsers' own profiles from a run that ended without
  // closing them go before any browser makes its own there.
  const cleared = rm(freshProfiles(), { recursive: true, force: true }).catch(() => undefined);
  // So does each profile's folder in the cache folder, where an older version
  // left Chrome's disk cache, outside the profile the files command refuses.
  void removeCachesOutside(
    [
      ...(["chrome", "edge"] as const).flatMap((browser) => [
        emptyBrowserProfile(browser),
        keptBrowserProfile(browser),
      ]),
      freshProfiles(),
    ],
    hostPlatform(),
    hostEnv(),
  );
  deferCoreDisposal(app, async () => {
    await Promise.all([...freshEngines].map((engine) => engine.stop()));
  });
  const installed = installedEngineOrder(process.env).map((kind) => ({
    kind,
    empty: chromeEngine(kind),
    // A separate process routes the kept default context through its own guard.
    kept: chromeEngine(kind, { kept: true }),
  }));
  return {
    open: (input) => {
      return openInEngine(input, {
        installed: installed.map(({ kind, empty, kept }) => ({
          kind,
          // Under the managed key each browser outside the kept profile is a
          // Chrome of its own, in a fresh profile the organization's policy
          // reaches whole (docs/task-browser.md, "Installed browser engines").
          open: input.kept
            ? kept.open
            : input.installedOnly
              ? async (input) => {
                  await cleared;
                  return freshChrome(kind)(input);
                }
              : empty.open,
        })),
        builtIn: openTaskPage,
        declined: (error) =>
          error instanceof ChromeUnavailable
            ? { reason: error.reason, extension: error.extension }
            : undefined,
        log: (line) => console.info(line),
      });
    },
    ...(chooseFiles ? { chooseFiles } : {}),
    ...(openApp ? { openApp } : {}),
    kept: {
      // Each engine keeps separate sign-ins, even after the preferred engine changes.
      forget: async (pick, origins) => {
        await forgetInKeptProfile(pick, origins);
        for (const { kept } of installed) await kept.forget?.(pick, origins);
      },
      forgetAll: async () => {
        await forgetAllInKeptProfile();
        for (const kind of ["chrome", "edge"] as const) {
          const forget = installed.find((entry) => entry.kind === kind)?.kept.forgetAll;
          if (forget) await forget();
          else await rm(keptBrowserProfile(kind), { recursive: true, force: true });
        }
      },
    },
  };
}

/** The profile folder of an installed browser's empty contexts under the app's data. */
function emptyBrowserProfile(browser: InstalledBrowser): string {
  return join(app.getPath("userData"), `task-browser-${browser}`);
}

/** An installed browser's kept profile folder under the app's data (docs/task-browser.md, "Signed-in sites"). */
function keptBrowserProfile(browser: InstalledBrowser): string {
  return join(app.getPath("userData"), keptBrowserFolder(browser));
}

/** Where each browser's own profile under the managed key is made, under the app's data. */
function freshProfiles(): string {
  return join(app.getPath("userData"), FRESH_PROFILES_FOLDER);
}

/**
 * One browser's own installed browser under the managed key: a Chrome
 * started for it alone in a fresh profile folder, which goes with it.
 */
function freshChrome(
  browser: InstalledBrowser,
): (input: HostBrowserOpen) => Promise<HostBrowserPage> {
  return (input) => {
    const id = randomUUID();
    const engine = chromeEngine(browser, {
      kept: true,
      profileDir: join(freshProfiles(), `${browser}-${id}`),
      downloadsDir: join(app.getPath("temp"), `infinitary-task-downloads-${process.pid}-${id}`),
      fresh: { stopped: () => forget(engine) },
    });
    return engine.open(input);
  };
}

/**
 * The installed browser's own managed policy on this computer
 * (`./chrome/chromePolicy.ts`); a source build's journeys and tests name a
 * stand-in folder for it, as for the app's own policy.
 */
function installedBrowserPolicy(browser: InstalledBrowser) {
  const standIn = app.isPackaged ? undefined : settingFrom(process.env, "MANAGED_POLICY_DIR");
  let user: string | undefined;
  try {
    user = userInfo().username || undefined;
  } catch {
    user = undefined;
  }
  return readInstalledBrowserPolicy(browser, hostPlatform(), systemPolicyIo(), {
    ...(user ? { user } : {}),
    ...(standIn ? { standIn: join(standIn, "installed-browsers") } : {}),
  });
}

/**
 * Start the person's own copy of the installed browser on a Mac, with the
 * link another app sent the app's copy (docs/task-browser.md, "The person's
 * own browser on a Mac").
 */
function openOwnBrowser(executable: string | undefined, url: string | undefined): void {
  if (!executable) return;
  try {
    const child = spawn("/usr/bin/open", ownBrowserArguments(executable, url), {
      env: hostEnv(),
      stdio: "ignore",
    });
    child.once("error", (error) =>
      console.warn(`[task-browser] could not open the browser: ${error}`),
    );
    child.unref();
  } catch (error) {
    console.warn(`[task-browser] could not open the browser: ${String(error)}`);
  }
}

/** Hide one running app on a Mac, by its process. */
async function hideApp(pid: number): Promise<void> {
  await promisify(execFile)("/usr/bin/osascript", hideAppArguments(pid), {
    env: hostEnv(),
    timeout: 5_000,
  });
}

/** Each browser's own Chrome still running, stopped as the app quits. */
const freshEngines = new Set<ChromeEngine>();
function forget(engine: ChromeEngine): void {
  freshEngines.delete(engine);
  const shared = globalThis as typeof globalThis & { [CHROME_ENGINES]?: Set<ChromeEngine> };
  shared[CHROME_ENGINES]?.delete(engine);
}

/**
 * An installed browser, in a profile folder under the app's data,
 * ended with the app: the empty contexts' Chrome, the kept profile's, or
 * one browser's own under the managed key.
 */
function chromeEngine(
  browser: InstalledBrowser,
  options: {
    kept?: true;
    profileDir?: string;
    downloadsDir?: string;
    fresh?: { stopped: () => void };
  } = {},
): ChromeEngine {
  const executable = (): string | undefined =>
    findInstalledBrowser(browser, hostPlatform(), process.env, homedir());
  const engine = createChromeEngine({
    browser,
    executable,
    platform: hostPlatform(),
    profileDir:
      options.profileDir ??
      (options.kept ? keptBrowserProfile(browser) : emptyBrowserProfile(browser)),
    downloadsDir:
      options.downloadsDir ??
      join(
        app.getPath("temp"),
        `infinitary-task-downloads-${process.pid}-${browser}${options.kept ? "-kept" : ""}`,
      ),
    policy: () => installedBrowserPolicy(browser),
    env: () => hostEnv(),
    clipboard: systemClipboard,
    log: (line) => console.info(line),
    claims: (url) => app.getApplicationNameForProtocol(url) !== "",
    ...(hostPlatform() === "darwin"
      ? { ownBrowser: (url) => openOwnBrowser(executable(), url), hideApp }
      : {}),
    ...(options.kept ? { kept: true as const } : {}),
    ...(options.fresh ? { fresh: options.fresh } : {}),
  });
  // The quit waits until Chrome has let go of its profile under the app's data,
  // so nothing writes there once the app is gone. One browser's own Chrome
  // is stopped with the rest of its kind (`freshEngines`), so a run of many
  // browsers registers no wait for each.
  if (options.fresh) freshEngines.add(engine);
  else deferCoreDisposal(app, () => engine.stop());
  // A source build lets its journeys read Chrome's pages as they read the
  // built-in engine's through Electron (docs/task-browser.md, "Tests"); a
  // packaged app publishes nothing.
  if (!app.isPackaged) {
    const shared = globalThis as typeof globalThis & { [CHROME_ENGINES]?: Set<ChromeEngine> };
    shared[CHROME_ENGINES] ??= new Set();
    shared[CHROME_ENGINES].add(engine);
  }
  return engine;
}

/** Where a source build keeps its Chrome engines for its journeys: `globalThis[Symbol.for(...)]`. */
export const CHROME_ENGINES = Symbol.for("infinitary.taskBrowser.chromeEngines");
