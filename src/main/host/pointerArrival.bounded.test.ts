import type { HostBrowserInput, HostPageEvents } from "@core/host";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AskGrants, type ProtocolPage, protocolCommands, protocolState } from "./pageProtocol";

/**
 * One rule of docs/task-browser.md, "Pictures for a small view", over every
 * case up to a bound, on the real inputs, still and frame lookup with a
 * stand-in for the browser. Intent, INF-21332: a press on the page a moment
 * after a still went to another site's frame, at half its place, so two
 * batches' checks heard one press too few.
 *
 * The rule: around a sharp still, every press, release and wheel reaches the
 * document the page shows under it, at that place, the inputs keep the order
 * they were given in, and no move between them lets go of a held button.
 */

type Point = { x: number; y: number };
/** A frame from another site: where the document around it shows it. */
type Frame = {
  id: string;
  parent?: string;
  left: number;
  top: number;
  width: number;
  height: number;
};

const SIZE = { width: 1280, height: 800 };
/** The two frames a still waits for once it was taken. */
const FRAMES_MS = 30;
const BODY_NODE = 1;

const SHOP: Frame = { id: "shop", left: 0, top: 100, width: 400, height: 300 };
const BANK: Frame = { id: "bank", parent: "shop", left: 50, top: 60, width: 200, height: 100 };
const WHOLE: Frame = { id: "whole", left: 0, top: 0, ...SIZE };

const press = ({ x, y }: Point): HostBrowserInput[] => [
  { kind: "pointer", type: "down", x, y, button: "left", clickCount: 1, modifiers: 0 },
  { kind: "pointer", type: "up", x, y, button: "left", clickCount: 1, modifiers: 0 },
];
const drag = (from: Point, to: Point): HostBrowserInput[] => [
  { kind: "pointer", type: "down", ...from, button: "left", clickCount: 1, modifiers: 0 },
  { kind: "pointer", type: "move", ...to, button: "left", clickCount: 0, modifiers: 0 },
  { kind: "pointer", type: "up", ...to, button: "left", clickCount: 1, modifiers: 0 },
];
const wheel = (at: Point): HostBrowserInput => ({
  kind: "wheel",
  ...at,
  deltaX: 0,
  deltaY: 120,
  modifiers: 0,
});
const escapeKey: HostBrowserInput = {
  kind: "key",
  type: "down",
  key: "Escape",
  code: "Escape",
  keyCode: 27,
  modifiers: 0,
};

// Drawn twice its size, the page shows the shop's frame at the first point,
// itself at the second and the shop's at the third.
const ON_PAGE = { x: 600, y: 450 };
const IN_SHOP = { x: 30, y: 140 };
const IN_BANK = { x: 100, y: 200 };

/** The captain's inputs or the crewmate's click, given at once, and what each document hears of them, typed from where the frames sit. */
const SCENES: {
  frames: Frame[];
  given: (HostBrowserInput | { click: Point })[];
  heard: string[];
}[] = [
  {
    frames: [SHOP, BANK],
    given: press(ON_PAGE),
    heard: ["page mousePressed 600,450", "page mouseReleased 600,450"],
  },
  {
    frames: [SHOP, BANK],
    given: press(IN_SHOP),
    heard: ["shop mousePressed 30,40", "shop mouseReleased 30,40"],
  },
  {
    frames: [SHOP, BANK],
    given: press(IN_BANK),
    heard: ["bank mousePressed 50,40", "bank mouseReleased 50,40"],
  },
  {
    frames: [WHOLE],
    given: press(ON_PAGE),
    heard: ["whole mousePressed 600,450", "whole mouseReleased 600,450"],
  },
  {
    frames: [SHOP, BANK],
    given: [{ click: IN_SHOP }],
    heard: ["shop mousePressed 30,40", "shop mouseReleased 30,40"],
  },
  {
    frames: [SHOP, BANK],
    given: drag(IN_SHOP, ON_PAGE),
    heard: ["shop mousePressed 30,40", "page mouseReleased 600,450"],
  },
  {
    frames: [SHOP, BANK],
    given: [...press(ON_PAGE), escapeKey, ...press(IN_BANK)],
    heard: [
      "page mousePressed 600,450",
      "page mouseReleased 600,450",
      "Escape",
      "bank mousePressed 50,40",
      "bank mouseReleased 50,40",
    ],
  },
  {
    frames: [SHOP, BANK],
    given: [wheel(IN_SHOP), escapeKey, ...press(ON_PAGE)],
    heard: [
      "shop mouseWheel 30,40",
      "Escape",
      "page mousePressed 600,450",
      "page mouseReleased 600,450",
    ],
  },
];

type Timing = {
  /** How long a screenshot takes. */
  shotMs: number;
  /** How long after it the browser still finds the document under the pointer in the page drawn at the still's scale. */
  lagMs: number;
  /** Between a command and its answer. */
  answerMs: number;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
});
afterEach(() => {
  vi.useRealTimers();
});

const after = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A page with frames from other sites, in a browser that sends the pointer as
 * Chrome 159 did: into the frame its last drawn layout has under the point,
 * at the place that layout gives it there, while the page's own document
 * always hears the point itself. Each document runs what it is asked to.
 */
async function framedPage(frames: readonly Frame[], { shotMs, lagMs, answerMs }: Timing) {
  let scale = 1;
  let pointerIn: string | undefined;
  let held = 0;
  const heard: string[] = [];
  const letGo: string[] = [];
  const listening = new Map<string | undefined, Set<(event: object) => void>>();
  const promises = new Map<string, Promise<unknown>>();
  const nodeOf = (frame: Frame) => frames.indexOf(frame) + 10;
  const inside = ({ left, top, width, height }: Frame, { x, y }: Point) =>
    x >= left && x < left + width && y >= top && y < top + height;
  const shownIn = (document: string | undefined, at: Point) =>
    frames.find((frame) => frame.parent === document && inside(frame, at));

  const reach = (at: Point): { document: string | undefined; x: number; y: number } => {
    let document: string | undefined;
    let point = { x: at.x / scale, y: at.y / scale };
    for (;;) {
      const next = shownIn(document, point);
      if (!next) return document ? { document, ...point } : { document, ...at };
      document = next.id;
      point = { x: point.x - next.left, y: point.y - next.top };
    }
  };
  const pointer = (params: Record<string, unknown>): void => {
    const { document, x, y } = reach({ x: Number(params.x), y: Number(params.y) });
    pointerIn = document;
    if (params.type === "mouseMoved") {
      if (Number(params.buttons ?? 0) !== held) letGo.push(`${params.buttons} while ${held} held`);
      for (const listener of listening.get(document) ?? []) listener({ clientX: x, clientY: y });
      return;
    }
    if (params.type === "mousePressed") held = 1;
    if (params.type === "mouseReleased") held = 0;
    heard.push(`${document ?? "page"} ${params.type} ${x},${y}`);
  };
  const run = (expression: string, document: string | undefined): unknown => {
    const mine = listening.get(document) ?? new Set();
    listening.set(document, mine);
    const promise = new Function("addEventListener", "AbortSignal", `return ${expression}`)(
      (_type: string, listener: (event: object) => void, { signal }: { signal: Promise<void> }) => {
        mine.add(listener);
        void signal.then(() => mine.delete(listener));
      },
      { timeout: after },
    );
    const objectId = `promise-${promises.size}`;
    promises.set(objectId, promise);
    return { result: { objectId } };
  };
  const answer = async (
    method: string,
    params: Record<string, unknown>,
    document: string | undefined,
  ): Promise<unknown> => {
    const expression = String(params.expression);
    if (method === "Input.dispatchMouseEvent") pointer(params);
    if (method === "Input.dispatchKeyEvent") heard.push(String(params.key));
    const asked =
      method === "Runtime.evaluate" && expression.includes("mousemove")
        ? run(expression, document)
        : undefined;
    if (method === "Page.captureScreenshot") {
      await after(shotMs / 2);
      scale = 2;
      await after(shotMs / 2);
      void after(lagMs).then(() => {
        scale = 1;
      });
    }
    if (expression.includes("requestAnimationFrame")) await after(FRAMES_MS);
    if (method === "Runtime.awaitPromise") await promises.get(String(params.promiseObjectId));
    if (answerMs > 0) await after(answerMs);
    const owner = frames.find((frame) => frame.id === params.frameId);
    switch (method) {
      case "Page.captureScreenshot":
        return { data: "sharp" };
      case "Page.getLayoutMetrics":
        return {
          cssVisualViewport: { pageX: 0, pageY: 0 },
          cssLayoutViewport: { pageX: 0, pageY: 0 },
        };
      case "DOM.getNodeForLocation": {
        const shown = shownIn(document, { x: Number(params.x), y: Number(params.y) });
        return { backendNodeId: shown ? nodeOf(shown) : BODY_NODE };
      }
      case "DOM.describeNode":
        return { node: { frameId: frames[Number(params.backendNodeId) - 10]?.id } };
      case "DOM.getFrameOwner":
        return { backendNodeId: owner && nodeOf(owner) };
      case "DOM.getBoxModel": {
        const { left, top, width, height } = frames[Number(params.backendNodeId) - 10] ?? WHOLE;
        const [right, bottom] = [left + width, top + height];
        const quad = [left, top, right, top, right, bottom, left, bottom];
        return { model: { content: quad, border: quad, width, height } };
      }
      default:
        return (
          asked ?? { result: { value: expression.includes(":hover") && pointerIn === document } }
        );
    }
  };
  const shared: ProtocolPage = {
    sendTo: async <T>(method: string, params: Record<string, unknown> = {}, session?: string) =>
      (await answer(method, params, session)) as T,
    events: new Proxy({} as HostPageEvents, { get: () => () => undefined }),
    onRefused: () => undefined,
    allow: () => false,
    grants: new AskGrants(async () => undefined),
    alive: () => true,
    url: () => "https://merchant.example/",
    clipboard: {
      readText: () => "",
      keep: () => undefined,
      clear: () => undefined,
      empty: () => true,
    },
  };
  const state = protocolState(shared, SIZE);
  for (const { id, parent } of frames) {
    void state.frames.onEvent(
      "Target.attachedToTarget",
      { sessionId: id, targetInfo: { type: "iframe", targetId: id } },
      parent,
    );
  }
  await vi.advanceTimersByTimeAsync(10_000);
  expect(state.frames.sessions()).toHaveLength(frames.length);
  return { heard, letGo, commands: protocolCommands(shared, state) };
}

it("sends every press, release and wheel around a still where the page shows it, in the order given", async () => {
  let cases = 0;
  const TIMES = [0, 10, 45, 80, 100, 130, 400, 1_100];
  const ANSWERS = [0, 4, 400];
  for (const [shotMs, lagMs, answers, times] of [
    [60, 0, ANSWERS, TIMES],
    [60, 15, ANSWERS, TIMES],
    [60, 45, ANSWERS, TIMES],
    [60, 120, ANSWERS, TIMES],
    [60, 400, ANSWERS, TIMES],
    // Longer than an input waits for a still: one given early goes beside it,
    // a second and a half from its start at most.
    [1_200, 0, [0, 4], TIMES],
    [1_200, 200, [0, 4], TIMES],
    [1_200, 400, [0, 4], [400, 1_100, 1_300]],
  ] as const)
    for (const answerMs of answers)
      for (const givenAt of times)
        for (const { frames, given, heard } of SCENES) {
          cases += 1;
          const page = await framedPage(frames, { shotMs, lagMs, answerMs });
          const inputs: Promise<unknown>[] = [];
          const still = page.commands.still();
          await vi.advanceTimersByTimeAsync(givenAt);
          for (const input of given) {
            inputs.push(
              "click" in input ? page.commands.click(input.click) : page.commands.input(input),
            );
          }
          await vi.advanceTimersByTimeAsync(20_000);
          await Promise.all([still, ...inputs]);
          const said = JSON.stringify({ shotMs, lagMs, answerMs, givenAt });
          expect(page.heard, said).toEqual(heard);
          expect(page.letGo, said).toEqual([]);
        }
  expect(cases).toBe((5 * 3 * 8 + 2 * 2 * 8 + 1 * 2 * 3) * 8);
}, 60_000);
