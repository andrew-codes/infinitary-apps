import { pickerGuard } from "./pageGuard";
import { holdReady } from "./pageHold";
import type { ProtocolPage, ProtocolState } from "./pageProtocol";

/**
 * Every page draws its dropdowns' lists itself, Chromium's in-page list,
 * rather than as a Mac's own menu: that menu is a window of its own, which
 * closes at once beside a hidden page and is never in the page's pictures
 * (docs/task-browser.md, "The page itself"). The rule sits in a layer and is
 * important, so a site's own styles do not win it back.
 */
const IN_PAGE_LISTS = `(() => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync("@layer infinitary-lists { select, ::picker(select) { appearance: base-select !important; } }");
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
})();`;

/**
 * What every document of the page gets before its own script runs: the
 * guard against the Mac's pickers and passkey prompts, held for the
 * clipboard while the captain holds the browser, the in-page lists, a
 * request for a file brought to the host, the belief that it is in front,
 * and its own frames from other sites attached the same way.
 */
export async function prepareDocument(
  page: ProtocolPage,
  state: ProtocolState,
  sessionId?: string,
): Promise<void> {
  await guardDocument(page, state, sessionId);
  await furnishDocument(page, sessionId);
}

/**
 * The guard, and the hold on frames from other sites until theirs is in. The
 * commands leave together, before this function first waits: a window the
 * built-in engine is making takes them before anything runs in it, while one
 * sent after an answer waits until that window's first address has loaded.
 */
export async function guardDocument(
  page: ProtocolPage,
  state: ProtocolState,
  sessionId?: string,
): Promise<void> {
  const { sendTo } = page;
  await Promise.all([
    sendTo("Page.enable", {}, sessionId),
    sendTo("Runtime.enable", {}, sessionId),
    sendTo("Runtime.addBinding", { name: state.pickerBinding }, sessionId),
    // What the guard's wait for a window needs. Nothing here reads a script
    // the page dropped, so the engine keeps none for it.
    ...(page.windowsReady
      ? [sendTo("Debugger.enable", { maxScriptsCacheSize: 0 }, sessionId)]
      : []),
    sendTo(
      "Page.addScriptToEvaluateOnNewDocument",
      {
        source: pickerGuard(
          state.pickerBinding,
          state.answerName,
          state.holding.key,
          page.windowsReady !== undefined,
        ),
        runImmediately: true,
      },
      sessionId,
    ),
    sendTo(
      "Target.setAutoAttach",
      { autoAttach: true, waitForDebuggerOnStart: true, flatten: true },
      sessionId,
    ),
    holdReady(page, state, sessionId),
  ]);
}

/** The rest of what a document gets (`prepareDocument`), once its guard is in. */
export async function furnishDocument(page: ProtocolPage, sessionId?: string): Promise<void> {
  const { sendTo } = page;
  await sendTo("DOM.enable", {}, sessionId);
  // Chromium holds each pointer move for the page's next frame, and draws a
  // window that is never shown about once a second on Linux X11 and Windows.
  // With its overlay domain on it hands over each move as it comes; the
  // domain needs `DOM.enable` first and draws nothing by itself.
  await sendTo("Overlay.enable", {}, sessionId);
  await sendTo("Page.setInterceptFileChooserDialog", { enabled: true }, sessionId);
  await sendTo(
    "Page.addScriptToEvaluateOnNewDocument",
    { source: IN_PAGE_LISTS, runImmediately: true },
    sessionId,
  );
  // A page nobody looks at is never in front, so it would think it is in
  // the background: no clipboard, and a site that waits to be looked at.
  await sendTo("Emulation.setFocusEmulationEnabled", { enabled: true }, sessionId);
}
