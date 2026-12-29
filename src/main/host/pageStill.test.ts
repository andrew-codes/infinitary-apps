import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ProtocolState } from "./pageProtocol";
import { inputsBesideStill } from "./pageStill";
import type { SessionSend } from "./taskBrowserFrames";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

// docs/task-browser.md, "Pictures for a small view": an input waits for a
// still at most a second, and a page stopped on a dialog never ends one.
it("sends a press and its release one second into a still that never ends, in order", async () => {
  const sent: unknown[] = [];
  const send: SessionSend = async <T>(_method: string, params?: Record<string, unknown>) => {
    sent.push(params?.type);
    return {} as T;
  };
  const state = {
    still: new Promise<void>(() => undefined),
    besideStill: new Set<Promise<void>>(),
  } as ProtocolState;
  const input = inputsBesideStill(send, state);
  const press = input("Input.dispatchMouseEvent", { type: "mousePressed" });
  const release = input("Input.dispatchMouseEvent", { type: "mouseReleased" });

  await vi.advanceTimersByTimeAsync(999);
  expect(sent).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(sent).toEqual(["mousePressed", "mouseReleased"]);
  await Promise.all([press, release]);
});
