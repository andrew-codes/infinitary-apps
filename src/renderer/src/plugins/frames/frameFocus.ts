import type { MoveKey } from "@shared/keyboard";
import { available } from "../../app/focusRecovery";
import { hearOut } from "../../app/presses";
import type { FrameController } from "./frameController";
import {
  ANSWER_LIMIT_MS,
  admitFrame,
  admittedFrame,
  askPresses,
  frameAdmitted,
  holdsAdmittedFocus,
  keepTabMove,
  provesFocus,
} from "./framePress";
import { GESTURE_FOCUS_FRAMES } from "./gestureFocusFrames";

export { GESTURE_FOCUS_FRAMES } from "./gestureFocusFrames";

/**
 * Focus and the frames (docs/keyboard.md, "Cards and frames"). A card's or
 * a panel's frame is a document of its own: the shell can give the frame
 * focus, but not the field inside it, and the frame's own scripts can say
 * anything. Two rules follow.
 *
 * - Giving focus back: when an overlay over the window closes (command
 *   search, the picture viewer), focus goes back to what had it. When that
 *   was a frame, the shell focuses the frame and tells its bridge, which
 *   puts focus back on the field, link or picture it last held, with the
 *   caret where it was.
 * - Counting a gesture: a frame's message that would open something over
 *   the window or in the browser, or move the captain's focus (a picture, a
 *   task, a link, leaving the body), counts only while that frame holds the
 *   window's focus, which the captain's own click or key gives it. In the
 *   app its own script cannot take it (FRAME_ALLOW, ./frameActivation.ts);
 *   in a paired browser the window counts it only with proof
 *   (./framePress.ts). A message a script sends while focus is elsewhere
 *   opens nothing.
 */

type Tracked = { frame: React.RefObject<HTMLIFrameElement | null>; controller: FrameController };

const tracked = new Set<Tracked>();

/** Keeps a frame's controller findable by its iframe while it is attached; the result lets go. */
export function trackFrame(
  frame: React.RefObject<HTMLIFrameElement | null>,
  controller: FrameController,
): () => void {
  const entry = { frame, controller };
  tracked.add(entry);
  return () => {
    tracked.delete(entry);
  };
}

export function controllerOf(frame: HTMLIFrameElement): FrameController | null {
  for (const entry of tracked) if (entry.frame.current === frame) return entry.controller;
  return null;
}

/**
 * A movement command's key (docs/keyboard.md, "Moving by a key of your
 * own") for the frame the main process saw holding focus, named by its
 * mount's own name: handed to that frame's bridge only while it still holds
 * the window's focus here, which presses it on the element focused inside.
 */
export function moveInFrame(key: MoveKey, name: string): void {
  const active = document.activeElement;
  if (!(active instanceof HTMLIFrameElement) || active.name !== name) return;
  controllerOf(active)?.move(key);
}

/**
 * The captain pointed from `frame`: a press begun there since may still
 * be on its way to the window until the frame answers (app/presses.ts).
 */
export function hearFrameOut(frame: HTMLIFrameElement | null): void {
  const controller = frame ? controllerOf(frame) : null;
  if (controller) hearOut(controller.heard());
}

/**
 * Moves the window's focus to `target` for the captain's pointing, which a
 * press he begins since decides instead (app/presses.ts). A press begun in
 * the frame that holds focus reaches the window a moment after it began, so
 * the move can take focus from under a press already under way in that
 * frame, and the frame then turns away the click it ends in (INF-8505). So
 * the frame is asked to answer as focus leaves it: if it says a press began
 * by then, focus goes back to it the way the captain's click put it there,
 * while focus still rests on `target`. A press that began after the move
 * focused the frame itself, so giving focus back to it changes nothing.
 */
export function takeFocusFromFrame(target: HTMLElement, take: (target: HTMLElement) => void): void {
  const from = document.activeElement;
  const controller = from instanceof HTMLIFrameElement ? controllerOf(from) : null;
  const begun = controller?.pressesBegun() ?? 0;
  take(target);
  if (!controller || !(from instanceof HTMLIFrameElement) || document.activeElement !== target)
    return;
  void controller.heard().then(() => {
    if (controller.pressesBegun() === begun || document.activeElement !== target) return;
    giveClickedFocusBack(from);
  });
}

/**
 * Gives focus back to `target`, which had it before an overlay took it: an
 * element of the shell, or a frame, whose bridge then puts focus back on
 * the element inside it that had it. Returns whether focus landed there.
 */
export function giveFocusBack(target: Element | null): boolean {
  if (!(target instanceof HTMLElement) || target === document.body || !available(target))
    return false;
  target.focus({ preventScroll: true });
  if (document.activeElement !== target) return false;
  if (target instanceof HTMLIFrameElement) controllerOf(target)?.returnFocus();
  return true;
}

/**
 * Gives `frame` back the focus the captain's own click or key had put in
 * it, the way his click had: through the frame's own window. Focus the
 * page puts on the frame element stays the page's active element when he
 * next clicks into another frame, so the page would go on naming this
 * frame while the other holds focus, and the window's guards and keys
 * would read focus where it is not. Returns whether focus landed there.
 */
function giveClickedFocusBack(frame: HTMLIFrameElement): boolean {
  if (!available(frame)) return false;
  // A page that names another frame would go on naming it, so it lets go of that one first.
  const named = document.activeElement;
  if (named instanceof HTMLIFrameElement && named !== frame) named.blur();
  admitFrame(frame);
  frame.contentWindow?.focus();
  if (document.activeElement !== frame) return false;
  controllerOf(frame)?.returnFocus();
  return true;
}

/**
 * Gives `frame` the window's focus, as a click on it would, before the shell
 * asks its document to put focus somewhere inside, which the frame's own
 * script may do only while its frame holds focus (FRAME_ALLOW). Focus that
 * moved from this frame straight to another passes the page by, so the
 * page may still name this frame as its active element, and focusing it
 * again then moves nothing: the page lets go of it first.
 */
export function focusFrame(frame: HTMLIFrameElement | null): void {
  if (!frame) return;
  if (document.activeElement === frame) frame.blur();
  frame.focus({ preventScroll: true });
}

/**
 * Takes focus off `frame`, whose own script took it, back to what had it:
 * a frame the captain's press had put it in, an element of the shell, or
 * nothing.
 */
export function giveBackFrom(frame: HTMLIFrameElement, holder: HTMLElement | null): void {
  if (
    holder instanceof HTMLIFrameElement
      ? keepTabMove(() => giveClickedFocusBack(holder))
      : giveFocusBack(holder)
  )
    return;
  // The page may still name the frame it last put focus on itself, and only that one lets go.
  const named = document.activeElement;
  (named instanceof HTMLIFrameElement ? named : frame).blur();
}

function restsOnNothing(): boolean {
  const active = document.activeElement;
  return active === null || active === document.body || active === document.documentElement;
}

/**
 * The frame the window's own page took focus from by itself, onto nothing,
 * until the page gives it back: for one animation frame at most.
 */
let handedFrom: HTMLIFrameElement | null = null;

/**
 * Gives focus back to the frame the window's own page just took it from by
 * itself, while the page's focus still rests on nothing (guardFrameFocus):
 * the captain's own click or key had put it there, so it goes back the way
 * his click had (`giveClickedFocusBack`). Returns whether focus landed
 * there. The shell's way back to the main message asks this first
 * (`guardLostFocus`), so whichever runs first in that animation frame gives
 * focus back to the frame.
 */
export function giveHandedFocusBack(): boolean {
  const frame = handedFrom;
  handedFrom = null;
  return frame !== null && restsOnNothing() && giveClickedFocusBack(frame);
}

/**
 * Keeps the window's focus in the frame that holds it. Chromium keeps its
 * focus bookkeeping per renderer process, and every card's and panel's
 * frame has a process of its own. A frame born while focus is inside
 * another frame - the card the stage prepares behind the task board - has
 * not been told where focus is, so the next time the window takes focus
 * (it comes forward) that process gives the focus to the window's own
 * page, and the frame has lost the control it held, so keys reach nothing.
 *
 * Where the page's focus then rests depends on how focus went into the
 * frame. After the shell's own move it rests on the frame element: when
 * the page takes focus onto a frame and still holds it there a frame
 * later, the shell gives it back to the frame, whose bridge puts it on the
 * element it last held. After the captain's click or key inside the frame
 * it rests on nothing: the page remembers the frame focus was in when it
 * let focus go, or when that frame last spoke, and gives focus back to it
 * the same way, unless something else has taken focus by then.
 *
 * A click in the page itself is the captain's: it clears the focus off the
 * frame first, or it is a press in the page, so focus stays where the
 * click put it.
 *
 * A frame whose own script took focus is not given it back: in a paired
 * browser only the frame the captain's or the window's act put focus in is.
 * `guardFrameEntry` lets go of that frame as the page takes focus, so this
 * guard starts before it and hears that first.
 */
export function guardFrameFocus(): () => void {
  let pageHolds = false;
  let pending: number | null = null;
  // The frame the window's focus was last seen in while the page did not hold it.
  let heldBy: HTMLIFrameElement | null = null;
  // A press in the page itself, until the next animation frame: the focus
  // it moves is the captain's, and it calls off giving focus back.
  let pressing = false;
  let released: number | null = null;
  const press = () => {
    handedFrom = null;
    pressing = true;
    released ??= requestAnimationFrame(() => {
      released = null;
      pressing = false;
    });
  };
  // Focus moves from one frame to another without the page hearing it,
  // so the page looks again whenever a frame speaks.
  const look = (event: MessageEvent) => {
    if (event.data?.type === "typing") return;
    const active = document.activeElement;
    if (!pageHolds && active instanceof HTMLIFrameElement) heldBy = active;
  };
  const blur = () => {
    pageHolds = false;
    handedFrom = null;
    const active = document.activeElement;
    heldBy = active instanceof HTMLIFrameElement ? active : null;
  };
  const focus = () => {
    pageHolds = true;
    const frame = document.activeElement;
    const from = provesFocus() ? admittedFrame() : heldBy;
    heldBy = null;
    // A frame the page names though no act of the captain's or the window's holds focus in it.
    const misnamed = frame instanceof HTMLIFrameElement && !frameAdmitted(frame) ? frame : null;
    if (misnamed || !(frame instanceof HTMLIFrameElement)) {
      const owed = from !== null && frameAdmitted(from);
      if (pressing || (!misnamed && !(owed && restsOnNothing()))) return;
      handedFrom = owed ? from : null;
    }
    if (pending !== null) return;
    // A shell's move, or the next control Tab reaches, takes focus a moment
    // after the page does: the frame gets it back only if nothing has by
    // the next animation frame.
    pending = requestAnimationFrame(() => {
      pending = null;
      if (!pageHolds) return;
      if (document.activeElement === misnamed) misnamed?.blur();
      if (giveHandedFocusBack() || misnamed || !(frame instanceof HTMLIFrameElement)) return;
      if (document.activeElement !== frame || !available(frame)) return;
      // The frame element already holds the page's focus, so focusing it
      // again moves nothing: it lets go first.
      frame.blur();
      giveFocusBack(frame);
    });
  };
  window.addEventListener("focus", focus);
  window.addEventListener("blur", blur);
  window.addEventListener("pointerdown", press, true);
  window.addEventListener("mousedown", press, true);
  window.addEventListener("message", look);
  return () => {
    if (pending !== null) cancelAnimationFrame(pending);
    if (released !== null) cancelAnimationFrame(released);
    handedFrom = null;
    window.removeEventListener("focus", focus);
    window.removeEventListener("blur", blur);
    window.removeEventListener("pointerdown", press, true);
    window.removeEventListener("mousedown", press, true);
    window.removeEventListener("message", look);
  };
}

/**
 * Runs `then` if the frame holds the window's focus now or within
 * GESTURE_FOCUS_FRAMES animation frames; otherwise the gesture is not the
 * captain's and runs nothing, or `otherwise` when the caller does something
 * else with a gesture that is not his (a panel's card put up behind).
 */
function whenFrameHoldsFocus(
  frame: () => HTMLIFrameElement | null,
  then: () => void,
  frames = GESTURE_FOCUS_FRAMES,
  otherwise?: () => void,
): void {
  const element = frame();
  if (holdsAdmittedFocus(element)) {
    then();
    return;
  }
  if (frames > 0)
    requestAnimationFrame(() => whenFrameHoldsFocus(frame, then, frames - 1, otherwise));
  else otherwise?.();
}

/**
 * Whether the frame holds the window's focus now or within
 * GESTURE_FOCUS_FRAMES animation frames, for a gate that may wait on the
 * main process. After the shell put focus on a frame element itself, the
 * page goes on naming that frame when the captain's click moves focus
 * straight into another one (`focusFrame`, `giveFocusBack`), so a page that never names
 * this frame asks where Chromium itself has focus (`inf:frames:focused`),
 * which only his click or key moves into a frame in the app.
 */
export function frameHoldsFocus(frame: () => HTMLIFrameElement | null): Promise<boolean> {
  return new Promise((resolve) =>
    whenFrameHoldsFocus(
      frame,
      () => resolve(true),
      GESTURE_FOCUS_FRAMES,
      () => resolve(provesFocus() ? provedFocusIn(frame()) : chromiumFocusIn(frame())),
    ),
  );
}

/**
 * Runs `then` once `frameHoldsFocus` says the frame holds the window's
 * focus, else `otherwise`: the gate every frame's gesture passes, a card's
 * as a panel's.
 */
export function whenFrameHeld(
  frame: () => HTMLIFrameElement | null,
  then: () => void,
  otherwise?: () => void,
): void {
  void frameHoldsFocus(frame).then((held) => (held ? then() : otherwise?.()));
}

/** A frame's word of a press comes by another way than its messages: a gesture can overtake its own proof. */
async function provedFocusIn(frame: HTMLIFrameElement | null): Promise<boolean> {
  if (frame) await askPresses(frame, ANSWER_LIMIT_MS).soon;
  return holdsAdmittedFocus(frame);
}

async function chromiumFocusIn(frame: HTMLIFrameElement | null): Promise<boolean> {
  if (!frame?.name) return false;
  return (await window.infinitary.plugins.focusedFrame()) === frame.name;
}
