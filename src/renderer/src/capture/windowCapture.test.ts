import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { pressForCommand } from "../app/pressInput";
import { ALLOW_AFTER_MS } from "./captureDesk";
import { captureDesk, useCapture } from "./windowCapture";

/**
 * The approved plan for a card's camera and microphone: "Allow, Not now and
 * Stop work from the keyboard", and only a press on Allow or its key opens a
 * device. The main process takes a command's key before the page sees it, so
 * the page holds no activation of its own here.
 */

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["performance"] });
});
afterEach(() => {
  captureDesk().end();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("opens a device for Allow's own key, and none for a call's voice or a script's click", async () => {
  const begin = vi.fn(async () => ({ ok: false as const, why: "off" as const }));
  const mediaDevices = Object.assign(new EventTarget(), {
    enumerateDevices: async () => [{ kind: "audioinput", deviceId: "one", groupId: "one" }],
  });
  vi.stubGlobal("navigator", { mediaDevices, userActivation: { isActive: false } });
  vi.stubGlobal("document", Object.assign(new EventTarget(), { hidden: false }));
  vi.stubGlobal("window", {
    infinitary: {
      capture: { begin, end: async () => ({ ok: true }), onEnded: vi.fn() },
      keyboard: {},
    },
  });
  const door = captureDesk().door("card", () => {});
  door.show(true);
  void door.ask({ op: "open", microphone: {} });
  await settled();
  expect(useCapture.getState().asking?.cardId).toBe("card");
  vi.advanceTimersByTime(ALLOW_AFTER_MS);

  const button = { click: () => void captureDesk().allow() } as HTMLElement;
  button.click();
  pressForCommand(button, "cards.capture-allow", "voice");
  await settled();
  expect(begin).not.toHaveBeenCalled();
  pressForCommand(button, "cards.capture-allow", "key");
  await settled();
  expect(begin).toHaveBeenCalledExactlyOnceWith({ camera: false, microphone: true });
});
