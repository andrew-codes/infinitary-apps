import { join } from "node:path";
import { hostPlatform } from "@core/platform";
import { callChipArgument } from "@shared/callShare";
import { app, BrowserWindow, powerMonitor, type Rectangle, screen } from "electron";
import { CallChipController, type ChipWindow } from "./callChip";
import { assertSecurityBaseline, REQUIRED_WEB_PREFERENCES } from "./security/baseline";
import { lockdownNavigation } from "./security/navigation";
import type { RendererSourceOptions } from "./security/rendererSource";
import { markChipWindow, openMainWindows } from "./windows";
import { exclusiveFullScreen } from "./windowsFront";

/**
 * The call's chip over other apps, its Electron half (docs/live-voice/chip-over-other-apps.md);
 * the rules live in `CallChipController` (./callChip.ts). The window is made for a call and
 * destroyed at its end.
 */

export type CallChipWindowOptions = {
  mainDir: string;
  rendererSource: RendererSourceOptions;
  /** The main window's page arguments: its desktop, language and the computer's languages. */
  pageArguments: () => string[];
  isDev: boolean;
  devTools: boolean;
  overlayOn: () => boolean;
  hush: (on: boolean) => void;
};

/** The chip's window: room for the dot, a long call's time and the longest state word. */
const CHIP_WIDTH = 240;
const CHIP_HEIGHT = 44;

/** The top centre of a display's work area, under the menu bar and any notch. */
function chipBounds(workArea: Rectangle): Rectangle {
  return {
    x: Math.round(workArea.x + (workArea.width - CHIP_WIDTH) / 2),
    y: workArea.y,
    width: CHIP_WIDTH,
    height: CHIP_HEIGHT,
  };
}

export function startCallChip(options: CallChipWindowOptions): CallChipController {
  const windows = hostPlatform() === "win32";

  const open = (): ChipWindow => {
    // The display the call started on: the one holding Infinitary's window.
    const main = openMainWindows()[0];
    const display = main
      ? screen.getDisplayMatching(main.getBounds())
      : screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const win = new BrowserWindow({
      // As the card overlay's panel (./cardOverlayWindow.ts): on a Mac a nonactivating panel,
      // which floats over a full-screen app's Space; on Windows a tool window with no taskbar
      // button. Neither takes the keys: the chip is never focusable.
      type: windows ? "toolbar" : "panel",
      ...chipBounds(display.workArea),
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      webPreferences: {
        preload: join(options.mainDir, "../preload/index.cjs"),
        additionalArguments: [...options.pageArguments(), callChipArgument()],
        ...REQUIRED_WEB_PREFERENCES,
        devTools: options.devTools,
        // It is drawn only while another app is in front, which would throttle a background page.
        backgroundThrottling: false,
      },
    });
    markChipWindow(win);
    win.setAlwaysOnTop(true, "screen-saver");
    if (!windows) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    // Clicks and the pointer pass through to the app behind: the chip is display only.
    win.setIgnoreMouseEvents(true);
    win.webContents.once("did-finish-load", () => {
      void assertSecurityBaseline(win, options.isDev);
    });
    lockdownNavigation(win, options.rendererSource);
    if (options.isDev && options.rendererSource.devServerUrl) {
      void win.loadURL(options.rendererSource.devServerUrl);
    } else {
      void win.loadFile(join(options.mainDir, "../renderer/index.html"));
    }
    return {
      show: () => {
        if (!win.isDestroyed()) win.showInactive();
      },
      hide: () => {
        if (!win.isDestroyed()) win.hide();
      },
      moveToPointer: () => {
        if (win.isDestroyed()) return;
        const here = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
        win.setBounds(chipBounds(here.workArea));
      },
      destroy: () => {
        if (!win.isDestroyed()) win.destroy();
      },
    };
  };

  const chip = new CallChipController({
    overlayOn: options.overlayOn,
    // The chip itself is never focused, so a focused window is Infinitary's or the overlay's panel.
    appInFront: () => BrowserWindow.getFocusedWindow() !== null,
    ...(windows ? { exclusiveFullScreen } : {}),
    open,
    hush: options.hush,
    every: (run, ms) => setInterval(run, ms),
    stop: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
  });

  // Focus moves in two steps, the old window's blur before the new one's focus: read once both have run.
  const look = () => setImmediate(() => chip.update());
  app.on("browser-window-focus", look);
  app.on("browser-window-blur", look);
  powerMonitor.on("lock-screen", () => chip.lock(true));
  powerMonitor.on("unlock-screen", () => chip.lock(false));
  screen.on("display-removed", () => chip.displayRemoved());
  app.once("will-quit", () => chip.dispose());
  return chip;
}
