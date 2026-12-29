/**
 * Drops a finger's click that belongs to a press in the card (docs/card-links.md, "A press while others vote and
 * write"). A browser sends a tap's click to what stands under the finger as it lifts. When a first note narrows the
 * card under a finger, that is the page, whose ballot button there would cast a second vote beside the one the card's
 * own script already counted (./pressKept.ts), which cannot drop a click its frame never gets.
 *
 * Such a click is told by its press: the page never heard it go down. Only a touch's click is judged, since a key's or
 * a screen reader's click has no press to hear.
 */
export function dropStrayTaps(target: Window): void {
  let press: object | undefined;
  target.addEventListener("pointerdown", () => (press = {}), true);
  target.addEventListener("pointercancel", () => (press = undefined), true);
  target.addEventListener(
    "click",
    (event) => {
      if ((event as PointerEvent).pointerType !== "touch") return;
      if (press) {
        const clicked = press;
        // On a later turn, since a label's click sends its field one of its own within this one; a quick next tap
        // may already be down by then, and keeps its press.
        setTimeout(() => {
          if (press === clicked) press = undefined;
        });
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );
}
