import { openPageSchema, type PushChannel, signInEndedSchema, signInPageSchema } from "@shared/ipc";
import { isSafeCardHref } from "@shared/linkify";

/**
 * Opens an address in a new tab, and hands one the browser refused to
 * `blocked`. With `noopener` the answer is null even when the page opened,
 * which would hide a blocked one, so the new tab's way back is cut here
 * instead. The door's own `Referrer-Policy` keeps this page's address from it.
 */
export function openPage(url: string, blocked: (url: string) => void): void {
  const opened = window.open(url, "_blank");
  if (opened) opened.opener = null;
  else blocked(url);
}

/** What the first mate says of a page it would open; the window itself hears none of them. */
export const PAGE_PUSHES: ReadonlySet<PushChannel> = new Set<PushChannel>([
  "inf:app:open-page",
  "inf:app:sign-in-page",
  "inf:app:sign-in-ended",
]);

/**
 * The pages the first mate opens in this browser (docs/browser-door.md,
 * "Pages it would open"), as `HomePages` opens them on a computer that
 * controls it (src/main/view/homePages.ts). A page cannot listen for a
 * sign-in's return, so Settings asks for the address the browser ended on.
 */
export class HomePages {
  private signIn: string | null = null;

  constructor(
    private readonly options: {
      /** The browser refused to open this address, so the page shows it to press. */
      blocked: (url: string) => void;
      /** The sign-in waited for changed, which the window shows. */
      changed: () => void;
    },
  ) {}

  /** The sign-in there whose return is pasted in Settings. */
  waiting(): string | null {
    return this.signIn;
  }

  heard(channel: string, payload: unknown, replayed: boolean): void {
    if (channel === "inf:app:sign-in-ended") {
      const ended = signInEndedSchema.safeParse(payload);
      if (ended.success && ended.data.id === this.signIn) this.wait(null);
      return;
    }
    // A page a welcome sent again after a drop is old news.
    if (replayed) return;
    if (channel === "inf:app:open-page") {
      const page = openPageSchema.safeParse(payload);
      if (page.success) this.open(page.data.url);
      return;
    }
    const page = signInPageSchema.safeParse(payload);
    if (!page.success) return;
    this.wait(page.data.id);
    this.open(page.data.url);
  }

  /** The page reads everything anew: whether a sign-in there still waits is not known. */
  startOver(): void {
    if (this.signIn !== null) this.wait(null);
  }

  private wait(id: string | null): void {
    this.signIn = id;
    this.options.changed();
  }

  private open(url: string): void {
    if (!isSafeCardHref(url)) return;
    // Every tab and computer that controls the first mate hears the page: the one just pressed asked for it.
    if (navigator.userActivation?.isActive === false) return;
    openPage(url, this.options.blocked);
  }
}
