import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { firstFrame } from "./pageProtocol";

/**
 * Pointer input waits for a new document's first frame, once. Intent: in the
 * built-in browser on hosted Linux, 54 of 60 clicks sent the moment a page
 * loaded were lost, since Chromium drops a press that reaches a document
 * before its first frame. A window just made drew nothing for seconds, so a
 * one-second wait was not enough. Waiting before every click would bring back the
 * second-long waits of a page Chromium slows to a frame a second, so only a
 * new document's first click, hover or drag waits.
 *
 * The page is a stand-in whose frames come only when a case draws one.
 */

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function page() {
  const frames: (() => void)[] = [];
  let asked = 0;
  const send = async <T>(method: string): Promise<T> => {
    if (method !== "Runtime.evaluate") throw new Error(`unexpected ${method}`);
    asked += 1;
    await new Promise<void>((resolve) => frames.push(resolve));
    return { result: { value: true } } as T;
  };
  return {
    send,
    asked: () => asked,
    draw: () => {
      for (const frame of frames.splice(0)) frame();
    },
  };
}

/** Whether the wait has ended once pending work has run. */
async function ended(wait: Promise<void>): Promise<boolean> {
  let done = false;
  void wait.then(() => {
    done = true;
  });
  await vi.advanceTimersByTimeAsync(0);
  return done;
}

describe("firstFrame", () => {
  it("holds a new document's first input until it draws, and no later one", async () => {
    const stand = page();
    const drawn = firstFrame(stand.send);
    drawn.renewed();

    const first = drawn.wait();
    expect(await ended(first)).toBe(false);
    stand.draw();
    expect(await ended(first)).toBe(true);

    expect(await ended(drawn.wait())).toBe(true);
    expect(await ended(drawn.wait())).toBe(true);
    expect(stand.asked()).toBe(1);
  });

  it("waits again for the next document's first frame", async () => {
    const stand = page();
    const drawn = firstFrame(stand.send);
    const first = drawn.wait();
    stand.draw();
    await first;

    drawn.renewed();
    const next = drawn.wait();
    expect(await ended(next)).toBe(false);
    stand.draw();
    expect(await ended(next)).toBe(true);
    expect(stand.asked()).toBe(2);
  });

  it("does not count a frame of the document a load replaced during the wait", async () => {
    const stand = page();
    const drawn = firstFrame(stand.send);
    const old = drawn.wait();
    drawn.renewed();
    stand.draw();
    await old;

    const next = drawn.wait();
    expect(await ended(next)).toBe(false);
    stand.draw();
    expect(await ended(next)).toBe(true);
  });

  it("goes on after ten seconds for a page that draws nothing, and does not wait there again", async () => {
    const stand = page();
    const drawn = firstFrame(stand.send);
    const first = drawn.wait();
    await vi.advanceTimersByTimeAsync(9_999);
    expect(await ended(first)).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await ended(first)).toBe(true);

    expect(await ended(drawn.wait())).toBe(true);
    expect(stand.asked()).toBe(1);
  });
});
