import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { openOverlay, TITLES } from "./overlayMessage";

/**
 * Call pressed in the card overlay on a Mac whose microphone macOS has not
 * asked about (docs/live-voice/in-the-card-overlay.md). INF-15581's
 * approved plan, item 3: macOS's question would take the keys over the game,
 * so the overlay starts no call and says the first call is made from
 * Infinitary's window, where macOS asks.
 */

test("before macOS has asked about the microphone, Call in the overlay starts nothing and says to call from the window first", async () => {
  const bridge = await openOverlay(TITLES, null);
  bridge.answer("inf:call:shown", { shown: true });
  bridge.answer("inf:voice:mic-access", { access: "not-determined" });
  bridge.answer("inf:call:start", { started: false, reason: "no-model" });
  await expect.poll(() => bridge.requests("inf:overlay:ready").length).toBe(1);

  await expect.poll(() => document.querySelector("[data-call-start]")).not.toBeNull();
  await userEvent.click(document.querySelector<HTMLElement>("[data-call-start]") as HTMLElement);

  await expect.poll(() => document.querySelector('[data-call-notice="mic-first"]')).not.toBeNull();
  const notice = document.querySelector('[data-call-notice="mic-first"]') as HTMLElement;
  expect([...notice.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Dismiss"]);
  expect(bridge.requests("inf:call:start")).toEqual([]);
  expect(document.querySelector("[data-call-row]")).toBeNull();
});
