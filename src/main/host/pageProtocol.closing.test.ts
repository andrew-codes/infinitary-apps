import { PassThrough } from "node:stream";
import type { HostPageEvents } from "@core/host";
import { describe, expect, it } from "vitest";
import { CdpPipe } from "./chrome/cdpPipe";
import { AskGrants, type ProtocolPage, protocolCommands, protocolState } from "./pageProtocol";

/**
 * An input whose page closes itself on it. Intent: on a hosted Mac, a press
 * on a second page's button that closes that page sometimes never came back,
 * so whoever pressed it waited until their own limit though the press had
 * landed. The rule: an action answers as done once an input of its own
 * closed the page, whether or not Chrome answered that input first, and
 * sends nothing more; one on a page already gone fails.
 *
 * The page runs over the real pipe, against a stand-in of Chrome that drops
 * the page's session at one of the action's inputs, as a hosted Mac's did.
 */

const SESSION = "S1";
const POINT = { x: 40, y: 20 };

type Page = ReturnType<typeof protocolCommands>;
const ACTIONS: Record<string, { run: (page: Page) => Promise<unknown>; inputs: string[] }> = {
  click: { run: (page) => page.click(POINT), inputs: ["mousePressed", "mouseReleased"] },
  press: { run: (page) => page.press("Enter"), inputs: ["keyDown", "keyUp"] },
  "typed text": { run: (page) => page.insertText("ok"), inputs: ["Input.insertText"] },
  drag: {
    run: (page) => page.drag(1, 2),
    inputs: ["mousePressed", ...Array<string>(12).fill("mouseMoved"), "mouseReleased"],
  },
  "captain's release": {
    run: (page) =>
      page.input({
        kind: "pointer",
        type: "up",
        ...POINT,
        button: "left",
        clickCount: 1,
        modifiers: 0,
      }),
    inputs: ["mouseReleased"],
  },
};

/** The page over a pipe whose Chrome closes it at the action's input `at`, answering that input first or never. */
function closingPage(at: number, answersFirst: boolean) {
  const toChrome = new PassThrough();
  const fromChrome = new PassThrough();
  const pipe = new CdpPipe(toChrome, fromChrome);
  const inputs: string[] = [];
  let alive = true;
  const tell = (message: object) => fromChrome.write(`${JSON.stringify(message)}\0`);
  pipe.on((method) => {
    if (method === "Target.detachedFromTarget") alive = false;
  });
  const close = () =>
    tell({ method: "Target.detachedFromTarget", params: { sessionId: SESSION, targetId: "T" } });
  toChrome.on("data", (chunk: Buffer) => {
    for (const text of chunk.toString("utf8").split("\0").filter(Boolean)) {
      const { id, method, params } = JSON.parse(text) as {
        id: number;
        method: string;
        params: { type?: string };
      };
      if (!alive) {
        tell({ id, error: { code: -32001, message: "Session with given id not found." } });
        continue;
      }
      // A pointer's moves before its press only aim it.
      const acts =
        method.startsWith("Input.") && (inputs.length > 0 || params.type !== "mouseMoved");
      if (acts) inputs.push(params.type ?? method);
      const closes = acts && inputs.length === at + 1;
      if (!closes || answersFirst) {
        tell({ id, result: { quads: [[0, 0, 20, 0, 20, 20, 0, 20]] } });
      }
      if (closes) close();
    }
  });
  const shared: ProtocolPage = {
    sendTo: (method, params, to) => pipe.send(method, params ?? {}, to ?? SESSION),
    events: new Proxy({} as HostPageEvents, { get: () => () => undefined }),
    onRefused: () => undefined,
    allow: () => false,
    grants: new AskGrants(),
    alive: () => alive,
    url: () => "https://bank.example/check",
    clipboard: { readText: () => "", keep: () => undefined, clear: () => {}, empty: () => true },
  };
  return {
    page: protocolCommands(shared, protocolState(shared, { width: 800, height: 600 })),
    inputs,
    close,
  };
}

describe("a page that closes itself on an input", () => {
  for (const [name, action] of Object.entries(ACTIONS)) {
    it(`answers a ${name} as done at each input it can close on, and sends nothing after`, async () => {
      for (const answersFirst of [false, true]) {
        for (const at of action.inputs.keys()) {
          const { page, inputs } = closingPage(at, answersFirst);
          await action.run(page);
          expect(inputs).toEqual(action.inputs.slice(0, at + 1));
        }
      }
    });

    // A click and a drag aim the pointer first, and that already fails there.
    if (action.inputs.length > 1 && action.inputs[0] === "mousePressed") continue;
    it(`fails a ${name} on a page already gone`, async () => {
      const { page, inputs, close } = closingPage(-1, false);
      close();
      await new Promise((resolve) => setImmediate(resolve));
      await expect(action.run(page)).rejects.toThrow("Session with given id not found.");
      expect(inputs).toEqual([]);
    });
  }
});
