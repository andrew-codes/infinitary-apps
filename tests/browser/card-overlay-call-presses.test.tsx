import type { CallAsk, SharedCall } from "@shared/callShare";
import type { Card } from "@shared/cards";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { CREWMATE_FILES_TASK as TASK_ID } from "../fixtures/crewmateTabFiles";
import { openOverlay, TITLES } from "./overlayMessage";
import { SHOWN_ENTRY, stageAtRest } from "./stack";

/**
 * What the voice presses on the overlay's card during a window's call
 * (docs/live-voice.md, "Buttons held for the click" and "One call in every
 * page"). INF-15546's approved part voice-held-presses, "a button held for
 * the captain's click only gets ready (lit in the window) on the voice's
 * first press", and INF-15618's handoff for the overlay: "Send both to the
 * page naming its card, as voice moves do." The captain's answer
 * emptied_stack: "During a call, the overlay stays open until you leave it".
 */

const LIVE: SharedCall = {
  callId: "call-1",
  state: "live",
  liveSince: null,
  muted: false,
  heldOpen: false,
  working: 0,
  turns: [],
  armed: null,
};

test("during a window's call the overlay lights the button the voice got ready, stays up past its last card and opens the page the voice's press handed over", async () => {
  const bridge = await openOverlay(TITLES.slice(0, 1), null);
  const [card] = (await window.infinitary.cards.list()) as Card[];
  if (!card) throw new Error("The overlay's home holds no card");
  const approve = page.getByRole("button", { name: "Approve", exact: true });
  await expect.element(approve).toBeVisible();
  await stageAtRest();
  const lit = () =>
    [...document.querySelectorAll(`${SHOWN_ENTRY} [data-voice-armed]`)].map((b) => b.textContent);

  bridge.push("inf:call:shared", LIVE);
  await expect.poll(() => document.querySelector("[data-call-row]")).not.toBeNull();
  expect(lit()).toEqual([]);

  // Section: the voice gets Approve ready, and the light goes out with it.
  bridge.push("inf:call:shared", { ...LIVE, armed: { cardId: card.id, actionId: "go" } });
  await expect.poll(lit).toEqual([expect.stringContaining("Approve")]);
  bridge.push("inf:call:shared", LIVE);
  await expect.poll(lit).toEqual([]);

  // Section: the last card closes; the call keeps the overlay up as the box alone.
  await userEvent.click(approve);
  await expect.poll(() => document.querySelector("[data-overlay-message-alone]")).not.toBeNull();
  await stageAtRest();
  expect(bridge.requests("inf:overlay:hide")).toEqual([]);

  // Section: the hand-off the voice pressed opens the task's page here.
  const { useShellStore } = await import("../../src/renderer/src/app/store");
  const handOff = (callId: string, taskId: string): CallAsk => ({
    kind: "browser",
    callId,
    browser: { taskId, cardId: card.id, session: "browser-1", generation: 1 },
  });
  const opened = () =>
    document.querySelector(`${SHOWN_ENTRY} [data-task-browser]`)?.getAttribute("data-task-browser");
  bridge.push("inf:call:asked", handOff("call-before", "task-of-the-call-before"));
  bridge.push("inf:call:asked", handOff("call-1", TASK_ID));
  await expect.poll(opened, { timeout: 4_000 }).toBe(TASK_ID);
  // A page the call before handed over would wait in the stack behind this one.
  expect(useShellStore.getState().records).toEqual([
    expect.objectContaining({ browserTaskId: TASK_ID }),
  ]);
});
