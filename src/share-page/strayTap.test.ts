import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { dropStrayTaps } from "./strayTap";

// INF-18443: a person's press on a shared card acts exactly once. tests/share-page/press.spec.ts makes the stray tap
// for real; these are the clicks that must still act, which no test there can send: one with no press to hear, and a
// quick second tap already down when the first one's click is over.

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function page() {
  const target = new EventTarget();
  dropStrayTaps(target as Window);
  let acted = 0;
  target.addEventListener("click", () => acted++);
  const hear = (type: string, pointerType = "touch") =>
    target.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { pointerType }));
  return { hear, acted: () => acted };
}

it("drops a finger's click whose press went down in the card, after a tap on the page too", () => {
  const { hear, acted } = page();
  hear("pointerdown");
  hear("click");
  vi.runAllTimers();
  expect(acted()).toBe(1);
  hear("click");
  expect(acted()).toBe(1);
});

it("keeps a click no finger made, as a key or a screen reader sends", () => {
  const { hear, acted } = page();
  hear("click", "");
  hear("click", "mouse");
  expect(acted()).toBe(2);
});

it("keeps the click a label sends its field within its own", () => {
  const { hear, acted } = page();
  hear("pointerdown");
  hear("click");
  hear("click");
  expect(acted()).toBe(2);
});

it("keeps a quick second tap that went down before the first one's click was over", () => {
  const { hear, acted } = page();
  hear("pointerdown");
  hear("click");
  hear("pointerdown");
  vi.runAllTimers();
  hear("click");
  expect(acted()).toBe(2);
});
