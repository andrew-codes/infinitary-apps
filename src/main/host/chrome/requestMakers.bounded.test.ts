import { decidePageRequest } from "@core/browser/destinations";
import type { HostPageEvents } from "@core/host";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CdpPipe } from "./cdpPipe";
import { type ChromePage, type ChromePageInput, driveChromePage } from "./chromePage";
import { MAKER_WAIT_MS } from "./requestMakers";

/**
 * Intent: the captain's Allow once for a program on this computer
 * (docs/task-browser.md, "A program on the browser's computer") is given to
 * one page, so it must reach every call of that page and none of another's.
 * On Linux under load Chrome paused a page's first call before telling of
 * the page itself, and the call was judged by the address before it.
 *
 * Chrome pauses a call in its own process, while the page's process tells of
 * its documents and calls in order. Nothing orders the two, so each case
 * runs every order of the two streams through the real page. The events are
 * Chrome 159's own, as a move between two sites showed them, cut to the
 * fields the page reads.
 */

const TOP = "7CA46007D8BF0326ABD7FADB869F32BD";
const FRAME = "4889A9D4D43BE54CBBF0F1FA886684F1";
const PAGE = "page-session";
const PROGRAM = "http://127.0.0.1:8769";
const ALLOWED = "https://login.example.com";
const OTHER = "https://ads.example.net";

type Event = [method: string, params: Record<string, unknown>, session?: string];

const commit = (frame: string, site: string, loaderId: string): Event => [
  "Page.frameNavigated",
  { frame: { id: frame, loaderId, url: `${site}/page`, securityOrigin: site } },
];
const attach = (frame: string, parentFrameId: string): Event => [
  "Page.frameAttached",
  { frameId: frame, parentFrameId },
];
const sends = (id: string, frameId: string, loaderId: string, documentURL: string): Event => [
  "Network.requestWillBeSent",
  {
    requestId: id,
    frameId,
    loaderId,
    documentURL,
    type: "Image",
    request: { url: PROGRAM, method: "GET" },
  },
];
/**
 * A paused call, named by its path; an image's call carries no origin, and
 * one its page made as it left has no `networkId`.
 */
const pauses = (
  id: string,
  frameId: string,
  over: { resourceType?: string; origin?: string; leaving?: true } = {},
): Event => [
  "Fetch.requestPaused",
  {
    requestId: `paused-${id}`,
    ...(over.leaving ? {} : { networkId: id }),
    frameId,
    resourceType: over.resourceType ?? "Image",
    request: {
      url: `${PROGRAM}/${id}`,
      method: "GET",
      headers: over.origin ? { Origin: over.origin } : {},
    },
  },
];

/** Every way to merge the two streams, each keeping its own order. */
function* orders(page: Event[], browser: Event[]): Generator<Event[]> {
  const [told, ...laterTold] = page;
  const [paused, ...laterPaused] = browser;
  if (!told || !paused) {
    yield [...page, ...browser];
    return;
  }
  for (const rest of orders(laterTold, browser)) yield [told, ...rest];
  for (const rest of orders(page, laterPaused)) yield [paused, ...rest];
}

/** The page's answer to each call after one order: whether it reached the program. */
async function answers(
  events: Event[],
  reached: string[] = [],
  until: "told" | "now" | "closed" = "told",
): Promise<Record<string, boolean>> {
  const answered: Record<string, boolean> = {};
  const pipe = {
    send: async (method: string, params: Record<string, unknown> = {}) => {
      const id = String(params.requestId).replace("paused-", "");
      if (method === "Fetch.continueRequest" || method === "Fetch.failRequest") {
        if (id in answered) throw new Error(`${id} was answered twice`);
        answered[id] = method === "Fetch.continueRequest";
      }
      return {};
    },
  } as unknown as CdpPipe;
  const page: ChromePage = await driveChromePage({
    pipe,
    sessionId: PAGE,
    targetId: TOP,
    events: new Proxy({}, { get: () => () => undefined }) as unknown as HostPageEvents,
    open: {
      allow: (request: Parameters<typeof decidePageRequest>[0]) =>
        decidePageRequest(
          request,
          new Set(),
          new Set(reached),
          undefined,
          undefined,
          undefined,
          new Set([`${ALLOWED}:443 ${PROGRAM}`]),
        ).allowed,
      onRefused: () => undefined,
    },
    viewport: { width: 1280, height: 800 },
    pictureFromStream: false,
    claims: () => false,
    showWindow: async () => undefined,
    close: () => undefined,
  } as unknown as ChromePageInput);
  for (const [method, params, session] of events) page.message(method, params, session ?? PAGE);
  if (until === "now") {
    const now = { ...answered };
    page.gone("closed");
    return now;
  }
  if (until === "closed") {
    // Chrome sends on what is still unanswered once the page's session ends.
    page.page.close();
    for (const [method, params] of events) {
      const id = String(params.requestId).replace("paused-", "");
      if (method === "Fetch.requestPaused") answered[id] ??= true;
    }
    return answered;
  }
  await vi.advanceTimersByTimeAsync(MAKER_WAIT_MS);
  page.gone("closed");
  return answered;
}

async function everyOrder(
  page: Event[],
  browser: Event[],
  expected: Record<string, boolean>,
  reached?: string[],
): Promise<void> {
  const wrong = new Set<string>();
  for (const order of orders(page, browser)) {
    const got = await answers(order, reached);
    for (const [id, reaches] of Object.entries(expected)) {
      if (got[id] !== reaches) {
        const names = order.map(([method, params]) => `${method} ${params.networkId ?? ""}`);
        wrong.add(`${id} ${got[id] ? "reached" : "did not reach"} it: ${names.join(", ")}`);
      }
    }
  }
  expect([...wrong].slice(0, 5)).toEqual([]);
}

describe("who made a page's call to a program, in every order Chrome can tell of it", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("lets each call of the allowed page through and none of the page before or after it", async () => {
    await everyOrder(
      [
        commit(TOP, OTHER, "L1"),
        sends("before", TOP, "L1", `${OTHER}/page`),
        commit(TOP, ALLOWED, "L2"),
        sends("allowed", TOP, "L2", `${ALLOWED}/page`),
        commit(TOP, OTHER, "L3"),
        sends("after", TOP, "L3", `${OTHER}/page`),
      ],
      [pauses("before", TOP), pauses("allowed", TOP), pauses("after", TOP)],
      { before: false, allowed: true, after: false },
    );
  });

  it("keeps a frame's calls to the document in it as the frame moves between sites", async () => {
    await everyOrder(
      [
        commit(TOP, ALLOWED, "L1"),
        attach(FRAME, TOP),
        commit(FRAME, ALLOWED, "F1"),
        sends("own-site", FRAME, "F1", `${ALLOWED}/page`),
        commit(FRAME, OTHER, "F2"),
        sends("other-site", FRAME, "F2", `${OTHER}/page`),
      ],
      [pauses("own-site", FRAME), pauses("other-site", FRAME)],
      { "own-site": true, "other-site": false },
    );
  });

  it("refuses what the last page sends as it leaves, which Chrome never tells of, unless its own origin is allowed", async () => {
    await everyOrder(
      [
        commit(TOP, OTHER, "L1"),
        commit(TOP, ALLOWED, "L2"),
        sends("first", TOP, "L2", `${ALLOWED}/page`),
      ],
      [
        pauses("leaving-image", TOP, { resourceType: "Ping", leaving: true }),
        pauses("leaving-beacon", TOP, { resourceType: "Ping", origin: OTHER, leaving: true }),
        pauses("first", TOP),
      ],
      { "leaving-image": false, "leaving-beacon": false, first: true },
    );
    await everyOrder(
      [commit(TOP, ALLOWED, "L1"), commit(TOP, OTHER, "L2")],
      [pauses("leaving-beacon", TOP, { resourceType: "Ping", origin: ALLOWED, leaving: true })],
      { "leaving-beacon": true },
    );
  });

  it("answers what a page sends as it leaves at once", async () => {
    const leaving = { resourceType: "Ping", leaving: true } as const;
    const got = await answers(
      [
        commit(TOP, OTHER, "L1"),
        commit(TOP, ALLOWED, "L2"),
        pauses("image", TOP, leaving),
        pauses("beacon", TOP, { ...leaving, origin: ALLOWED }),
      ],
      [],
      "now",
    );
    expect(got).toEqual({ image: false, beacon: true });
  });

  it("lets no waiting call of another page through when the app closes the page", async () => {
    const page = [
      commit(TOP, ALLOWED, "L1"),
      commit(TOP, OTHER, "L2"),
      sends("image", TOP, "L2", `${OTHER}/page`),
    ];
    for (const told of [0, 1, 2, 3])
      expect(await answers([...page.slice(0, told), pauses("image", TOP)], [], "closed")).toEqual({
        image: false,
      });
  });

  it("judges a call of a document Chrome never told of by the document its event names", async () => {
    await everyOrder([sends("allowed", TOP, "L0", `${ALLOWED}/page`)], [pauses("allowed", TOP)], {
      allowed: true,
    });
    await everyOrder(
      [
        sends("other", TOP, "L0", `${OTHER}/page`),
        sends("blank", TOP, "L0", "about:blank"),
        sends("browser", TOP, "L0", PROGRAM),
      ],
      [pauses("other", TOP), pauses("blank", TOP), pauses("browser", TOP)],
      { other: false, blank: false, browser: false },
      [PROGRAM],
    );
  });

  it("judges the check before a call to another site by the origin it carries", async () => {
    const check = (id: string): Event => [
      "Network.requestWillBeSent",
      {
        requestId: id,
        loaderId: "",
        documentURL: `${PROGRAM}/${id}`,
        type: "Other",
        request: { url: `${PROGRAM}/${id}`, method: "OPTIONS" },
      },
    ];
    await everyOrder(
      [
        commit(TOP, ALLOWED, "L1"),
        check("allowed"),
        check("no-site"),
        commit(TOP, OTHER, "L2"),
        check("other"),
      ],
      [
        pauses("allowed", TOP, { resourceType: "XHR", origin: ALLOWED }),
        pauses("no-site", TOP, { resourceType: "XHR", origin: "null" }),
        pauses("other", TOP, { resourceType: "XHR", origin: OTHER }),
      ],
      { allowed: true, "no-site": false, other: false },
      [`${PROGRAM}`],
    );
  });

  it("judges a frame's own load by the page the frame was made in", async () => {
    const program = "http://127.0.0.1:8769";
    await everyOrder(
      [
        commit(TOP, program, "L1"),
        attach("frame-of-the-program", TOP),
        commit(TOP, OTHER, "L2"),
        attach("frame-of-the-other", TOP),
      ],
      [
        pauses("program", "frame-of-the-program", { resourceType: "Document" }),
        pauses("other", "frame-of-the-other", { resourceType: "Document" }),
      ],
      { program: true, other: false },
      [program],
    );
  });

  it("judges a worker's calls by its own script's site after its page has moved on", async () => {
    const worker = (id: string, site: string): Event => [
      "Target.attachedToTarget",
      { sessionId: id, targetInfo: { type: "worker", targetId: id, url: `${site}/worker.js` } },
    ];
    const calls = (id: string): Event => [
      "Network.requestWillBeSent",
      {
        requestId: id,
        loaderId: "",
        documentURL: "",
        type: "Fetch",
        request: { url: PROGRAM, method: "GET" },
      },
      id,
    ];
    await everyOrder(
      [
        commit(TOP, ALLOWED, "L1"),
        worker("allowed", ALLOWED),
        calls("allowed"),
        commit(TOP, OTHER, "L2"),
        worker("other", OTHER),
        calls("other"),
      ],
      [pauses("allowed", TOP), pauses("other", TOP)],
      { allowed: true, other: false },
    );
  });
});
