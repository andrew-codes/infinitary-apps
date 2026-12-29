import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import type { Readable, Writable } from "node:stream";
import type {
  HostBrowserCookies,
  HostBrowserOpen,
  HostBrowserPage,
  HostChromeFallback,
  HostCookie,
  HostDownloadTarget,
  HostPageEvents,
  InstalledBrowser,
} from "@core/host";
import { processRoots } from "@core/placed/processRoots";
import { AskGrants, type ComputerClipboard, cookieUrl, type OwnClipboard } from "../pageProtocol";
import { CdpPipe } from "./cdpPipe";
import { chromeArguments, windowless } from "./chromeArguments";
import { type ChromeDock, createChromeDock } from "./chromeDock";
import { type ChromePage, type ChromePageInput, driveChromePage } from "./chromePage";
import type { InstalledBrowserPolicy } from "./chromePolicy";
import { ComputerCalls } from "./computerCalls";
import { browserNames } from "./findChrome";
import { CLIPBOARD_SITE, type ClipboardPage, ownClipboard } from "./ownClipboard";

/**
 * Google Chrome as the task browser's second engine (docs/task-browser.md,
 * "Installed browser engines"): the Chrome installed on the computer
 * that runs the task, started once for every task browser there, with a
 * profile folder of the app's own and no first window, driven over its
 * private pipe. Each browser is a separate empty context of that Chrome,
 * with its own minimized window and the browser's connection guard as its
 * proxy, and goes with everything it holds when it closes; Chrome stops
 * once no browser is open. The kept profile's Chrome is the exception: it
 * runs until the app quits or Remove all empties it.
 */

/**
 * The oldest Chrome or Edge the engine drives: the version whose page draws a
 * dropdown's list itself (`appearance: base-select`), which the captain's
 * view needs, since Chrome's own list is never in the page's pictures.
 */
const MIN_CHROME_MAJOR = 135;
/**
 * The oldest Chrome or Edge the engine drives on a Mac: the first version that
 * draws a window created minimized, as every task browser's window is. An
 * older one runs the page but answers no screenshot and streams no frame, so
 * the captain's view stays black and the crewmate sees nothing.
 */
const MIN_MAC_CHROME_MAJOR = 156;

function minimumChromeMajor(platform: NodeJS.Platform): number {
  return platform === "darwin" ? MIN_MAC_CHROME_MAJOR : MIN_CHROME_MAJOR;
}

/**
 * Chrome on Windows leaves a fresh page's first screenshot unanswered and
 * then every other one (#540), so there pictures come from the page's
 * picture stream. A Mac's Chrome answers every screenshot, and so does one
 * with no window on Linux, which shares Windows' path.
 */
function pictureFromStream(platform: NodeJS.Platform): boolean {
  return platform === "linux" || platform === "win32";
}

/** Whether the engine refuses a Chrome or Edge of `product` on `platform`, as too old or unreadable. */
export function chromeTooOld(product: string, platform: NodeJS.Platform): boolean {
  const major = chromeMajor(product);
  return major === undefined || major < minimumChromeMajor(platform);
}

/** How long Chrome has to start and answer before the built-in engine opens instead. */
const START_MS = 20_000;
/** How long Chrome has to close on its own before it is ended. */
const STOP_MS = 5_000;
/**
 * How long each extension the browser's policy force-installs has to be
 * installed or running before the first page of a browser under the managed
 * key: a first install downloads it, which a slow network stretches.
 */
const EXTENSIONS_MS = 30_000;
/** How often the wait looks again. */
const EXTENSION_POLL_MS = 250;
/**
 * How long a page's ask to open an address in a new tab or window marks a
 * page with that address as the page's own, never one from outside Chrome.
 */
const ASKED_MS = 10_000;

/**
 * Why Chrome could not open a browser: the built-in engine opens it instead,
 * or under the managed key nothing does. `extension` names the
 * force-installed extension an `extension-missing` waited for.
 */
export class ChromeUnavailable extends Error {
  constructor(
    readonly reason: HostChromeFallback,
    detail: string,
    readonly extension?: string,
  ) {
    super(`Installed browser could not open a task browser (${reason}): ${detail}`);
  }
}

/**
 * What a page Chrome opened with no opener, for no ask of the host's,
 * brought from outside Chrome's pages (docs/task-browser.md, "The person's
 * own browser on a Mac"): a Dock click's new window (`reopen`), or a link
 * another app opened, whose address goes on to the person's own browser.
 * Anything else is no such page.
 */
export function fromOutside(url: string | undefined): { url?: string } | undefined {
  if (!url) return undefined;
  if (url === "chrome://newtab/" || url === "edge://newtab/") return {};
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  return ["http:", "https:", "file:"].includes(parsed.protocol) ? { url: parsed.href } : undefined;
}

/** Chrome's major version from its product name (`Chrome/157.0.8103.51`). */
export function chromeMajor(product: string): number | undefined {
  const match = /^(?:Chrome|Edg)\/(\d+)\./.exec(product);
  return match ? Number(match[1]) : undefined;
}

/**
 * Where Chrome keeps a profile's disk cache when not told where: a profile
 * folder under the system's folder for app data has its cache at the same
 * path under the system's folder for caches (`chrome::GetUserCacheDirectory`).
 * On a Mac those are `~/Library/Application Support` and `~/Library/Caches`,
 * where `~` is CoreFoundation's home, which `CFFIXED_USER_HOME` overrides; on
 * Linux `$XDG_CONFIG_HOME` and `$XDG_CACHE_HOME`, or `~/.config` and
 * `~/.cache`. Windows, and a folder anywhere else, keep the cache inside the
 * profile: there is none outside it. `env` is the environment Chrome starts with.
 */
export function chromeCacheFolder(
  profileDir: string,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
): string | undefined {
  let data: string;
  let caches: string;
  if (platform === "darwin") {
    const home = env.CFFIXED_USER_HOME || homedir();
    // i18n-exempt: folder names macOS gives, never words shown to a person
    data = join(home, "Library", "Application Support");
    // i18n-exempt: folder names macOS gives, never words shown to a person
    caches = join(home, "Library", "Caches");
  } else if (platform === "linux") {
    const home = env.HOME || homedir();
    data = env.XDG_CONFIG_HOME || join(home, ".config");
    caches = env.XDG_CACHE_HOME || join(home, ".cache");
  } else {
    return undefined;
  }
  const inside = placeUnder(data, profileDir);
  if (!inside) return undefined;
  const outside = join(caches, inside);
  // With the cache folder set to the app data folder, Chrome's path is the
  // profile itself, which removing would delete with its sign-ins: never a
  // folder that is the profile, holds it or lies inside it.
  if (
    placeUnder(outside, profileDir) !== undefined ||
    placeUnder(profileDir, outside) !== undefined
  )
    return undefined;
  return outside;
}

/** `path`'s place under `folder`: "" for the folder itself, none for a path elsewhere. */
function placeUnder(folder: string, path: string): string | undefined {
  const inside = relative(folder, path);
  return inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside)
    ? undefined
    : inside;
}

/**
 * Remove what Chrome keeps for these profile folders in the cache folder
 * (`chromeCacheFolder`): a disk cache it kept there before it was told to keep
 * one inside the profile, and the empty folder it still makes there at each start.
 */
export async function removeCachesOutside(
  profileDirs: readonly string[],
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
): Promise<void> {
  await Promise.all(
    profileDirs.map((profileDir) => {
      const outside = chromeCacheFolder(profileDir, platform, env);
      return outside
        ? rm(outside, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(
            () => undefined,
          )
        : undefined;
    }),
  );
}

/**
 * Every permission a site may ask for, refused in each context, as the
 * built-in engine refuses them: Chrome would otherwise ask in its own
 * window, where nobody sees it.
 */
const PERMISSIONS = [
  "geolocation",
  "notifications",
  "camera",
  "microphone",
  "clipboard-read",
  "clipboard-write",
  "midi",
  "midi-sysex",
  "background-sync",
  "persistent-storage",
  "local-fonts",
  "window-management",
  "idle-detection",
  "storage-access",
  "top-level-storage-access",
  "display-capture",
  "speaker-selection",
  "screen-wake-lock",
  "keyboard-lock",
  "pointer-lock",
  "captured-surface-control",
  "payment-handler",
  "nfc",
  "accelerometer",
  "gyroscope",
  "magnetometer",
  "ambient-light-sensor",
  "protected-media-identifier",
  "periodic-background-sync",
  "local-network-access",
];

export type ChromeEngineOptions = {
  browser?: InstalledBrowser;
  /** Where Chrome is on this computer, or nothing when it is not installed. */
  executable: () => string | undefined;
  platform: NodeJS.Platform;
  /** The app's own profile folder for Chrome. */
  profileDir: string;
  /** Where a download is written while it runs, before it moves where the core says. */
  downloadsDir: string;
  /** The environment every child the app starts runs with. */
  env: () => NodeJS.ProcessEnv;
  clipboard: ComputerClipboard;
  log: (line: string) => void;
  /**
   * Whether an app on this computer claims an address only another app
   * could open (`ChromePageInput.claims`); with none, Chrome asks nothing
   * about it on macOS and Windows. Linux reads no answer from it: Chrome
   * there asks about every such address, since it hands each to xdg-open.
   */
  claims?: (url: string) => boolean;
  /**
   * The kept profile's Chrome (docs/task-browser.md, "Signed-in sites"): its
   * browsers open in the profile's own default context, which outlives
   * them, rather than each in an empty one.
   */
  kept?: true;
  /**
   * With `kept`, one browser's own Chrome under the managed key
   * (docs/task-browser.md, "Installed browser engines"): `profileDir` is a
   * fresh folder its one browser opens in, the default context of a profile
   * on disk, which the organization's policy for the browser reaches whole -
   * its force-installed extensions and download rules among it. Chrome stops
   * once that browser closes and the folder goes with it; `stopped` is told
   * then, or once a start that failed has let go of the folder.
   */
  fresh?: { stopped: () => void };
  /**
   * The browser's own managed policy (`./chromePolicy.ts`), read before
   * each start under the managed key.
   */
  policy?: () => Promise<InstalledBrowserPolicy>;
  /** How long a force-installed extension has to start; a test shortens it. */
  extensionsMs?: number;
  /**
   * On a Mac, the person's own copy of this browser, handed a link another
   * app sent this browser's Chrome, or with no address a Dock click
   * (docs/task-browser.md, "The person's own browser on a Mac"). macOS
   * counts the app's Chrome as the person's running Chrome, and sends it what
   * the person meant for their own.
   */
  ownBrowser?: (url: string | undefined) => void;
  /**
   * With `ownBrowser`, hide one running app, by its process. While Stage
   * Manager is on, macOS puts a window that came out of the Dock back there
   * only while its app is hidden. A Dock click shows the app again.
   */
  hideApp?: (pid: number) => Promise<void>;
};

/**
 * Where the kept profile's Chrome sends its own connections when it starts
 * only to sign the captain out of a site, with no browser open: nowhere.
 */
const NOWHERE_PROXY = "127.0.0.1:9";

export type ChromeEngine = {
  /** Open a browser in Chrome; `ChromeUnavailable` when Chrome cannot. */
  open: (input: HostBrowserOpen) => Promise<HostBrowserPage>;
  /** End Chrome now, with every browser in it; settles once every Chrome it started has exited. */
  stop: () => Promise<void>;
  /**
   * Every page open in Chrome now, as a journey reads the built-in engine's
   * pages through the app (docs/task-browser.md, "Tests"): its address, what
   * an expression reads in it, and whether its window is on the desktop.
   */
  pages: () => ChromePageReading[];
  /**
   * In the kept profile, remove the cookies `pick` chooses and clear each
   * origin's own site data, starting Chrome for it when no browser is open.
   */
  forget?: (
    pick: (cookies: readonly HostCookie[]) => HostCookie[],
    origins: readonly string[],
  ) => Promise<void>;
  /**
   * Empty the kept profile: stop its Chrome and delete its folder, every
   * cookie and every origin's site data with it. The core asks only once no
   * browser is open in it.
   */
  forgetAll?: () => Promise<void>;
};

export type ChromePageReading = {
  url: () => string;
  evaluate: (expression: string) => Promise<unknown>;
  shown: () => Promise<boolean>;
  /** Chrome's own word for its window's state, which names a zoomed window maximized even in the Dock. */
  windowState: () => Promise<string | undefined>;
  /** Bring its window out of the Dock, as the person's click on Chrome's Dock icon does. */
  undock: () => Promise<void>;
  /** Make its window fill the screen's free area, as a person's zoom of a window out of the Dock does. */
  zoom: () => Promise<void>;
  /** The names of every cookie its browser holds, as the built-in engine's session lists them. */
  cookieNames: () => Promise<string[]>;
};

type Download = { target: HostDownloadTarget; bytes: number };

/** One task browser: a context of Chrome's, its pages and its downloads. */
type Context = {
  id: string;
  open: HostBrowserOpen;
  first?: ChromePage;
  ready?: (page: ChromePage) => void;
  pages: Map<string, ChromePage>;
  downloads: Map<string, Download>;
  downloadDir: string;
  cookies: HostBrowserCookies;
  /** What the captain let this browser's sites use, set in Chrome for its context. */
  grants: AskGrants;
  ended: boolean;
};

type Running = {
  pipe: CdpPipe;
  child: ChildProcess;
  version: string;
  /**
   * Started under the managed key: its downloads go through Chrome's own
   * download handling, where the organization's download rules apply, and
   * its browsers wait for the extensions its policy force-installs.
   */
  managed: boolean;
  /** The extensions its policy force-installs, read before it started. */
  extensions: readonly string[];
  /** The wait for them, once per Chrome. */
  extensionsReady?: Promise<void>;
  /** The proxy the kept profile's Chrome started with. */
  proxy?: string;
  /** The kept profile's permissions and downloads, set once for its default context. */
  keptReady?: Promise<void>;
  /** Kept browsers whose first page Chrome has not attached yet, oldest first. */
  awaitingFirst: Context[];
  /** The calls its pages make to programs on this computer. */
  computerCalls: ComputerCalls;
  contexts: Map<string, Context>;
  /** Each attached page's context and session, by its target. */
  targets: Map<string, { context: Context; sessionId: string }>;
  /** Each session Chrome attached, by id: its page, for its events. */
  sessions: Map<string, ChromePage>;
  /** Pages a page asked to open, by opener, with the address it asked for. */
  windowOpens: Map<string, string[]>;
  /**
   * The blank pages the engine opens for itself, by address, each told its
   * session: one clears a site's data, since Chrome clears an origin's data
   * only through a page's session, and one reaches Chrome's own clipboard.
   */
  ownPages: Map<string, (sessionId: string) => void>;
  /** Each address a page asked to open in a new tab or window, with when it asked. */
  asked: Map<string, number>;
  /** Its windows and the Dock. */
  dock: ChromeDock;
  /** Chrome's own clipboard, where it has no window and so never reaches the computer's. */
  ownClipboard?: OwnClipboard;
};

/** The address of a blank page the engine opens for itself. */
const OWN_PAGE = "about:blank#infinitary-own-";

export function createChromeEngine(options: ChromeEngineOptions): ChromeEngine {
  const browser = options.browser ?? "chrome";
  const name = browserNames[browser];
  // Chrome on Linux hands an address no app claims to xdg-open too, and asks
  // about it all the same, so every such move is one its question holds.
  const claims = options.platform === "linux" ? () => true : (options.claims ?? (() => false));
  /** A context as Chrome names it: the kept profile's is its default, which goes unnamed. */
  const contextOf = (context: Context): { browserContextId?: string } =>
    options.kept ? {} : { browserContextId: context.id };
  let running: Promise<Running> | undefined;
  let current: Running | undefined;
  let opening = 0;
  // Each Chrome still on its way out, so a stop can wait until its profile is let go.
  const exiting = new Set<Promise<void>>();

  /** One browser's own profile folder, and what Chrome kept for it in the cache folder. */
  const removeFreshProfile = async (): Promise<void> => {
    // Chrome's helpers may still be letting go of the folder: tried a few times.
    await rm(options.profileDir, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 200,
    }).catch(() => undefined);
    await removeCachesOutside([options.profileDir], options.platform, options.env());
  };

  /**
   * A start that failed. One browser's own Chrome never reaches its stop
   * then, so its folders go here once any Chrome it spawned has exited, and
   * its owner forgets it.
   */
  const startFailed = (child: ChildProcess | undefined): void => {
    const fresh = options.fresh;
    if (!fresh) return;
    const gone = (async () => {
      if (child && child.exitCode === null && child.signalCode === null)
        await new Promise<void>((resolve) => child.once("exit", () => resolve()));
      await rm(options.downloadsDir, { recursive: true, force: true }).catch(() => undefined);
      await removeFreshProfile();
      fresh.stopped();
    })();
    exiting.add(gone);
    void gone.then(() => exiting.delete(gone));
  };

  const start = async (proxy: string | undefined, managed: boolean): Promise<Running> => {
    const spawned: { child?: ChildProcess } = {};
    try {
      return await startChrome(proxy, managed, spawned);
    } catch (error) {
      startFailed(spawned.child);
      throw error;
    }
  };

  const startChrome = async (
    proxy: string | undefined,
    managed: boolean,
    spawned: { child?: ChildProcess },
  ): Promise<Running> => {
    const executable = options.executable();
    if (!executable) throw new ChromeUnavailable("not-installed", `no ${name} on this computer`);
    // The browser's own policy is read before it starts: one that turns off
    // its debugging pipe would only let it time out.
    const policy = managed && options.policy ? await options.policy() : undefined;
    if (policy && !policy.debugging) {
      throw new ChromeUnavailable(
        "debugging-off",
        // i18n-exempt: a log detail; the person reads the catalog words for its reason
        `${name}'s managed policy sets RemoteDebuggingAllowed to false`,
      );
    }
    await mkdir(options.profileDir, { recursive: true, mode: 0o700 });
    // A Chrome told to stop still holds the profile until it exits.
    await Promise.all([...exiting]);
    if (managed) await keepDownloadsIn(options.profileDir, keptDownloads());
    let child: ChildProcess;
    try {
      child = spawn(
        executable,
        chromeArguments(options.profileDir, options.platform, proxy, browser),
        {
          // Chrome starts in its own folder, so nothing it starts that outlives
          // it keeps the app's folder as its own.
          cwd: dirname(executable),
          // A windowless Chrome never learns where the desktop is either: its
          // graphics libraries would still connect to it (Mesa asks it which card to use).
          env: windowless(options.platform)
            ? { ...options.env(), DISPLAY: undefined, WAYLAND_DISPLAY: undefined }
            : options.env(),
          stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"],
        },
      );
    } catch (error) {
      throw new ChromeUnavailable("would-not-start", String(error));
    }
    spawned.child = child;
    // A site the person let use the microphone or camera here is no crewmate's program (docs/macos-privacy.md).
    if (child.pid) child.once("exit", processRoots.addOwnBrowser(child.pid));
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr = `${stderr}${chunk.toString("utf8")}`.slice(-2_000);
    });
    const pipe = new CdpPipe(child.stdio[3] as Writable, child.stdio[4] as Readable);
    const spawnFailed = new Promise<never>((_resolve, reject) => {
      child.once("error", (error) =>
        reject(new ChromeUnavailable("would-not-start", String(error))),
      );
      child.once("exit", (code, signal) =>
        reject(
          new ChromeUnavailable(
            "would-not-start",
            `Chrome ended at its start (${signal ?? code}): ${stderr.trim()}`,
          ),
        ),
      );
    });
    spawnFailed.catch(() => undefined);
    let timer: NodeJS.Timeout | undefined;
    const timedOut = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new ChromeUnavailable("would-not-start", "Chrome did not answer")),
        START_MS,
      );
    });
    let product: string;
    try {
      ({ product } = await Promise.race([
        pipe.send<{ product: string }>("Browser.getVersion"),
        spawnFailed,
        timedOut,
      ]));
    } catch (error) {
      child.kill();
      pipe.close();
      throw error instanceof ChromeUnavailable
        ? error
        : new ChromeUnavailable("would-not-start", String(error));
    } finally {
      clearTimeout(timer);
    }
    if (chromeTooOld(product, options.platform)) {
      void pipe.send("Browser.close").catch(() => undefined);
      setTimeout(() => child.kill(), STOP_MS).unref();
      throw new ChromeUnavailable(
        "too-old",
        `${product} is older than ${minimumChromeMajor(options.platform)}`,
      );
    }
    const state: Running = {
      pipe,
      child,
      version: product.replace(/^(?:Chrome|Edg)\//, ""),
      managed,
      extensions: policy?.extensions ?? [],
      ...(proxy ? { proxy } : {}),
      awaitingFirst: [],
      computerCalls: new ComputerCalls(pipe, (frameId) => contextOfFrame(state, frameId)?.open),
      contexts: new Map(),
      targets: new Map(),
      sessions: new Map(),
      ownPages: new Map(),
      windowOpens: new Map(),
      asked: new Map(),
      dock: createChromeDock({
        send: pipe.send.bind(pipe),
        pid: child.pid,
        name,
        log: options.log,
        ownBrowser: options.ownBrowser,
        hideApp: options.hideApp,
      }),
    };
    if (windowless(options.platform)) {
      state.ownClipboard = ownClipboard(options.clipboard, () => clipboardPage(state));
    }
    pipe.on((method, params, sessionId) => event(state, method, params, sessionId));
    pipe.onClose(() => ended(state, `${name} closed`));
    child.once("exit", () => pipe.close());
    // A new page in any context is held until its requests are heard.
    await pipe.send("Target.setDiscoverTargets", { discover: true });
    await state.computerCalls.start();
    await pipe.send("Target.setAutoAttach", {
      autoAttach: true,
      waitForDebuggerOnStart: true,
      flatten: true,
      // A service or shared worker belongs to a browser, not a page, so
      // Chrome attaches it here; its requests are asked of the core too.
      filter: [{ type: "page" }, { type: "service_worker" }, { type: "shared_worker" }],
    });
    options.log(`[task-browser] ${name} ${state.version} started`);
    return state;
  };

  /** Chrome is gone: every browser in it is gone with it. */
  const ended = (state: Running, reason: string): void => {
    state.dock.stop();
    if (current === state) {
      current = undefined;
      running = undefined;
    }
    for (const context of state.contexts.values()) {
      context.ended = true;
      for (const page of context.pages.values()) page.gone(reason);
      for (const download of context.downloads.values()) {
        download.target.done({ state: "cancelled", bytes: download.bytes });
      }
      context.downloads.clear();
    }
    state.contexts.clear();
  };

  const stopChrome = (state: Running): void => {
    const child = state.child;
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = new Promise<void>((resolve) => child.once("exit", () => resolve())).then(
      async () => {
        await rm(options.downloadsDir, { recursive: true, force: true }).catch(() => undefined);
        if (!options.fresh) return;
        await removeFreshProfile();
        options.fresh.stopped();
      },
    );
    exiting.add(exited);
    void exited.then(() => exiting.delete(exited));
    void state.pipe.send("Browser.close").catch(() => undefined);
    setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill();
    }, STOP_MS).unref();
  };

  /** A context ended: Chrome stops once none is open or opening. */
  const release = (state: Running, context: Context): void => {
    if (context.ended) return;
    context.ended = true;
    state.contexts.delete(context.id);
    for (const [guid, download] of context.downloads) {
      void state.pipe
        .send("Browser.cancelDownload", { guid, ...contextOf(context) })
        .catch(() => undefined);
      download.target.done({ state: "cancelled", bytes: download.bytes });
    }
    context.downloads.clear();
    if (options.kept) {
      // The profile outlives the browser: only its pages go.
      state.awaitingFirst = state.awaitingFirst.filter((each) => each !== context);
      for (const targetId of context.pages.keys()) {
        void state.pipe.send("Target.closeTarget", { targetId }).catch(() => undefined);
      }
    } else {
      void state.pipe
        .send("Target.disposeBrowserContext", { browserContextId: context.id })
        .catch(() => undefined)
        .then(() => rm(context.downloadDir, { recursive: true, force: true }))
        .catch(() => undefined);
    }
    stopIfIdle(state);
  };

  /**
   * Chrome stops once no context is open or opening. The kept profile's
   * Chrome, once it started for a browser behind the kept guard, runs until
   * the app quits or Remove all empties it, as the built-in engine's kept
   * partition does: a sign-in a site keeps only in a cookie for the browser's
   * session lives in that Chrome's memory, and would go with it.
   */
  const stopIfIdle = (state: Running): void => {
    if (options.kept && !options.fresh && state.proxy !== NOWHERE_PROXY) return;
    if (state.contexts.size === 0 && opening === 0 && current === state) {
      current = undefined;
      running = undefined;
      stopChrome(state);
    }
  };

  const event = (
    state: Running,
    method: string,
    params: Record<string, unknown>,
    sessionId: string | undefined,
  ): void => {
    if (sessionId) {
      const page = state.sessions.get(sessionId);
      if (page) {
        if (method === "Page.windowOpen") {
          const target = [...state.targets].find(([, route]) => route.sessionId === sessionId);
          if (target) {
            const asked = state.windowOpens.get(target[0]) ?? [];
            asked.push(String(params.url ?? "about:blank"));
            state.windowOpens.set(target[0], asked);
          }
          askedToOpen(state, String(params.url ?? ""));
        }
        // A link opened in a new tab, by a modifier key or a middle click,
        // has no opener: the ask its page made marks it as the page's own.
        if (
          method === "Page.frameRequestedNavigation" &&
          params.disposition !== "currentTab" &&
          params.disposition !== "download"
        ) {
          askedToOpen(state, String(params.url ?? ""));
        }
        page.message(method, params, sessionId);
        // A frame or worker attached under a page sends its events under its own session.
        if (method === "Target.attachedToTarget") {
          state.sessions.set(String(params.sessionId), page);
        } else if (method === "Target.detachedFromTarget") {
          state.sessions.delete(String(params.sessionId));
        }
      }
      return;
    }
    if (method === "Target.attachedToTarget") {
      void attached(state, params);
      return;
    }
    if (method === "Target.targetCreated") {
      const info = params.targetInfo as { targetId: string; type?: string };
      if (info.type === "service_worker") state.computerCalls.serviceWorkers.add(info.targetId);
      return;
    }
    if (method === "Target.targetInfoChanged") {
      const info = params.targetInfo as { targetId: string; url?: string; title?: string };
      const route = state.targets.get(info.targetId);
      route?.context.pages.get(info.targetId)?.info({ url: info.url, title: info.title });
      return;
    }
    if (method === "Target.targetDestroyed" || method === "Target.detachedFromTarget") {
      // A worker of a browser's goes with its session.
      if (method === "Target.detachedFromTarget" && !state.targets.has(String(params.targetId))) {
        state.sessions.delete(String(params.sessionId));
      }
      const targetId = String(params.targetId);
      if (method === "Target.targetDestroyed") state.computerCalls.ended(targetId);
      const route = state.targets.get(targetId);
      if (!route) return;
      state.targets.delete(targetId);
      state.sessions.delete(route.sessionId);
      const page = route.context.pages.get(targetId);
      route.context.pages.delete(targetId);
      if (page) state.computerCalls.closed(route.context.open, page);
      // A browser that already ended, or never finished opening, tells the core nothing more.
      if (!page || route.context.ended) return;
      if (page === route.context.first) {
        // Closed in Chrome itself rather than by the core: the browser is gone.
        page.gone("closed");
        release(state, route.context);
      } else {
        page.closedItself();
      }
      return;
    }
    if (method === "Fetch.requestPaused") {
      state.computerCalls.paused(params);
      return;
    }
    if (method === "Browser.downloadWillBegin") {
      downloadBegins(state, params);
      return;
    }
    if (method === "Browser.downloadProgress") {
      downloadProgress(state, params);
    }
  };

  /**
   * Close a page once `before` ran, and put the window Chrome brought out for
   * it back in the Dock, when that is one the host keeps there.
   */
  const closeAndDock = async (
    state: Running,
    targetId: string,
    before: () => Promise<unknown>,
  ): Promise<void> => {
    const windowId = await state.pipe
      .send<{ windowId: number }>("Browser.getWindowForTarget", { targetId })
      .then(
        (answer) => answer.windowId,
        () => undefined,
      );
    await before().catch(() => undefined);
    await state.pipe.send("Target.closeTarget", { targetId }).catch(() => undefined);
    if (windowId !== undefined && state.dock.keeps(windowId)) await state.dock.put(windowId);
  };

  /**
   * A page the app will not run. Closing it while Chrome holds it at its
   * start ends the page that opened it too, so it runs first with every
   * request it makes held, and never let go, until it closes.
   */
  const discard = (state: Running, sessionId: string, targetId: string): void => {
    void closeAndDock(state, targetId, async () => {
      await state.pipe.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] }, sessionId);
      await state.pipe.send("Runtime.runIfWaitingForDebugger", {}, sessionId);
    });
  };

  /** A page asked to open `url` in a new tab or window. */
  const askedToOpen = (state: Running, url: string): void => {
    const now = Date.now();
    for (const [address, at] of state.asked) if (now - at > ASKED_MS) state.asked.delete(address);
    if (url) state.asked.set(url, now);
  };

  /**
   * A page from outside Chrome's pages, as `fromOutside` reads it, that no
   * page asked for: it closes without running, the window it came out in
   * goes back to the Dock, and the person's own browser gets it.
   */
  const outside = (
    state: Running,
    info: {
      targetId: string;
      type?: string;
      openerId?: string;
      openerFrameId?: string;
      url?: string;
    },
  ): boolean => {
    if (!options.ownBrowser || info.type !== "page" || info.openerId || info.openerFrameId) {
      return false;
    }
    const from = fromOutside(info.url);
    if (!from || (info.url && state.asked.has(info.url))) return false;
    void closeAndDock(state, info.targetId, async () => undefined);
    state.dock.handOff(from.url);
    return true;
  };

  /** A page Chrome attached and holds before it runs: a browser's first, or one a page opened. */
  const attached = async (state: Running, params: Record<string, unknown>): Promise<void> => {
    if (outside(state, params.targetInfo as { targetId: string })) return;
    await state.dock.whileOpening(() => attachedPage(state, params));
  };

  const attachedPage = async (state: Running, params: Record<string, unknown>): Promise<void> => {
    const sessionId = String(params.sessionId);
    const info = params.targetInfo as {
      targetId: string;
      type?: string;
      browserContextId?: string;
      openerId?: string;
      url?: string;
    };
    if (info.url?.startsWith("chrome-extension://")) {
      // The organization's extension: it runs as Chrome runs it, never as a
      // page of a task browser, and never takes a browser's first page.
      state.computerCalls.extensions.add(info.targetId);
      void state.pipe
        .send("Runtime.runIfWaitingForDebugger", {}, sessionId)
        .catch(() => undefined)
        .then(() => state.pipe.send("Target.detachFromTarget", { sessionId }))
        .catch(() => undefined);
      return;
    }
    const lent = info.url ? state.ownPages.get(info.url) : undefined;
    if (lent) {
      // Held at its start; it lends the engine its session, and never takes
      // the place of a kept browser waiting for its first page.
      lent(sessionId);
      return;
    }
    const context = options.kept
      ? keptContextOf(state, info)
      : info.browserContextId
        ? state.contexts.get(info.browserContextId)
        : undefined;
    const send = (method: string, sent: Record<string, unknown> = {}): Promise<unknown> =>
      state.pipe.send(method, sent, sessionId);
    if (info.type === "service_worker" || info.type === "shared_worker") {
      worker(state, sessionId, context, info.url);
      return;
    }
    if (!context || context.ended) {
      // Not a task browser's page: nothing of the app's runs in it.
      discard(state, sessionId, info.targetId);
      return;
    }
    if (!context.first) {
      const page = await driveChromePage({
        pipe: state.pipe,
        sessionId,
        targetId: info.targetId,
        events: context.open,
        open: context.open,
        mark: state.computerCalls.mark,
        viewport: context.open.viewport,
        cookies: context.cookies,
        clipboard: options.clipboard,
        ownClipboard: state.ownClipboard,
        grants: context.grants,
        pictureFromStream: pictureFromStream(options.platform),
        ...windowOf(state, info.targetId, sessionId),
        claims,
        close: () => release(state, context),
      }).catch(() => undefined);
      if (!page) {
        void send("Runtime.runIfWaitingForDebugger").catch(() => undefined);
        return;
      }
      context.first = page;
      context.pages.set(info.targetId, page);
      state.targets.set(info.targetId, { context, sessionId });
      state.sessions.set(sessionId, page);
      await page.run().catch(() => undefined);
      // A page Chrome could not prepare is never handed to the core.
      if (!(await page.prepared.then(() => true).catch(() => false))) return;
      context.ready?.(page);
      return;
    }
    // A page one of its pages opened: it joins the browser when the core lets it.
    const opener = info.openerId ?? [...context.pages.keys()][0] ?? "";
    const asked = state.windowOpens.get(opener)?.shift();
    const popup = context.open.onPopup(asked ?? (info.url || "about:blank"));
    if (!popup) {
      discard(state, sessionId, info.targetId);
      return;
    }
    const page = await driveChromePage({
      pipe: state.pipe,
      sessionId,
      targetId: info.targetId,
      events: popup.events as HostPageEvents,
      open: context.open,
      mark: state.computerCalls.mark,
      viewport: popup.viewport,
      cookies: context.cookies,
      clipboard: options.clipboard,
      ownClipboard: state.ownClipboard,
      grants: context.grants,
      pictureFromStream: pictureFromStream(options.platform),
      ...windowOf(state, info.targetId, sessionId),
      claims,
      close: () => {
        void state.pipe
          .send("Target.closeTarget", { targetId: info.targetId })
          .catch(() => undefined);
      },
    }).catch(() => undefined);
    if (!page) {
      discard(state, sessionId, info.targetId);
      return;
    }
    context.pages.set(info.targetId, page);
    state.targets.set(info.targetId, { context, sessionId });
    state.sessions.set(sessionId, page);
    await page.run().catch(() => undefined);
    if (!(await page.prepared.then(() => true).catch(() => false))) {
      context.pages.delete(info.targetId);
      state.targets.delete(info.targetId);
      state.sessions.delete(sessionId);
      discard(state, sessionId, info.targetId);
      return;
    }
    popup.opened(page.page);
    await minimize(state, info.targetId);
  };

  /**
   * Which kept browser a page Chrome attached in the kept profile's one
   * context belongs to: its opener's, a page opened by another; or the
   * oldest browser still waiting for its first page. A worker belongs to
   * the profile, so it is judged as the first browser's page in it would be.
   */
  const keptContextOf = (
    state: Running,
    info: { type?: string; openerId?: string },
  ): Context | undefined => {
    if (info.type === "service_worker" || info.type === "shared_worker") {
      return [...state.contexts.values()].find((each) => !each.ended && each.first);
    }
    const opener = info.openerId ? state.targets.get(info.openerId)?.context : undefined;
    if (opener) return opener;
    return state.awaitingFirst.shift();
  };

  /**
   * A browser's service or shared worker: its requests go to its browser's
   * first page, to be judged by the worker's own script's origin. A worker of no task
   * browser's runs with every request held.
   */
  const worker = (
    state: Running,
    sessionId: string,
    context: Context | undefined,
    url: string | undefined,
  ): void => {
    const page = context && !context.ended ? context.first : undefined;
    if (page) {
      state.sessions.set(sessionId, page);
      page.adopt(sessionId, url);
      return;
    }
    void state.pipe
      .send("Fetch.enable", { patterns: [{ urlPattern: "*" }] }, sessionId)
      .catch(() => undefined)
      .then(() => state.pipe.send("Runtime.runIfWaitingForDebugger", {}, sessionId))
      .catch(() => undefined);
  };

  /**
   * How a page's window opens. A windowless Chrome's is never minimized: it is
   * on no screen already, and there Chrome draws a minimized page's first
   * frame only sometimes, without which a press is lost and no picture comes.
   */
  const hidden = windowless(options.platform) ? {} : { windowState: "minimized" };

  /** Chrome's window for a page goes to the Dock: the page keeps drawing, nobody sees it there. */
  const minimize = async (state: Running, targetId: string): Promise<void> => {
    if (windowless(options.platform)) return;
    try {
      const { windowId } = await state.pipe.send<{ windowId: number }>(
        "Browser.getWindowForTarget",
        { targetId },
      );
      await state.dock.put(windowId);
    } catch {
      // A tab in a window already minimized has nothing more to do.
    }
  };

  /**
   * Chrome's window for a page comes out of the Dock and to the front, for
   * the captain to answer a passkey's prompt Chrome draws there
   * (docs/task-browser.md, "A passkey in Chrome"), or goes back to the Dock.
   */
  const showWindow = async (
    state: Running,
    targetId: string,
    sessionId: string,
    shown: boolean,
  ): Promise<void> => {
    if (!shown) {
      await minimize(state, targetId);
      return;
    }
    try {
      const { windowId } = await state.pipe.send<{ windowId: number }>(
        "Browser.getWindowForTarget",
        { targetId },
      );
      await state.dock.bringOut(windowId);
      await state.pipe.send("Page.bringToFront", {}, sessionId);
    } catch {
      // A page already gone has no window to show.
    }
  };

  /** A page's way to its window, which a Chrome with none on the desktop does not have. */
  const windowOf = (
    state: Running,
    targetId: string,
    sessionId: string,
  ): Pick<ChromePageInput, "showWindow"> =>
    windowless(options.platform)
      ? {}
      : { showWindow: (shown) => showWindow(state, targetId, sessionId, shown) };

  const grantsOf = (state: Running, context: () => Context | undefined): AskGrants =>
    new AskGrants(async (permission, origin, granted) => {
      const made = context();
      await state.pipe.send("Browser.setPermission", {
        permission: { name: permission },
        setting: granted ? "granted" : "denied",
        origin,
        ...(made ? contextOf(made) : {}),
      });
    });

  const contextOfFrame = (state: Running, frameId: string): Context | undefined => {
    for (const context of state.contexts.values()) {
      for (const page of context.pages.values()) if (page.hasFrame(frameId)) return context;
    }
    return undefined;
  };

  /** A page started a download: where the core says it goes, or nowhere. */
  const downloadBegins = (state: Running, params: Record<string, unknown>): void => {
    const guid = String(params.guid);
    const context = contextOfFrame(state, String(params.frameId));
    if (!context) return;
    const target = context.open.onDownload({
      url: String(params.url ?? ""),
      name: String(params.suggestedFilename ?? "download"),
      bytes: 0,
    });
    if (!target) {
      void state.pipe
        .send("Browser.cancelDownload", { guid, ...contextOf(context) })
        .catch(() => undefined);
      return;
    }
    context.downloads.set(guid, { target, bytes: 0 });
  };

  const downloadProgress = (state: Running, params: Record<string, unknown>): void => {
    const guid = String(params.guid);
    for (const context of state.contexts.values()) {
      const download = context.downloads.get(guid);
      if (!download) continue;
      download.bytes = Number(params.receivedBytes ?? download.bytes);
      if (params.state === "inProgress") return;
      context.downloads.delete(guid);
      if (params.state === "canceled") {
        download.target.done({ state: "cancelled", bytes: download.bytes });
        return;
      }
      // Chrome's own download handling names the file itself, and says where.
      const written =
        typeof params.filePath === "string" ? params.filePath : join(context.downloadDir, guid);
      void moveFile(written, download.target.path).then(
        () => download.target.done({ state: "completed", bytes: download.bytes }),
        () => download.target.done({ state: "interrupted", bytes: download.bytes }),
      );
      return;
    }
  };

  const ensure = async (proxy?: string, managed = false): Promise<Running> => {
    // The kept profile's Chrome started without the kept guard, only to
    // sign out of a site, or without the managed key, starts again with
    // them once nothing is open in it.
    if (options.kept && proxy && running) {
      const state = await running.catch(() => undefined);
      if (
        state &&
        (state.proxy !== proxy || (managed && !state.managed)) &&
        state.contexts.size === 0 &&
        current === state
      ) {
        current = undefined;
        running = undefined;
        stopChrome(state);
      }
    }
    if (!running) {
      const starting = start(options.kept ? (proxy ?? NOWHERE_PROXY) : undefined, managed);
      running = starting;
      starting.then(
        (state) => {
          if (running === starting) current = state;
        },
        () => {
          if (running === starting) running = undefined;
        },
      );
    }
    return running;
  };

  const open = async (input: HostBrowserOpen): Promise<HostBrowserPage> => {
    opening += 1;
    let state: Running | undefined;
    let context: Context | undefined;
    const opened = (async (): Promise<ChromePage> => {
      if (options.kept) {
        const managed = input.installedOnly === true;
        const running = await ensure(`${input.proxy.host}:${input.proxy.port}`, managed);
        state = running;
        if (running.proxy !== `${input.proxy.host}:${input.proxy.port}`) {
          throw new ChromeUnavailable(
            "would-not-start",
            // i18n-exempt: a log detail; the person reads the catalog words for its reason
            "the kept profile is held by another guard",
          );
        }
        if (managed && !running.managed) {
          throw new ChromeUnavailable(
            "would-not-start",
            // i18n-exempt: a log detail; the person reads the catalog words for its reason
            "the kept profile is open from before the organization's policy",
          );
        }
        await keptReady(running);
        await extensionsReady(running);
        const made: Context = {
          id: `kept-${running.contexts.size}-${Date.now()}-${Math.random()}`,
          open: input,
          pages: new Map(),
          downloads: new Map(),
          downloadDir: keptDownloads(),
          cookies: contextCookies(running.pipe, undefined),
          grants: grantsOf(running, () => undefined),
          ended: false,
        };
        context = made;
        running.contexts.set(made.id, made);
        const ready = new Promise<ChromePage>((resolve) => {
          made.ready = resolve;
        });
        running.awaitingFirst.push(made);
        const { targetId } = await running.pipe.send<{ targetId: string }>("Target.createTarget", {
          url: "about:blank",
          newWindow: true,
          background: true,
          ...hidden,
        });
        const page = await ready;
        await minimize(running, targetId);
        return page;
      }
      const running = await ensure();
      state = running;
      const { browserContextId } = await running.pipe.send<{ browserContextId: string }>(
        "Target.createBrowserContext",
        {
          proxyServer: `${input.proxy.host}:${input.proxy.port}`,
          // Loopback too goes to the guard, which carries only what the
          // browser registered: Chrome's request pausing never sees a
          // websocket open, and loopback would otherwise skip the proxy.
          proxyBypassList: "<-loopback>",
        },
      );
      const downloadDir = join(options.downloadsDir, browserContextId);
      await mkdir(downloadDir, { recursive: true, mode: 0o700 });
      const made: Context = {
        id: browserContextId,
        open: input,
        pages: new Map(),
        downloads: new Map(),
        downloadDir,
        cookies: contextCookies(running.pipe, browserContextId),
        grants: grantsOf(running, () => made),
        ended: false,
      };
      context = made;
      running.contexts.set(browserContextId, made);
      for (const name of PERMISSIONS) {
        await running.pipe
          .send("Browser.setPermission", {
            permission: { name },
            setting: "denied",
            browserContextId,
          })
          .catch(() => undefined);
      }
      await running.pipe.send("Browser.setDownloadBehavior", {
        behavior: "allowAndName",
        browserContextId,
        downloadPath: downloadDir,
        eventsEnabled: true,
      });
      const ready = new Promise<ChromePage>((resolve) => {
        made.ready = resolve;
      });
      const { targetId } = await running.pipe.send<{ targetId: string }>("Target.createTarget", {
        url: "about:blank",
        browserContextId,
        newWindow: true,
        background: true,
        ...hidden,
      });
      const page = await ready;
      await minimize(running, targetId);
      return page;
    })();
    // The whole open is bounded: Chrome's start and then its page each get
    // the start's wait, and a page that never answers is no browser. Under
    // the managed key the extensions' own wait comes on top, so a missing
    // extension is named rather than taken for a page that never answered.
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new ChromeUnavailable("would-not-start", "its page did not answer")),
        2 * START_MS +
          (options.kept && input.installedOnly === true
            ? (options.extensionsMs ?? EXTENSIONS_MS)
            : 0),
      );
    });
    try {
      const page = await Promise.race([opened, late]);
      page.page.engine = { kind: browser, version: (state as Running | undefined)?.version ?? "" };
      return page.page;
    } catch (error) {
      // What the open still makes after it gave up goes as soon as it is made.
      const end = (): void => {
        const ran = state as Running | undefined;
        if (context && ran) release(ran, context);
        else if (ran) stopIfIdle(ran);
      };
      end();
      void opened.then(end, end);
      if (error instanceof ChromeUnavailable) throw error;
      throw new ChromeUnavailable("would-not-start", String(error));
    } finally {
      clearTimeout(timer);
      opening -= 1;
      // An open that failed was the last thing Chrome was kept for.
      const ran = state as Running | undefined;
      if (ran) stopIfIdle(ran);
    }
  };

  const keptReady = (state: Running): Promise<void> => {
    state.keptReady ??= (async () => {
      for (const name of PERMISSIONS) {
        await state.pipe
          .send("Browser.setPermission", { permission: { name }, setting: "denied" })
          .catch(() => undefined);
      }
      const downloadPath = keptDownloads();
      await mkdir(downloadPath, { recursive: true, mode: 0o700 });
      await state.pipe.send(
        "Browser.setDownloadBehavior",
        state.managed
          ? // Chrome's own download handling, where the organization's
            // download rules and scans apply; the profile's preferences,
            // written before it started, send each file here.
            { behavior: "default", eventsEnabled: true }
          : { behavior: "allowAndName", downloadPath, eventsEnabled: true },
      );
    })();
    return state.keptReady;
  };

  /** Where the kept profile's or one browser's own Chrome writes a download while it runs. */
  const keptDownloads = (): string => join(options.downloadsDir, "kept");

  /**
   * Each extension the browser's policy force-installs is installed or
   * running before a browser's first page, looked for every
   * `EXTENSION_POLL_MS`: a target of its own (its service worker or
   * background page), or its folder in the profile, which an extension with
   * neither has once installed. Past the wait the open is refused, naming
   * the first one missing.
   */
  const extensionsReady = (state: Running): Promise<void> => {
    if (state.extensions.length === 0) return Promise.resolve();
    state.extensionsReady ??= (async () => {
      const deadline = Date.now() + (options.extensionsMs ?? EXTENSIONS_MS);
      let missing = [...state.extensions];
      for (;;) {
        const { targetInfos } = await state.pipe
          .send<{ targetInfos: { url?: string }[] }>("Target.getTargets")
          .catch(() => ({ targetInfos: [] as { url?: string }[] }));
        const running = new Set(
          targetInfos.map(
            (info) => /^chrome-extension:\/\/([a-p]{32})\//.exec(info.url ?? "")?.[1],
          ),
        );
        missing = missing.filter(
          (id) =>
            !running.has(id) &&
            // i18n-exempt: Chrome's own folder names
            !existsSync(join(options.profileDir, "Default", "Extensions", id)),
        );
        if (missing.length === 0) return;
        if (Date.now() >= deadline) {
          throw new ChromeUnavailable(
            "extension-missing",
            // i18n-exempt: a log detail; the person reads the catalog words for its reason
            `the extension ${missing[0]} that ${name}'s policy installs did not start`,
            missing[0],
          );
        }
        await new Promise((resolve) => setTimeout(resolve, EXTENSION_POLL_MS));
      }
    })();
    // A missed wait is not remembered: the kept profile's Chrome outlives
    // it, and the next open waits again for an install still under way.
    const waiting = state.extensionsReady;
    waiting.catch(() => {
      if (state.extensionsReady === waiting) state.extensionsReady = undefined;
    });
    return waiting;
  };

  /**
   * Clear each origin's own site data in the kept profile. Chrome answers
   * the browser's own session with an internal error, so the clearing goes
   * through a page's session: an open page's, or a blank page held at its
   * start for it and closed after.
   */
  const clearOrigins = async (state: Running, origins: readonly string[]): Promise<void> => {
    // Bounded: a page Chrome is slow to clear never holds up the hand back.
    const clear = async (sessionId: string): Promise<void> => {
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error("Chrome did not clear the site's data")),
          START_MS,
        );
      });
      try {
        for (const origin of origins) {
          await Promise.race([
            state.pipe.send(
              "Storage.clearDataForOrigin",
              { origin, storageTypes: "all" },
              sessionId,
            ),
            late,
          ]);
        }
      } finally {
        clearTimeout(timer);
      }
    };
    // Only a page of a browser still open: Chrome never answers through the
    // session of a page that is closing, and one may have let its session go.
    const open = [...state.targets.values()]
      .filter((route) => !route.context.ended)
      .at(-1)?.sessionId;
    if (
      open &&
      (await clear(open).then(
        () => true,
        () => false,
      ))
    )
      return;
    const { targetId, sessionId } = await ownPage(state);
    try {
      await clear(sessionId);
    } finally {
      await state.pipe.send("Target.closeTarget", { targetId }).catch(() => undefined);
    }
  };

  /** A blank page of the engine's own, held before anything runs in it. */
  const ownPage = async (state: Running): Promise<{ targetId: string; sessionId: string }> => {
    const address = `${OWN_PAGE}${randomUUID()}`;
    const lent = new Promise<string>((resolve) => state.ownPages.set(address, resolve));
    let targetId: string | undefined;
    try {
      ({ targetId } = await state.pipe.send<{ targetId: string }>("Target.createTarget", {
        url: address,
        newWindow: true,
        background: true,
        ...hidden,
      }));
      const sessionId = await Promise.race([
        lent,
        new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), START_MS)),
      ]);
      if (sessionId) return { targetId, sessionId };
    } finally {
      state.ownPages.delete(address);
    }
    await state.pipe.send("Target.closeTarget", { targetId }).catch(() => undefined);
    throw new Error("Chrome lent the engine no page of its own");
  };

  /** The page Chrome's own clipboard is read and written through, at an address the engine answers itself. */
  const clipboardPage = async (state: Running): Promise<ClipboardPage> => {
    const { targetId, sessionId } = await ownPage(state);
    const send: ClipboardPage["send"] = (method, params) =>
      state.pipe.send(method, params ?? {}, sessionId);
    const close = (): void => {
      void state.pipe.send("Target.closeTarget", { targetId }).catch(() => undefined);
    };
    const answering = state.pipe.on((method, params, from) => {
      if (from !== sessionId || method !== "Fetch.requestPaused") return;
      void send("Fetch.fulfillRequest", {
        requestId: params.requestId,
        responseCode: 200,
        responseHeaders: [{ name: "Content-Type", value: "text/html" }],
      }).catch(() => undefined);
    });
    try {
      for (const name of ["clipboard-read", "clipboard-write"]) {
        await state.pipe.send("Browser.setPermission", {
          permission: { name },
          setting: "granted",
          origin: CLIPBOARD_SITE,
        });
      }
      await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
      // The clipboard answers only a page that has focus.
      await send("Emulation.setFocusEmulationEnabled", { enabled: true });
      await send("Runtime.runIfWaitingForDebugger");
      await send("Page.navigate", { url: `${CLIPBOARD_SITE}/` });
      return { send, close };
    } catch (error) {
      close();
      throw error;
    } finally {
      answering();
    }
  };

  const forget = async (
    pick: (cookies: readonly HostCookie[]) => HostCookie[],
    origins: readonly string[],
  ): Promise<void> => {
    // A profile never made holds nothing to sign out of.
    if (!options.executable() || !existsSync(options.profileDir)) return;
    opening += 1;
    let state: Running | undefined;
    try {
      state = await ensure();
      const cookies = contextCookies(state.pipe, undefined);
      await cookies.remove(pick(await cookies.all()));
      if (origins.length > 0) await clearOrigins(state, origins);
    } finally {
      opening -= 1;
      if (state) stopIfIdle(state);
    }
  };

  const forgetAll = async (): Promise<void> => {
    const state = current;
    if (state) {
      ended(state, `Infinitary removed every sign-in kept in ${name}`);
      stopChrome(state);
    }
    await Promise.all([...exiting]);
    await rm(options.profileDir, { recursive: true, force: true });
  };

  return {
    open,
    ...(options.kept ? { forget, forgetAll } : {}),
    stop: async () => {
      const state = current;
      if (state) {
        ended(state, `Infinitary stopped ${name}`);
        stopChrome(state);
      }
      await Promise.all([...exiting]);
    },
    pages: () => {
      const state = current;
      if (!state) return [];
      return [...state.targets].map(([targetId, { context }]) => {
        const page = context.pages.get(targetId);
        const windowOf = async (): Promise<number> =>
          (
            await state.pipe.send<{ windowId: number }>("Browser.getWindowForTarget", {
              targetId,
            })
          ).windowId;
        const setState = async (windowState: string): Promise<void> => {
          await state.pipe.send("Browser.setWindowBounds", {
            windowId: await windowOf(),
            bounds: { windowState },
          });
        };
        return {
          url: () => page?.page.url() ?? "",
          evaluate: (expression: string) =>
            page ? page.evaluate(expression) : Promise.resolve(null),
          shown: async () =>
            (await state.dock.isOut(await windowOf())) === true && !windowless(options.platform),
          windowState: async () =>
            (
              await state.pipe.send<{ bounds: { windowState?: string } }>(
                "Browser.getWindowBounds",
                { windowId: await windowOf() },
              )
            ).bounds.windowState,
          undock: () => setState("normal"),
          zoom: () => setState("maximized"),
          cookieNames: async () => (await context.cookies.all()).map((cookie) => cookie.name),
        };
      });
    },
  };
}

/** Move a finished download where the core said, across disks if it must. */
async function moveFile(from: string, to: string): Promise<void> {
  try {
    await rename(from, to);
  } catch {
    await copyFile(from, to);
    await rm(from, { force: true });
  }
}

type CdpCookie = {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number;
  httpOnly: boolean;
  secure: boolean;
  session: boolean;
  sameSite?: "Strict" | "Lax" | "None";
};

const SAME_SITE_IN = { Strict: "strict", Lax: "lax", None: "no_restriction" } as const;
const SAME_SITE_OUT = { strict: "Strict", lax: "Lax", no_restriction: "None" } as const;

/**
 * A Chrome context's cookies (docs/task-browser.md, "Signed-in sites"), read
 * whole, written and removed as the core asks: every page of the browser
 * shares them. A cookie for one name is written without a domain, so it
 * stays that name's alone. A cookie Chrome will not take is skipped; a
 * write that takes none fails.
 */
export function contextCookies(
  pipe: CdpPipe,
  browserContextId: string | undefined,
): HostBrowserCookies {
  return {
    all: async () => {
      const { cookies } = await pipe.send<{ cookies: CdpCookie[] }>("Storage.getCookies", {
        browserContextId,
      });
      return cookies.map(
        (cookie): HostCookie => ({
          name: cookie.name,
          value: cookie.value,
          domain: cookie.domain,
          hostOnly: !cookie.domain.startsWith("."),
          path: cookie.path || "/",
          secure: cookie.secure,
          httpOnly: cookie.httpOnly,
          ...(cookie.session || cookie.expires < 0 ? {} : { expirationDate: cookie.expires }),
          sameSite: cookie.sameSite ? SAME_SITE_IN[cookie.sameSite] : "unspecified",
        }),
      );
    },
    set: async (cookies) => {
      let taken = 0;
      for (const cookie of cookies) {
        try {
          await pipe.send("Storage.setCookies", {
            browserContextId,
            cookies: [
              {
                name: cookie.name,
                value: cookie.value,
                ...(cookie.hostOnly
                  ? { url: cookieUrl(cookie) }
                  : { domain: cookie.domain, url: cookieUrl(cookie) }),
                path: cookie.path,
                secure: cookie.secure,
                httpOnly: cookie.httpOnly,
                ...(cookie.expirationDate === undefined ? {} : { expires: cookie.expirationDate }),
                ...(cookie.sameSite === "unspecified"
                  ? {}
                  : { sameSite: SAME_SITE_OUT[cookie.sameSite] }),
              },
            ],
          });
          taken += 1;
        } catch {
          // Chrome refused this one; the site may still take the rest.
        }
      }
      if (cookies.length > 0 && taken === 0) throw new Error("the browser took none of them");
    },
    remove: async (cookies) => {
      for (const cookie of cookies) {
        // A cookie written again as already expired is gone.
        await pipe
          .send("Storage.setCookies", {
            browserContextId,
            cookies: [
              {
                name: cookie.name,
                value: "",
                ...(cookie.hostOnly ? {} : { domain: cookie.domain }),
                url: cookieUrl(cookie),
                path: cookie.path,
                secure: cookie.secure,
                httpOnly: cookie.httpOnly,
                expires: 1,
              },
            ],
          })
          .catch(() => undefined);
      }
    },
  };
}

/**
 * Chrome's own download handling writes each file to the profile's download
 * folder without asking: set in its preferences before it starts, the rest
 * of what it holds kept. Preferences Chrome cannot read are left alone, and
 * a download then goes where Chrome chooses, which its finished event names.
 */
async function keepDownloadsIn(profileDir: string, folder: string): Promise<void> {
  const file = join(profileDir, "Default", "Preferences");
  let preferences: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(await readFile(file, "utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return;
    preferences = parsed as Record<string, unknown>;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") return;
  }
  const download = (preferences.download ?? {}) as Record<string, unknown>;
  preferences.download = {
    ...download,
    default_directory: folder,
    prompt_for_download: false,
    directory_upgrade: true,
  };
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  await mkdir(folder, { recursive: true, mode: 0o700 });
  await writeFile(file, JSON.stringify(preferences), { mode: 0o600 });
}
