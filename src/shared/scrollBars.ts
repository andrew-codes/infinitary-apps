/** On a document's root while the system's scroll bars take room (`design/tokens/scrollbars.css`). */
export const BARS_TAKE_ROOM_ATTRIBUTE = "data-bars-take-room";

/**
 * Marks a document's root while the system's scroll bars take room, and
 * follows a change while the page is open: a Mac's bars start taking room when
 * a mouse is plugged in, or when its person chooses to always show them, and
 * no media query says so. A bar in a shadow root is the measure, since no
 * rule of the page reaches it: neither the shared bar nor an author's own.
 *
 * Call before the first paint. A frame's bridge does the same in its own
 * words (`./plugins/frameScrollBarScript.ts`).
 */
export function followScrollBars(): void {
  const root = document.documentElement;
  const probe = document.createElement("div");
  probe.setAttribute("aria-hidden", "true");
  probe.style.cssText =
    "all:initial;position:fixed;inset-block-start:0;inset-inline-start:0;visibility:hidden;pointer-events:none;contain:strict;width:50px;height:50px";
  const scroller = document.createElement("div");
  scroller.style.cssText = "width:50px;height:50px;overflow:scroll";
  const room = document.createElement("div");
  room.style.cssText = "height:100%";
  scroller.append(room);
  probe.attachShadow({ mode: "closed" }).append(scroller);
  root.append(probe);
  const read = () => {
    // No box: the page is in a frame drawn nowhere, which says nothing of the bars.
    if (!scroller.offsetWidth) return;
    root.toggleAttribute(BARS_TAKE_ROOM_ATTRIBUTE, scroller.offsetWidth > scroller.clientWidth);
  };
  read();
  // The content's box changes with the bars; the scroller's own never does.
  new ResizeObserver(read).observe(room);
}
