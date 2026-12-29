/**
 * Which document made each request a Chrome page pauses (docs/task-browser.md,
 * "A program on the browser's computer"). Chrome pauses a request in its own
 * browser process, while the page's process tells of the documents it loads
 * and the requests they make, and nothing orders the two: a new page's first
 * request can come before the page's own navigation, when the address the
 * page rests on is still the last page's. Read off that address, one page's
 * Allow once would reach the next page.
 *
 * So a request's maker is read off the event the page's own process tells of
 * it (`Network.requestWillBeSent`), which names the document's loader and
 * always follows that document's own navigation, since one process tells of
 * both in order. A request Chrome sent an origin with is judged by that at
 * once; any other whose event has not come waits for it.
 *
 * Chrome sends a request it still holds on its way when its page's session
 * ends, so what waits is answered before the app closes the page. What still
 * waits when a site closes its own page is judged at the browser
 * (`computerCalls.ts`).
 */

/**
 * How long a paused request waits for the page's word on who made it: on a
 * busy computer the word comes late. What a page sends as it leaves is never
 * told of, and Chrome pauses it with no `networkId`, so it does not wait. The
 * icon of a page left before it loads can wait in full; nothing needs it.
 */
export const MAKER_WAIT_MS = 5_000;

type Params = Record<string, unknown>;
/** A document by the address its requests are judged by; none for one with no site of its own. */
type Document = { address: string | undefined };

const siteOrigin = (address: unknown): string | undefined => {
  const origin = typeof address === "string" ? URL.parse(address)?.origin : undefined;
  return origin && origin !== "null" ? origin : undefined;
};

/**
 * The origin Chrome itself put on a request, which no page can set: whether
 * it did, and which site, none for a document with no site of its own.
 */
function sentOrigin(params: Params): { site: string | undefined } | undefined {
  const headers = (params.request as { headers?: Record<string, string> } | undefined)?.headers;
  const name = Object.keys(headers ?? {}).find((each) => each.toLowerCase() === "origin");
  return name === undefined ? undefined : { site: siteOrigin(headers?.[name]) };
}

export class RequestMakers {
  /** The page's own document now; none before Chrome told of one. */
  private current: Document | undefined;
  /** The documents told of, by loader, with the frame each is in. */
  private readonly documents = new Map<string, Document & { frame: string }>();
  /** For each frame under the page, the page's document it was made in. */
  private readonly framePages = new Map<string, Document | undefined>();
  /** Each worker's session, by its own script's site. */
  private readonly workers = new Map<string, string | undefined>();
  /** The maker of each request told of; `sent` when only the request itself says. */
  private readonly told = new Map<string, { address: string | undefined; sent?: true }>();
  /** What waits for a request or a frame to be told of, by its id. */
  private readonly waiting = new Map<string, Set<() => void>>();
  private closed = false;

  constructor(private readonly top: string) {}

  /** A worker, by its own script's address. */
  worker(session: string, address: string | undefined): void {
    this.workers.set(session, siteOrigin(address));
  }

  onEvent(method: string, params: Params, session: string): void {
    if (method === "Network.requestWillBeSent") {
      this.sent(params, session);
    } else if (method === "Network.loadingFinished" || method === "Network.loadingFailed") {
      this.told.delete(String(params.requestId));
    } else if (method === "Page.frameNavigated") {
      this.navigated(params.frame as Parameters<RequestMakers["navigated"]>[0]);
    } else if (method === "Page.navigatedWithinDocument") {
      if (params.frameId === this.top && this.current) this.current.address = String(params.url);
    } else if (method === "Page.frameAttached") {
      const parent = String(params.parentFrameId);
      const frame = String(params.frameId);
      this.framePages.set(frame, parent === this.top ? this.current : this.framePages.get(parent));
      this.tell(frame);
    } else if (method === "Page.frameDetached" && params.reason !== "swap") {
      // A frame Chrome moves to another process is detached with `swap` and runs on.
      const frame = String(params.frameId);
      if (frame === this.top) return;
      this.framePages.delete(frame);
      this.forget(frame);
    } else if (method === "Target.detachedFromTarget") {
      this.workers.delete(String(params.sessionId));
    }
  }

  /**
   * Answer with the address a paused request is judged by: for a frame's own
   * document, its page's; for any other, the document or worker that made it,
   * a page's by its address and a frame's or worker's by its site. At once
   * when that is known or Chrome sent its site as the origin, otherwise once
   * Chrome tells of it. One Chrome never tells of is judged by no address.
   */
  judge(params: Params, session: string, answer: (address: string | undefined) => void): void {
    const known = this.read(params, session);
    if (known) {
      answer(known.address);
      return;
    }
    const frame = params.resourceType === "Document";
    const site = frame ? undefined : sentOrigin(params)?.site;
    if (site || this.closed || (!frame && params.networkId === undefined)) {
      answer(site);
      return;
    }
    const key = String(frame ? params.frameId : params.networkId);
    const waits = this.waiting.get(key) ?? new Set();
    this.waiting.set(key, waits);
    const settle = (): void => {
      clearTimeout(timer);
      waits.delete(settle);
      if (waits.size === 0) this.waiting.delete(key);
      answer(this.read(params, session)?.address);
    };
    const timer = setTimeout(settle, MAKER_WAIT_MS);
    waits.add(settle);
  }

  /** The page is closing or gone: what still waits is answered by what is known now. */
  close(): void {
    this.closed = true;
    for (const key of [...this.waiting.keys()]) this.tell(key);
  }

  private read(params: Params, session: string): Document | undefined {
    if (params.resourceType === "Document") {
      const frame = String(params.frameId);
      return this.framePages.has(frame)
        ? { address: this.framePages.get(frame)?.address }
        : undefined;
    }
    if (this.workers.has(session)) return { address: this.workers.get(session) };
    const told = this.told.get(String(params.networkId));
    if (!told?.sent) return told;
    const origin = sentOrigin(params);
    return origin ? { address: origin.site } : told;
  }

  private sent(params: Params, session: string): void {
    const id = String(params.requestId);
    const document = this.documents.get(String(params.loaderId));
    if (this.workers.has(session)) {
      this.told.set(id, { address: this.workers.get(session) });
    } else if (document) {
      this.told.set(id, { address: document.address });
    } else if (params.loaderId) {
      // The page's first document can be one it had before its events were
      // heard, and only that one was never told of. A request the browser
      // itself makes names its own address as its document.
      const first = params.frameId === this.top && !this.current;
      const own = params.documentURL === (params.request as { url?: string } | undefined)?.url;
      this.told.set(id, { address: first && !own ? siteOrigin(params.documentURL) : undefined });
    } else {
      // Chrome's own part of a page's request has no loader: the check before
      // a call to another site, which carries its maker's origin, and a
      // worker's script, which is always of its maker's site.
      this.told.set(id, { address: siteOrigin(params.documentURL), sent: true });
    }
    this.tell(id);
  }

  private navigated(frame: {
    id: string;
    loaderId?: string;
    url: string;
    urlFragment?: string;
    unreachableUrl?: string;
    securityOrigin?: string;
  }): void {
    const top = frame.id === this.top;
    // Chrome's own page for a load that failed is no document of the site's.
    const address = frame.unreachableUrl
      ? undefined
      : top
        ? `${frame.url}${frame.urlFragment ?? ""}`
        : siteOrigin(frame.securityOrigin);
    const document = { frame: frame.id, address };
    // A last request of the document before can be told of after this one.
    this.forget(frame.id, 1);
    if (frame.loaderId) this.documents.set(frame.loaderId, document);
    if (top) this.current = document;
  }

  /** Forget a frame's documents but the last `keep`. */
  private forget(frame: string, keep = 0): void {
    const loaders = [...this.documents].filter(([, each]) => each.frame === frame);
    for (const [loader] of loaders.slice(0, loaders.length - keep)) this.documents.delete(loader);
  }

  private tell(key: string): void {
    for (const settle of [...(this.waiting.get(key) ?? [])]) settle();
  }
}
