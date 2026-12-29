import type { FrameTheme } from "../../../src/shared/plugins/frameDocument";

/**
 * Puts the trusted page in its frame's color scheme. An engine backs a frame whose color-scheme differs from its page's
 * with an opaque color of its own (Chromium #121212, WebKit black for a panel, INF-3830), which hides the card or panel
 * surface the native app draws behind the page.
 */
export function pageScheme(theme: FrameTheme) {
  document.documentElement.style.colorScheme = theme;
}
