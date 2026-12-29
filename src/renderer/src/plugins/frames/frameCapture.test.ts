import type { HostMessage } from "@shared/plugins/bridge";
import type { CaptureAnswer } from "@shared/plugins/capture";
import { describe, expect, it, vi } from "vitest";
import { ReadExecutor } from "../reads/executor";
import { FrameController, type FrameMountSpec } from "./frameController";

/**
 * The approved plan for a card's camera and microphone, at the frame's edge:
 * a frame with no capture gets none, only the document that asked is handed
 * the capture, and what a card sends waits for the person's press.
 */
function mounted(overrides: Partial<FrameMountSpec>) {
  const posted: { message: HostMessage; transfer: Transferable[] | undefined }[] = [];
  const controller = new FrameController(
    { pluginId: "card", reads: [], actions: ["save"], onAction: vi.fn(), ...overrides },
    "dark",
    {
      executor: new ReadExecutor({
        read: async () => ({}),
        onEvent: () => () => {},
        onPush: () => () => {},
      }),
      fetch: async () => ({
        ok: false,
        error: { code: "capability_not_granted", message: "no grant" },
      }),
    },
    { post: (message, transfer) => posted.push({ message, transfer }) },
  );
  controller.receive({ fm: 2, type: "ready", document: "first" });
  const answered = async (id: number) => {
    await vi.waitFor(() => expect(posted.some(({ message }) => named(message) === id)).toBe(true));
    return posted.find(({ message }) => named(message) === id);
  };
  return { controller, posted, answered };
}
const named = (message: HostMessage) => ("id" in message ? message.id : undefined);
const asks = (id: number) => ({
  fm: 2,
  type: "request",
  id,
  document: "first",
  verb: "capture",
  ask: { op: "open", microphone: {} },
});

describe("a frame's camera and microphone", () => {
  it("refuses a frame that is offered none, such as a panel's", async () => {
    const { controller, answered } = mounted({});
    controller.receive(asks(1));
    expect((await answered(1))?.message).toMatchObject({
      ok: false,
      error: { code: "capability_not_granted" },
    });
    controller.dispose();
  });

  it("hands the capture to the document that asked, and closes it when that document is gone", async () => {
    const { port1, port2 } = new MessageChannel();
    const closed = vi.spyOn(port1, "close");
    const answers: ((answer: CaptureAnswer) => void)[] = [];
    const documentGone = vi.fn();
    const { controller, posted, answered } = mounted({
      capture: { ask: () => new Promise((resolve) => answers.push(resolve)), documentGone },
    });
    controller.receive(asks(1));
    answers[0]?.({ ok: true, tracks: [], port: port2 });
    expect((await answered(1))?.transfer).toEqual([port2]);

    controller.receive(asks(2));
    const before = documentGone.mock.calls.length;
    controller.expectDocument();
    expect(documentGone.mock.calls.length).toBeGreaterThan(before);
    controller.receive({ fm: 2, type: "ready", document: "second" });
    answers[1]?.({ ok: true, tracks: [], port: port1 });
    await vi.waitFor(() => expect(closed).toHaveBeenCalled());
    expect(posted.filter(({ transfer }) => transfer?.includes(port1))).toEqual([]);
    port2.close();
    controller.dispose();
  });

  it("runs a card's action only once its press is there", async () => {
    const onAction = vi.fn();
    const held: ((allowed: boolean) => void)[] = [];
    const { controller, answered } = mounted({
      onAction,
      holdSends: () => new Promise((resolve) => held.push(resolve)),
    });
    const saves = (id: number) => ({
      fm: 2,
      type: "request",
      id,
      document: "first",
      verb: "action",
      action: "save",
      value: "heard",
    });
    controller.receive(saves(1));
    held[0]?.(false);
    expect((await answered(1))?.message).toMatchObject({ ok: false });
    expect(onAction).not.toHaveBeenCalled();
    controller.receive(saves(2));
    held[1]?.(true);
    expect((await answered(2))?.message).toMatchObject({ ok: true });
    expect(onAction).toHaveBeenCalledOnce();
    controller.dispose();
  });
});
