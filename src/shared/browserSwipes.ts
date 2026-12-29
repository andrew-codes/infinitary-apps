import { FRAME_BRIDGE_SHA256 } from "./plugins/frameScript";

/**
 * A finger's sideways swipe that starts on a card's body, on a phone's screen
 * (docs/browser-door.md, "On a phone's screen"). A body draws in a frame, and
 * its touches never reach the page, so the documents a paired browser loads
 * carry this script beside the bridge. The desktop's and the phone apps' own
 * documents never do.
 *
 * It runs before every other script of its document and hands the page one
 * end of a channel, which a body's script never sees. It takes no touch until
 * the page says over that channel that swipes turn the cards here. One
 * finger that moves mostly sideways is then the page's: the script says how
 * far and how long, and keeps the browser from scrolling or clicking for it.
 * A mostly vertical drag, two fingers, a slider, a canvas, a sideways
 * scroller, a drawing with a `touch-action` of its own and a touch the
 * body's script used stay the body's.
 */
export const BROWSER_SWIPE_SCRIPT = `(function () {
  "use strict";
  var OWN = "input[type=range], select, canvas, video, audio, [draggable=true], .inf-compare-stage";
  function ownsSideways(element) {
    if (!element || !element.closest || element.closest(OWN)) return true;
    for (var at = element; at && at.nodeType === 1; at = at.parentElement) {
      var style = getComputedStyle(at);
      if (style.touchAction !== "auto" && style.touchAction !== "manipulation") return true;
      if (at !== document.documentElement && at !== document.body && at.scrollWidth > at.clientWidth + 1 && /auto|scroll/.test(style.overflowX)) return true;
    }
    return false;
  }
  var channel = new MessageChannel(), port = channel.port1, on = false, held = null;
  port.onmessage = function (event) { on = event.data === true; };
  parent.postMessage({ inf: "swipes" }, "*", [channel.port2]);
  function drop() {
    if (held && held.taken) port.postMessage(["cancel"]);
    held = null;
  }
  window.addEventListener("touchstart", function (event) {
    drop();
    if (!on || !event.isTrusted || event.touches.length !== 1 || ownsSideways(event.target)) return;
    var touch = event.touches[0];
    held = { x: touch.screenX, y: touch.screenY, last: touch.screenX, since: event.timeStamp, taken: false };
  }, { passive: true });
  window.addEventListener("touchmove", function (event) {
    if (!held || !event.isTrusted) return;
    if (event.touches.length !== 1) return drop();
    var touch = event.touches[0], dx = touch.screenX - held.x, dy = touch.screenY - held.y;
    if (!held.taken) {
      if (event.defaultPrevented) { held = null; return; }
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      if (Math.abs(dx) <= Math.abs(dy)) { held = null; return; }
      held.taken = true;
    }
    event.preventDefault();
    held.last = touch.screenX;
    port.postMessage(["move", dx]);
  }, { passive: false });
  window.addEventListener("touchend", function (event) {
    if (held && held.taken) port.postMessage(["end", held.last - held.x, event.timeStamp - held.since]);
    held = null;
  }, { passive: true });
  window.addEventListener("touchcancel", drop, { passive: true });
})();`;

/** The script's hash, which the policies below admit; browserSwipes.test.ts works it out again. */
export const BROWSER_SWIPE_SHA256 = "sha256-fvwP4BtuLQ+GDUeyNRx5GsdxlurAEnAwq7fQaho7+3Q=";

/** A policy that admits the bridge admits this script too. */
export function admitSwipes(policy: string): string {
  return policy.replaceAll(
    `'${FRAME_BRIDGE_SHA256}'`,
    `'${FRAME_BRIDGE_SHA256}' '${BROWSER_SWIPE_SHA256}'`,
  );
}

/** A frame document as a paired browser loads it, the script first and its own policy admitting it. */
export function withSwipes(html: string): string {
  const first = html.search(/<script\b/i);
  if (first < 0 || !html.includes(`'${FRAME_BRIDGE_SHA256}'`)) return html;
  return admitSwipes(
    `${html.slice(0, first)}<script>${BROWSER_SWIPE_SCRIPT}</script>${html.slice(first)}`,
  );
}

/** The first word of a frame's script: the channel in the message's ports is its swipes'. */
export function saysSwipes(data: unknown): boolean {
  return typeof data === "object" && data !== null && "inf" in data && data.inf === "swipes";
}
