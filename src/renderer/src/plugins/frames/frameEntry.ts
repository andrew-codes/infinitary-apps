import { TYPING_CONTROL_SELECTOR } from "@shared/keyboardOffer";
import { IN_BROWSER_ATTRIBUTE } from "@shared/platform";
import { giveBackFrom } from "./frameFocus";
import {
  admittedFrame,
  askPresses,
  controlTookFocus,
  DOUBTED_LIMIT_MS,
  doubtFrame,
  explainFocus,
  frameInFocus,
  notePageAct,
  noteTaker,
  pageLostFocus,
  pageTookFocus,
  saysPresses,
  startAdmitting,
  tabStayed,
} from "./framePress";

/** A key this lately means the captain is typing: a script that takes focus now may have taken a word. */
const TYPING_MS = 2_000;
/** Far longer than any browser takes to name the frame focus moved to: by then, naming none means another program has it. */
const AWAY_MS = 100;
/** A timer this late means a frame's script stalled the page, and keys may be waiting. */
const STALLED_MS = 100;

/** The wall-clock time an event happened, which a busy page hears of later. */
function timeOf(event: Event): number {
  return Date.now() - (performance.now() - event.timeStamp);
}

/**
 * Gives focus back when a frame's script takes it in a paired browser
 * (docs/browser-door.md, "Focus in a browser"). Focus in a frame stands when
 * the window moved it there, when a Tab moved it, or when the captain
 * pressed in that frame (./framePress.ts). A click and a script's `focus()`
 * look the same to the page, so it asks the frame which presses it began
 * before it decides.
 *
 * A frame that took focus from the captain's typing may have read a key, so
 * nothing that frame asks for counts as his press until its next document.
 */
export function guardFrameEntry(): () => void {
  if (!document.documentElement.hasAttribute(IN_BROWSER_ATTRIBUTE)) return () => {};
  // What in the page holds focus, and what focus left in this same task: the page hears the
  // element lose focus just before it hears that the window did.
  let holder: HTMLElement | null = null;
  let left: HTMLElement | null = null;
  let takenFrom: HTMLElement | null = null;
  // Typing ends once the page was free to hear a key for TYPING_MS and heard none: while a frame's
  // script stalls the page, the captain's keys wait for whatever it then gives focus to.
  let typing = false;
  let typingEnds: number | undefined;
  const countTyping = () => {
    typing = true;
    window.clearTimeout(typingEnds);
    const since = performance.now();
    typingEnds = window.setTimeout(() => {
      if (performance.now() - since > TYPING_MS + STALLED_MS) countTyping();
      else typing = false;
    }, TYPING_MS);
  };
  /** The captain was typing when focus left the page for a frame. */
  let leftTyping = false;
  let awaySettles: number | undefined;
  let asked: HTMLIFrameElement | null = null;

  const focused = () => {
    const frame = frameInFocus();
    return frame && saysPresses(frame) ? frame : null;
  };
  const decide = () => {
    const frame = focused();
    if (!frame || frame === admittedFrame()) return;
    if (explainFocus(frame)) return;
    if (asked === frame) return;
    asked = frame;
    const from = admittedFrame() ?? takenFrom;
    // Beside the frame's own word of a key, which a script can silence with document.open().
    const mayHaveReadKeys =
      from instanceof HTMLIFrameElement ||
      (from?.matches(TYPING_CONTROL_SELECTOR) === true && leftTyping);
    doubtFrame(frame);
    const { soon, said } = askPresses(frame);
    // A Tab pressed in the frame focus came from may still be on its way too.
    const tabSaid =
      from instanceof HTMLIFrameElement ? askPresses(from, DOUBTED_LIMIT_MS).soon : undefined;
    void Promise.all([soon, tabSaid]).then(() => {
      if (asked === frame) asked = null;
      if (focused() !== frame) {
        decide();
        return;
      }
      if (frame === admittedFrame()) return;
      if (explainFocus(frame)) return;
      giveBackFrom(frame, admittedFrame() ?? takenFrom);
      // A slow frame may still have a press of the captain's to say: only its answer tells that from a take.
      void said.then((pressed) => {
        if (!pressed && mayHaveReadKeys) noteTaker(frame);
      });
    });
  };

  const focusin = ({ target }: FocusEvent) => {
    if (target instanceof HTMLIFrameElement) return;
    controlTookFocus();
    if (target instanceof HTMLElement) holder = target;
  };
  const focusout = () => {
    left = holder;
    holder = null;
    window.setTimeout(() => {
      left = null;
    }, 0);
  };
  const focus = (event: FocusEvent) => {
    pageTookFocus(timeOf(event), pressing);
    window.clearTimeout(awaySettles);
    takenFrom = null;
  };
  const blur = (event: FocusEvent) => {
    pageLostFocus(timeOf(event));
    takenFrom = left;
    leftTyping = typing;
    window.clearTimeout(awaySettles);
    awaySettles = window.setTimeout(() => {
      if (frameInFocus()) return;
      window.clearTimeout(typingEnds);
      typing = false;
      leftTyping = false;
    }, AWAY_MS);
    decide();
    // Firefox names the frame only once the page has heard this, and a busy frame says nothing yet.
    window.setTimeout(decide, 0);
  };
  // The press being handled, which moves focus in the same task.
  let pressing: number | undefined;
  const pointer = (event: PointerEvent) => {
    pressing = timeOf(event);
    notePageAct(pressing);
    window.setTimeout(() => {
      pressing = undefined;
    }, 0);
  };
  const key = (event: KeyboardEvent) => {
    const tab = event.key === "Tab";
    notePageAct(timeOf(event), tab);
    if (!tab) countTyping();
    else
      window.setTimeout(() => {
        if (event.defaultPrevented) tabStayed();
      }, 0);
  };

  const stopAdmitting = startAdmitting(decide);
  document.addEventListener("focusin", focusin, true);
  document.addEventListener("focusout", focusout, true);
  window.addEventListener("focus", focus);
  window.addEventListener("blur", blur);
  window.addEventListener("pointerdown", pointer, true);
  window.addEventListener("keydown", key, true);
  return () => {
    stopAdmitting();
    window.clearTimeout(awaySettles);
    window.clearTimeout(typingEnds);
    document.removeEventListener("focusin", focusin, true);
    document.removeEventListener("focusout", focusout, true);
    window.removeEventListener("focus", focus);
    window.removeEventListener("blur", blur);
    window.removeEventListener("pointerdown", pointer, true);
    window.removeEventListener("keydown", key, true);
  };
}
