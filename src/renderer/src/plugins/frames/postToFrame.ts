import { windowFrameOutbound } from "@shared/browserFrames";

/**
 * Every message the window sends one of its frames goes through here, so an
 * address it names reaches the frame as that frame loads it: at the browser
 * door's base in a paired browser, unchanged on the desktop
 * (docs/browser-door.md, "Frames"; `scripts/frame-addresses.ts` refuses a
 * post that skips it). A frame's origin is opaque, so its window names it,
 * never an origin.
 */
export function postToFrame(
  frame: Window | null | undefined,
  message: unknown,
  transfer: Transferable[] = [],
): void {
  frame?.postMessage(windowFrameOutbound(message), "*", transfer);
}
