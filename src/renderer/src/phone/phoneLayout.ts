import { SMALLEST_WINDOW } from "@shared/smallestWindow";
import { useSyncExternalStore } from "react";
import { thisDesktop } from "../design/core/desktop";

/**
 * Whether the window draws the phone layout (docs/browser-door.md, "On a
 * phone's screen"): a paired browser narrower than the desktop layout's
 * smallest window. The app's own window is never made that narrow and never
 * takes it, whatever a larger Size does to its page's width.
 */
const NARROW = `(max-width: ${SMALLEST_WINDOW.width - 0.02}px)`;

export function phoneLayoutNow(): boolean {
  return thisDesktop().inBrowser && window.matchMedia(NARROW).matches;
}

function subscribe(listener: () => void): () => void {
  const narrow = window.matchMedia(NARROW);
  narrow.addEventListener("change", listener);
  return () => narrow.removeEventListener("change", listener);
}

export function usePhoneLayout(): boolean {
  return useSyncExternalStore(subscribe, phoneLayoutNow, () => false);
}

/** Tells `listener` the layout now, and again each time the page crosses the width. */
export function followPhoneLayout(listener: (phone: boolean) => void): () => void {
  const tell = () => listener(phoneLayoutNow());
  tell();
  return subscribe(tell);
}

/** The reading column every phone page shares with the card and the message box, px (design skill PhoneView). */
export const PHONE_COLUMN = 560;
/** The neighbour card's edge and the gap before it, at each side of the shown card, px. */
export const PHONE_EDGE = 8;

/** The shown card's width in a page this wide. */
export const phoneCardWidth = (page: number): number =>
  Math.min(PHONE_COLUMN, page - 4 * PHONE_EDGE);
