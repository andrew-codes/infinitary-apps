import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { openOverlay, TITLES } from "./overlayMessage";

/**
 * Call pressed in the card overlay with no live voice model picked
 * (docs/live-voice/in-the-card-overlay.md). INF-15581's approved plan,
 * item 3: nothing the overlay does opens Infinitary's window over the game,
 * so the line under the box says a model is picked in Settings, and its
 * Open settings is off with the reason.
 */

test("with no live voice model, Call in the overlay says so and keeps Infinitary's window closed", async () => {
  const bridge = await openOverlay(TITLES, null);
  bridge.answer("inf:call:shown", { shown: true });
  bridge.answer("inf:voice:mic-access", { access: "granted" });
  bridge.answer("inf:call:start", { started: false, reason: "no-model" });
  await expect.poll(() => bridge.requests("inf:overlay:ready").length).toBe(1);

  await expect.poll(() => document.querySelector("[data-call-start]")).not.toBeNull();
  await userEvent.click(document.querySelector<HTMLElement>("[data-call-start]") as HTMLElement);

  await expect.poll(() => document.querySelector('[data-call-notice="no-model"]')).not.toBeNull();
  expect(bridge.requests("inf:call:start")).toHaveLength(1);
  const notice = document.querySelector('[data-call-notice="no-model"]') as HTMLElement;
  expect(notice.textContent).toBe(
    "Picking a live voice model opens Infinitary’s window, so pick one there.DismissOpen settings",
  );
  const open = [...notice.querySelectorAll("button")].find(
    (b) => b.textContent === "Open settings",
  ) as HTMLButtonElement;
  expect(open.getAttribute("aria-disabled")).toBe("true");
  expect(open.getAttribute("aria-description")).toBe(
    "This choice opens Infinitary’s window, so make it there.",
  );
  expect(document.querySelector("[data-call-row]")).toBeNull();
});
