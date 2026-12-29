import { afterEach, describe, expect, it, vi } from "vitest";
import { CAPTURE_WAIT_MS, CaptureDeadline } from "./panelCaptureWait";

// Outside issue #1111: capture_panel waited more than 20 minutes with no
// picture and no failure; the reporter expected "a capture to end within a
// bounded time". INF-12575 found Chromium's screenshot command on the hidden
// copy never answering under Wayland, with nothing bounding the wait.
describe("one panel picture's bound", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("ends a screenshot that never answers at the bound, saying which step it was", async () => {
    vi.useFakeTimers();
    const deadline = new CaptureDeadline();
    const draw = deadline.step("draw", new Promise<never>(() => {}));
    const ended = expect(draw).rejects.toThrow(
      "the window stopped waiting after 20 seconds: the hidden copy of the panel never drew a frame for its picture",
    );
    await vi.advanceTimersByTimeAsync(CAPTURE_WAIT_MS);
    await ended;
  });

  it("shares one bound across the steps, so a later step waits only for what is left", async () => {
    vi.useFakeTimers();
    const deadline = new CaptureDeadline();
    const read = deadline.step(
      "read",
      new Promise<string>((resolve) => setTimeout(() => resolve("box"), 15_000)),
    );
    await vi.advanceTimersByTimeAsync(15_000);
    await expect(read).resolves.toBe("box");
    const load = deadline.step("load", new Promise<never>(() => {}));
    const ended = expect(load).rejects.toThrow(
      "the window stopped waiting after 20 seconds: the hidden copy of the panel never finished loading",
    );
    await vi.advanceTimersByTimeAsync(CAPTURE_WAIT_MS - 15_000);
    await ended;
  });

  // Outside issue #1507: a crewmate's stop waited for the capture's step to
  // end; the reporter expected interrupts that take effect.
  it("ends the step waiting when the caller stops, with the stop's own reason", async () => {
    const stop = new AbortController();
    const deadline = new CaptureDeadline(CAPTURE_WAIT_MS, Date.now, stop.signal);
    const draw = deadline.step("draw", new Promise<never>(() => {}));
    const reason = new Error("the turn was stopped");
    stop.abort(reason);
    await expect(draw).rejects.toBe(reason);
    await expect(deadline.step("read", Promise.resolve("box"))).rejects.toBe(reason);
  });

  it("passes on a step's own failure as it came", async () => {
    const deadline = new CaptureDeadline();
    await expect(
      deadline.step("fonts", Promise.reject(new Error("the page went away"))),
    ).rejects.toThrow("the page went away");
  });
});
