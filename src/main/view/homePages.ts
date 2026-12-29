import { createServer, type Server } from "node:http";
import {
  type CoreInvokeChannel,
  type InvokeResponse,
  openPageSchema,
  signInEndedSchema,
  signInPageSchema,
} from "@shared/ipc";

/** A sign-in's return this computer waits for, and its listener while it has one. */
type Waiting = { id: string; caught: boolean; server: Server | null };

/**
 * The pages the first mate on another computer opens on this one
 * (docs/view.md, "A sign-in that returns to the first mate's computer"):
 * a page it would have opened there, and a sign-in's page whose return this
 * computer catches and hands back.
 */
export class HomePages {
  /** The sign-in there whose return this computer waits for. */
  private signInReturn: Waiting | null = null;

  constructor(
    private readonly options: {
      invoke: (channel: CoreInvokeChannel, args: unknown[]) => Promise<unknown>;
      /** Opens a page in this computer's browser; absent, no page is opened. */
      openPage?: (url: string) => Promise<void>;
      /** The loopback address the return is caught on, 127.0.0.1 by default. */
      returnHost?: string;
      /** The window shows another first mate, so this one's pages are not opened. */
      background: () => boolean;
      disposed: () => boolean;
      /** The return waited for changed, which the window shows. */
      changed: () => void;
    },
  ) {}

  /** The sign-in there whose return this computer waits for, and whether it catches it. */
  waiting(): { id: string; caught: boolean } | null {
    return this.signInReturn && { id: this.signInReturn.id, caught: this.signInReturn.caught };
  }

  dispose(): void {
    this.signInReturn?.server?.close();
    this.signInReturn = null;
  }

  /**
   * A page the first mate would have opened, opened here as it arrives. One
   * a welcome sent again after a drop is old news and is not opened.
   */
  openPage(payload: unknown, replayed: boolean): void {
    if (replayed || !this.options.openPage || this.options.background()) return;
    const page = openPageSchema.safeParse(payload);
    if (!page.success) return;
    void this.options.openPage(page.data.url).catch(() => {
      // The sign-in's own steps still offer its page to open by hand.
    });
  }

  /**
   * A sign-in page whose browser comes back to the other computer's loopback
   * address (docs/view.md, "A sign-in that returns to the first mate's
   * computer"): this computer listens on the same port of its own, then
   * opens the page here. What the browser brings back goes to the other
   * computer, and its answer back to the browser. When the port is taken
   * here, Settings asks for the address the browser ended on instead.
   */
  async openSignInPage(payload: unknown, replayed: boolean): Promise<void> {
    if (replayed || !this.options.openPage || this.options.disposed() || this.options.background())
      return;
    const page = signInPageSchema.safeParse(payload);
    if (!page.success) return;
    this.endSignInReturn();
    const { id, port, url } = page.data;
    const waiting: Waiting = {
      id,
      caught: false,
      server: null,
    };
    this.signInReturn = waiting;
    const server = createServer((request, response) => {
      if (request.method !== "GET") {
        response.writeHead(405, { connection: "close" }).end();
        return;
      }
      void this.handBack(waiting, request.url ?? "/").then(({ status, page: answer }) => {
        response.writeHead(status, {
          "content-type": "text/html; charset=utf-8",
          connection: "close",
        });
        response.end(answer);
      });
    });
    waiting.caught = await new Promise<boolean>((resolve) => {
      server.once("error", () => resolve(false));
      server.listen(port, this.options.returnHost ?? "127.0.0.1", () => resolve(true));
    });
    if (this.signInReturn !== waiting) {
      server.close();
      return;
    }
    if (waiting.caught) waiting.server = server;
    this.options.changed();
    void this.options.openPage(url).catch(() => {
      // The sign-in's own steps still offer its page again.
    });
  }

  /** Hands the browser's return to the other computer, answering the page it said. */
  private async handBack(
    waiting: Waiting,
    address: string,
  ): Promise<{ status: number; page: string }> {
    try {
      const answer = (await this.options.invoke("inf:integrations:sign-in-return", [
        { id: waiting.id, address },
      ])) as InvokeResponse<"inf:integrations:sign-in-return">;
      // Taken once: nothing else reaches the other computer through here.
      if (answer.status === 200) {
        waiting.server?.close();
        waiting.server = null;
      }
      return answer;
    } catch (refusal) {
      // Out of reach, or no longer waiting: Settings asks for the address.
      if (this.signInReturn === waiting && waiting.caught) {
        waiting.caught = false;
        this.options.changed();
      }
      return { status: 502, page: returnLostPage((refusal as Error).message) };
    }
  }

  signInEnded(payload: unknown): void {
    const ended = signInEndedSchema.safeParse(payload);
    if (!ended.success || this.signInReturn?.id !== ended.data.id) return;
    this.endSignInReturn();
  }

  endSignInReturn(): void {
    const waiting = this.signInReturn;
    if (!waiting) return;
    this.signInReturn = null;
    waiting.server?.close();
    waiting.server?.closeAllConnections();
    this.options.changed();
  }
}

/**
 * The page the browser shows when its return could not reach the first
 * mate's computer: what happened, and the way through Settings.
 */
function returnLostPage(why: string): string {
  const words = `${why} If Infinitary is still waiting, copy this page's address and paste it in Settings, Integrations.`;
  const escaped = words.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<!doctype html><meta charset="utf-8"><title>Infinitary</title><body style="font:15px system-ui;margin:3em">${escaped}</body>`;
}
