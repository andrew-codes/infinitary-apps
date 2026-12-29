import type { HostPageEvents } from "@core/host";
import { describe, expect, it } from "vitest";
import { AskGrants, type ProtocolPage, protocolCommands, protocolState } from "./pageProtocol";

/**
 * A drag presses its item where the page has it now. Intent, INF-18103: on
 * hosted Linux, moving the pointer to an item closed the menu above it, the
 * item moved up by the menu's height, and the drag pressed where it had been,
 * though the crewmate was told it was done.
 *
 * The browser is a stand-in that answers a box from its document's last
 * layout, as Chromium did there: a hidden page may not draw for a second, and
 * only reading a box from inside the page, or scrolling to an element, lays
 * it out sooner. The menu closes at the first pointer move.
 */

const SOURCE = 1;
const TARGET = 2;
const FRAME_OWNER = 3;
const MENU = 46;
/** Each element's place in its own document with the menu closed: left, top, width, height. */
const BOXES: Record<number, [number, number, number, number]> = {
  [SOURCE]: [20, 100, 100, 40],
  [TARGET]: [220, 100, 100, 40],
  [FRAME_OWNER]: [0, 200, 600, 300],
};
/** What a frame's own place adds to a point in it. */
const FRAME_TOP = 200;

type Doc = "page" | "frame";
type Case = { items: Doc; menu: Doc; pressed: { x: number; y: number }; droppedAt: number };

async function drag({ items, menu }: Case) {
  const inputs: { type: string; x: number; y: number }[] = [];
  let open = true;
  const pushed = (doc: Doc) => (open && doc === menu ? MENU : 0);
  const laidOut: Record<Doc, number> = { page: pushed("page"), frame: pushed("frame") };
  const shared: ProtocolPage = {
    sendTo: async <T>(method: string, params: Record<string, unknown> = {}, session?: string) => {
      const doc: Doc = session ? "frame" : "page";
      const corners = () => {
        const [x, y, width, height] = BOXES[Number(params.backendNodeId)] ?? [0, 0, 0, 0];
        const top = y + laidOut[doc];
        return [x, top, x + width, top, x + width, top + height, x, top + height];
      };
      const answer = (): unknown => {
        switch (method) {
          case "Input.dispatchMouseEvent":
            open = false;
            inputs.push(params as (typeof inputs)[number]);
            return {};
          case "DOM.resolveNode":
            return { object: { objectId: "element" } };
          case "DOM.scrollIntoViewIfNeeded":
          case "Runtime.callFunctionOn":
            laidOut[doc] = pushed(doc);
            return {};
          case "DOM.getFrameOwner":
            return { backendNodeId: FRAME_OWNER };
          case "DOM.getBoxModel":
            return { model: { content: corners() } };
          case "DOM.getContentQuads":
            return { quads: [corners()] };
          case "Page.getLayoutMetrics":
            return { cssVisualViewport: { pageX: 0, pageY: 0 } };
          case "DOM.getNodeForLocation":
            return { backendNodeId: items === "frame" ? FRAME_OWNER : SOURCE };
          case "Runtime.evaluate":
            return { result: { value: true } };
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
  const session = items === "frame" ? "frame" : undefined;
  if (session) {
    await state.frames.onEvent(
      "Target.attachedToTarget",
      { sessionId: session, targetInfo: { type: "iframe", targetId: session } },
      undefined,
    );
  }
  const ref = (node: number) => state.frames.targetOf(node, session);
  expect(await protocolCommands(shared, state).drag(ref(SOURCE), ref(TARGET))).toBe(true);
  const at = (type: string) => inputs.find((input) => input.type === type);
  return { pressed: at("mousePressed"), released: at("mouseReleased") };
}

describe("a drag whose first pointer move closes a menu", () => {
  it.each<Case>([
    { items: "page", menu: "page", pressed: { x: 70, y: 120 }, droppedAt: 270 },
    {
      items: "frame",
      menu: "frame",
      pressed: { x: 70, y: FRAME_TOP + 120 },
      droppedAt: 270,
    },
    { items: "frame", menu: "page", pressed: { x: 70, y: FRAME_TOP + 120 }, droppedAt: 270 },
  ])("takes an item in the $items from where a menu in the $menu left it", async (each) => {
    const { pressed, released } = await drag(each);
    expect(pressed).toMatchObject(each.pressed);
    expect(released).toMatchObject({ x: each.droppedAt, y: each.pressed.y });
  });
});
