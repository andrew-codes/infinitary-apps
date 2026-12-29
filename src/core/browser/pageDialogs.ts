import * as m from "@shared/i18n/messages.generated";
import {
  TASK_BROWSER_DIALOG_KINDS,
  TASK_BROWSER_DIALOG_TEXT_MAX,
  type TaskBrowserDialog,
  type TaskBrowserDialogKind,
  type TaskBrowserInputResult,
} from "@shared/taskBrowser";
import type { HostDialogAnswer, HostPageDialog } from "../host";
import {
  type Browser,
  type BrowsersCore,
  type PageDialog,
  type PageEntry,
  quoted,
  signedIn,
  siteOf,
} from "./browserRecord";
import { hidePageKeys } from "./keyShapes";
import { clip } from "./pageNotices";

const CANCEL: HostDialogAnswer = { accept: false };

/**
 * A page's own dialogs, raised with `alert`, `confirm` or `prompt`
 * (docs/task-browser.md, "A page's dialog"). While the captain holds the
 * browser in a window that shows them, one waits at a time for the
 * captain's OK or Cancel; every other dialog is Cancel at once and told to
 * the crewmate, and a page leaving is let go. Return control, a stop and
 * the page's going end a dialog still waiting as Cancel.
 */
export class PageDialogs {
  constructor(private readonly core: BrowsersCore) {}

  /**
   * Whether the captain's window that last took, drove or answered the
   * task's browser shows a page's dialog. An older window never draws one,
   * so a dialog still waiting when the captain turns to it is Cancel rather
   * than a page held with nothing to answer it.
   */
  captainShows(taskId: string, shows: boolean): void {
    const browser = this.core.browsers.get(taskId);
    if (!browser) return;
    browser.showsDialogs = shows;
    if (!shows) browser.dialog?.answer?.(CANCEL);
  }

  /** One dialog a page raised: held for the captain, or answered at once. */
  pageDialog(
    taskId: string,
    browser: Browser,
    entry: PageEntry,
    dialog: HostPageDialog,
  ): Promise<HostDialogAnswer> {
    const live = this.core.browsers.get(taskId) === browser;
    // Told whatever the answer; notices pause while the captain holds the browser, so the captain's own dialogs are kept for nobody.
    // A key hidden before the message is cut, so no piece of one is left to read.
    browser.notices.keep(
      "dialogs",
      entry.hidden
        ? // i18n-exempt: a command answer served to the crewmate, not shown to a person
          `${dialog.kind} (its words are hidden with the page)`
        : `${dialog.kind} ${quoted(clip(signedIn(browser) ? hidePageKeys(dialog.message) : dialog.message))}`,
    );
    if (dialog.kind === "beforeunload") return Promise.resolve({ accept: true });
    const kind = dialogKind(dialog.kind);
    // One dialog at a time: a second while the first waits is Cancel.
    if (
      !live ||
      !kind ||
      browser.control !== "captain" ||
      browser.showsDialogs !== true ||
      browser.dialog ||
      !browser.pages.includes(entry)
    ) {
      return Promise.resolve(CANCEL);
    }
    browser.dialogs = (browser.dialogs ?? 0) + 1;
    const waiting: PageDialog = {
      id: browser.dialogs,
      kind,
      site: siteOf(dialog.url),
      message: dialog.message.slice(0, TASK_BROWSER_DIALOG_TEXT_MAX),
      ...(kind === "prompt" ? { text: dialog.text.slice(0, TASK_BROWSER_DIALOG_TEXT_MAX) } : {}),
      entry,
    };
    browser.dialog = waiting;
    this.core.options.onChange?.(taskId);
    return new Promise<HostDialogAnswer>((resolve) => {
      waiting.answer = (answer) => {
        waiting.answer = undefined;
        if (browser.dialog === waiting) {
          browser.dialog = undefined;
          if (this.core.browsers.get(taskId) === browser) this.core.options.onChange?.(taskId);
        }
        resolve(answer);
      };
      void dialog.ended.then(() => waiting.answer?.(CANCEL));
    });
  }

  /**
   * The captain's OK or Cancel on the dialog numbered `id`; OK on a prompt
   * gives the page `text`, or the answer it filled in when none came.
   */
  answer(
    browser: Browser,
    input: { id: number; accept: boolean; text?: string | undefined },
  ): TaskBrowserInputResult {
    const waiting = browser.dialog;
    if (!waiting?.answer || waiting.id !== input.id) {
      return { ok: false, text: m.cardBrowserDialogGone() };
    }
    if (!input.accept || waiting.kind !== "prompt") {
      waiting.answer({ accept: input.accept });
    } else {
      waiting.answer({ accept: true, text: input.text ?? waiting.text ?? "" });
    }
    return { ok: true };
  }

  /** The dialog the page waits on, as the captain's view draws it, in the browser's fact. */
  factOf(browser: Browser): { dialog?: TaskBrowserDialog } {
    const waiting = browser.dialog;
    if (browser.control !== "captain" || !waiting) return {};
    return {
      dialog: {
        id: waiting.id,
        kind: waiting.kind,
        site: waiting.site,
        message: waiting.message,
        ...(waiting.text !== undefined ? { text: waiting.text } : {}),
      },
    };
  }

  /**
   * The browser leaves the captain's hands, or a page of it goes: a dialog
   * still waiting there is Cancel, and no later one waits for a window
   * until the captain's next take or input says it shows one.
   */
  end(browser: Browser, entry?: PageEntry): void {
    const waiting = browser.dialog;
    if (!entry) browser.showsDialogs = undefined;
    if (!waiting || (entry && waiting.entry !== entry)) return;
    waiting.answer?.(CANCEL);
  }
}

function dialogKind(kind: string): TaskBrowserDialogKind | undefined {
  return TASK_BROWSER_DIALOG_KINDS.find((known) => known === kind);
}
