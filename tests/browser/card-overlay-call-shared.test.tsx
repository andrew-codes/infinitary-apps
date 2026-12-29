import type { SharedCall } from "@shared/callShare";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { openOverlay, TITLES } from "./overlayMessage";

/**
 * A call held in Infinitary's window, drawn in the card overlay's message
 * box (docs/live-voice/in-the-card-overlay.md). INF-15581's approved
 * plan, items 1 and 4: the overlay shows the call row, the call's turn takes
 * the round's place above the box, Mute and End reach the page holding the
 * call, the voice knows the card the panel shows, and the dictation key
 * mutes during a call although the overlay has no dictation.
 */

const LIVE: SharedCall = {
  callId: "call-1",
  state: "live",
  liveSince: null,
  muted: false,
  heldOpen: false,
  working: 0,
  turns: [
    {
      turn: {
        key: "call-1.1",
        words: [{ id: "i1", text: "Which card is this", settled: true, sent: false }],
        requests: [],
        presses: [],
        hearing: false,
        working: false,
        voice: { reply: "r1", text: "The login fix waits for you, and then the release" },
      },
      after: 0,
      openedAt: 1,
      heard: true,
      said: "The login fix waits for you",
    },
  ],
  armed: null,
};

test("a window's call shows in the overlay; Mute, End and the dictation key reach the window, and the voice knows the panel's card", async () => {
  const bridge = await openOverlay(TITLES, null);
  bridge.answer("inf:call:shown", { shown: true });
  bridge.answer("inf:settings:dictation:get", { enabled: true, key: "AltRight" });
  await expect.poll(() => bridge.requests("inf:overlay:ready").length).toBe(1);

  // Section: the window's call arrives; the row and the call's words show, and Call does not.
  bridge.push("inf:call:shared", { ...LIVE, liveSince: Date.now() - 65_000 });
  await expect.poll(() => document.querySelector("[data-call-row]")).not.toBeNull();
  expect(document.querySelector("[data-call-row]")?.getAttribute("data-call-row")).toBe("live");
  expect(document.querySelector("[data-call-start]")).toBeNull();
  const line = (who: "you" | "firstmate") =>
    document.querySelector(
      `[data-overlay-turn] [data-last-turn-bubble="${who}"] [data-last-turn-words]`,
    )?.textContent;
  expect(line("you")).toBe("Which card is this");
  // The voice's words as far as the window's speakers got.
  expect(line("firstmate")).toBe("The login fix waits for you");
  // The timer counts from the window's own start of the call, a minute and five seconds ago.
  expect(document.querySelector("[data-call-row]")?.textContent).toMatch(/1:0[5-9]/);

  // Section: the card this panel shows is named to the window holding the call.
  await expect
    .poll(() => bridge.requests("inf:call:ask").map(([ask]) => (ask as { kind: string }).kind))
    .toContain("card");
  const named = bridge
    .requests("inf:call:ask")
    .map(([ask]) => ask as { kind: string; cardId?: string | null })
    .find((ask) => ask.kind === "card");
  expect(named?.cardId).toEqual(expect.any(String));

  // Section: Mute and End go to the window, which holds the call.
  const asked = () =>
    bridge
      .requests("inf:call:ask")
      .map(([ask]) => (ask as { kind: string }).kind)
      .filter((kind) => kind !== "card");
  await userEvent.click(document.querySelector<HTMLElement>("[data-call-mute]") as HTMLElement);
  expect(asked()).toEqual(["mute"]);

  // Section: a tap of the dictation key mutes during the call.
  await userEvent.keyboard("{AltRight}");
  await expect.poll(asked).toEqual(["mute", "mute"]);

  await userEvent.click(document.querySelector<HTMLElement>("[data-call-end]") as HTMLElement);
  expect(asked()).toEqual(["mute", "mute", "end"]);

  // Section: the window's call ends; the overlay offers Call again.
  bridge.push("inf:call:shared", null);
  await expect.poll(() => document.querySelector("[data-call-row]")).toBeNull();
  expect(document.querySelector("[data-call-start]")).not.toBeNull();
});
