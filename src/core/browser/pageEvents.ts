import { said } from "@shared/i18n/said";
import { TASK_BROWSER_PAGES_MAX } from "@shared/taskBrowser";
import type { HostBrowserPage, HostFileChooser, HostPageEvents, HostPopup } from "../host";
import {
  addressOf,
  type Browser,
  type BrowsersCore,
  type PageEntry,
  sameSize,
  shown,
  signedIn,
  siteOf,
  toldApp,
  withoutFragment,
} from "./browserRecord";
import { attachPick } from "./captainFiles";
import { browserCommand } from "./commandWords";
import { decideRequest } from "./destinations";
import { PageDiagnostics } from "./diagnostics";
import { isPageNoise } from "./reading";

/** The page's place as the crewmate names it, from 1. */
const PAGE_WORDS = ["", "first", "second"];

/**
 * What each page of a task's browser does (docs/task-browser.md, "A second
 * page" and "A page that asks for a file"): where it moves, what it logs,
 * says or asks, a file it asks for, a second page it opens, and its going,
 * kept for the crewmate's next answer unless the captain holds the page.
 */
export class PageEvents {
  constructor(private readonly core: BrowsersCore) {}

  /**
   * A page the captain holds asked for a file: the app's own picker opens
   * over the controlling window, and the page gets what the captain picks.
   * On a separate work computer, the request waits for the
   * crewmate, which may attach a file from its working copy.
   */
  private async captainFiles(
    taskId: string,
    browser: Browser,
    entry: PageEntry,
    chooser: HostFileChooser,
  ): Promise<void> {
    entry.captainChooser = chooser;
    const live = () =>
      this.core.browsers.get(taskId) === browser &&
      browser.current === entry &&
      browser.pages.includes(entry) &&
      entry.captainChooser === chooser &&
      (browser.control === "captain" || browser.control === "taking");
    const picker = browser.picker;
    if (picker) {
      await attachPick(
        picker.ask,
        picker.deviceId,
        chooser.multiple,
        live,
        (paths) => entry.page.setFiles(chooser.target, paths),
        (release) => {
          browser.releasePicks ??= new Set();
          browser.releasePicks.add(release);
        },
      ).catch(() => undefined);
      return;
    }
    const choose = this.core.options.host.chooseFiles;
    if (!choose) {
      entry.chooser = chooser;
      this.core.options.note?.(taskId, said("recordNoteHostBrowserFileAskedElsewhere"));
      return;
    }
    const paths = await choose({ multiple: chooser.multiple }).catch(() => []);
    if (paths.length === 0 || !live()) return;
    await entry.page
      .setFiles(chooser.target, chooser.multiple ? paths : paths.slice(0, 1))
      .catch(() => undefined);
  }

  /** One page's doings, kept for the crewmate's next answer unless the captain holds the page. */
  pageEvents(taskId: string, browser: Browser, entry: PageEntry): HostPageEvents {
    const live = (): boolean => this.core.browsers.get(taskId) === browser;
    const notices = browser.notices;
    return {
      onNavigated: (url, sameDocument) => {
        const address = withoutFragment(url);
        if (sameDocument) {
          // The hidden key may still be on the page, now at this address.
          if (entry.hidden) browser.hiddenAddresses.add(address);
        } else {
          if (entry.reloading) browser.hiddenAddresses.delete(address);
          entry.hidden = browser.hiddenAddresses.has(address) || undefined;
        }
        entry.refs = this.core.newBook(taskId);
        entry.answered = undefined;
        // A new document has none of the old one's file fields.
        entry.captainChooser = undefined;
        entry.chooser = undefined;
        entry.lastUrl = url;
        if (!entry.loading && browser.control !== "captain") entry.moved = url;
        // A sign-in page the captain passes through in the kept profile is the task's to open too.
        if (browser.kept && browser.control === "captain") {
          this.core.grants.passedThrough(browser, url);
          void this.core.grants.readKeepAs(taskId, browser);
        } else if (browser.kept) this.core.grants.openedKept(browser, url);
        if (live()) this.core.options.onChange?.(taskId);
      },
      onLoadFailed: () => {
        // The captain's view reads the page's address again, and says why it is blocked.
        if (live()) this.core.options.onChange?.(taskId);
      },
      onConsole: (level, text) => {
        if (live() && browser.control === "crewmate")
          entry.diagnostics.log(level, text, signedIn(browser));
      },
      onNetwork: (event) => {
        if (live() && browser.control === "crewmate") entry.diagnostics.request(event);
      },
      onDialog: (dialog) => this.core.dialogs.pageDialog(taskId, browser, entry, dialog),
      onFileChooser: (chooser) => {
        if (!live()) return;
        if (browser.control === "captain" || browser.control === "taking") {
          void this.captainFiles(taskId, browser, entry, chooser);
          return;
        }
        // The crewmate's next answer says so, until it attaches a file or the page moves.
        entry.chooser = chooser;
      },
      onPicker: (kind) =>
        notices.keep(
          "dialogs",
          kind === "print"
            ? `print: this browser never prints; photograph the page with ${browserCommand("screenshot")} instead`
            : "color picker: this browser never shows one",
        ),
      onPopup: (url) => this.popup(taskId, browser, url),
      onPageError: (text) => {
        // A refused request or connection logs its own error; the summary already says it.
        // A signed-out site's own navigation payload 404 is noise, not the page's.
        if (/ERR_BLOCKED_BY_CLIENT|ERR_TUNNEL_CONNECTION_FAILED/.test(text)) return;
        if (isPageNoise(text)) return;
        notices.keep("errors", text);
      },
      onGone: (reason) => {
        if (!live()) return;
        if (entry === browser.pages[0]) {
          this.core.stop(taskId, "gone");
          this.core.stopped.set(taskId, `stopped working (${reason})`);
          this.core.options.note?.(taskId, said("recordNoteHostBrowserGone"));
          return;
        }
        this.leave(taskId, browser, entry, "stopped working and was closed");
        try {
          entry.page.close();
        } catch {
          // A page that is already gone has nothing left to close.
        }
      },
      onClosed: () => {
        if (live()) this.leave(taskId, browser, entry, "closed itself");
      },
      onAsk: (ask) => this.core.asks.pageAsked(taskId, browser, entry, ask),
    };
  }

  /**
   * A page asked to open another window: it opens as this browser's next
   * page while there is room and it goes somewhere a page may, and the
   * crewmate's commands move to it; otherwise it is refused and said so.
   */
  private popup(taskId: string, browser: Browser, url: string): HostPopup | undefined {
    if (this.core.browsers.get(taskId) !== browser) return undefined;
    if (browser.pages.length >= TASK_BROWSER_PAGES_MAX) {
      browser.notices.keep("popups", url ? shown(browser, url) : "a blank page");
      return undefined;
    }
    if (url && url !== "about:blank") {
      const decision = decideRequest(url, browser.origins, (host) => this.core.listed(host));
      if (!decision.allowed) {
        if (browser.control !== "captain") browser.notices.block(decision.host, decision.kind);
        else if (
          toldApp(browser, { url, topLevel: false }, this.core.options.host.openApp !== undefined)
        ) {
          this.core.options.onChange?.(taskId);
        }
        return undefined;
      }
      if (browser.kept && !this.core.grants.allows(browser, url)) {
        browser.notices.keep("popups", shown(browser, url));
        return undefined;
      }
    }
    const entry: PageEntry = {
      diagnostics: new PageDiagnostics(),
      page: undefined as unknown as HostBrowserPage,
      refs: this.core.newBook(taskId),
      loading: false,
      ...(url && url !== "about:blank" ? { lastUrl: url } : {}),
    };
    const viewport = { ...browser.size };
    const held = browser.control === "captain";
    return {
      events: this.pageEvents(taskId, browser, entry),
      viewport,
      opened: async (page) => {
        // The return that ran while it opened reached only the pages it found.
        if (held && (browser.returning || browser.control !== "captain")) {
          await page.revokeAsks().catch(() => undefined);
        }
        if (
          this.core.browsers.get(taskId) !== browser ||
          browser.pages.length >= TASK_BROWSER_PAGES_MAX
        ) {
          page.close();
          return;
        }
        entry.page = page;
        browser.pages.push(entry);
        // Opened while the captain holds the browser, its sites may copy for the captain too.
        if (browser.control === "captain" && !browser.returning) page.allowCopies();
        // A resize while it opened went to the pages it found; this one follows.
        if (!sameSize(viewport, browser.size)) {
          void page.resize({ ...browser.size }).catch(() => undefined);
        }
        const place = browser.pages.length;
        const site = url && url !== "about:blank" ? ` at ${siteOf(url)}` : "";
        browser.notices.keep(
          "pageNotes",
          `The page opened a ${PAGE_WORDS[place] ?? "new"} page${site}, page ${place}, and your commands act on it now. ${browserCommand("selectpage 1")} goes back to the first page; ${browserCommand(`closepage ${place}`)} closes this one.`,
        );
        this.core.select(taskId, browser, entry);
        this.core.options.onChange?.(taskId);
      },
    };
  }

  /** A page another page opened goes: closed by itself, stopped, or by the crewmate. */
  private leave(taskId: string, browser: Browser, entry: PageEntry, how: string): void {
    const place = browser.pages.indexOf(entry) + 1;
    if (place <= 1) return;
    const current = browser.current === entry;
    const site = siteOf(addressOf(browser, entry));
    this.core.dropPage(taskId, browser, entry);
    browser.notices.keep(
      "pageNotes",
      `Page ${place} (${site}) ${how}${current ? "; your commands act on page 1 again" : ""}.`,
    );
  }
}
