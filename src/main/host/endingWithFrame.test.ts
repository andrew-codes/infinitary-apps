import { describe, expect, it } from "vitest";
import { endingWithFrame } from "./endingWithFrame";
import { focusedField } from "./pageField";
import type { ProtocolPage, ProtocolState } from "./pageProtocol";
import { PageFrames, type SessionSend } from "./taskBrowserFrames";

/**
 * A command to a frame that goes away (docs/task-browser.md, "Pictures for a
 * small view"; the review of outside request #1382's part 1): the reading of
 * the focused field ends with its frame, so a later one runs. The stand-in
 * answers as Electron 43 was measured to: what a session held as it ended is
 * never answered, busy frame or not.
 */

const PAGE_NODE = 7;

function electron() {
  const held: { method: string; sessionId: string }[] = [];
  const send: SessionSend = async <T>(
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string,
  ): Promise<T> => {
    if (sessionId) {
      held.push({ method, sessionId });
      return new Promise<T>(() => undefined);
    }
    if (method === "Runtime.evaluate") return { result: { objectId: "document" } } as T;
    if (method === "DOM.describeNode")
      return { node: { backendNodeId: PAGE_NODE, frameId: "sign-in-frame" } } as T;
    if (String(params.functionDeclaration).includes("activeElement"))
      return { result: { objectId: "iframe" } } as T;
    return { result: { value: null } } as T;
  };
  const reach = endingWithFrame(send);
  // A frame's guards are not under test: only what is sent to it once it runs.
  const frames = new PageFrames(
    async () => ({}) as never,
    async () => undefined,
  );
  const attach = (sessionId: string, targetId: string, from?: string) =>
    frames.onEvent(
      "Target.attachedToTarget",
      { sessionId, targetInfo: { type: "iframe", targetId } },
      from,
    );
  const leaves = async (sessionId: string) => {
    await frames.onEvent("Target.detachedFromTarget", { sessionId }, undefined);
    reach.ended(frames.sessions());
  };
  return { held, reach, frames, attach, leaves };
}

const outcome = (sent: Promise<unknown>) => {
  const told = { is: "waiting" };
  sent.then(
    () => (told.is = "answered"),
    () => (told.is = "failed"),
  );
  return told;
};
const settle = () => new Promise((resolve) => setImmediate(resolve));

describe("a command to a frame that goes away", () => {
  it("ends the reading of the focused field with the frame it was in", async () => {
    const { held, reach, frames, attach, leaves } = electron();
    await attach("sign-in", "sign-in-frame");
    const reading = outcome(
      focusedField(
        { sendTo: reach.send } as unknown as ProtocolPage,
        { frames } as unknown as ProtocolState,
        async () => null,
      ),
    );
    await settle();
    expect(held).toEqual([{ method: "Runtime.evaluate", sessionId: "sign-in" }]);
    expect(reading.is).toBe("waiting");
    await leaves("sign-in");
    await settle();
    expect(reading.is).toBe("failed");
  });

  // Electron closed the whole app when a reading's cleanup was sent in the
  // same turn as the frame's leaving.
  it("sends nothing while the frame's session is being taken down", async () => {
    const { held, reach, attach, leaves } = electron();
    await attach("sign-in", "sign-in-frame");
    void reach
      .send("Runtime.evaluate", {}, "sign-in")
      .catch(() => reach.send("Runtime.releaseObjectGroup", {}, "sign-in"));
    await leaves("sign-in");
    // Every promise already settled has run by now, as when the browser's event returns.
    await new Promise((resolve) => process.nextTick(resolve));
    expect(held).toHaveLength(1);
    await settle();
    expect(held).toHaveLength(2);
  });

  it("ends what a frame inside it held too, and leaves another frame's waiting", async () => {
    const { reach, attach, leaves } = electron();
    await attach("shop", "shop-frame");
    await attach("bank", "bank-frame", "shop");
    await attach("ads", "ads-frame");
    const [shop, bank, ads] = ["shop", "bank", "ads"].map((sessionId) =>
      outcome(reach.send("Runtime.evaluate", {}, sessionId)),
    );
    // A press whose click closes the frame it landed in.
    const press = outcome(
      reach.send("Input.dispatchMouseEvent", { type: "mouseReleased" }, "bank"),
    );
    await leaves("shop");
    await settle();
    expect([shop?.is, bank?.is, ads?.is, press.is]).toEqual([
      "failed",
      "failed",
      "waiting",
      "answered",
    ]);
  });
});
