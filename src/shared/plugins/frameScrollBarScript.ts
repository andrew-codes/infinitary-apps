import { BARS_TAKE_ROOM_ATTRIBUTE } from "../scrollBars";

/**
 * Trusted bridge code that marks a frame's root while the system's scroll
 * bars take room, as the window marks its own (`followScrollBars`,
 * ../scrollBars.ts), so a card's or a panel's page draws the shared bar from
 * its first paint and follows a mouse plugged in while it is open. A phone's
 * bars take no room, so its pages never carry the mark.
 */
export const FRAME_SCROLL_BAR_SCRIPT = `
  (function () {
    var root = document.documentElement;
    var probe = document.createElement("div");
    probe.setAttribute("aria-hidden", "true");
    probe.style.cssText = "all:initial;position:fixed;inset-block-start:0;inset-inline-start:0;visibility:hidden;pointer-events:none;contain:strict;width:50px;height:50px";
    var scroller = document.createElement("div");
    scroller.style.cssText = "width:50px;height:50px;overflow:scroll";
    var room = document.createElement("div");
    room.style.cssText = "height:100%";
    scroller.appendChild(room);
    probe.attachShadow({ mode: "closed" }).appendChild(scroller);
    root.appendChild(probe);
    function read() {
      if (!scroller.offsetWidth) return;
      var takes = scroller.offsetWidth > scroller.clientWidth;
      if (takes !== root.hasAttribute("${BARS_TAKE_ROOM_ATTRIBUTE}")) root.toggleAttribute("${BARS_TAKE_ROOM_ATTRIBUTE}", takes);
    }
    read();
    new ResizeObserver(read).observe(room);
  })();`;
