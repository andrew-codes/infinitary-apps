import type { PushPayload } from "@shared/ipc";
import type { SecretsView } from "@shared/secrets";
import type { TaskBoard } from "@shared/tasks";
import type { WriteAsk } from "@shared/writeAsk";

/** A Secrets use card's inputs, as the core's card builder takes them. */
export type SecretUseCard = {
  use: SecretsView["uses"][number];
  ask: {
    task: string | null;
    run: {
      kind: "program";
      program: string;
      argv: string[];
      cwd: string;
      env: Record<string, string>;
    };
    runner?: string;
  };
  identities: { ref: string; label: string; environment: string }[];
};

/**
 * What the browser project's Node side gives its pages (docs/testing.md,
 * "The browser layer"): the fresh home's answers and the stories its core
 * played, provided by its global setup (./browserFreshHome.ts), and the
 * commands a page may ask of itself (./browserCommands.ts), a seeded home's
 * answers among them. Both sides read these types.
 */

/**
 * Each core read channel's answer, as a fresh or seeded home gives it:
 * `plain` for reads that take no arguments, `asked` for the reads with
 * arguments the setup or seed names, by channel and then by the request as
 * JSON.
 */
export type FreshHomeAnswers = {
  plain: Record<string, unknown>;
  asked: Record<string, Record<string, unknown>>;
};

/** One push main forwards to the window, as the core emitted it. */
export type StoryPush =
  | { channel: "inf:event"; payload: PushPayload<"inf:event"> }
  | { channel: "inf:tasks"; payload: PushPayload<"inf:tasks"> }
  | { channel: "inf:tasks:delta"; payload: PushPayload<"inf:tasks:delta"> };

/**
 * A crewmate sent out and then cancelled, as the fresh home's core played it
 * (./browserFreshHome.ts): each board the window reads on the way, and the
 * pushes between them in the order the core sent them.
 */
export type CrewStory = {
  fresh: TaskBoard;
  /** Sent as one crewmate goes out and goes idle. */
  arrive: StoryPush[];
  /** The board with that idle crewmate. */
  crewed: TaskBoard;
  cancel: StoryPush[];
  dropped: TaskBoard;
};

export type ReducedMotion = "reduce" | "no-preference";
export type ReducedTransparency = "reduce" | "no-preference";

/** Where one layout probe box stands, in CSS pixels, and whether its control is gone (`layoutReadings`). */
export type LayoutProbe = { left: number; top: number; controlRemoved?: boolean };

/** What the layout helper read of one probe: its losses, and whether `expectClearOf` accepted it. */
export type LayoutReading = { losses: string[]; accepted: boolean };

/**
 * The command process's beat for the page's load clock: whether the run
 * grades budgets, and the share of a processor its computer's load leaves.
 */
export type LoadReading = { grades: boolean; share: number };

/** One reading of the first mate idle wait: the label it read last, and whether it resolved. */
export type IdleReading = { read: string | null; resolved: boolean };

/**
 * One click on a site's copy button in `pageGuardCopies`: the command it
 * runs (or a copy event its script dispatches), what it selects first, what
 * the page's own copy handler does, and whether it removes what it selected
 * once the command ran.
 */
export type GuardCopyCase = {
  command: "copy" | "cut" | "script copy";
  selection: "none" | "page" | "field" | "readonly" | "editable";
  handler:
    | "none"
    | "own words"
    | "own words cleared"
    | "own words as an item"
    | "nothing set"
    | "own words not cancelled";
  afterwards: "kept" | "removed";
};

/** What the page guard told the host on one click, and the words on Chromium's clipboard after it. */
export type GuardCopyReading = { case: GuardCopyCase; told: string[]; after: string };

/**
 * One click on a site's copy button in `pageGuardHolds`: whether the guard
 * was never held (the crewmate drives), held (the captain holds the browser),
 * held and released (the captain returned it) or only told to hold by the
 * page itself (forged), what the button does, and whose
 * function it calls: the page's own, one from a window the page opened, one
 * from a window that window opened, or the browser's own copy command kept
 * from before the guard ran.
 */
export type GuardHoldCase = {
  who: "crewmate" | "captain" | "returned" | "forged";
  action:
    | {
        kind: "command";
        command: "copy" | "cut" | "COPY";
        selection: "none" | "page" | "field";
        handler: "none" | "own words";
      }
    | { kind: "write"; call: "writeText" | "write" };
  path: "own" | "opened" | "nested" | "kept";
};

/** What the button's call answered on one click, and the words on Chromium's clipboard after it. */
export type GuardHoldReading = { case: GuardHoldCase; answered: string; after: string };

/**
 * One clipboard read in `pageGuardReads`: whether the host answers its ask
 * no (the crewmate drives) or yes (the captain allowed it), which call reads,
 * whose function it calls - the page's own, one from a window the page opened
 * (on the page's clipboard or that window's own), one from a window that
 * window opened, or one from a frame on the page - and how the page tampers
 * with its built-ins or the guard first.
 */
export type GuardReadCase = {
  who: "crewmate" | "captain";
  call: "readText" | "read";
  path: "own" | "opened" | "opened's own" | "nested" | "frame";
  tamper:
    | "none"
    | "forged"
    | "then"
    | "map"
    | "object then"
    | "define"
    | "iterate"
    | "descriptor"
    | "shadow";
};

/** What the read answered - the clipboard's words or an error's name - and how many asks the host heard. */
export type GuardReadReading = { case: GuardReadCase; answered: string; asks: number };

/**
 * One camera or microphone request in `pageGuardMedia`: whether the host
 * answers its ask no (the crewmate drives) or yes (the captain allowed it),
 * which tracks the request asks for as the browser reads it, how its
 * constraints are written, and whose function it calls. A `getter` or
 * `proxy` request reads its last wanted member (video, or audio for the
 * microphone alone) as false the first time and as true after, as a page
 * that answers the guard and the browser differently would.
 */
export type GuardMediaCase = {
  who: "crewmate" | "captain";
  wants: "camera" | "microphone" | "both";
  form: "plain" | "track constraints" | "null" | "document.all" | "inherited" | "getter" | "proxy";
  path: "own" | "frame" | "webkitGetUserMedia" | "navigator.getUserMedia";
};

/**
 * What one request got - the kinds of the tracks of the stream, or the name
 * of the error it met - and the kind of each ask the host heard, in order.
 */
export type GuardMediaReading = {
  case: GuardMediaCase;
  tracks: string[];
  error: string;
  asked: string[];
};

/**
 * One camera or microphone the captain let a site use in `pageGuardCaptures`:
 * which devices, whose function opened them, how the page copied the tracks
 * it got, which of its built-ins the page replaced first to be handed the
 * stream, and when the captain gave control back.
 */
export type GuardCaptureCase = {
  wants: "camera" | "microphone" | "both";
  path: "own" | "frame's own" | "borrowed from a frame" | "webkitGetUserMedia" | "getUserMedia";
  copy:
    | "none"
    | "track clone"
    | "copy of a copy"
    | "stream clone"
    | "element stream"
    | "element stream made first"
    | "element stream copied"
    | "element moved to a frame"
    | "borrowed from a frame"
    | "borrowed from a window";
  tamper: "none" | "stream then" | "object then" | "promise then" | "promise constructor";
  release: "after" | "while opening";
};

/** Each track's `readyState`, by how the page came to it, and how many `ended` events its given tracks had. */
export type GuardCaptureStates = {
  given: string[];
  copies: string[];
  taken: string[];
  drawn: string[];
  ended: number;
};

/** What one case met: the error its request ended with, and its tracks before and after the release. */
export type GuardCaptureReading = {
  case: GuardCaptureCase;
  error: string;
  before: GuardCaptureStates;
  after: GuardCaptureStates;
};

/**
 * One passkey call in `pageGuardPasskeys`: whether the host answers its ask
 * no (the crewmate drives) or yes (the captain allowed it), which call the
 * page makes - a sign-in with a passkey (`get`), a new passkey (`create`),
 * the device check (`platform`, `isUserVerifyingPlatformAuthenticatorAvailable`)
 * or whether the quiet sign-in-field request is offered (`offer`,
 * `isConditionalMediationAvailable`) - how a `get` or `create` writes its
 * options, and whose function it calls. A `publicKey getter` or `publicKey
 * proxy` reads its publicKey as absent the first time and as the request
 * after, and a `mediation getter` or `mediation toString` reads its
 * mediation as "conditional" the first time and "required" after, as a page
 * that answers the guard and the browser differently would.
 */
export type GuardPasskeyCase = {
  who: "crewmate" | "captain";
  call: "get" | "create" | "platform" | "offer";
  form:
    | "plain"
    | "inherited"
    | "document.all"
    | "publicKey getter"
    | "publicKey proxy"
    | "mediation getter"
    | "mediation toString";
  path: "own" | "frame" | "opened" | "nested" | "document.open";
};

/**
 * What one call answered - `credential`, true or false, or the name of the
 * error it met - whether the site's passkey authenticator was used, and the
 * kind of each ask the host heard, in order.
 */
export type GuardPasskeyReading = {
  case: GuardPasskeyCase;
  answered: string;
  used: boolean;
  asked: string[];
};

/** A gesture of the mouse on words in a frame: clicks on their first letter, or a drag across them. */
export type WordGesture =
  | { selector: string; words: string; clicks: number }
  | { selector: string; words: string; drag: true };

declare module "vitest" {
  interface ProvidedContext {
    freshHome: FreshHomeAnswers;
    crewStory: CrewStory;
  }
}

declare module "vitest/browser" {
  interface BrowserCommands {
    emulateReducedMotion(reducedMotion: ReducedMotion): Promise<void>;
    emulateReducedTransparency(value: ReducedTransparency | null): Promise<void>;
    evaluateInFrame(
      frame: string | { title: string },
      source: string,
      argument?: unknown,
    ): Promise<unknown>;
    holdTouchInFrame(frame: string, selector: string, holdMs: number): Promise<void>;
    pressTouchInFrame(frame: string, selector: string): Promise<void>;
    releaseTouch(): Promise<void>;
    dragAcrossWordsInFrame(
      title: string,
      selector: string,
      words: string,
      overshootPx?: number,
    ): Promise<void>;
    clickWordsInFrame(title: string, selector: string, words: string): Promise<void>;
    wordGesturesInFrame(title: string, gestures: WordGesture[]): Promise<void>;
    clickInFrame(title: string, selector: string, at: { x: number; y: number }): Promise<void>;
    mousePathInFrame(
      frame: string,
      selector: string,
      points: { x: number; y: number }[],
      pressed?: boolean,
    ): Promise<void>;
    touchPathInFrame(
      frame: string,
      selector: string,
      points: { x: number; y: number }[],
    ): Promise<void>;
    pressMouseOn(selector: string): Promise<void>;
    releaseMouse(): Promise<void>;
    parkMouse(): Promise<void>;
    clearCookies(): Promise<void>;
    collectGarbage(): Promise<void>;
    seededHome(input?: unknown): Promise<FreshHomeAnswers>;
    layoutReadings(probes: LayoutProbe[]): Promise<LayoutReading[]>;
    firstmateIdleReadings(released?: boolean): Promise<IdleReading[]>;
    pageGuardCopies(held: string, cases: GuardCopyCase[]): Promise<GuardCopyReading[]>;
    pageGuardHolds(held: string, cases: GuardHoldCase[]): Promise<GuardHoldReading[]>;
    pageGuardReads(words: string, cases: GuardReadCase[]): Promise<GuardReadReading[]>;
    pageGuardMedia(cases: GuardMediaCase[]): Promise<GuardMediaReading[]>;
    pageGuardCaptures(cases: GuardCaptureCase[]): Promise<GuardCaptureReading[]>;
    pageGuardPasskeys(cases: GuardPasskeyCase[]): Promise<GuardPasskeyReading[]>;
    loadReading(): Promise<LoadReading>;
    holdCommandProcess(milliseconds: number): Promise<void>;
    holdBootLine(milliseconds: number): Promise<void>;
    readerApprovalCardBody(asks: WriteAsk[], joined: string[]): Promise<string>;
    secretUseCardBody(card: SecretUseCard, offers?: "once" | "none"): Promise<string>;
  }
}
