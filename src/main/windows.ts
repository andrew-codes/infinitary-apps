import { BrowserWindow, type WebContents } from "electron";
import { isTaskBrowserWindow } from "./host/taskBrowser";
import { isMediaProbeWindow } from "./mediaProbe";
import { letFrontGo } from "./windowsFront";

const chipWindows = new WeakSet<BrowserWindow>();

/**
 * Marks the call's chip over other apps (./callChipWindow.ts): it draws the
 * call alone, so it hears only the call's own push (./callsShared.ts).
 */
export function markChipWindow(win: BrowserWindow): void {
  chipWindows.add(win);
}

/** The call's chip over other apps, while it is open. */
export function openChipWindows(): BrowserWindow[] {
  return BrowserWindow.getAllWindows().filter(
    (win) => chipWindows.has(win) && !win.isDestroyed() && !win.webContents.isDestroyed(),
  );
}

/**
 * The app's own windows: every window but a task browser's hidden pages
 * (./host/taskBrowser.ts), the media probe's (./mediaProbe.ts) and the
 * call's chip (`markChipWindow`). An app
 * push, a reload, a focus, a notification's click or the dock's activate
 * reaches these and never a task's page, whose content is a project's, not
 * the app's, nor a recording being checked.
 */
export function appWindows(): BrowserWindow[] {
  return BrowserWindow.getAllWindows().filter(
    (win) => !isTaskBrowserWindow(win) && !isMediaProbeWindow(win) && !chipWindows.has(win),
  );
}

const startingOver = new WeakSet<WebContents>();

/**
 * Starts every app window over on a new page, as the window becomes another
 * first mate's (docs/view.md). The page it leaves runs until the new one
 * commits, and a push in that gap would come from the first mate it now
 * shows: the leaving page would draw it, such as a view's "in reach" line,
 * and whatever reads that page reads one about to go. So until the new page
 * commits, or the start-over ends without one, the window hears no push
 * (`pushWindows`); the new page reads what is current as it starts.
 */
export function startWindowsOver(): void {
  for (const win of appWindows()) {
    if (win.isDestroyed()) continue;
    const contents = win.webContents;
    if (!startingOver.has(contents)) {
      startingOver.add(contents);
      const begun = () => {
        startingOver.delete(contents);
        contents.off("did-navigate", begun);
        contents.off("did-stop-loading", begun);
      };
      contents.on("did-navigate", begun);
      // A start-over that ends without the app's new page sends no did-navigate, but its loading
      // stops: a stopped one keeps the page it had, and a failed one shows the browser's error page.
      contents.on("did-stop-loading", begun);
    }
    contents.reload();
  }
}

/** The app windows a push reaches now: each open one but a window starting over (`startWindowsOver`). */
export function pushWindows(): BrowserWindow[] {
  return appWindows().filter(
    (win) =>
      !win.isDestroyed() && !win.webContents.isDestroyed() && !startingOver.has(win.webContents),
  );
}

const mainWindows = new WeakSet<BrowserWindow>();

/** Marks the app's main window, the one that shows the crew, Settings and its Keyboard settings. */
export function markMainWindow(win: BrowserWindow): void {
  mainWindows.add(win);
}

/**
 * The main windows open now, the ones a person uses: never a hidden helper
 * such as a panel's capture, a task browser's page or the media probe.
 */
export function openMainWindows(): BrowserWindow[] {
  return BrowserWindow.getAllWindows().filter((win) => mainWindows.has(win) && !win.isDestroyed());
}

const refusalWindows = new WeakSet<BrowserWindow>();

/**
 * Marks a standalone refusal a person sees in place of the main window
 * (./savedDataRefusal.ts), never one held hidden for a capture.
 */
export function markRefusalWindow(win: BrowserWindow): void {
  refusalWindows.add(win);
}

/**
 * The windows a person uses now: the main windows, and a refusal shown in
 * their place (`markRefusalWindow`), which a second launch brings forward.
 */
export function personWindows(): BrowserWindow[] {
  return BrowserWindow.getAllWindows().filter(
    (win) => (mainWindows.has(win) || refusalWindows.has(win)) && !win.isDestroyed(),
  );
}

/** Whether a main window is open now: one that installs the keys Keyboard settings shows. */
export function mainWindowOpen(): boolean {
  return openMainWindows().length > 0;
}

/**
 * The window a system confirmation belongs to on Windows (Windows Hello or
 * the password, ./host/windowsFreshAuthentication.ts): the app's focused
 * window, else its first one on screen, by its native handle: never a
 * minimized one, since Windows hides a dialog with the window it belongs to.
 * Absent in a run with no window, which asks the window opened beside it
 * (`OwnWindow.confirmation`, src/core/ownWindow.ts).
 */
export function confirmationWindow(): Buffer | undefined {
  const focused = BrowserWindow.getFocusedWindow();
  const own = frontWindows();
  const win =
    focused && own.includes(focused)
      ? focused
      : own.find((candidate) => candidate.isVisible() && !candidate.isMinimized());
  return win?.getNativeWindowHandle();
}

/**
 * That window for the prompt of the first mate a command started beside this
 * one, with the front let go for it, or null where none is on screen.
 */
export function lentConfirmationWindow(): number | null {
  const handle = confirmationWindow();
  if (!handle) return null;
  letFrontGo();
  return Number(handle.length >= 8 ? handle.readBigUInt64LE(0) : handle.readUInt32LE(0));
}

const overlayWindows = new WeakSet<BrowserWindow>();

/**
 * Marks the card overlay's panel (./cardOverlayWindow.ts, docs/card-overlay.md):
 * an app window that hears the card pushes, but never the one a click, a
 * dialog or a menu command brings forward, since it floats over another
 * app and gives the keys back when it goes.
 */
export function markOverlayWindow(win: BrowserWindow): void {
  overlayWindows.add(win);
}

export function isOverlayWindow(win: BrowserWindow): boolean {
  return overlayWindows.has(win);
}

/** The app windows a notification's click, a dialog or a menu command may use: every one but the card overlay. */
export function frontWindows(): BrowserWindow[] {
  return appWindows().filter((win) => !overlayWindows.has(win));
}
