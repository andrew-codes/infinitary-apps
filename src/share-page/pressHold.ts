/**
 * Whether a press on the page is under way (docs/card-links.md, "A press while others vote and write"). What other
 * people send is drawn only once it is over: a draw makes the ballot's rows and the notes again and may move the note
 * box to the notes column, and a browser clicks nothing for a press whose button left from under it.
 */

/** How long after a finger lifts its click may still come; a mouse's click comes in the same turn as its release. */
const TOUCH_CLICK_MS = 500;

/** The longest a press holds others' votes and notes back: one slid into the card's frame ends there, unheard here. */
const LONGEST_PRESS_MS = 5_000;

/** Watches the window's presses; the answer resolves at once, or when the press under way is over and its click sent. */
export function pressHold(target: Window): () => Promise<void> {
  let over = Promise.resolve();
  let end: (() => void) | undefined;
  let ending: ReturnType<typeof setTimeout> | undefined;
  // Always on a later turn: a promise resolved inside a listener runs its readers before the button's own listener.
  const endsIn = (ms: number) => {
    clearTimeout(ending);
    ending = setTimeout(() => {
      end?.();
      end = undefined;
    }, ms);
  };
  target.addEventListener(
    "pointerdown",
    (event) => {
      if (!event.isPrimary || event.button !== 0) return;
      endsIn(LONGEST_PRESS_MS);
      if (!end) over = new Promise((resolve) => (end = resolve));
    },
    true,
  );
  target.addEventListener(
    "pointerup",
    (event) => endsIn(event.pointerType === "mouse" ? 0 : TOUCH_CLICK_MS),
    true,
  );
  // The press's click, or what a browser makes of it instead: a scroll, a drag or a menu.
  for (const type of ["click", "pointercancel", "dragstart", "contextmenu"])
    target.addEventListener(type, () => endsIn(0), true);
  return () => over;
}
