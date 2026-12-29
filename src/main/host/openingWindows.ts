import type { BrowserWindow } from "electron";

/**
 * The windows one browser's pages are opening in the built-in engine, until
 * each has its page guard or is gone (docs/task-browser.md, "A second page").
 * Every page of the browser shares them: any of them may reach a new window
 * by its name, and a page that opened one waits for all of them
 * (`ProtocolPage.windowsReady`).
 */
export class OpeningWindows {
  private readonly waits = new Map<BrowserWindow, { done: Promise<void>; end: () => void }>();

  opened(win: BrowserWindow): void {
    let end = (): void => undefined;
    const done = new Promise<void>((resolve) => {
      end = resolve;
    });
    this.waits.set(win, { done, end });
    win.once("closed", () => this.guarded(win));
    // A page whose process ended answers nothing more, so its window goes with it.
    win.webContents.once("render-process-gone", () => {
      if (this.waits.has(win) && !win.isDestroyed()) win.destroy();
    });
  }

  guarded(win: BrowserWindow): void {
    this.waits.get(win)?.end();
    this.waits.delete(win);
  }

  /** Settles once every window being opened now is guarded or gone. */
  allReady(): Promise<unknown> {
    return Promise.all([...this.waits.values()].map((wait) => wait.done));
  }
}
