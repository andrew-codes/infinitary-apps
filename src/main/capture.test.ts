import type { CaptureKinds } from "@shared/capture";
import type { MicAccess } from "@shared/voice";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: {}, powerMonitor: {}, systemPreferences: {} }));

import { type Captor, Captures, LOCK_ASKED_MS } from "./capture";

/**
 * The approved plan for a card's camera and microphone, "What turns it off":
 * the computer locking or sleeping, the window going, and one capture at a
 * time on a computer; and its rule that only Allow opens a device.
 */

const BOTH: CaptureKinds = { camera: true, microphone: true };
const SOUND: CaptureKinds = { camera: false, microphone: true };

const computer = { access: "granted" as MicAccess, locked: false };

class Window implements Captor {
  told: number[] = [];
  listeners = new Set<() => void>();
  ended = (id: number) => void this.told.push(id);
  onGone = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  go() {
    for (const listener of [...this.listeners]) listener();
  }
}

let captures: Captures;
const begin = async (window: Window, kinds = BOTH): Promise<number> => {
  const started = await captures.begin(window, window, kinds);
  if (!started.ok) throw new Error(`refused: ${started.why}`);
  return started.id;
};

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(computer, { access: "granted", locked: false });
  captures = new Captures({
    access: () => computer.access,
    askForCamera: () => Promise.reject(new Error("a person was asked again")),
    locked: () => computer.locked,
  });
});
afterEach(() => vi.useRealTimers());

describe("Captures", () => {
  it("lets the page open only the devices of the capture that runs", async () => {
    expect(captures.allows("camera")).toBe(false);
    expect(captures.allows("microphone")).toBe(false);
    const window = new Window();
    await begin(window, SOUND);
    expect(captures.allows("microphone")).toBe(true);
    expect(captures.allows("camera")).toBe(false);
    captures.end(window);
    expect(captures.allows("microphone")).toBe(false);
  });

  it.each(["locked", "asleep"] as const)(
    "ends when the computer is %s, and starts none until it is back",
    async (why) => {
      const window = new Window();
      const id = await begin(window);
      captures.setAway(why, true);
      expect(captures.allows("camera")).toBe(false);
      expect(window.told).toEqual([id]);
      expect(await captures.begin(window, window, BOTH)).toEqual({ ok: false, why: "locked" });
      captures.setAway(why, false);
      expect(captures.allows("camera")).toBe(false);
      await begin(window);
      expect(captures.allows("camera")).toBe(true);
    },
  );

  it("stays shut when the computer wakes still locked", async () => {
    const window = new Window();
    captures.setAway("locked", true);
    captures.setAway("asleep", true);
    captures.setAway("asleep", false);
    expect(await captures.begin(window, window, BOTH)).toEqual({ ok: false, why: "locked" });
  });

  it("ends within a second of a lock no event names, as on Linux", async () => {
    const window = new Window();
    const id = await begin(window);
    computer.locked = true;
    vi.advanceTimersByTime(LOCK_ASKED_MS);
    expect(captures.allows("microphone")).toBe(false);
    expect(window.told).toEqual([id]);
  });

  it("ends when its window goes or loads again", async () => {
    const window = new Window();
    await begin(window);
    window.go();
    expect(captures.allows("camera")).toBe(false);
    expect(window.listeners.size).toBe(0);
  });

  it("runs one at a time: another window's capture ends the first and says so", async () => {
    const [first, second] = [new Window(), new Window()];
    const id = await begin(first);
    await begin(second, SOUND);
    expect(first.told).toEqual([id]);
    expect(captures.allows("camera")).toBe(false);
    // The first window's own late end, or its closing, leaves the second's running.
    captures.end(first);
    first.go();
    expect(captures.allows("microphone")).toBe(true);
  });

  it("lets no window end another's", async () => {
    const [mine, other] = [new Window(), new Window()];
    await begin(mine);
    captures.end(other);
    expect(captures.allows("camera")).toBe(true);
  });

  it("refuses a device the system keeps shut", async () => {
    const window = new Window();
    computer.access = "denied";
    expect(await captures.begin(window, window, SOUND)).toEqual({ ok: false, why: "off" });
    computer.access = "restricted";
    expect(await captures.begin(window, window, SOUND)).toEqual({ ok: false, why: "managed" });
    expect(captures.allows("microphone")).toBe(false);
  });
});
