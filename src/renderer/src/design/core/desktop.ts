import { systemRunsWork } from "@shared/devices";
import { MAC_WINDOW_BUTTONS_CLEARANCE } from "@shared/macWindowButtons";
import {
  type DesktopConventions,
  desktopConventions,
  IN_BROWSER_ATTRIBUTE,
  MAC_VERSION_ATTRIBUTE,
  majorVersion,
  PLATFORM_ATTRIBUTE,
  platformProfile,
} from "@shared/platform";

/**
 * This computer's desktop, as its preload marked it on the document before
 * the first render (src/shared/platform.ts, `PLATFORM_ATTRIBUTE`): the keys,
 * window controls, closing and Settings rows the design skill's "Linux
 * desktop conventions" name. A page with no mark - a test's, a design
 * gallery's - reads as a Mac's, so today's window is the default.
 */
export type Desktop = Omit<DesktopConventions, "windowControls"> & {
  /** As the desktop's conventions say, or `none` in a paired browser, whose own window holds the tab. */
  windowControls: DesktopConventions["windowControls"] | "none";
  /** A page in a paired browser, which opens nothing of its computer's (docs/browser-door.md). */
  inBrowser: boolean;
  mac: boolean;
  windows: boolean;
  /** Whether this computer may run its home's work: a phone never does. */
  runsWork: boolean;
  /** A Mac's macOS major version (26 for macOS 26.1); null on another desktop or with no mark. */
  macVersion: number | null;
};

export function thisDesktop(): Desktop {
  const root = globalThis.document?.documentElement;
  const platform = root?.getAttribute(PLATFORM_ATTRIBUTE) ?? "darwin";
  const mac = platform === "darwin";
  const inBrowser = root?.hasAttribute(IN_BROWSER_ATTRIBUTE) ?? false;
  return {
    mac,
    windows: platform === "win32",
    runsWork: systemRunsWork(platformProfile(platform).system ?? undefined),
    macVersion: mac ? majorVersion(root?.getAttribute(MAC_VERSION_ATTRIBUTE) ?? undefined) : null,
    ...desktopConventions(platform),
    inBrowser,
    ...(inBrowser ? { windowControls: "none" as const } : {}),
  };
}

/** Where the app draws the window's buttons: three 32 px buttons 6 px apart, 16 px in from the right edge. */
export const WINDOW_CONTROLS = { width: 3 * 32 + 2 * 6, inset: 16 } as const;

/**
 * How far a surface that covers the top bar keeps its contents from the
 * window's right edge, px, where the app draws the window's buttons: their
 * width, their inset, and `--space-3` before them (design skill readme,
 * "Linux desktop conventions").
 */
export const WINDOW_CONTROLS_CLEARANCE = WINDOW_CONTROLS.inset + WINDOW_CONTROLS.width + 12;

/** The side padding of a bar on the top bar's line, clear of the window's buttons wherever they are drawn. */
export function topLinePadding(edge: string): string {
  const { windowControls } = thisDesktop();
  if (windowControls === "app") return `0 ${WINDOW_CONTROLS_CLEARANCE}px 0 ${edge}`;
  return `0 ${edge} 0 ${windowControls === "system" ? `${MAC_WINDOW_BUTTONS_CLEARANCE}px` : edge}`;
}
