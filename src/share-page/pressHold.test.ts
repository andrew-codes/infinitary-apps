import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { pressHold } from "./pressHold";

// INF-18443: a person's press on a card's button is never lost to what others send while it is under way. The presses
// themselves are made for real in tests/share-page/press.spec.ts; these are the ends no test there can time or make: a
// finger's click that comes late or never, and a press whose release the page never hears.

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function page() {
  const target = new EventTarget();
  const over = pressHold(target as Window);
  const hear = (type: string, pointerType = "touch") =>
    target.dispatchEvent(
      Object.assign(new Event(type), { pointerType, isPrimary: true, button: 0 }),
    );
  /** Whether something sent now is drawn by `ms` from now. */
  const drawnWithin = async (ms: number) => {
    let drawn = false;
    void over().then(() => {
      drawn = true;
    });
    await vi.advanceTimersByTimeAsync(ms);
    return drawn;
  };
  return { hear, drawnWithin };
}

it("waits past a finger's release for the click that follows it", async () => {
  const { hear, drawnWithin } = page();
  hear("pointerdown");
  hear("pointerup");
  expect(await drawnWithin(300)).toBe(false);
  hear("click");
  expect(await drawnWithin(1)).toBe(true);
});

it("draws again when a finger's release brings no click, as on plain words", async () => {
  const { hear, drawnWithin } = page();
  hear("pointerdown");
  hear("pointerup");
  expect(await drawnWithin(1_000)).toBe(true);
});

it("draws again when a press's release never reaches the page", async () => {
  const { hear, drawnWithin } = page();
  hear("pointerdown", "mouse");
  expect(await drawnWithin(1_000)).toBe(false);
  expect(await drawnWithin(10_000)).toBe(true);
});
