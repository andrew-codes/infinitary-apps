/**
 * Which frame may hold the window's focus in a paired browser
 * (docs/browser-door.md, "Focus in a browser"). The app has Chromium refuse
 * a frame's script the focus (FRAME_ALLOW), so there a frame that holds
 * focus got it from the captain. Not every browser refuses it, and Chrome
 * and Edge allow it for about five seconds after a press in the frame, so
 * in every paired browser the window needs the captain's own press as proof.
 *
 * A press in a frame passes the page by, and a body's script can post any
 * message the bridge can. So the bridge hands the page one end of a channel
 * with its `ready`, before any other script of the document runs, and says
 * trusted presses there: the script never sees the other end. The bridge
 * says there too when its window gains and loses focus, since the page can
 * go on naming one frame while another holds it (docs/keyboard.md, "Cards
 * and frames"). And it says there each key it heard, though never which.
 *
 * Each word carries the time of the event it tells of, which reaches the
 * page late and in no order with another frame's, so moves are judged by
 * those times. They are wall-clock times: each page's `performance` clock
 * starts anew, and stops while the computer sleeps.
 */

/** How long a press in a frame explains its focus: Chromium's own activation lifespan. */
const PRESS_LIFESPAN_MS = 5_000;
/** How long after a Tab key its move into a frame may land. */
const TAB_MS = 500;
/** A frame that lost focus by a Tab and has it again this soon took it back: nobody tabs out and in so fast. */
const TAKEN_BACK_MS = 100;
/** WebKit stamps input that waited for a stalled page when it hands it out, all in one millisecond or the next. */
const SAME_MOMENT_MS = 2;
/** How long a frame may take to say the presses it already began. */
export const ANSWER_LIMIT_MS = 1_000;
/** The same for a frame that already took focus, or still owes an answer: a press already on its way. */
export const DOUBTED_LIMIT_MS = 100;

/** A frame that got focus with no act of the captain's to explain it, from their last act before. */
type Doubt = {
  since: number;
  leftBy: LeftBy | null;
  /** When an act of theirs did put focus there. */
  until: number;
  /** The first key the frame heard between the two: one meant for what had focus before. */
  keyAt: number;
};

/** The frame that held focus before the page did, and the act that put it there: a Tab in it since moved focus out. */
type LeftBy = { frame: HTMLIFrameElement; after: number };

/** One stay of focus in a frame. */
type Stay = { frame: HTMLIFrameElement; gainedAt: number; lostAt: number };

type Channel = {
  port: MessagePort;
  pressedAt: number;
  tabbedAt: number;
  /** The Tab that moved focus out of the frame, kept when focus then lands in it again. */
  tabbedOutAt: number;
  stay: Stay;
  keyAt: number;
  doubt: Doubt | null;
  /** What waits for each question the frame has yet to answer, oldest first. */
  asked: (() => void)[];
};

const channels = new WeakMap<HTMLIFrameElement, Channel>();
/** Documents whose script took focus from the captain's typing. */
const takers = new WeakSet<HTMLIFrameElement>();

let guarding = false;
let admitted: HTMLIFrameElement | null = null;
let heardFrame = () => {};
/** The page's own window holds focus: no frame does, whatever the page or a late word names. */
let pageHolds = false;
/** When focus last left the page or a frame, as far as either has said. */
let leftAt = Number.NEGATIVE_INFINITY;
/** Frames that said they gained focus and not yet that they lost it, the latest last. */
const holding = new Set<HTMLIFrameElement>();
let lastHeld: HTMLIFrameElement | null = null;
/** The frame the window itself last put focus on, which Chromium goes on naming when focus moves into another. */
let movedInto: HTMLIFrameElement | null = null;
/**
 * The captain's last act in the page, or the last move of focus that stood. A press or a Tab
 * explains the one move after it: a script that takes focus later cannot lean on it.
 */
let actedAt = Number.NEGATIVE_INFINITY;
let tabbedAt = Number.NEGATIVE_INFINITY;
/**
 * From when a key a frame hears was not meant for it. It is `actedAt`, but for a press or a Tab that brought
 * focus to a page a frame had stalled: the captain may have typed between that act and the page hearing of it.
 */
let keysFrom = Number.NEGATIVE_INFINITY;
let leftBy: LeftBy | null = null;
/** A Tab pressed in `from`, or in the page: it never says where it went. */
type Tab = { at: number; from: HTMLIFrameElement | null };
/** The Tab that explains the admitted frame, and the stay it began there once that frame has said it. */
let tabMove: (Tab & { began?: Stay }) | null = null;
/** Stays that ended, in the order heard, which is not the order they began in. */
let passed: Stay[] = [];

/**
 * Starts asking for proof; `heard` runs each time a frame says a press, a Tab or where focus is.
 *
 * Every move of the window's own into a frame is a `focus()` on the frame element, from many
 * places, and Firefox tells the page nothing of it: so each says itself here that it was one.
 */
export function startAdmitting(heard: () => void): () => void {
  guarding = true;
  heardFrame = heard;
  const { focus } = HTMLIFrameElement.prototype;
  HTMLIFrameElement.prototype.focus = function (options) {
    // Focusing the frame the page still names moves nothing: the page lets go of it first.
    if (document.activeElement === this && frameInFocus() !== this) this.blur();
    const named = document.activeElement === this;
    focus.call(this, options);
    // Focusing it again moves nothing, so a press in another frame since still counts.
    if (named || document.activeElement !== this) return;
    movedInto = this;
    admitFrame(this);
  };
  return () => {
    Reflect.deleteProperty(HTMLIFrameElement.prototype, "focus");
    guarding = false;
    heardFrame = () => {};
    pageTookFocus(Date.now());
    pageHolds = false;
    passed = [];
  };
}

/** Whether frames must prove their focus here: a paired browser, never the app. */
export function provesFocus(): boolean {
  return guarding;
}

/** The page's own window took focus, by the captain's act (a press in the page at `pressedAt`), the window's or by itself. */
export function pageTookFocus(at: number, pressedAt?: number): void {
  const left = admitted && { frame: admitted, after: actedAt };
  // Presses from before focus left are old. A click in a frame can bring the browser's window
  // forward, and the page may take focus just after it: that press came after focus had left.
  notePageAct(holding.size > 0 ? at : Math.max(actedAt, leftAt));
  keysFrom = pressedAt === undefined ? actedAt : pressedAt - SAME_MOMENT_MS;
  leftBy = left;
  pageHolds = true;
  admitted = null;
  lastHeld = null;
  holding.clear();
}

/** The page's own window lost focus, to a frame or to another window. */
export function pageLostFocus(at: number): void {
  pageHolds = false;
  leftAt = at;
}

/** The frame that holds the window's focus, by the frames' own word first and then by the page's. */
export function frameInFocus(): HTMLIFrameElement | null {
  const active = document.activeElement;
  const named = active instanceof HTMLIFrameElement ? active : null;
  if (pageHolds) return null;
  for (const frame of holding) if (!frame.isConnected) holding.delete(frame);
  const latest = [...holding].at(-1);
  if (latest) return latest;
  // No frame says so: the window is behind another, or a frame has yet to say it took focus.
  return named !== null && named === movedInto && lastHeld?.isConnected ? lastHeld : named;
}

/** The mount was pointed at a new document, whose bridge brings a channel of its own. */
export function expectPresses(at: { readonly current: HTMLIFrameElement | null }): void {
  const frame = at.current;
  if (!frame) return;
  channels.get(frame)?.port.close();
  channels.delete(frame);
  takers.delete(frame);
  holding.delete(frame);
  if (lastHeld === frame) lastHeld = null;
  if (admitted === frame) admitted = null;
}

/** Takes the channel a document's bridge sent. Only the first counts: a script can send another. */
export function hearPresses(frame: HTMLIFrameElement, port: MessagePort): void {
  if (channels.has(frame)) return;
  const channel: Channel = {
    port,
    pressedAt: Number.NEGATIVE_INFINITY,
    tabbedAt: Number.NEGATIVE_INFINITY,
    tabbedOutAt: Number.NEGATIVE_INFINITY,
    stay: { frame, gainedAt: Number.NEGATIVE_INFINITY, lostAt: Number.NEGATIVE_INFINITY },
    keyAt: Number.NEGATIVE_INFINITY,
    doubt: null,
    asked: [],
  };
  channels.set(frame, channel);
  port.onmessage = ({ data }) => {
    const [word, at] = data as [string, number];
    if (word === "said") {
      channel.asked.shift()?.();
      return;
    }
    if (word === "key") {
      const { doubt } = channel;
      channel.keyAt = at;
      if (doubt && at > doubtedSince(doubt)) doubt.keyAt = Math.min(doubt.keyAt, at);
      settleDoubt(frame);
      return;
    }
    if (word === "press") channel.pressedAt = at;
    else if (word === "tab") channel.tabbedAt = at;
    else if (word === "kept") channel.tabbedAt = Number.NEGATIVE_INFINITY;
    else if (word === "blur") {
      channel.stay.lostAt = at;
      if (channel.tabbedAt > Number.NEGATIVE_INFINITY) channel.tabbedOutAt = channel.tabbedAt;
      holding.delete(frame);
      // A frame can say both that it gained and lost focus after the one that holds it now spoke.
      lastHeld = [...holding].at(-1) ?? lastHeld;
      leftAt = Math.max(leftAt, at);
      // No Tab still to come can have begun an older one. A count would let a script push out the one that matters.
      const oldest = Date.now() - TAB_MS - SAME_MOMENT_MS;
      passed = [...passed.filter(({ gainedAt }) => gainedAt >= oldest), channel.stay];
    } else {
      // Where the Tab moved focus may not have spoken yet, or be stalled.
      const tookBack = channel.tabbedOutAt > actedAt && at - channel.stay.lostAt < TAKEN_BACK_MS;
      channel.stay = { frame, gainedAt: at, lostAt: Number.POSITIVE_INFINITY };
      if (frame === admitted && tookBack) {
        admitted = null;
        keysFrom = channel.tabbedOutAt - SAME_MOMENT_MS;
      }
      holding.delete(frame);
      holding.add(frame);
      lastHeld = frame;
    }
    if (tabMove && admitted) admitByTab(admitted, tabMove);
    heardFrame();
  };
  heardFrame();
}

/** The window itself, or the captain by an act at `at`, put focus in `frame`. */
export function admitFrame(frame: HTMLIFrameElement, at = Date.now()): void {
  if (!guarding) return;
  admit(frame, at);
  // Focus moved on from the frame that last said it held it, though its word of that is still to come.
  if (lastHeld !== frame) {
    holding.clear();
    lastHeld = null;
  }
}

function admit(frame: HTMLIFrameElement, at: number): void {
  admitted = frame;
  const doubt = channels.get(frame)?.doubt;
  if (doubt) doubt.until = Math.min(doubt.until, at);
  settleDoubt(frame);
  notePageAct(at);
}

export function admittedFrame(): HTMLIFrameElement | null {
  return admitted;
}

/** Whether focus in `frame` is the captain's: always in the app, where no script can take it. */
export function frameAdmitted(frame: HTMLIFrameElement): boolean {
  return !guarding || (admitted === frame && !takers.has(frame));
}

/** Whether `frame` holds the window's focus and the captain put it there. */
export function holdsAdmittedFocus(frame: HTMLIFrameElement | null): boolean {
  if (!guarding) return frame !== null && document.activeElement === frame;
  return frame !== null && frameInFocus() === frame && frameAdmitted(frame);
}

/** Whether the bridge of `frame` has given the page its channel. */
export function saysPresses(frame: HTMLIFrameElement): boolean {
  return channels.has(frame);
}

/** Admits `frame` if an act of the captain's since their last one explains its focus: a press there, or a Tab. */
export function explainFocus(frame: HTMLIFrameElement): boolean {
  const now = Date.now();
  const pressedAt = channels.get(frame)?.pressedAt ?? Number.NEGATIVE_INFINITY;
  if (pressedAt > actedAt && now - pressedAt < PRESS_LIFESPAN_MS) admitFrame(frame, pressedAt);
  else if (now - tabbedAt < TAB_MS) admitByTab(frame, { at: tabbedAt, from: null });
  else if (admitted) {
    const at = channels.get(admitted)?.tabbedAt ?? Number.NEGATIVE_INFINITY;
    if (at > actedAt && now - at < TAB_MS) admitByTab(frame, { at, from: admitted });
  }
  return admitted === frame;
}

/**
 * Admits the frame a Tab moved into: the first that gained focus since. `frame` is the one it seems to be, which has
 * focus or was admitted for this Tab already; until it says when it gained focus, no other can be earlier. The frame
 * the Tab was pressed in does not count.
 */
function admitByTab(frame: HTMLIFrameElement, tab: NonNullable<typeof tabMove>): void {
  const since = tab.at - SAME_MOMENT_MS;
  const stay = channels.get(frame)?.stay;
  let began = tab.began ?? (stay && stay.gainedAt >= since ? stay : undefined);
  for (const each of passed)
    if (
      began &&
      each.gainedAt >= since &&
      each.frame !== tab.from &&
      each.frame.isConnected &&
      (each.gainedAt - began.gainedAt || each.lostAt - began.lostAt) < 0
    )
      began = each;
  const first = began?.frame ?? frame;
  if (first !== admitted) {
    if (first === frame) admitFrame(frame, tab.at);
    else {
      admit(first, tab.at);
      keysFrom = since;
    }
  }
  // A later word can still name an earlier frame.
  tabMove = { ...tab, ...(began ? { began } : {}) };
}

/** Runs the window's own give-back to the admitted frame, which says no more than the Tab that explains it did. */
export function keepTabMove<T>(giveBack: () => T): T {
  const kept = tabMove;
  const frame = admitted;
  const given = giveBack();
  if (admitted === frame) tabMove = kept;
  return given;
}

/**
 * A control of the page took focus, so the page names no frame, and a Tab has made its one move.
 * Until then it can go on naming a frame the window moved into, also after the page itself had focus.
 */
export function controlTookFocus(): void {
  movedInto = null;
  tabStayed();
}

/** A Tab in the page moved focus within the page, or a control used it: its one move is made. */
export function tabStayed(): void {
  tabbedAt = Number.NEGATIVE_INFINITY;
}

/** The captain pressed or typed in the page itself, or focus moved, at `at`. */
export function notePageAct(at: number, tab = false): void {
  actedAt = at;
  keysFrom = at;
  leftBy = null;
  tabMove = null;
  tabbedAt = tab ? actedAt : Number.NEGATIVE_INFINITY;
}

function askLimit(frame: HTMLIFrameElement): number {
  const owes = (channels.get(frame)?.asked.length ?? 0) > 0;
  return takers.has(frame) || owes ? DOUBTED_LIMIT_MS : ANSWER_LIMIT_MS;
}

/**
 * Asks `frame` which presses it began before now. `soon` resolves once it has said them or has had
 * long enough, `limit`; `said` once it has, however late: whether it began one since the captain's
 * last act.
 */
export function askPresses(
  frame: HTMLIFrameElement,
  limit = askLimit(frame),
): {
  soon: Promise<void>;
  said: Promise<boolean>;
} {
  const channel = channels.get(frame);
  if (!channel) return { soon: Promise.resolve(), said: Promise.resolve(false) };
  const since = actedAt;
  const said = new Promise<boolean>((resolve) => {
    channel.asked.push(() => resolve(channel.pressedAt > since));
  });
  channel.port.postMessage("ask");
  const soon = new Promise<void>((resolve) => {
    const timer = window.setTimeout(resolve, limit);
    void said.then(() => {
      window.clearTimeout(timer);
      resolve();
    });
  });
  return { soon, said };
}

/** `frame` got focus and no act explains it yet. A doubt no act has ended since goes on. */
export function doubtFrame(frame: HTMLIFrameElement): void {
  const channel = channels.get(frame);
  if (!channel || channel.doubt?.until === Number.POSITIVE_INFINITY) return;
  const doubt = {
    since: keysFrom,
    leftBy,
    until: Number.POSITIVE_INFINITY,
    keyAt: Number.POSITIVE_INFINITY,
  };
  // Its word can come before the page hears that it lost focus.
  if (channel.keyAt > doubtedSince(doubt)) doubt.keyAt = channel.keyAt;
  channel.doubt = doubt;
}

/** The frame says its Tab later than the page hears that focus moved, so this looks each time. */
function doubtedSince({ since, leftBy }: Doubt): number {
  const tabbed = leftBy && channels.get(leftBy.frame)?.tabbedOutAt;
  return leftBy && tabbed && tabbed > leftBy.after
    ? Math.min(since, tabbed - SAME_MOMENT_MS)
    : since;
}

/**
 * The word of a key can come long after focus went back, so each word and each move settles it anew.
 * Until an act puts focus in the frame nothing it asks for counts, so nothing is settled before.
 */
function settleDoubt(frame: HTMLIFrameElement): void {
  const doubt = channels.get(frame)?.doubt;
  if (doubt && doubt.until < Number.POSITIVE_INFINITY && doubt.keyAt < doubt.until)
    noteTaker(frame);
}

/** From here until its next document, nothing `frame` asks for counts as the captain's own press. */
export function noteTaker(frame: HTMLIFrameElement): void {
  takers.add(frame);
}
