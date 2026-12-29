import type { WebContents } from "electron";
import { CallShare } from "./callShare";
import { onPageLeft } from "./pageLeft";
import { openChipWindows, pushWindows } from "./windows";

/**
 * This program's one call owner (./callShare.ts) over its pages: every app
 * window, the card overlay's panel included, and the call's chip over other
 * apps (./callChipWindow.ts). A page that closes, loads
 * another page, dies or leaves - the overlay hiding - holds no call and
 * names no card from then on.
 */
export const callShare = new CallShare<WebContents>({
  pages: () => [...pushWindows(), ...openChipWindows()].map((win) => win.webContents),
  show: (page, call) => {
    if (!page.isDestroyed()) page.send("inf:call:shared", call);
  },
  ask: (page, ask) => {
    if (!page.isDestroyed()) page.send("inf:call:asked", ask);
  },
});

const followed = new WeakSet<WebContents>();

/** Hears `page` go, once, the first time it takes part in a call. */
export function followCallPage(page: WebContents): void {
  if (followed.has(page)) return;
  followed.add(page);
  const gone = () => callShare.gone(page);
  page.once("destroyed", gone);
  page.on("did-navigate", gone);
  page.on("render-process-gone", gone);
  // The overlay's panel leaves before it is destroyed; a page leaves once.
  onPageLeft(page, gone);
}
