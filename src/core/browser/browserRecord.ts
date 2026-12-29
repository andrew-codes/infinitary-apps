import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type { Said } from "@shared/i18n/said";
import type {
  TaskBrowserAskKind,
  TaskBrowserControl,
  TaskBrowserDialogKind,
  TaskBrowserFact,
  TaskBrowserHandle,
  TaskBrowserRequest,
  TaskBrowserStop,
  TaskBrowserTold,
} from "@shared/taskBrowser";
import type {
  HostBrowserPage,
  HostBrowserViewport,
  HostDialogAnswer,
  HostEngineRefused,
  HostFileChooser,
  HostLoadOutcome,
} from "../host";
import { hideKeys } from "../keyFormats";
import type { ConnectionGuardHandle, GuardRefusal } from "./connectionGuard";
import type { CrewmateCommands } from "./crewmateCommands";
import { opensAnotherApp, originKey, type PageRequest, type pageBlock } from "./destinations";
import type { PageDiagnostics } from "./diagnostics";
import { hidePageKeys } from "./keyShapes";
import type { OutlineOptions, RefBook } from "./outline";
import { answerTarget } from "./pageAnswers";
import type { PageDialogs } from "./pageDialogs";
import type { PageNotices } from "./pageNotices";
import type { PageFeed } from "./pagePictures";
import type { ProjectServer } from "./projectServer";
import type { SavedSignInGrants } from "./savedSignInGrants";
import type { SiteAsks } from "./siteAsks";
import type { BrowserReturned, TaskBrowsersOptions } from "./taskBrowsers";

/**
 * A task's browser as `TaskBrowsers` keeps it (docs/task-browser.md): its
 * pages, its connection guard, who holds it, what it keeps for its crewmate
 * and the saved sign-ins it uses, with the reads every owner of it shares.
 */

/** One page of a task's browser: its first, or one a page opened. */
export type PageEntry = {
  diagnostics: PageDiagnostics;
  page: HostBrowserPage;
  refs: RefBook;
  /** Set while the crewmate's own load runs, so its navigation is not reported as the page's. */
  loading: boolean;
  /** Last safe outline answered from this ref book; never survives a handback or move. */
  answered?: { refs: RefBook; lines: string[] };
  /** The page moved to a new document on its own since the last answer. */
  moved?: string;
  /** The last address it showed, kept for when its window has gone. */
  lastUrl?: string;
  /** The page's request for a file that its crewmate has not answered yet. */
  chooser?: HostFileChooser;
  captainChooser?: HostFileChooser;
  /**
   * The captain hid it from the crewmate at Return control
   * (docs/task-browser.md, "Hiding the page"): nothing of it but its address
   * is read out until the crewmate reloads it.
   */
  hidden?: true;
  /** The crewmate's own reload is on its way. */
  reloading?: true;
};

/**
 * A page's ask waiting on the captain (docs/task-browser.md, "A site's
 * asks"): a permission and a passkey wait for `answer`; a passkey the
 * captain let run with Use passkey (`shown`) then waits for the captain in
 * Chrome's own window, brought forward.
 */
export type PageAsk = {
  id: number;
  kind: TaskBrowserAskKind;
  site: string;
  entry: PageEntry;
  answer?: (allow: boolean) => void;
  shown?: boolean;
};

/**
 * A page's dialog waiting on the captain (docs/task-browser.md, "A page's
 * dialog"): `answer` sends the captain's OK or Cancel to the page that
 * raised it, and is gone once the dialog is answered or closed.
 */
export type PageDialog = {
  id: number;
  kind: TaskBrowserDialogKind;
  site: string;
  message: string;
  /** A prompt's own filled-in answer, which OK gives the page unless the captain wrote another. */
  text?: string;
  entry: PageEntry;
  answer?: (answer: HostDialogAnswer) => void;
};

/**
 * A page's refused call to a program on the browser's computer, waiting on
 * the captain's Allow once (docs/task-browser.md, "A program on the
 * browser's computer"), while the page stays on `site`. A port names the
 * calling document's origin and the loopback origin it called (`pair`),
 * which Allow once lets through; an app link keeps its whole address, which
 * Allow once opens, while the fact names only its scheme.
 */
export type PageReach = { id: number; site: string } & (
  | { kind: "port"; port: string; pair: string; allowed?: true }
  | { kind: "app"; app: string; url: string }
);

export type Browser = {
  /** Its pages in the order they opened: its own first, then one a page opened. */
  pages: PageEntry[];
  /** The size its pages lay out at now: the check's own, or the captain's maximized view's. */
  size: HostBrowserViewport;
  /** The page the crewmate's commands, the captain's input and the view go to. */
  current: PageEntry;
  /**
   * The addresses the captain hid at Return control, without their
   * fragments. Coming back to one is still hidden: back can show the
   * browser's saved copy, which the site is never asked for, so only the
   * crewmate's own reload ends it. The browser's, not a page's: its pages
   * are replaced when it moves to another profile.
   */
  hiddenAddresses: Set<string>;
  /** The one way its pages reach the internet; it closes with the browser. */
  guard: ConnectionGuardHandle;
  /** Origins on this Mac the crewmate opened: the local servers every page of it reaches. */
  origins: Set<string>;
  /**
   * Origins on this Mac a page's own top-level move reached, such as a
   * sign-in's return to a program (docs/task-browser.md, "Where a page may
   * go"): only a page at one of them reaches it again, except a live socket
   * in an engine that sends loopback to the guard, which passes from any page.
   */
  reached: Set<string>;
  /**
   * Public websites' http origins the captain allowed over plain http with
   * Open over http while holding it (docs/task-browser.md, "Open over http"):
   * a page's move there and that page's own parts go through, until Return
   * control or a stop. Recorded nowhere.
   */
  insecure: Set<string>;
  /**
   * Hosts the guard refused as private while the captain held the browser,
   * so the captain's own load there says why instead of a blank page.
   * Recorded nowhere; it empties at Return control and a stop.
   */
  heldPrivate: Set<string>;
  /** What it keeps to tell its crewmate at the head of the next answer. */
  notices: PageNotices;
  /** What the crewmate did last, as the captain reads it. */
  did?: string;
  /** Where it opened, for the captain until the page shows an address of its own. */
  firstUrl: string;
  /** Which of its task's browsers this is in this run: a card's attachment names it. */
  generation: number;
  /** The first book number its pages took: a lower one is an earlier browser's. */
  booksFrom: number;
  /** The first book number after the captain last handed it back: a lower one is from before. */
  handedBackFrom?: number;
  /** Who holds it besides its crewmate: paused for the captain, being taken, or his. */
  control: "crewmate" | TaskBrowserControl;
  /** The crewmate's request for the captain's help, while it stands. */
  request?: TaskBrowserRequest;
  /**
   * Whether the captain sits at the computer this browser runs on, as the
   * last Take control, input or answer came from (docs/task-browser.md, "A
   * site's asks"): only there can Chrome show the captain a passkey's prompt.
   */
  here?: boolean;
  picker?: { deviceId: string; ask: import("./captainFiles").FilePicker };
  releasePicks?: Set<() => void>;
  /** What a page asks the captain now, while the captain holds it: one ask at a time. */
  asking?: PageAsk;
  /** Control is on its way back to the crewmate: every ask is no. */
  returning?: boolean;
  /**
   * While the captain holds it, what it last told a site no to: a passkey
   * request, or a move to another app (docs/task-browser.md, "A site's asks").
   */
  told?: TaskBrowserTold | AppTold;
  /**
   * The site whose page last asked for another app while the captain held
   * it, which the crewmate's first look after the return names
   * (docs/task-browser.md, "Taking control").
   */
  askedApp?: string;
  /** How many asks it put to the captain: the next one's number follows. */
  asks?: number;
  /** A refused call to a program on its computer, waiting on the captain or let through. */
  reach?: PageReach;
  /**
   * The pairs of a calling document's origin and a loopback origin the
   * captain let through with Allow once, `<page origin> <loopback origin>`,
   * until Return control or a stop.
   */
  reachAllowed?: Set<string>;
  /**
   * The pairs already checked for a listener or answered while the captain
   * holds it, so a page that calls again is not asked again; they go at
   * Return control.
   */
  reachSeen?: Set<string>;
  /** The calls waiting to have their port checked, the first one being checked now. */
  reachQueue?: { pair: string; site: string; host: string; port: number; origin: string }[];
  /** What a page's dialog waits on the captain to answer now: one dialog at a time. */
  dialog?: PageDialog;
  /** How many dialogs it put to the captain: the next one's number follows. */
  dialogs?: number;
  /**
   * Whether the captain's window that last took, drove or answered it shows
   * a page's dialog (docs/task-browser.md, "A page's dialog"); until one
   * says so, every dialog is Cancel.
   */
  showsDialogs?: boolean;
  /** How many times the captain handed it back: the next return's wake is named by it. */
  returns: number;
  /** Handed back and not read since: the crewmate's next read is its fresh look. */
  freshLook?: boolean;
  /**
   * The signed-in sites it may use in the kept profile, by site, each with
   * the entry it came from (docs/task-browser.md, "Signed-in sites"). It
   * stays while the browser runs, in either profile.
   */
  saved: Map<string, string>;
  /** Its pages run in the computer's kept profile; absent while in its own empty context. */
  kept?: true;
  /**
   * The sites its pages may open in the kept profile beside `saved`: the
   * sign-in pages its entries name, and while the captain holds it every
   * page passed through, until Return control leaves only the entries' own.
   * They go when it leaves the kept profile.
   */
  passed?: Set<string>;
  /**
   * While the captain holds it in the kept profile, the site Return control
   * would keep the page's sign-in under (`signedInSiteOf`), read from its
   * cookies at each page he opens; the Return control question names it.
   */
  keepAs?: string;
  automaticTried?: Set<string>;
  cancelIdle?: () => void;
  /** The page's pictures while anyone watches it. */
  feed?: PageFeed;
  /** The project folder it serves for a page the captain opened; it closes with the browser. */
  server?: ProjectServer;
  /** Its task's commands run in a container, whose loopback its pages reach in place of this computer's. */
  contained?: true;
  /**
   * Started by the captain's own click on a page from the project, with no
   * crewmate's browser to take: his from the start, and Return control
   * stops it rather than handing a browser its crewmate never opened.
   */
  captains?: true;
};

/**
 * How the captain handed a browser back to its crewmate: the notice its
 * next answer opens with, the task's timeline line, and its one wake.
 */
export type HandBack = { notice: string; note: Said; returned: BrowserReturned };

/**
 * What the task browsers' owners share: each of them, such as
 * `CrewmateCommands`, `SavedSignInGrants` or `BrowserControl`, holds this one
 * typed view of `TaskBrowsers`, and reaches its browsers, its lifecycle and
 * the others through it.
 */
export type BrowsersCore = {
  readonly options: TaskBrowsersOptions;
  /** This run of the task browsers: with a generation it names one browser. */
  readonly session: string;
  /** Each task's open browser. */
  readonly browsers: Map<string, Browser>;
  /** Why a task's last browser stopped, told to its crewmate once. */
  readonly stopped: Map<string, string>;
  /** The tasks whose crewmate's open the limit refused, woken once a browser here stops. */
  readonly waiting: Set<string>;
  /** Task browsers this Mac runs at once. */
  readonly max: number;
  /** No room under the limit, counting browsers still starting. */
  full(): boolean;
  readonly timer: (ms: number, fn: () => void) => () => void;
  /** The last ref book a task's browsers numbered in this run, or 0. */
  lastBook(taskId: string): number;
  /** One task's browser as the captain reads it. */
  fact(taskId: string): TaskBrowserFact | undefined;
  /** Whether the captain's handle names this browser; no handle is the one there is. */
  isHandled(browser: Browser, handle: TaskBrowserHandle | undefined): boolean;
  /** A fresh browser for the task, about to load `url`; `opened` is its timeline line. */
  start(
    taskId: string,
    url: string,
    opened: Said,
    options?: {
      captains?: boolean;
      kept?: boolean;
      cancelled?: () => boolean;
      stillOpening?: () => boolean;
    },
  ): Promise<Browser | undefined>;
  /**
   * Why the task's last open failed under the managed key, once: the
   * installed browser's typed refusal, or nothing when it failed otherwise.
   */
  engineRefusal(taskId: string): HostEngineRefused | undefined;
  /** The browser's pages reopen at `url` in the kept profile, or out of it; false when they could not. */
  moveProfile(
    taskId: string,
    browser: Browser,
    kept: boolean,
    url: string,
  ): Promise<HostLoadOutcome | undefined>;
  /**
   * The browser goes; with a reason the captain keeps reading why. `returned`: Return
   * control of a page opened by the captain's own click, which leaves the
   * signed-in sites the task may use as they were.
   */
  stop(taskId: string, why?: TaskBrowserStop, returned?: boolean): void;
  /** The page the crewmate's commands, the captain's input and every view go to. */
  select(taskId: string, browser: Browser, entry: PageEntry): void;
  /** Take a page another page opened off the browser. */
  dropPage(taskId: string, browser: Browser, entry: PageEntry): void;
  /** A command touched the browser: its half hour starts again. */
  touch(taskId: string, browser: Browser): void;
  /** Every page starts a new ref book, and older refs are refused. */
  handBackBooks(taskId: string, browser: Browser): void;
  /** The browser goes back to its crewmate, woken once to take a fresh look. */
  handBack(taskId: string, browser: Browser, back: HandBack): void;
  /** One command at a time per task, in the order they came. */
  serial<T>(taskId: string, run: () => Promise<T>): Promise<T>;
  /** Whether a name is on the captain's private sites list, as last read. */
  listed(hostname: string): boolean;
  /** The organization's rules for this computer's browsers, as they stand now. */
  rules(): import("@shared/browserRules").BrowserRules;
  /** Read the private sites list again, before a crewmate's open is checked. */
  readSites(taskId: string): Promise<void>;
  /** One click or resize at a time per browser, in the order they came. */
  steadily<T>(browser: Browser, run: () => Promise<T>): Promise<T>;
  /** A new page's book of refs, numbered after every book its task has had in this run. */
  newBook(taskId: string): RefBook;
  /** Why a page's own address is refused, the current page's unless named; nothing otherwise. */
  pageBlockOf(browser: Browser, entry?: PageEntry): ReturnType<typeof pageBlock>;
  /** The captain's Open over http allowances go, and every connection carried for one ends. */
  endHttp(browser: Browser): void;
  readonly commands: CrewmateCommands;
  readonly grants: SavedSignInGrants;
  readonly asks: SiteAsks;
  readonly dialogs: PageDialogs;
};

/**
 * One run at a time per key, in the order they came: a task's commands, or
 * a browser's clicks and resizes, so a page never moves between a command
 * finding a control and pressing it. A key's queue goes once it is empty.
 */
export class Queues<K> {
  private readonly tails = new Map<K, Promise<unknown>>();

  run<T>(key: K, run: () => Promise<T>): Promise<T> {
    const before = this.tails.get(key) ?? Promise.resolve();
    const next = before.then(run, run);
    const settled = next.then(
      () => undefined,
      () => undefined,
    );
    this.tails.set(key, settled);
    void settled.then(() => {
      if (this.tails.get(key) === settled) this.tails.delete(key);
    });
    return next;
  }
}

/**
 * A count of task browsers in words, up to the most a computer runs
 * (`browserLimit.ts`), in the crewmate's refusal (`crewmateCommands.ts`).
 */
// i18n-exempt: served to the crewmate alone, which reads English; the captain's own refusals word the count from the catalog (`browserCountWord`).
export const NUMBER_WORDS = [
  "No",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
  "Eleven",
  "Twelve",
  "Thirteen",
  "Fourteen",
  "Fifteen",
  "Sixteen",
];

const COUNT_WORDS = [
  m.cardBrowserNumber1,
  m.cardBrowserNumber2,
  m.cardBrowserNumber3,
  m.cardBrowserNumber4,
  m.cardBrowserNumber5,
  m.cardBrowserNumber6,
  m.cardBrowserNumber7,
  m.cardBrowserNumber8,
  m.cardBrowserNumber9,
  m.cardBrowserNumber10,
  m.cardBrowserNumber11,
  m.cardBrowserNumber12,
  m.cardBrowserNumber13,
  m.cardBrowserNumber14,
  m.cardBrowserNumber15,
  m.cardBrowserNumber16,
];

/** A count of task browsers in words in the captain's language, up to the most a computer runs; digits past it. */
export function browserCountWord(count: number): string {
  return COUNT_WORDS[count - 1]?.() ?? formatNumber(count);
}

export function quoted(text: string): string {
  return JSON.stringify(text);
}

export function sameSize(a: HostBrowserViewport, b: HostBrowserViewport): boolean {
  return a.width === b.width && a.height === b.height;
}

/** The host and port an address names: the site the captain reads. */
export function siteOf(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.host || url;
  } catch {
    return url;
  }
}

/** A move to another app the browser refused while the captain held it, by the page's site. */
export type AppTold = { kind: "app"; site: string };

/**
 * App link schemes Allow once never opens (docs/task-browser.md, "A program
 * on the browser's computer"): each runs a command, installs software,
 * searches the computer or mounts a network share instead of opening an
 * app, which the scheme's name in the row does not tell the captain. It
 * holds Chromium's own never-launched schemes (`kDeniedSchemes` in
 * chrome/browser/external_protocol/external_protocol_handler.cc) that are
 * not a browser's own; `toldApp` also refuses, as Chromium does, a
 * one-letter scheme, which Windows reads as a drive's path and runs
 * (`c:/Windows/System32/calc.exe`), and a `local+` scheme, which its app
 * keeps from web pages.
 */
const REFUSED_APP_SCHEMES: ReadonlySet<string> = new Set([
  "applescript",
  "disk",
  "disks",
  "ie.http",
  "mk",
  "ms-help",
  "nntp",
  "res",
  "shell",
  "vbscript",
  "vnd.ms.radio",
  "ms-msdt",
  "ms-officecmd",
  "ms-appinstaller",
  "hcp",
  "jnlp",
  "jnlps",
  "ssh",
  "telnet",
  "search-ms",
  "search",
  "smb",
  "cifs",
  "nfs",
  "afp",
  "ftp",
  "sftp",
  "webdav",
]);

/**
 * A page of the browser asked to go to `request.url`, which the core
 * refused: while the captain holds the browser and it is an address only
 * another app could open, the view says so under the row, by the page's
 * site, and the crewmate's first look after the return names that site. A
 * link of any app but the refused schemes, on a host that can open it
 * (`canOpen`), also waits as `reach` for Allow once (docs/task-browser.md,
 * "A program on the browser's computer"), unless an earlier call of the
 * same site waits there. Only the page's own move asks, since the row names
 * the page's site: one whose maker (`request.page`) is of the page's site,
 * whether it moves a frame or the whole page. A move another site's
 * document made, such as a frame's `target=_top` link, or one whose maker
 * the engine does not know, is only told. True when the line or the ask
 * changed.
 */
export function toldApp(browser: Browser, request: PageRequest, canOpen: boolean): boolean {
  const { url } = request;
  if (browser.control !== "captain" || !opensAnotherApp(url)) return false;
  const site = siteOf(addressOf(browser, browser.current));
  browser.askedApp = site;
  let changed = false;
  const app = url.slice(0, url.indexOf(":")).toLowerCase();
  const refused = app.length === 1 || app.startsWith("local+") || REFUSED_APP_SCHEMES.has(app);
  const byPage = Boolean(request.page) && siteOf(request.page ?? "") === site;
  if (canOpen && !refused && byPage && !reachWaits(browser, site)) {
    browser.asks = (browser.asks ?? 0) + 1;
    browser.reach = { id: browser.asks, site, kind: "app", app, url };
    changed = true;
  }
  if (browser.told?.kind !== "app" || browser.told.site !== site) {
    browser.told = { kind: "app", site };
    changed = true;
  }
  return changed;
}

/**
 * Whether a call of `site` waits on the captain's Allow once: one ask at a
 * time, while its site is on the page. A port already let through waits no
 * more, so a later call takes its place.
 */
export function reachWaits(browser: Browser, site: string): boolean {
  const reach = browser.reach;
  return reach !== undefined && reach.site === site && !(reach.kind === "port" && reach.allowed);
}

/** The site a crewmate named, as `siteOf` would read it: its host and port, lower case. */
export function siteNamed(named: string): string {
  const text = named.trim().toLowerCase();
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//.test(text)) return new URL(text).host;
  } catch {
    // Not an address: the words as they are.
  }
  return text.replace(/\/+$/, "");
}

/**
 * An address without its query and fragment, where a site keeps tokens
 * and codes: how a browser that may hold the captain's sign-in passes an
 * address on (docs/task-browser.md, "A signed-in page").
 */
export function bareAddress(url: string): string {
  try {
    const parsed = new URL(url);
    if (!parsed.search && !parsed.hash) return url;
    parsed.search = "";
    parsed.hash = "";
    return parsed.href;
  } catch {
    return url;
  }
}

/** Whether this computer itself serves the port, for a page the captain opened from the project. */
export function servesPort(browser: Browser, port: number): boolean {
  return browser.server !== undefined && Number(new URL(browser.server.origin).port) === port;
}

/**
 * Whether an address is inside the task's container. The kept profile, which
 * other tasks' browsers share, reaches loopback on this computer, so such a
 * page opens only in the browser's own profile.
 */
export function insideOnly(browser: Browser, url: string): boolean {
  const target = browser.contained ? answerTarget(url) : undefined;
  return target !== undefined && !servesPort(browser, target.port);
}

/**
 * Whether the captain has handed this browser back since it opened, or it
 * runs in the kept profile: then it may hold his sign-in, and it keeps
 * only what the task needs.
 */
export function signedIn(browser: Browser): boolean {
  return browser.returns > 0 || browser.saved.size > 0 || browser.kept === true;
}

/**
 * An address as the crewmate reads it: once signed in, without its query
 * and fragment, and with a key in a known format hidden.
 *
 * `held` is for what is read for the crewmate while the captain holds the
 * browser, which its own reads never are: a sign-in may be under way, and its
 * next read comes after the return, so this one reads as that one will.
 */
export function shown(browser: Browser, url: string, held = false): string {
  return held || signedIn(browser) ? hideKeys(bareAddress(url)) : url;
}

/** An address up to its fragment: a move that changes only the fragment stays on the page. */
export function withoutFragment(url: string): string {
  return url.split("#", 1)[0] ?? "";
}

/** Words the page shows, as the crewmate reads them: with a key, in a known format or shaped like one, hidden once signed in (`held`: see `shown`). */
export function pageWords(browser: Browser, text: string, held = false): string {
  return held || signedIn(browser) ? hidePageKeys(text) : text;
}

/**
 * A page's title as the crewmate reads it (`pageWords`). A page with no
 * title of its own, such as the browser's refusal of an address, takes its
 * address as its title, so that title reads as the address does (`shown`):
 * once signed in, without the query that may carry a sign-in's code. A page
 * the captain hid has none.
 */
export function titleOf(browser: Browser, entry: PageEntry, held = false): string {
  if (entry.hidden) return "";
  const title = entry.page.title().trim();
  const address = entry.page.url();
  const bare = address.replace(/^https?:\/\//i, "");
  if (title && (title === address || title === bare)) {
    const read = shown(browser, address, held);
    return title === bare ? read.replace(/^https?:\/\//i, "") : read;
  }
  return pageWords(browser, title, held);
}

/**
 * An address as a stopped browser's record and file keep it, and as Open
 * again gives it to the crewmate. While the captain holds the page a sign-in
 * may be under way that no return has counted yet, so it is kept bare then
 * too. The captain's own page from the project keeps its place: Open again
 * gives that one back to the captain, and no site's sign-in ends on the
 * address it is served at.
 */
export function keptAddress(browser: Browser, url: string): string {
  if (signedIn(browser)) return bareAddress(url);
  if (browser.control !== "captain") return url;
  const own = browser.captains && browser.server && url.startsWith(`${browser.server.origin}/`);
  return own ? url : bareAddress(url);
}

/** A page's address, or where the browser opened while its first page shows none. */
export function addressOf(browser: Browser, entry: PageEntry): string {
  const shown = entry.page.url();
  if (shown && shown !== "about:blank") return shown;
  if (entry.lastUrl) return entry.lastUrl;
  return entry === browser.pages[0] ? browser.firstUrl : shown || "about:blank";
}

/** The address a browser's current page is on, its last one while it shows an error page. */
export function pageAddress(browser: Browser): string {
  const entry = browser.current;
  const shown = addressOf(browser, entry);
  if (/^https?:/.test(shown)) return shown;
  return entry.lastUrl ?? (entry === browser.pages[0] ? browser.firstUrl : shown);
}

export function outlineOptions(browser: Browser): OutlineOptions {
  const withheld = signedIn(browser);
  return {
    pageUrl: browser.current.page.url(),
    withholdQueries: withheld,
    // What the captain typed - a card number, a code - stays on the page,
    // sent or not: the crewmate reads only the text it typed itself.
    typedOnly: withheld,
    // A key the page shows - one the captain just made - never reaches it.
    hideKeys: withheld,
  };
}

/** A load the crewmate's command started, so its navigation is not reported as the page's own. */
export async function loadOwn(
  entry: PageEntry,
  load: Promise<HostLoadOutcome>,
): Promise<HostLoadOutcome> {
  entry.loading = true;
  try {
    return await load;
  } finally {
    entry.loading = false;
  }
}

/** How long one step on a task's browser queue may take: a crewmate's command, or a host step's page load. */
export const TASK_BROWSER_COMMAND_MS = 30_000;

/**
 * A page load a host step waits for while it holds the task's queue, such as
 * the captain's Take control opening the kept profile. Neither engine bounds
 * a load, and a crewmate's command has its own bound around it, so a page
 * that never finishes would keep every later step waiting. Past the bound
 * the page stays open and goes on loading, which reads as opened.
 */
export async function loadWithinBound(
  timer: BrowsersCore["timer"],
  entry: PageEntry,
  load: Promise<HostLoadOutcome>,
): Promise<HostLoadOutcome> {
  let cancel: (() => void) | undefined;
  const bound = new Promise<HostLoadOutcome>((resolve) => {
    cancel = timer(TASK_BROWSER_COMMAND_MS, () => resolve({ ok: true }));
  });
  try {
    return await Promise.race([loadOwn(entry, load), bound]);
  } finally {
    cancel?.();
  }
}

/** Whether the captain allowed this public host and port over plain http in a browser (Open over http). */
export function allowsHttp(browser: Browser, host: string, port: number): boolean {
  const url = URL.parse(`http://${host}:${port}`);
  return url !== null && browser.insecure.has(originKey(url));
}

/** Whether a page's address is a plain-http origin the captain allowed with Open over http. */
export function onAllowedHttp(browser: Browser, address: string): boolean {
  const url = URL.parse(address);
  return url?.protocol === "http:" && browser.insecure.has(originKey(url));
}

/**
 * Whether the captain holds the browser a guard refusal came from, which
 * makes it his and told to nobody; a private one is kept for his own load's
 * words (`heldPrivate`).
 */
export function heldRefusal(browser: Browser, refusal: GuardRefusal): boolean {
  if (browser.control !== "captain") return false;
  if (refusal.kind === "private") browser.heldPrivate.add(refusal.host);
  return true;
}
