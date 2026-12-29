import type { HostPageEvents } from "@core/host";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskGrants, type ProtocolPage, protocolCommands, protocolState } from "./pageProtocol";

/**
 * A press lands in the document under the pointer. Intent: on a busy hosted
 * Mac, a press on a button in a frame from another site did nothing, so its
 * file never came. A trace showed why: the browser sent the press to the
 * document around the frame, by a layout from before the frame appeared, and
 * only the release to the frame. The rule: a press goes out only once the
 * browser sends the pointer to the frame that is under it, and never waits
 * for a frame that is elsewhere, or behind something. It holds for the
 * captain's own press too (INF-17519): on a hosted Mac, 29 of 223 of those
 * into a frame that had just appeared were lost.
 *
 * The browser is a stand-in that sends the pointer to the page's own
 * document for as many moves as a case says, then to the document under it.
 */

type Doc = "page" | "middle" | "inner" | "beside";
/** Each frame's owner element in the document around it, and its box there. */
const FRAMES = {
  middle: { around: "page", owner: 11, box: [0, 540, 400, 300] },
  inner: { around: "middle", owner: 12, box: [0, 100, 400, 100] },
  beside: { around: "page", owner: 13, box: [500, 500, 100, 100] },
} as const;
/** The page is scrolled down by this much, so its frames show near its top. */
const SCROLLED = 500;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** `covered` puts something of the page's own over all of it; `stale` counts the moves sent astray. */
async function framed(under: Doc, stale: number, covered = false) {
  const pressed: Doc[] = [];
  const asked = new Set<string>();
  let moves = 0;
  const sentTo = (): Doc => (moves > stale ? under : "page");
  const shared: ProtocolPage = {
    sendTo: async <T>(method: string, params: Record<string, unknown> = {}, sessionId = "page") => {
      const answer = (): unknown => {
        const frame = Object.entries(FRAMES).find(([id]) => id === params.frameId)?.[1];
        const boxed = Object.values(FRAMES).find(({ owner }) => owner === params.backendNodeId);
        switch (method) {
          case "Input.dispatchMouseEvent":
            if (params.type === "mouseMoved") moves += 1;
            if (params.type === "mousePressed") pressed.push(sentTo());
            return {};
          case "Page.getLayoutMetrics":
            return {
              cssVisualViewport: { pageX: 0, pageY: sessionId === "page" ? SCROLLED : 0 },
            };
          case "DOM.getFrameOwner":
            return { backendNodeId: frame?.owner };
          case "DOM.getBoxModel": {
            const [x, y, width, height] = boxed?.box ?? [0, 0, 0, 0];
            const top = y - (boxed?.owner === FRAMES.inner.owner ? 0 : SCROLLED);
            const [right, bottom] = [x + width, top + height];
            return { model: { content: [x, top, right, top, right, bottom, x, bottom] } };
          }
          case "DOM.getNodeForLocation": {
            const at = { x: Number(params.x), y: Number(params.y) };
            const hit = Object.values(FRAMES).find(
              ({ around, box: [x, y, width, height] }) =>
                around === sessionId &&
                at.x >= x &&
                at.x < x + width &&
                at.y >= y &&
                at.y < y + height,
            );
            return { backendNodeId: covered || !hit ? 1 : hit.owner };
          }
          case "Runtime.evaluate":
            if (!String(params.expression).includes(":hover")) return {};
            asked.add(sessionId);
            return { result: { value: sentTo() === sessionId } };
          default:
            return {};
        }
      };
      return answer() as T;
    },
    events: new Proxy({} as HostPageEvents, { get: () => () => undefined }),
    onRefused: () => undefined,
    allow: () => false,
    grants: new AskGrants(),
    alive: () => true,
    url: () => "https://shop.example/",
    clipboard: { readText: () => "", keep: () => undefined, clear: () => {}, empty: () => true },
  };
  const state = protocolState(shared, { width: 800, height: 600 });
  for (const [id, { around }] of Object.entries(FRAMES)) {
    await state.frames.onEvent(
      "Target.attachedToTarget",
      { sessionId: id, targetInfo: { type: "iframe", targetId: id } },
      around === "page" ? undefined : around,
    );
  }
  return { page: protocolCommands(shared, state), pressed, asked };
}

type Page = ReturnType<typeof protocolCommands>;
const PRESSES: Record<string, (page: Page, point: { x: number; y: number }) => void> = {
  "a crewmate's click": (page, point) => void page.click(point),
  "the captain's press": (page, point) => {
    for (const type of ["move", "down", "up"] as const)
      void page.input({
        kind: "pointer",
        type,
        ...point,
        button: type === "move" ? "none" : "left",
        clickCount: type === "move" ? 0 : 1,
        modifiers: 0,
      });
  },
};

const PLACES: { under: Doc; point: { x: number; y: number } }[] = [
  { under: "page", point: { x: 450, y: 400 } },
  { under: "middle", point: { x: 200, y: 50 } },
  { under: "inner", point: { x: 200, y: 230 } },
  { under: "beside", point: { x: 550, y: 50 } },
];

describe.each(Object.keys(PRESSES))("%s on a page with frames from other sites", (who) => {
  /**
   * Presses a point and lets `ms` pass. It never waits on the press itself:
   * the test's clock is stopped, its own time limit's too, so a press that
   * never came back would hang the run instead of failing it.
   */
  const press = async (page: Page, point: { x: number; y: number }, ms: number): Promise<void> => {
    PRESSES[who]?.(page, point);
    await vi.advanceTimersByTimeAsync(ms);
  };

  it.each(PLACES)(
    "lands in $under, however late the browser sends the pointer there",
    async ({ under, point }) => {
      for (let stale = 0; stale <= 5; stale += 1) {
        const { page, pressed, asked } = await framed(under, stale);
        await press(page, point, 500);
        expect(pressed, `${stale} moves astray`).toEqual([under]);
        expect([...asked]).toEqual(under === "page" ? [] : [under]);
      }
    },
  );

  it("waits for no frame behind something of the page's own", async () => {
    const { page, pressed, asked } = await framed("page", 0, true);
    await press(page, { x: 200, y: 150 }, 0);
    expect(pressed).toEqual(["page"]);
    expect([...asked]).toEqual([]);
  });

  it("presses after a second where the browser never sends the pointer to the frame", async () => {
    const { page, pressed } = await framed("inner", Number.POSITIVE_INFINITY);
    await press(page, { x: 200, y: 150 }, 900);
    expect(pressed).toEqual([]);
    await vi.advanceTimersByTimeAsync(200);
    expect(pressed).toEqual(["page"]);
  });
});
