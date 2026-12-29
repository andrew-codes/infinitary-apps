import { randomBytes } from "node:crypto";
import { isLoopbackHost } from "@core/browser/destinations";
import type { HostBrowserOpen } from "@core/host";
import type { CdpPipe } from "./cdpPipe";
import { type ChromePage, withHeaders } from "./chromePage";

/**
 * Every address on the browser's computer that `isLoopbackHost` names, in
 * Chrome's own pattern words. A pattern reads the whole address, so it also
 * matches some elsewhere (`?from=localhost`), which go straight on.
 */
const LOCAL_ADDRESSES = ["*localhost*", "*127.*", "*[::1]*"];

/** How long a call the core let on is known here: Chrome pauses it again within milliseconds. */
const LET_ON_MS = 60_000;
/** How long after a page closed a call it made is still known as its browser's. */
const CLOSED_PAGE_MS = 60_000;

/**
 * Every call a Chrome's pages make to a program on its computer, paused once
 * more by the browser itself (docs/task-browser.md, "A program on the
 * browser's computer").
 *
 * A page's own session asks the core about each call, and Chrome sends a
 * call on unasked once that session ends: a page that sends one and closes
 * at once would reach any port the connection guard carries. The browser's
 * session outlives every page and pauses a call after the page's, so a call
 * passes here only with a mark its page's session put on it when the core
 * let it on. Each mark is one call's and is taken off here, so no program
 * and no other site ever hears it. A service worker's call takes none and is
 * known by its worker and address, since a worker, unlike a frame, never
 * moves to another site: with a header set on the request for one of its
 * scripts, Chrome would install the worker again at each move to its site
 * and hold the move for a second.
 *
 * A call without a mark is one no page's session was asked about. The core
 * is asked here, naming only the site Chrome itself says sent it: a page
 * that is gone may have rested on another address when it made the call.
 * Two kinds are no page's at all, and only the connection guard judges them:
 * an organization's extension's, and a service worker's own script, which
 * Chrome loads again from the worker's own site to see whether it changed.
 */
export class ComputerCalls {
  /** Random for each Chrome, so a site that reads a header's name learns nothing of the app. */
  private readonly name = `x-${randomBytes(8).toString("hex")}`;
  /** The organization's extensions' pages and workers, by target, which names their frame too. */
  readonly extensions = new Set<string>();
  /** Every service worker, by target, which names the frame of its calls too. */
  readonly serviceWorkers = new Set<string>();
  /** Each call the core let on, by its mark, or by its worker and address. */
  private readonly letOn = new Map<string, { url: string; at: number }>();
  private closedPages: {
    open: HostBrowserOpen;
    page: Pick<ChromePage, "hasFrame">;
    at: number;
  }[] = [];

  constructor(
    private readonly pipe: Pick<CdpPipe, "send">,
    /** The browser whose open page has a frame. */
    private readonly browserOf: (frameId: string) => HostBrowserOpen | undefined,
  ) {}

  /** Before any page exists. A Chrome that refuses is not driven: its pages could pass the core by. */
  async start(): Promise<void> {
    await this.pipe.send("Fetch.enable", {
      patterns: LOCAL_ADDRESSES.map((urlPattern) => ({ urlPattern })),
    });
  }

  /** The core let on a call a page's session paused: the header it goes on with, for one to this computer. */
  readonly mark = (params: Record<string, unknown>): { name: string; value: string }[] => {
    const { url } = params.request as { url: string };
    if (!isLocal(url)) return [];
    this.forgetOld();
    const frameId = String(params.frameId ?? "");
    const worker = this.serviceWorkers.has(frameId);
    const key = worker ? workerCall(frameId, url) : randomBytes(16).toString("hex");
    // A key told again moves to the end, so the oldest stay first.
    this.letOn.delete(key);
    this.letOn.set(key, { url, at: Date.now() });
    return worker ? [] : [{ name: this.name, value: key }];
  };

  /** A worker or an extension's page went. */
  ended(targetId: string): void {
    this.extensions.delete(targetId);
    this.serviceWorkers.delete(targetId);
  }

  /** A page closed: a call it made can still come, and is its browser's. */
  closed(open: HostBrowserOpen, page: Pick<ChromePage, "hasFrame">): void {
    const at = Date.now();
    this.closedPages = this.closedPages.filter((each) => at - each.at < CLOSED_PAGE_MS);
    this.closedPages.push({ open, page, at });
  }

  /** A call the browser's own session paused. */
  paused(params: Record<string, unknown>): void {
    const { url, headers = {} } = params.request as {
      url: string;
      headers?: Record<string, string>;
    };
    this.forgetOld();
    const requestId = String(params.requestId);
    const frameId = String(params.frameId ?? "");
    const sent = new Map(
      Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]),
    );
    const mark = sent.get(this.name);
    const goes =
      !isLocal(url) ||
      this.spend(mark, url) ||
      this.letOn.has(workerCall(frameId, url)) ||
      this.extensions.has(frameId) ||
      isWorkerScript(sent) ||
      this.unasked(url, frameId, sent.get("origin"), params.resourceType === "Document");
    if (!goes) {
      this.answer("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" });
      return;
    }
    this.answer("Fetch.continueRequest", {
      requestId,
      ...(mark === undefined
        ? {}
        : {
            headers: withHeaders(headers, []).filter(
              ({ name }) => name.toLowerCase() !== this.name,
            ),
          }),
    });
  }

  /** A call that ended before Chrome paused it again never comes here. */
  private forgetOld(): void {
    const at = Date.now();
    for (const [key, made] of this.letOn) {
      if (at - made.at < LET_ON_MS) break;
      this.letOn.delete(key);
    }
  }

  /** Whether a mark is this call's own, which it is once. */
  private spend(mark: string | undefined, url: string): boolean {
    if (mark === undefined || this.letOn.get(mark)?.url !== url) return false;
    return this.letOn.delete(mark);
  }

  /** The core's answer to a call no page's session was asked about. */
  private unasked(
    url: string,
    frameId: string,
    origin: string | undefined,
    frame: boolean,
  ): boolean {
    const open =
      this.browserOf(frameId) ?? this.closedPages.find(({ page }) => page.hasFrame(frameId))?.open;
    const page = origin && origin !== "null" ? { page: origin } : {};
    return open?.allow({ url, topLevel: false, frame, ...page }) ?? false;
  }

  private answer(method: string, params: Record<string, unknown>): void {
    // A call that ended meanwhile has nothing left to answer.
    void this.pipe.send(method, params).catch(() => undefined);
  }
}

function workerCall(worker: string, url: string): string {
  return `${worker} ${url}`;
}

function isLocal(url: string): boolean {
  return isLoopbackHost(URL.parse(url)?.hostname ?? "");
}

/**
 * Whether a call is for a service worker's own script, by the header Chrome
 * marks one with. A page can put that header on a call of its own, and then
 * Chrome sends the page's `Origin` too, which it never does with a script's.
 */
function isWorkerScript(sent: ReadonlyMap<string, string>): boolean {
  return sent.get("service-worker") === "script" && !sent.has("origin");
}
