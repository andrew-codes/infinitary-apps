import { randomUUID } from "node:crypto";
import type { BrowserKey } from "@core/browser/keys";
import {
  applyDrawn,
  applyMarks,
  applyScreen,
  applyTextLayout,
  applyTyped,
  drawnText,
  fullPageClip,
  marksFromSnapshot,
  type PageSnapshot,
  SNAPSHOT_STYLES,
  screenFromSnapshot,
  unreadTyped,
} from "@core/browser/reading";
import {
  HOST_ASK_KINDS,
  type HostAskKind,
  type HostBrowserBox,
  type HostBrowserFrame,
  type HostBrowserInput,
  type HostBrowserInputAnswer,
  type HostBrowserOpen,
  type HostBrowserPage,
  type HostBrowserViewport,
  type HostCookie,
  type HostDialogAnswer,
  type HostPageEvents,
  type HostPageStorage,
} from "@core/host";
import { TASK_BROWSER_PASTE_MAX } from "@shared/taskBrowser";
import { furnishDocument, guardDocument, prepareDocument } from "./pageDocument";
import { focusedField } from "./pageField";
import { answerScript, type Holding, holdPage, newHolding } from "./pageHold";
import { inputsBesideStill, takeStill, WATCH_QUALITY } from "./pageStill";
import { cropPng } from "./pngCrop";
import { POINTER_BUTTONS } from "./pointerArrival";
import { PageFrames, type SessionSend } from "./taskBrowserFrames";
import { type ProtocolSend, wheelScroll } from "./wheelScroll";

/**
 * What a task page does over the browser's own protocol, whichever engine
 * draws it (docs/task-browser.md, "The page itself"): the built-in engine's
 * hidden window (`./taskBrowser.ts`) and Google Chrome's (`./chrome/`) send
 * the same commands for reading, input, pictures and a page's own storage,
 * and hear the same events. Nothing here knows which engine answers.
 */

/** The tallest whole-page picture, so one long page cannot make an unreadable one. */
const FULL_PAGE_MAX_HEIGHT = 8_000;
type KeyDef = { key: string; code: string; keyCode: number; text?: string };

const KEYS: Record<BrowserKey, KeyDef> = {
  Enter: { key: "Enter", code: "Enter", keyCode: 13, text: "\r" },
  Tab: { key: "Tab", code: "Tab", keyCode: 9 },
  Escape: { key: "Escape", code: "Escape", keyCode: 27 },
  Backspace: { key: "Backspace", code: "Backspace", keyCode: 8 },
  Delete: { key: "Delete", code: "Delete", keyCode: 46 },
  Space: { key: " ", code: "Space", keyCode: 32, text: " " },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
  ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
  ArrowRight: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
  PageUp: { key: "PageUp", code: "PageUp", keyCode: 33 },
  PageDown: { key: "PageDown", code: "PageDown", keyCode: 34 },
  Home: { key: "Home", code: "Home", keyCode: 36 },
  End: { key: "End", code: "End", keyCode: 35 },
};

/** Select what a field holds, so the text typed next replaces it. */
const SELECT_ALL = `function () {
  if (typeof this.select === "function") { this.select(); return; }
  const range = document.createRange();
  range.selectNodeContents(this);
  const selection = getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}`;

/** Choose a list's option by label (or value), as a person's pick would announce it. */
const CHOOSE_OPTION = `function (wanted) {
  if (!(this instanceof HTMLSelectElement)) return { kind: "not-a-list" };
  const norm = (text) => String(text).replace(/\\s+/g, " ").trim().toLowerCase();
  const options = Array.from(this.options);
  const match =
    options.find((option) => norm(option.label) === norm(wanted)) ||
    options.find((option) => option.value === wanted);
  if (!match) return { kind: "no-match", options: options.map((option) => option.label.trim()) };
  match.selected = true;
  this.dispatchEvent(new Event("input", { bubbles: true }));
  this.dispatchEvent(new Event("change", { bubbles: true }));
  return { kind: "chosen" };
}`;

/** The engine's own permissions a yes to each ask grants: none for a passkey, which the page's call itself asks. */
const ASK_PERMISSIONS: Record<HostAskKind, readonly AskPermission[]> = {
  passkey: [],
  platform: [],
  camera: ["camera"],
  microphone: ["microphone"],
  "camera-microphone": ["camera", "microphone"],
  notifications: ["notifications"],
  clipboard: ["clipboard-read"],
};

/** The asks whose yes opens a device. */
const CAPTURES: ReadonlySet<HostAskKind> = new Set(["camera", "microphone", "camera-microphone"]);

/** A permission an ask, or the captain's hold (`AskGrants.allowWrites`), may grant, by its name in the browser's own protocol. */
export type AskPermission =
  | "camera"
  | "microphone"
  | "notifications"
  | "clipboard-read"
  | "clipboard-write";

/**
 * What one browser's pages were let use, each permission by the site it was
 * granted to (docs/task-browser.md, "A site's asks"). `apply` makes each
 * grant and its revoke take effect in the engine; the built-in engine's
 * permission handlers read `has` instead.
 */
export class AskGrants {
  private readonly held = new Set<string>();
  /** Whether the captain holds the browser, so a site his input reaches may write the clipboard. */
  private writing = false;
  /** Counts revokes, so a grant still being made when one runs is taken back too. */
  private revokes = 0;
  /** What each camera or microphone call the page's guard let run, and that has not ended, may still open. */
  private readonly calls = new Set<{ origin: string; permissions: readonly AskPermission[] }>();
  /** How many camera and microphone calls were let run, and which was each site's last. */
  readonly captured = { calls: 0, last: new Map<string, number>() };
  /** A page of the browser opened a window (`endUnfollowed`, ./taskBrowser.ts). */
  openedWindow = false;

  constructor(
    private readonly apply: (
      permission: AskPermission,
      origin: string,
      granted: boolean,
    ) => Promise<void> = async () => undefined,
  ) {}

  /** Whether a site already holds every permission the ask would grant. */
  granted(kind: HostAskKind, origin: string): boolean {
    const wanted = ASK_PERMISSIONS[kind];
    return wanted.length > 0 && wanted.every((permission) => this.has(permission, origin));
  }

  has(permission: AskPermission, origin: string): boolean {
    return this.held.has(`${origin} ${permission}`);
  }

  async grant(kind: HostAskKind, origin: string): Promise<void> {
    for (const permission of ASK_PERMISSIONS[kind]) {
      await this.apply(permission, origin, true);
      this.held.add(`${origin} ${permission}`);
    }
  }

  /** A guard's camera or microphone call is let run; the answer ends it. */
  letCapture(kind: HostAskKind, origin: string): () => void {
    const call = { origin, permissions: ASK_PERMISSIONS[kind] };
    this.calls.add(call);
    this.captured.calls += 1;
    this.captured.last.set(origin, this.captured.calls);
    return () => this.calls.delete(call);
  }

  /**
   * Whether the engine may open these devices for a site: once for each call
   * the page's guard let run, since only the guard ends what a call opened
   * at Return control (`pickerGuard`).
   */
  takeCapture(origin: string, permissions: readonly AskPermission[]): boolean {
    const fits = [...this.calls].filter(
      (call) =>
        call.origin === origin &&
        permissions.every((permission) => call.permissions.includes(permission)),
    );
    // Two frames of a site may ask at once: the call that asked for just these goes first.
    const call = fits.find((each) => each.permissions.length === permissions.length) ?? fits[0];
    return call !== undefined && this.calls.delete(call);
  }

  /** The captain holds the browser: `allowWrites` grants a site the clipboard until the revoke. */
  holdWrites(): void {
    this.writing = true;
  }

  /**
   * The captain's input is about to reach a site: while he holds the
   * browser, it may write the clipboard, as a person's click on a site's
   * copy button lets it. A revoke that runs meanwhile takes it back.
   */
  async allowWrites(origin: string): Promise<void> {
    if (!this.writing || !origin || this.has("clipboard-write", origin)) return;
    const revokes = this.revokes;
    await this.apply("clipboard-write", origin, true);
    if (revokes !== this.revokes || !this.writing) {
      await this.apply("clipboard-write", origin, false).catch(() => undefined);
      return;
    }
    this.held.add(`${origin} clipboard-write`);
  }

  async revoke(): Promise<void> {
    this.writing = false;
    this.revokes += 1;
    const held = [...this.held];
    this.held.clear();
    this.calls.clear();
    for (const each of held) {
      const at = each.lastIndexOf(" ");
      await this.apply(each.slice(at + 1) as AskPermission, each.slice(0, at), false).catch(
        () => undefined,
      );
    }
  }
}

function isAskKind(kind: string): kind is HostAskKind {
  return (HOST_ASK_KINDS as readonly string[]).includes(kind);
}

function textOfArgs(args: { value?: unknown; description?: string }[] | undefined): string {
  return (args ?? [])
    .map((arg) =>
      typeof arg.value === "string" ? arg.value : (arg.description ?? JSON.stringify(arg.value)),
    )
    .join(" ");
}

export function pngSize(png: Uint8Array): { width: number; height: number } {
  if (png.length < 24) return { width: 0, height: 0 };
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/**
 * One task page over its protocol: its sessions, where its events and
 * refusals go, and whether it is still there. `sendTo` with no session
 * reaches the page's own document, and with one a frame's from another site
 * (`./taskBrowserFrames.ts`). `alive` is false once the page is gone, so a
 * read answers nothing.
 */
export type ProtocolPage = {
  sendTo: SessionSend;
  events: HostPageEvents;
  /** The browser's refusals: a certificate that did not verify is one. */
  onRefused: HostBrowserOpen["onRefused"];
  /** The core's policy, asked about a move the page's guard refused, so the core hears of it. */
  allow: HostBrowserOpen["allow"];
  /** What this page's browser was let use: an ask a site already holds is answered yes at once. */
  grants: AskGrants;
  alive: () => boolean;
  /** The address of the page's top document. */
  url: () => string;
  /** The clipboard of the computer that runs the page, which a paste reads and a copy writes. */
  clipboard: PageClipboard;
  /** The clipboard the page's browser keeps to itself, where it cannot reach the computer's. */
  ownClipboard?: OwnClipboard;
  /**
   * Settles once every window the browser's pages are opening has its guard or
   * is gone (`OpeningWindows`), which a page that opened one waits for
   * (`pickerGuard`). Absent in an engine that holds each new window itself.
   */
  windowsReady?: () => Promise<unknown>;
};

/** What a clipboard holds, in the forms a page pastes and copies: the picture is a PNG in base64, and an absent form is empty. */
export type ClipboardForms = { text: string; html: string; png: string };

/**
 * How a page pastes from the computer's clipboard and copies to it when its
 * browser's own clipboard is another one (docs/task-browser.md, "Installed
 * browser engines"). Neither fails: a clipboard out of reach leaves
 * the page as one that pasted or copied nothing.
 */
export type OwnClipboard = {
  /** Runs `use`, which reads the browser's clipboard, with what the computer's holds in it, for a second at most, and settles once it is empty again. */
  lend: (use: () => Promise<unknown>) => Promise<void>;
  /** Moves what the page just put on the browser's clipboard to the computer's. */
  collect: () => Promise<void>;
};

/** The part of the computer's clipboard a page's paste and copy use (`systemClipboard`). */
export type PageClipboard = {
  readText: () => string;
  /**
   * What puts back every form Electron reads in it now, or nothing when it
   * lists another form, lists none, or holds a secret's marker.
   */
  keep: () => (() => void) | undefined;
  clear: () => void;
  /** It holds nothing, in any form. */
  empty: () => boolean;
};

/** The computer's clipboard as an engine whose browser keeps its own carries it whole. */
export type ComputerClipboard = PageClipboard & {
  read: () => ClipboardForms;
  write: (forms: ClipboardForms) => void;
};

/**
 * What the engine's own page keeps for the shared commands: its size, its
 * watcher, the binding its guard tells the host through, and its frames
 * from other sites.
 */
export type ProtocolState = {
  size: HostBrowserViewport;
  watcher: ((frame: HostBrowserFrame) => void) | undefined;
  pickerBinding: string;
  /** The guard's function the host answers an ask through, in the asking document. */
  answerName: string;
  /** Whether the captain holds the browser, which its documents' clipboard follows. */
  holding: Holding;
  /** Each ask let run or still waiting, by its document's session and number. */
  asking: Map<string, { context: number; sessionId?: string; end: () => void }>;
  /** The last window each session's documents told they opened, by its session ("" for the page's own), until the stop that follows takes it. */
  opened: Map<string, { context: number; n: number }>;
  /**
   * The dialog each frame holds open, by its session (none for the page's
   * own document): what ends it for the core once it closed, answered or not.
   */
  dialogs: Map<string, () => void>;
  /** What the page's guard told of its clipboard and its menu since the page opened, which each captain input compares at its own turn. */
  copying: Copying;
  /** The captain's last input to reach the page, which the next one waits for. */
  inputs: Promise<void>;
  frames: PageFrames;
  /** A sharp still being taken (`./pageStill.ts`), which a resize, an input and a crewmate's picture wait for. */
  still?: Promise<void>;
  /** Until when the browser may send the pointer by the page as a still drew it. */
  strayUntil?: number;
  /** Set while a still keeps the page's stream stopped: one asked for meanwhile starts at its end. */
  streamHeld?: boolean;
  /** Called at the first picture of the stream asked for after a still. */
  shown?: () => void;
  /** The crewmate's pictures and the inputs not yet answered, which a still waits for. */
  besideStill: Set<Promise<void>>;
  /** A picture's stream (`streamPicture`): every frame goes to it, none to the watcher. */
  picture?: (png: Buffer) => void;
};

/**
 * What a page's documents did with the clipboard and a right click, as
 * their guards tell it: writes still running, how many succeeded, how many
 * copies began, ended and put words since the page opened, and a right
 * click left to the browser.
 */
type Copying = {
  writes: number;
  /** The page's writes that succeeded, ever: an input compares the count at its turn with the count after. */
  wrote: number;
  /** The copies and cuts the page began, ever, counted as `wrote` is. */
  began: number;
  /** The copies and cuts whose guard told how they ended, ever. */
  ended: number;
  /** The copies and cuts that put words, ever. */
  copied: number;
  menu: boolean;
  /** A carried copy key's put-back still waiting, which the next copy key takes over. */
  putBack?: PutBack;
  /**
   * The carried inputs still waiting on the page's clipboard, each told the
   * clipboard's words as a write starts, which that write's end is compared with.
   */
  beforeWrite: Set<(text: string) => void>;
  settled?: () => void;
};

/** What puts back the clipboard a carried copy key emptied. */
type PutBack = { restore: () => void };

/** A page's own command, sent to its own document. */
export function pageSend(page: ProtocolPage): ProtocolSend {
  return (method, params) => page.sendTo(method, params);
}

/**
 * A new page's state at its own size, with no frames yet. `holdUnprepared`
 * keeps a frame that could not be prepared from running (`PageFrames`).
 */
export function protocolState(
  page: ProtocolPage,
  size: HostBrowserViewport,
  holdUnprepared = false,
): ProtocolState {
  const state: ProtocolState = {
    size: { width: size.width, height: size.height },
    watcher: undefined,
    pickerBinding: `b${randomUUID().replaceAll("-", "")}`,
    answerName: `a${randomUUID().replaceAll("-", "")}`,
    holding: newHolding(),
    asking: new Map(),
    opened: new Map(),
    dialogs: new Map(),
    copying: {
      writes: 0,
      wrote: 0,
      began: 0,
      ended: 0,
      copied: 0,
      menu: false,
      beforeWrite: new Set(),
    },
    inputs: Promise.resolve(),
    besideStill: new Set(),
    frames: new PageFrames(
      page.sendTo,
      (sessionId) => prepareDocument(page, state, sessionId),
      holdUnprepared,
    ),
  };
  return state;
}

/**
 * Hear the events every engine reports the same way: a file request, a
 * picker or passkey the page asked for, a picture, a dialog, the network
 * list, an error and the console. `sessionId` names a frame from another
 * site, whose own requests and logs are not the crewmate's. Answers whether
 * the event was one of them.
 */
export function protocolMessage(
  page: ProtocolPage,
  state: ProtocolState,
  method: string,
  params: Record<string, unknown>,
  sessionId?: string,
): boolean {
  const { sendTo, events } = page;
  if (method === "Page.fileChooserOpened") {
    events.onFileChooser({
      target: state.frames.targetOf(Number(params.backendNodeId), sessionId),
      multiple: params.mode === "selectMultiple",
    });
    return true;
  }
  if (method === "Debugger.paused") {
    // The page opened a window (`openWindow` in pageGuard.ts), or its own
    // script has a `debugger` statement, which waits for nothing else. The
    // answer goes first: the page has the window only if it came by then.
    const opened = state.opened.get(sessionId ?? "");
    state.opened.delete(sessionId ?? "");
    void Promise.resolve(page.windowsReady?.())
      .then(() => opened && answerPage(page, state, opened.n, true, opened.context, sessionId))
      .then(() => sendTo("Debugger.resume", {}, sessionId))
      .catch(() => undefined);
    return true;
  }
  if (method === "Runtime.bindingCalled" && params.name === state.pickerBinding) {
    const payload = String(params.payload ?? "");
    if (payload === "print" || payload === "color") events.onPicker(payload);
    else if (payload === "write") {
      // Counted before the read: on Linux the read runs other work while it
      // waits, which may bring this write's end, and an end counted first
      // would leave this write running for good.
      state.copying.writes += 1;
      if (state.copying.beforeWrite.size > 0) {
        const text = page.clipboard.readText();
        for (const before of state.copying.beforeWrite) before(text);
      }
      state.copying.settled?.();
    } else if (payload === "written") {
      collected(page, () => {
        state.copying.writes = Math.max(0, state.copying.writes - 1);
        state.copying.wrote += 1;
        state.copying.settled?.();
      });
    } else if (payload === "refused") {
      state.copying.writes = Math.max(0, state.copying.writes - 1);
      state.copying.settled?.();
    } else if (payload === "copy") {
      state.copying.began += 1;
      state.copying.settled?.();
    } else if (payload === "copied") {
      collected(page, () => {
        state.copying.ended += 1;
        state.copying.copied += 1;
        state.copying.settled?.();
      });
    } else if (payload === "copied nothing") {
      state.copying.ended += 1;
      state.copying.settled?.();
    } else if (payload === "menu") state.copying.menu = true;
    else if (payload.startsWith("app ")) {
      // A move to another app the guard cancelled: the core's no is already the page's.
      const [, where = "", maker = "", ...address] = payload.split(" ");
      page.allow({ url: address.join(" "), topLevel: where === "top" && !sessionId, page: maker });
    } else if (payload.startsWith("ask ")) {
      pageAsked(page, state, payload, Number(params.executionContextId), sessionId);
    } else if (payload.startsWith("opened ")) {
      state.opened.set(sessionId ?? "", {
        context: Number(params.executionContextId),
        n: Number(payload.slice("opened ".length)),
      });
    } else if (payload.startsWith("done ")) {
      const n = payload.slice("done ".length);
      endAsk(state, `${sessionId ?? ""} ${Number(params.executionContextId)} ${n}`);
    }
    return true;
  }
  // A document that is gone ends what it asked for: its call can no longer finish.
  if (method === "Runtime.executionContextDestroyed") {
    const context = Number(params.executionContextId);
    for (const [key, ask] of state.asking) {
      if (ask.context === context && ask.sessionId === sessionId) endAsk(state, key);
    }
  }
  if (method === "Runtime.executionContextsCleared") {
    for (const [key, ask] of state.asking) if (ask.sessionId === sessionId) endAsk(state, key);
  }
  if (method === "Page.javascriptDialogOpening") {
    pageDialog(page, state, params, sessionId);
    return true;
  }
  if (method === "Page.javascriptDialogClosed") {
    endDialog(state, sessionId ?? "");
    return true;
  }
  // The rest is the page's own: a frame from another site logs nothing to the crewmate.
  if (sessionId) return false;
  if (method === "Page.screencastFrame") {
    // Acknowledged at once, so the stream never stalls on a slow window:
    // the window keeps only the newest picture it has not drawn yet.
    void sendTo("Page.screencastFrameAck", { sessionId: params.sessionId }).catch(() => undefined);
    // Every frame is the picture's until its stream has stopped; streamCapture
    // starts the watcher's stream again once the page is back at its own size.
    if (state.picture) {
      state.picture(Buffer.from(String(params.data ?? ""), "base64"));
      return true;
    }
    const metadata = params.metadata as { deviceWidth?: number; deviceHeight?: number };
    state.watcher?.({
      data: String(params.data ?? ""),
      width: Math.round(metadata?.deviceWidth ?? state.size.width),
      height: Math.round(metadata?.deviceHeight ?? state.size.height),
    });
    state.shown?.();
    state.shown = undefined;
    return true;
  }
  if (method === "Network.requestWillBeSent") {
    const request = params.request as { url: string; method: string };
    events.onNetwork({
      kind: "request",
      id: String(params.requestId),
      url: request.url,
      method: request.method,
      type: String(params.type ?? "Other"),
    });
    return true;
  }
  if (method === "Network.responseReceived") {
    const response = params.response as { status: number };
    events.onNetwork({ kind: "response", id: String(params.requestId), status: response.status });
    return true;
  }
  if (method === "Network.loadingFailed") {
    events.onNetwork({ kind: "failed", id: String(params.requestId) });
    return true;
  }
  if (method === "Runtime.exceptionThrown") {
    const details = params.exceptionDetails as
      | { text?: string; exception?: { description?: string } }
      | undefined;
    const text = details?.exception?.description ?? details?.text ?? "an uncaught error";
    events.onPageError(text);
    events.onConsole("error", text);
    return true;
  }
  if (method === "Runtime.consoleAPICalled") {
    const text = textOfArgs(params.args as { value?: unknown; description?: string }[]);
    const level =
      params.type === "error"
        ? "error"
        : params.type === "warning"
          ? "warning"
          : params.type === "debug"
            ? "debug"
            : params.type === "info"
              ? "info"
              : "log";
    events.onConsole(level, text);
    if (level === "error") events.onPageError(text);
    return true;
  }
  if (method === "Log.entryAdded") {
    const entry = params.entry as { level?: string; text?: string; url?: string } | undefined;
    if (entry?.level === "error") {
      const text = `${entry.text ?? ""}${entry.url ? ` (${entry.url})` : ""}`;
      events.onPageError(text);
      events.onConsole("error", text);
    }
    return true;
  }
  return false;
}

/** Answers what a document's guard told by its number, in that document; one that is gone takes no answer. */
function answerPage(
  page: ProtocolPage,
  state: ProtocolState,
  n: number,
  allow: boolean,
  contextId: number,
  sessionId: string | undefined,
): Promise<unknown> {
  const expression = answerScript(state.answerName, state.holding.key, n, allow);
  return page
    .sendTo("Runtime.evaluate", { expression, contextId }, sessionId)
    .catch(() => undefined);
}

/**
 * One ask a document's guard sent (`ask <n> <kind> <origin>`): answered yes
 * at once when its site already holds what it asks for, otherwise by the
 * core, whose yes grants it before the page's call runs.
 */
function pageAsked(
  page: ProtocolPage,
  state: ProtocolState,
  payload: string,
  context: number,
  sessionId: string | undefined,
): void {
  const [, n = "", kind = "", origin = ""] = payload.split(" ");
  const number = Number(n);
  if (!Number.isSafeInteger(number)) return;
  // Each document counts its own asks from one.
  const key = `${sessionId ?? ""} ${context} ${number}`;
  let end = (): void => undefined;
  const ended = new Promise<void>((resolve) => {
    end = resolve;
  });
  state.asking.set(key, { context, ...(sessionId ? { sessionId } : {}), end });
  const tell = (allow: boolean): void => {
    if (!state.asking.has(key) || !page.alive()) return;
    if (allow && isAskKind(kind) && CAPTURES.has(kind)) {
      state.holding.capturing.add(sessionId ?? "");
      void ended.then(page.grants.letCapture(kind, origin));
    }
    void answerPage(page, state, number, allow, context, sessionId);
  };
  const answer = (allow: boolean): void => {
    if (allow && kind === "clipboard" && page.ownClipboard) {
      // What a read gives the page hands over its words only when the page
      // asks, and Chrome refuses once the clipboard changed: the loan runs out its time.
      void page.ownClipboard.lend(() => {
        tell(allow);
        return new Promise(() => undefined);
      });
    } else tell(allow);
  };
  if (!isAskKind(kind)) {
    answer(false);
    return;
  }
  if (page.grants.granted(kind, origin)) {
    answer(true);
    return;
  }
  void page.events
    .onAsk({ kind, url: origin, ended })
    .then(async (allow) => {
      if (allow) await page.grants.grant(kind, origin);
      answer(allow);
    })
    .catch(() => answer(false));
}

/**
 * A dialog a frame raised (docs/task-browser.md, "A page's dialog"): the
 * page's call waits until the core answers, and the answer goes to the
 * frame that raised it. A dialog that closed first, or a page that is gone,
 * takes no answer; a core that fails answers Cancel, as a page leaving is
 * let go.
 */
function pageDialog(
  page: ProtocolPage,
  state: ProtocolState,
  params: Record<string, unknown>,
  sessionId: string | undefined,
): void {
  const kind = String(params.type ?? "dialog");
  const key = sessionId ?? "";
  // A frame holds one dialog at a time: one still listed here closed unheard.
  endDialog(state, key);
  let end = (): void => undefined;
  const ended = new Promise<void>((resolve) => {
    end = resolve;
  });
  state.dialogs.set(key, end);
  const answer = ({ accept, text }: HostDialogAnswer): void => {
    if (state.dialogs.get(key) !== end || !page.alive()) return;
    void page
      .sendTo(
        "Page.handleJavaScriptDialog",
        { accept, ...(accept && text !== undefined ? { promptText: text } : {}) },
        sessionId,
      )
      .catch(() => undefined);
  };
  void Promise.resolve()
    .then(() =>
      page.events.onDialog({
        kind,
        message: String(params.message ?? ""),
        url: String(params.url || page.url()),
        text: String(params.defaultPrompt ?? ""),
        ended,
      }),
    )
    .then(answer, () => answer({ accept: kind === "beforeunload" }));
}

/** A frame's dialog closed, answered or not, or the page is gone. */
function endDialog(state: ProtocolState, key: string): void {
  const end = state.dialogs.get(key);
  if (!end) return;
  state.dialogs.delete(key);
  end();
}

/** Runs `then` once what the page copied is on the computer's clipboard, where the host reads it. */
function collected(page: ProtocolPage, then: () => void): void {
  if (!page.ownClipboard) then();
  else void page.ownClipboard.collect().then(then, then);
}

/** An ask's call finished, or its document is gone. */
function endAsk(state: ProtocolState, key: string): void {
  const ask = state.asking.get(key);
  if (!ask) return;
  state.asking.delete(key);
  ask.end();
}

/** The page is gone: every ask and dialog it still held ends. */
export function endAsks(state: ProtocolState): void {
  for (const key of [...state.asking.keys()]) endAsk(state, key);
  for (const key of [...state.dialogs.keys()]) endDialog(state, key);
}

/**
 * Ready a page's protocol: what every document of it gets
 * (`prepareDocument`), the domains its events come from, and its size.
 * `guarded` hears once its guard is in.
 */
export async function prepareProtocolPage(
  page: ProtocolPage,
  state: ProtocolState,
  guarded: () => void = () => undefined,
): Promise<void> {
  const send = pageSend(page);
  await guardDocument(page, state);
  guarded();
  await send("Log.enable");
  // Nothing here reads a request's body, and a large one would come whole in
  // the event that tells of its request. One byte is the least there is: zero
  // means no limit.
  await send("Network.enable", { maxPostDataSize: 1 });
  // A page's request for a file comes here rather than to a picker of the
  // Mac's, which would attach to the page's window and put it on the
  // desktop with no way to close it (docs/task-browser.md, "A page that asks
  // for a file"); printing and the color picker never open at all. Each
  // frame from another site is prepared the same way as it starts.
  await furnishDocument(page);
  await layOut(send, state);
}

/** The page is laid out at its own size whatever shows it, at one pixel per point. */
export function layOut(send: ProtocolSend, state: ProtocolState): Promise<unknown> {
  return send("Emulation.setDeviceMetricsOverride", {
    width: state.size.width,
    height: state.size.height,
    deviceScaleFactor: 1,
    mobile: false,
  });
}

/**
 * Ask for the page's picture stream. A stream asked for while a new
 * document commits may be lost with the old one, so a watched page asks
 * again once its document is in. A still starts it at its own end.
 */
export function screencast(send: ProtocolSend, state: ProtocolState): void {
  if (state.streamHeld) return;
  void send("Page.startScreencast", {
    format: "jpeg",
    quality: WATCH_QUALITY,
    maxWidth: state.size.width,
    maxHeight: state.size.height,
  }).catch(() => undefined);
}

/**
 * Ask a watched page's picture stream again at the page's size now, as a
 * resize needs. Chrome refuses a second stream while one runs and goes on
 * drawing at the old size, so the running one stops first. A picture being
 * taken holds the stream until it is taken, then starts the watcher's again
 * at the size of that moment. `shown` is called at the first picture the
 * watcher gets once the old stream has stopped, or at once when nobody
 * watches.
 */
export async function restream(
  send: ProtocolSend,
  state: ProtocolState,
  shown?: () => void,
): Promise<void> {
  const watcher = state.watcher;
  if (watcher && !state.picture) await send("Page.stopScreencast").catch(() => undefined);
  if (!state.watcher) {
    shown?.();
    return;
  }
  if (shown) state.shown = shown;
  // A watcher that left or came anew during the stop, or a picture begun in
  // it, already has the stream it needs.
  if (state.watcher === watcher && !state.picture) screencast(send, state);
}

/** How long a wait for the page to draw lasts before it goes on anyway, since a page Chrome stopped drawing never answers. */
const FRAME_WAIT_MS = 1_000;

/** The time between a drag's moves, in milliseconds: one frame of an ordinary screen. Drag libraries lose an item moved in one burst. */
const DRAG_STEP_MS = 16;

/** How long the pointer is aimed again at a frame the browser does not send it to yet. */
const AIM_WAIT_MS = 1_000;

/** Two frames: the one in flight, then one drawn with the document as it is now. */
export function pageDrawn(send: ProtocolSend, bound = FRAME_WAIT_MS): Promise<unknown> {
  return Promise.race([
    send("Runtime.evaluate", {
      // i18n-exempt: a script the page runs
      expression:
        "new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))",
      awaitPromise: true,
    }).catch(() => undefined),
    new Promise((resolve) => setTimeout(resolve, bound)),
  ]);
}

/**
 * How long a new document's first input waits for its first frame. A hidden
 * window Chromium just made on Linux X11 draws nothing for several seconds,
 * and every press it gets meanwhile is lost; a wait of `FRAME_WAIT_MS` ran
 * out first there.
 */
const FIRST_FRAME_WAIT_MS = 10_000;

/**
 * A wait for each new document's first frame, which a page's pointer input
 * takes before it is sent. Chromium drops a press that reaches a document
 * before its first frame, though it answers it, while the pointer's moves
 * still arrive. Moves are handed over at once (`Overlay.enable`), so nothing
 * else keeps a click from arriving that early. Only a new document's first
 * input waits, since a wait on every one would bring back the second-long
 * waits of a page Chromium draws once a second. A wait that ran out counts
 * too, so a page that never draws holds its input once.
 */
export function firstFrame(send: ProtocolSend): {
  /** A new document replaced the page's last one. */
  renewed: () => void;
  wait: () => Promise<void>;
} {
  let document = 0;
  let drawn = -1;
  return {
    renewed: () => {
      document += 1;
    },
    wait: async () => {
      const waited = document;
      if (drawn === waited) return;
      await pageDrawn(send, FIRST_FRAME_WAIT_MS);
      if (waited === document) drawn = waited;
    },
  };
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * One PNG of the page as it is laid out now, from its picture stream, which
 * it stops once the picture is taken. The first PNG frame at the page's size
 * is the picture: a watched page's JPEG frame still on its way, or one drawn
 * before the page took its new size, is passed over. Every frame stays the
 * picture's until Chrome has answered the stop, so none reaches a watcher.
 */
async function streamPicture(
  send: ProtocolSend,
  state: ProtocolState,
  signal: AbortSignal,
): Promise<Buffer> {
  const size = { ...state.size };
  let taken = false;
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      const abandon = (): void => reject(new Error("the page sent no picture"));
      if (signal.aborted) {
        abandon();
        return;
      }
      signal.addEventListener("abort", abandon, { once: true });
      state.picture = (png) => {
        if (taken || !png.subarray(0, 8).equals(PNG_SIGNATURE)) return;
        const drawn = pngSize(png);
        if (drawn.width !== size.width || drawn.height !== size.height) return;
        taken = true;
        signal.removeEventListener("abort", abandon);
        resolve(png);
      };
      // Chrome refuses a second stream while one runs, so a watched page's stops first.
      void send("Page.stopScreencast")
        .catch(() => undefined)
        .then(() =>
          send("Page.startScreencast", {
            format: "png",
            maxWidth: size.width,
            maxHeight: size.height,
          }),
        )
        .catch(reject);
    });
  } finally {
    await send("Page.stopScreencast").catch(() => undefined);
    state.picture = undefined;
  }
}

/**
 * A screenshot must finish well before the browser command's overall
 * deadline. A screenshot command the browser never answers would otherwise
 * hold the page until that deadline, and an answer that came after it, once
 * the next screenshot made the browser draw again, would be a stale or half
 * drawn frame (outside issues #540 and #1606).
 */
export const CAPTURE_MS = 5_000;

/** Run one picture within `CAPTURE_MS`; its signal aborts once the picture ends either way. */
export async function withinCapture<T>(action: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      action(abort.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("the browser window did not answer the screenshot")),
          CAPTURE_MS,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
    abort.abort();
  }
}

/**
 * A picture taken from the page's picture stream rather than the browser's
 * screenshot, which Chrome on Windows leaves unanswered every other time
 * (docs/task-browser.md, "Installed browser engines"). The visible page is
 * one frame; an element is cut from one; a whole page is scrolled to its
 * top, laid out at its picture's size for one frame, then put back at its
 * own size and scroll position. Nothing brings the window onto the screen,
 * and a watched page's stream starts again once the page is as it was.
 */
export async function streamCapture(
  send: ProtocolSend,
  state: ProtocolState,
  box: (target: number) => Promise<HostBrowserBox | null>,
  options: { fullPage: boolean; target?: number },
  signal: AbortSignal,
): Promise<{ png: Buffer; width: number; height: number } | null> {
  const answer = (png: Buffer) => ({ png, ...pngSize(png) });
  try {
    if (options.target !== undefined) {
      const at = await box(options.target);
      if (!at) return null;
      // The stream starts with the last frame Chrome drew, so the scroll
      // that brought the element into view is drawn first.
      await pageDrawn(send);
      return answer(cropPng(await streamPicture(send, state, signal), at));
    }
    if (!options.fullPage) {
      // As above, for a scroll asked for just before the picture.
      await pageDrawn(send);
      return answer(await streamPicture(send, state, signal));
    }
    return answer(await wholePage(send, state, signal));
  } finally {
    if (state.watcher) screencast(send, state);
  }
}

async function wholePage(
  send: ProtocolSend,
  state: ProtocolState,
  signal: AbortSignal,
): Promise<Buffer> {
  const own = { ...state.size };
  const metrics = await send<{
    cssContentSize?: { width: number; height: number };
    cssVisualViewport: { pageX: number; pageY: number };
  }>("Page.getLayoutMetrics");
  const scrolled = { x: metrics.cssVisualViewport.pageX, y: metrics.cssVisualViewport.pageY };
  const whole = fullPageClip(own, metrics.cssContentSize ?? own, FULL_PAGE_MAX_HEIGHT);
  try {
    // A whole-page picture starts at the top, and a page taller than the
    // picture's cap would keep its scroll inside the larger layout.
    if (scrolled.x !== 0 || scrolled.y !== 0) {
      await send("Runtime.evaluate", {
        expression: 'window.scrollTo({ left: 0, top: 0, behavior: "instant" })',
      });
    }
    state.size = whole;
    await layOut(send, state);
    // Chrome can send a frame at the new size before it draws the page into
    // it: the old screen's drawing at the top and white below. The page is
    // scrolled before it takes the picture's size, so once it has drawn at
    // that size the stream's first frame there is the whole page.
    await pageDrawn(send);
    return await streamPicture(send, state, signal);
  } finally {
    // A resize the core asked for meanwhile is the page's size now.
    if (state.size === whole) state.size = own;
    await layOut(send, state).catch(() => undefined);
    if (scrolled.x !== 0 || scrolled.y !== 0) {
      await send("Runtime.evaluate", {
        expression: `window.scrollTo({ left: ${scrolled.x}, top: ${scrolled.y}, behavior: "instant" })`,
      }).catch(() => undefined);
    }
  }
}

/** The commands a task page answers the same way on every engine. */
export type ProtocolCommands = Pick<
  HostBrowserPage,
  | "nodes"
  | "box"
  | "setFiles"
  | "click"
  | "hover"
  | "drag"
  | "focus"
  | "insertText"
  | "press"
  | "scroll"
  | "choose"
  | "capture"
  | "input"
  | "still"
  | "field"
  | "allowCopies"
  | "revokeAsks"
>;

export function protocolCommands(page: ProtocolPage, state: ProtocolState): ProtocolCommands {
  const sendTo = inputsBesideStill(page.sendTo, state);
  const send = pageSend({ ...page, sendTo });
  const { frames } = state;

  /** The session and the browser's own number for the element a core number names. */
  const placed = (target: number): { sessionId: string | undefined; node: number } => {
    const at = frames.placeOf(target);
    if (!at) throw new Error("That element's frame is gone.");
    return { sessionId: at.sessionId, node: at.node };
  };

  const objectOf = async (target: number): Promise<string | undefined> => {
    const { sessionId, node } = placed(target);
    const resolved = await sendTo<{ object?: { objectId?: string } }>(
      "DOM.resolveNode",
      { backendNodeId: node },
      sessionId,
    );
    return resolved.object?.objectId;
  };

  const boxOf = async (target: number, scroll = true): Promise<HostBrowserBox | null> => {
    try {
      const at = frames.placeOf(target);
      if (!at) return null;
      // A frame from another site measures in its own viewport: moved by
      // where it sits on the page, and cut to the part of it the page shows.
      const frame = at.chain.length > 0 ? await frames.offset(at.chain, scroll) : undefined;
      if (frame === null) return null;
      if (scroll) {
        await sendTo("DOM.scrollIntoViewIfNeeded", { backendNodeId: at.node }, at.sessionId);
      } else {
        await frames.layOut(at.node, at.sessionId);
      }
      const { quads } = await sendTo<{ quads?: number[][] }>(
        "DOM.getContentQuads",
        { backendNodeId: at.node },
        at.sessionId,
      );
      const quad = quads?.[0];
      if (!quad || quad.length < 8) return null;
      const dx = frame?.x ?? 0;
      const dy = frame?.y ?? 0;
      const xs = [quad[0], quad[2], quad[4], quad[6]].map((x) => (x ?? 0) + dx);
      const ys = [quad[1], quad[3], quad[5], quad[7]].map((y) => (y ?? 0) + dy);
      const { size } = state;
      const clip = frame?.clip ?? { x: 0, y: 0, width: size.width, height: size.height };
      // The part of it the window shows: a click lands there, never off the page.
      const left = Math.max(0, clip.x, Math.min(...xs));
      const top = Math.max(0, clip.y, Math.min(...ys));
      const right = Math.min(size.width, clip.x + clip.width, Math.max(...xs));
      const bottom = Math.min(size.height, clip.y + clip.height, Math.max(...ys));
      if (right - left < 1 || bottom - top < 1) return null;
      return { x: left, y: top, width: right - left, height: bottom - top };
    } catch {
      return null;
    }
  };

  /** The captain's mouse buttons held now. */
  const buttonsHeld = new Set<string>();

  const movePointer = ({ x, y }: { x: number; y: number }) =>
    send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });

  /**
   * Answers once what is at a point has the pointer, which was just moved
   * there. The browser sends the pointer to a frame from another site by the
   * layout it last put together, so for a moment after such a frame appears
   * the pointer goes to the document around it, and a press there is lost
   * though the browser answers it. The frame under the point says whether the
   * pointer is over it, and the move goes again until it is, for at most
   * `AIM_WAIT_MS`. Answers that frame's session, or none when the page's own
   * document is there.
   */
  const reached = async (point: { x: number; y: number }): Promise<string | undefined> => {
    if (frames.sessions().length === 0) return undefined;
    const end = Date.now() + AIM_WAIT_MS;
    // A frame that went away meanwhile has nothing to aim at.
    const under = await frames.under(point).catch(() => undefined);
    if (!under) return undefined;
    const over = () =>
      sendTo<{ result?: { value?: unknown } }>(
        "Runtime.evaluate",
        {
          expression: "document.querySelector(':hover') !== null", // i18n-exempt: a script the page runs
          returnByValue: true,
        },
        under,
      ).then(
        (answer) => answer.result?.value === true,
        () => true,
      );
    while (!(await over()) && Date.now() < end) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      if (Date.now() < end) await movePointer(point);
    }
    return under;
  };

  /** Moves the pointer to a point, and answers as `reached` does. */
  const aim = async (point: { x: number; y: number }): Promise<string | undefined> => {
    await movePointer(point);
    return reached(point);
  };

  /**
   * Waits until the captain's press would land, before it is sent. A page
   * stopped on a dialog answers nothing, so the wait has its own end. A press
   * while another button is held, or the later ones of a double click, go
   * where the pointer already is: a move sent then would say no button is held.
   */
  const aimPress = async (input: HostBrowserInput): Promise<void> => {
    if (input.kind !== "pointer" || input.type === "move") return;
    if (input.type === "up") {
      buttonsHeld.delete(input.button);
      return;
    }
    const alone = buttonsHeld.size === 0;
    buttonsHeld.add(input.button);
    if (!alone || input.clickCount !== 1) return;
    await Promise.race([
      reached(input).catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, AIM_WAIT_MS)),
    ]);
  };

  /**
   * Sends the page an input it acts on. A page may close itself on it, as a
   * sign-in's or a payment's window does on its last button, and the browser
   * then fails the input rather than answering it, though it landed. An
   * input sent to a page already gone never landed, so it fails.
   */
  const land = async (sent: () => Promise<unknown>): Promise<void> => {
    const there = page.alive();
    try {
      await sent();
    } catch (error) {
      if (!there || page.alive()) throw error;
    }
  };

  /** Sends one action's inputs in order; the rest of them have nowhere to go once one closed the page. */
  const act = async (method: string, inputs: Record<string, unknown>[]): Promise<void> => {
    for (const [index, input] of inputs.entries()) {
      if (index > 0 && !page.alive()) return;
      await land(() => send(method, input));
    }
  };

  return {
    nodes: async () => {
      if (!page.alive()) return [];
      // The page's own document and each frame's, beneath its frame's node;
      // only the page's own elements are placed on its window, and a
      // frame's read as where their frame is.
      return frames.nodes(async (nodes, sessionId, placed) => {
        try {
          const snapshot = await sendTo<PageSnapshot>(
            "DOMSnapshot.captureSnapshot",
            { computedStyles: [...SNAPSHOT_STYLES], includeDOMRects: false },
            sessionId,
          );
          const drawn = applyDrawn(applyTyped(nodes, snapshot), {
            drawnTyped: unreadTyped(snapshot, placed ? nodes : []),
            drawnText: drawnText(snapshot, placed ? nodes : []),
          });
          const marked = applyMarks(applyTextLayout(drawn, snapshot), marksFromSnapshot(snapshot));
          return sessionId ? marked : applyScreen(marked, screenFromSnapshot(snapshot, state.size));
        } catch {
          return applyDrawn(applyTyped(nodes, undefined), { drawnTyped: ["unknown"] });
        }
      });
    },
    box: boxOf,
    setFiles: async (target, paths) => {
      const { sessionId, node } = placed(target);
      await sendTo("DOM.setFileInputFiles", { backendNodeId: node, files: [...paths] }, sessionId);
    },
    click: async ({ x, y }) => {
      await aim({ x, y });
      const at = { x, y, button: "left", clickCount: 1 };
      await act("Input.dispatchMouseEvent", [
        { type: "mousePressed", ...at },
        { type: "mouseReleased", ...at },
      ]);
    },
    hover: async ({ x, y }) => {
      await aim({ x, y });
    },
    drag: async (source, destination) => {
      // Scroll first, then measure both without moving the viewport again.
      await boxOf(destination);
      let from = await boxOf(source, false);
      let to = await boxOf(destination, false);
      if (!from || !to) return false;
      let a = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...a });
      // Hover can close a menu and move both elements. Measure after moving
      // the pointer, before pressing, rather than dragging from an old box.
      from = await boxOf(source, false);
      to = await boxOf(destination, false);
      if (!from || !to) return false;
      a = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
      const b = { x: to.x + to.width / 2, y: to.y + to.height / 2 };
      const under = await aim(a);
      const held = { button: "left", buttons: 1 };
      const moves = Array.from({ length: 12 }, (_, step) => ({
        type: "mouseMoved",
        x: a.x + ((b.x - a.x) * (step + 1)) / 12,
        y: a.y + ((b.y - a.y) * (step + 1)) / 12,
        ...held,
      }));
      await act("Input.dispatchMouseEvent", [
        { type: "mousePressed", ...a, ...held, clickCount: 1 },
      ]);
      if (!page.alive()) return true;
      try {
        for (const move of moves) {
          await act("Input.dispatchMouseEvent", [move]);
          if (!page.alive()) return true;
          await new Promise((resolve) => setTimeout(resolve, DRAG_STEP_MS));
        }
        // Many drag libraries place what is dragged on the next frame, and
        // forget at the release a place no frame has drawn.
        await pageDrawn((method, params) => sendTo(method, params, under));
      } finally {
        if (page.alive()) {
          await act("Input.dispatchMouseEvent", [
            { type: "mouseReleased", ...b, button: "left", clickCount: 1 },
          ]);
        }
      }
      return true;
    },
    focus: async (target, options) => {
      // Typing then goes to the page's own session, which sends it to the focused frame.
      const { sessionId, node } = placed(target);
      await sendTo("DOM.focus", { backendNodeId: node }, sessionId);
      if (!options?.selectAll) return;
      const objectId = await objectOf(target);
      if (objectId) {
        await sendTo(
          "Runtime.callFunctionOn",
          { objectId, functionDeclaration: SELECT_ALL },
          sessionId,
        );
      }
    },
    insertText: async (text) => {
      await act("Input.insertText", [{ text }]);
    },
    press: async (key) => {
      const def = KEYS[key];
      const base = { key: def.key, code: def.code, windowsVirtualKeyCode: def.keyCode };
      await act("Input.dispatchKeyEvent", [
        {
          ...base,
          type: def.text ? "keyDown" : "rawKeyDown",
          ...(def.text ? { text: def.text } : {}),
        },
        { ...base, type: "keyUp" },
      ]);
    },
    scroll: async (direction) => {
      if (direction === "top" || direction === "bottom") {
        const { root } = await send<{
          root: { children?: { nodeName: string; backendNodeId: number }[] };
        }>("DOM.getDocument", { depth: 1 });
        const document = root.children?.find((node) => node.nodeName === "HTML");
        if (!document) throw new Error("The page has no document to scroll.");
        const { cssContentSize } = await send<{
          cssContentSize: { width: number; height: number };
        }>("Page.getLayoutMetrics");
        await send("DOM.scrollIntoViewIfNeeded", {
          backendNodeId: document.backendNodeId,
          rect: {
            x: 0,
            y: direction === "top" ? 0 : Math.max(0, cssContentSize.height - 1),
            width: 1,
            height: 1,
          },
        });
        return;
      }
      // The wheel lands on a later frame than this call returns, later
      // still on a busy computer. Wait for that scroll before the answer
      // reads the page (wheelScroll).
      await wheelScroll(send, direction, state.size);
    },
    choose: async (target, option) => {
      const objectId = await objectOf(target);
      if (!objectId) return { kind: "not-a-list" };
      const result = await sendTo<{ result?: { value?: unknown } }>(
        "Runtime.callFunctionOn",
        {
          objectId,
          functionDeclaration: CHOOSE_OPTION,
          arguments: [{ value: option }],
          returnByValue: true,
        },
        placed(target).sessionId,
      );
      const value = result.result?.value as
        | { kind: "chosen" }
        | { kind: "no-match"; options: string[] }
        | { kind: "not-a-list" }
        | undefined;
      return value ?? { kind: "not-a-list" };
    },
    capture: async ({ fullPage, target }) => {
      const size = state.size;
      // A clip is in document coordinates, so the visible page starts where
      // the page is scrolled to, never at the document's top: a clip at
      // 0,0 of a scrolled page photographs the rows above the view as blank
      // (INF-2375). A whole page starts at the top.
      let clip = { x: 0, y: 0, width: size.width, height: size.height, scale: 1 };
      if (target !== undefined || !fullPage) {
        const box = target === undefined ? { x: 0, y: 0, ...size } : await boxOf(target);
        if (!box) return null;
        const { cssVisualViewport } = await send<{
          cssVisualViewport: { pageX: number; pageY: number };
        }>("Page.getLayoutMetrics");
        clip = {
          ...box,
          x: box.x + cssVisualViewport.pageX,
          y: box.y + cssVisualViewport.pageY,
          scale: 1,
        };
      }
      if (fullPage) {
        const metrics = await send<{ cssContentSize?: { width: number; height: number } }>(
          "Page.getLayoutMetrics",
        );
        const content = metrics.cssContentSize ?? size;
        const fitted = fullPageClip(size, content, FULL_PAGE_MAX_HEIGHT);
        clip = { ...clip, width: fitted.width, height: fitted.height };
      }
      const shot = await send<{ data: string }>("Page.captureScreenshot", {
        format: "png",
        clip,
        captureBeyondViewport: fullPage,
      });
      const png = Buffer.from(shot.data, "base64");
      return { png, ...pngSize(png) };
    },
    input: async (input, options) => {
      const copying = state.copying;
      const pressed = (input.kind === "pointer" || input.kind === "key") && input.type === "down";
      const copyKey =
        input.kind === "key" &&
        input.type === "down" &&
        (input.command === "copy" || input.command === "cut");
      // What the page does with the clipboard after a press lands: a letting go, a key or a copy.
      const watched = copyKey || (input.kind === "pointer" && input.type === "up") || pressed;
      const carry = options?.carry === true;
      let putBack: PutBack | undefined;
      // The clipboard's words as the page's last write began, read then and
      // never before the input reaches the page (pickerGuard says why).
      let held: string | undefined;
      const beforeWrite = (text: string): void => {
        held = text;
      };
      // What the guard had told when this input reached the page, so a later
      // input never hides what the page did after this one.
      let since = { wrote: copying.wrote, began: copying.began, copied: copying.copied };
      let ran: Promise<unknown> = Promise.resolve();
      // Inputs reach the page in the order they came, so a release never
      // overtakes the press that waits for its site's grant; each is issued
      // without waiting for the one before it to run.
      const turn = state.inputs.then(async () => {
        // The site the captain's press reaches may write the clipboard while
        // the captain holds the browser, once its documents hear so.
        if (pressed) await state.holding.queue;
        if (pressed) await page.grants.allowWrites(originOf(page.url())).catch(() => undefined);
        await aimPress(input);
        if (watched) since = { wrote: copying.wrote, began: copying.began, copied: copying.copied };
        if (input.kind === "pointer" && input.button === "right" && input.type === "down") {
          copying.menu = false;
        }
        // A copy key for a window on another computer starts from an empty
        // clipboard, so the words after it are the copy's own; a clipboard
        // holding what could not be put back is never emptied, and a copy key
        // while an earlier one's put-back waits takes that put-back over.
        if (carry && copyKey) {
          const earlier = copying.putBack;
          const restore = earlier?.restore ?? page.clipboard.keep();
          if (restore) {
            putBack = { restore };
            copying.putBack = putBack;
            page.clipboard.clear();
          }
        }
        if (carry && watched && !putBack) copying.beforeWrite.add(beforeWrite);
        const own = page.ownClipboard;
        // The next input waits until the browser's own clipboard is empty
        // again, or a copy right after a paste would be emptied with it.
        if (own && pastes(input) && typedPaste(input) === undefined) {
          await own.lend(() => {
            ran = land(() => dispatchInput(input));
            return ran;
          });
        } else ran = land(() => dispatchInput(input));
      });
      state.inputs = turn.catch(() => undefined);
      try {
        await turn;
        await ran;
        // What the guard told while the input ran, such as a right click it
        // left to the browser, comes on the page's own channel, which the
        // input's answer does not wait for, and the page may run a command
        // sent beside the input before the input itself. A round trip on that
        // channel begun once the input's answer is in comes back behind it.
        // A frame from another site tells on its own session's channel, in
        // no order with the page's, and the browser never says which frame it
        // gave the click. So a right click's release, the one answer that
        // reads the menu, waits for a round trip with every such frame too.
        const rightUp = input.kind === "pointer" && input.button === "right" && input.type === "up";
        if (watched) {
          const sessions = rightUp ? [undefined, ...frames.sessions()] : [undefined];
          await Promise.all(
            sessions.map((sessionId) =>
              sendTo("Runtime.evaluate", { expression: "0" }, sessionId).catch(() => undefined),
            ),
          );
        }
        const answer: HostBrowserInputAnswer = {};
        if (rightUp && copying.menu) answer.menu = true;
        if (!carry || !watched) return answer;
        if (putBack) {
          const text = await copiedText(page.clipboard);
          // A copy of nothing leaves it empty, and what it held goes back,
          // unless a later copy key took the put-back over.
          if (copying.putBack === putBack) {
            copying.putBack = undefined;
            if (page.clipboard.empty()) putBack.restore();
          }
          if (text && text.length <= TASK_BROWSER_PASTE_MAX) answer.copied = text;
          return answer;
        }
        // A site's copy button may write only once its own work is done.
        const wrote = () => copying.wrote > since.wrote;
        const copied = () => copying.copied > since.copied;
        const signalled = () =>
          wrote() || copied() || copying.writes > 0 || copying.began > since.began;
        if (!signalled()) await told(copying, WRITE_START_MS);
        if (!signalled()) return answer;
        await writesEnd(copying);
        // A refused write and a copy that put no words leave the clipboard
        // unread; a write or copy that put words comes back whatever they are.
        if (!wrote() && !copied()) return answer;
        const text =
          wrote() && held !== undefined
            ? await changedText(page.clipboard, held)
            : page.clipboard.readText();
        if (text && text.length <= TASK_BROWSER_PASTE_MAX) answer.copied = text;
        return answer;
      } finally {
        copying.beforeWrite.delete(beforeWrite);
      }
    },
    still: () =>
      takeStill(send, state, {
        layOut: () => layOut(send, state),
        drawn: () => pageDrawn(send),
        restream: (shown) => restream(send, state, shown),
      }),
    field: () => focusedField(page, state, (target) => boxOf(target, false)),
    allowCopies: () => {
      page.grants.holdWrites();
      void holdPage(page, state, true);
    },
    revokeAsks: async () => {
      await Promise.all([page.grants.revoke(), holdPage(page, state, false)]);
    },
  };

  function pastes(input: HostBrowserInput): input is HostBrowserInput & { kind: "key" } {
    return input.kind === "key" && input.type === "down" && input.command === "paste";
  }

  /**
   * The words a paste types: a paste from a computer whose clipboard holds
   * other words types those words; the page's own paste keeps what only it
   * can read, such as a picture or formatting (docs/task-browser.md, "Paste").
   */
  function typedPaste(input: HostBrowserInput): string | undefined {
    return pastes(input) && input.clipboard && input.clipboard !== page.clipboard.readText()
      ? input.clipboard
      : undefined;
  }

  /**
   * Issues the input's commands at once and answers when the engine has run
   * them: the engine runs one session's input commands in the order they were sent.
   */
  function dispatchInput(input: HostBrowserInput): Promise<unknown> {
    switch (input.kind) {
      case "pointer": {
        // A move with a button held is a drag, which selects words and moves sliders.
        const held = POINTER_BUTTONS[input.button];
        return send("Input.dispatchMouseEvent", {
          type:
            input.type === "move"
              ? "mouseMoved"
              : input.type === "down"
                ? "mousePressed"
                : "mouseReleased",
          x: input.x,
          y: input.y,
          button: input.button,
          ...(input.type === "move" && held ? { buttons: held } : {}),
          clickCount: input.clickCount,
          modifiers: input.modifiers,
        });
      }
      case "wheel":
        return send("Input.dispatchMouseEvent", {
          type: "mouseWheel",
          x: input.x,
          y: input.y,
          deltaX: input.deltaX,
          deltaY: input.deltaY,
          modifiers: input.modifiers,
        });
      case "key": {
        const typed = typedPaste(input);
        const key = send("Input.dispatchKeyEvent", {
          type: input.type === "up" ? "keyUp" : input.text ? "keyDown" : "rawKeyDown",
          key: input.key,
          code: input.code,
          windowsVirtualKeyCode: input.keyCode,
          modifiers: input.modifiers,
          ...(input.type === "down" && input.text
            ? { text: input.text, unmodifiedText: input.text }
            : {}),
          ...(input.type === "down" && input.command && !typed
            ? { commands: [input.command] }
            : {}),
        });
        return typed ? Promise.all([key, send("Input.insertText", { text: typed })]) : key;
      }
    }
  }
}

/**
 * A page's clipboard writes end within this many milliseconds, or their
 * words are left on its own computer: a site's copy button writes at once.
 */
const WRITE_WAIT_MS = 1_000;

/**
 * The words a copy put on the emptied clipboard: the page's computer writes
 * them a moment after the copy's key is answered, a copy of nothing leaves
 * it empty, and a copy of a picture alone leaves no words.
 */
async function copiedText(clipboard: PageClipboard): Promise<string> {
  const until = Date.now() + WRITE_WAIT_MS;
  while (clipboard.empty() && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return clipboard.readText();
}

/**
 * How long after the captain's press a page's write may still start for it
 * to come back to his window on another computer: a copy button that first
 * does work of its own writes within it.
 */
const WRITE_START_MS = 300;

/** The page's guard told of a write or a copy, or the wait is over. */
function told(copying: Copying, ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms);
    function done(): void {
      clearTimeout(timer);
      if (copying.settled === done) copying.settled = undefined;
      resolve();
    }
    copying.settled = done;
  });
}

/**
 * The clipboard's words once a page's write reaches them: the computer's
 * clipboard may take its new words a moment after the write ends, and a
 * write of the words already there changes nothing.
 */
async function changedText(clipboard: PageClipboard, held: string): Promise<string> {
  const until = Date.now() + WRITE_WAIT_MS;
  for (;;) {
    const text = clipboard.readText();
    if (text !== held || Date.now() >= until) return text;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** Every write and copy the page's guard told of has ended, or the wait is over. */
async function writesEnd(copying: Copying): Promise<void> {
  const until = Date.now() + WRITE_WAIT_MS;
  while ((copying.writes > 0 || copying.ended < copying.began) && Date.now() < until) {
    await told(copying, until - Date.now());
  }
}

/** A site's origin, for a grant: none for a page that is not on the web. */
function originOf(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.origin : "";
  } catch {
    return "";
  }
}

/** A cookie's own address: where the browser would send it, which is where it is set and removed. */
export function cookieUrl(cookie: HostCookie): string {
  const name = cookie.domain.replace(/^\./, "");
  const host = name.includes(":") && !name.startsWith("[") ? `[${name}]` : name;
  return `${cookie.secure ? "https" : "http"}://${host}${cookie.path || "/"}`;
}

/**
 * The storage key a page's top document keeps its own storage under: its
 * origin and a closing slash (`http://127.0.0.1:5173/`). A frame's key, a
 * partitioned one and an opaque origin's have another shape, and are never
 * a page's own.
 */
const FIRST_PARTY_KEY = /^https?:\/\/[^/^\s]+\/$/;

/**
 * A page's own local or session storage (docs/task-browser.md, "Saved
 * sign-ins"), over the page's protocol by its top frame's own storage key.
 * The protocol finds that storage in this page alone, by that key, so a
 * frame's storage, another origin's, or a page that moved on is never
 * read or written. A local clear goes through the browser's site data
 * (`clearLocal`), whether or not a page is on the origin; that does not
 * reach session storage, which each page keeps for itself, so a session
 * clear empties this page's own when it is on the origin.
 */
export function pageStorage(
  send: ProtocolSend,
  isLocalStorage: boolean,
  clearLocal: (origin: string) => Promise<void>,
): HostPageStorage {
  const ownKey = async (): Promise<string | undefined> => {
    const { frameTree } = await send<{ frameTree: { frame: { id: string } } }>("Page.getFrameTree");
    const { storageKey } = await send<{ storageKey?: string }>("Storage.getStorageKey", {
      frameId: frameTree.frame.id,
    });
    return storageKey && FIRST_PARTY_KEY.test(storageKey) ? storageKey : undefined;
  };
  return {
    read: async () => {
      const key = await ownKey().catch(() => undefined);
      if (!key) return undefined;
      const { entries } = await send<{ entries?: string[][] }>("DOMStorage.getDOMStorageItems", {
        storageId: { storageKey: key, isLocalStorage },
      });
      return {
        origin: key.slice(0, -1),
        items: (entries ?? []).flatMap(([name, value]) =>
          typeof name === "string" && typeof value === "string"
            ? [[name, value] as [string, string]]
            : [],
        ),
      };
    },
    write: async (storage) => {
      const key = await ownKey();
      if (!key || key !== `${storage.origin}/`) throw new Error("the page is not on that origin");
      for (const [name, value] of storage.items) {
        await send("DOMStorage.setDOMStorageItem", {
          storageId: { storageKey: key, isLocalStorage },
          key: name,
          value,
        });
      }
    },
    clear: async (origin) => {
      if (isLocalStorage) {
        await clearLocal(origin);
        return;
      }
      const key = await ownKey().catch(() => undefined);
      if (key !== `${origin}/`) return;
      await send("DOMStorage.clear", { storageId: { storageKey: key, isLocalStorage } });
    },
  };
}
