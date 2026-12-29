import { randomUUID } from "node:crypto";
import * as m from "@shared/i18n/messages.generated";
import { type IntegrationsView, SIGN_IN_WAIT_MS } from "@shared/integrations";
import type { IntegrationSignInPage } from "./binding";
import { IntegrationRefusal } from "./serviceTypes";

/**
 * The integrations service's wait on the person's browser: which sign-in is
 * waiting, the page it opened, and what ends it - Cancel, the time limit or
 * another sign-in. `changed` pushes the service's whole view.
 */
export class BrowserSignInWait {
  /** The sign-in waiting for the person's browser, at most one at a time. */
  private signingIn: AbortController | undefined;
  /**
   * That sign-in's attempt, which Cancel and Open the page again may name so
   * they act on it alone: the window's own for an MCP server it adds, since
   * another window or a retry may start one for the same name meanwhile.
   */
  private signingInAttempt: string | undefined;
  /** The page that sign-in opened, when its kind says (an MCP server's), and how to open it again. */
  private signInPage:
    | {
        name: string;
        attempt: string;
        page: string;
        tokenHost?: string;
        again: () => Promise<void>;
      }
    | undefined;

  constructor(private readonly changed: () => void) {}

  view(): Pick<IntegrationsView, "signingIn"> {
    return this.signInPage
      ? {
          signingIn: {
            name: this.signInPage.name,
            attempt: this.signInPage.attempt,
            page: this.signInPage.page,
            ...(this.signInPage.tokenHost ? { tokenHost: this.signInPage.tokenHost } : {}),
          },
        }
      : {};
  }

  /**
   * Open the page the waiting sign-in opened once more, as when the person
   * closed it; with `attempt`, only that attempt's page.
   */
  async openPage(attempt?: string): Promise<void> {
    const page = this.signInPage;
    if (!page || (attempt !== undefined && page.attempt !== attempt))
      throw new IntegrationRefusal(m.integrationsSignInNoneWaiting());
    await page.again();
  }

  /**
   * One sign-in waiting for the person's browser, ending any before it;
   * the page it opens shows in the view until `done`.
   */
  start(name: string, attempt: string = randomUUID()) {
    this.signingIn?.abort();
    this.signInPage = undefined;
    const controller = new AbortController();
    this.signingIn = controller;
    this.signingInAttempt = attempt;
    // A page that shows an error and never comes back would otherwise hold
    // the wait, and the form's Connect, until the person cancels.
    let timedOut = false;
    const limit = setTimeout(() => {
      if (this.signingIn !== controller) return;
      timedOut = true;
      this.cancel();
    }, SIGN_IN_WAIT_MS);
    limit.unref?.();
    controller.signal.addEventListener("abort", () => clearTimeout(limit), { once: true });
    // The wait stops being this sign-in's to end: Cancel, the limit or
    // another sign-in no longer reach it. False when one already had.
    const settle = () => {
      clearTimeout(limit);
      if (this.signingIn !== controller || controller.signal.aborted) return false;
      this.signingIn = undefined;
      this.signingInAttempt = undefined;
      if (this.signInPage) {
        this.signInPage = undefined;
        this.changed();
      }
      return true;
    };
    return {
      /** The words an ended wait refuses with, or undefined while it was not ended. */
      ended: () =>
        controller.signal.aborted
          ? timedOut
            ? m.integrationsSignInTimedOut({ name })
            : m.integrationsSignInCancelled()
          : undefined,
      handle: {
        signal: controller.signal,
        opened: (page: IntegrationSignInPage) => {
          if (this.signingIn !== controller) return;
          this.signInPage = { name, attempt, ...page };
          this.changed();
        },
      },
      settle,
      done: () => void settle(),
    };
  }

  /**
   * End the waiting sign-in. With `attempt`, only that attempt ends: a form
   * replacing its own server's attempt never ends one another window or a
   * retry started since, under any name.
   */
  cancel(attempt?: string): void {
    if (attempt !== undefined && this.signingInAttempt !== attempt) return;
    this.signingIn?.abort();
    this.signingIn = undefined;
    this.signingInAttempt = undefined;
    if (this.signInPage) {
      this.signInPage = undefined;
      this.changed();
    }
  }
}
