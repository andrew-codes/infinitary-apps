import type { ConversationRound } from "@shared/conversation";
import { expect, test } from "vitest";
import { drawnTurn, find, sharedTurns, turnOf, words } from "./callTurnLine";
import { openOverlay, TITLES } from "./overlayMessage";

/**
 * Intent: docs/live-voice/in-the-card-overlay.md: during a call its newest
 * turn "takes the round's place above the box". Fixture: a call whose record
 * holds a card answered by hand since the turn opened, then a button pressed
 * by voice in it. Failure: the older hand press takes the turn off the
 * overlay, or the record is read only once the voice pressed.
 */

const press = (id: string, at: number, label: string, spoken?: true): ConversationRound => ({
  id,
  at,
  kind: "choice",
  card: { id: "card-ship", title: "Ship the footer fix?", presentation: "decision" },
  label,
  ...(spoken ? { spoken } : {}),
});
const byHand = press("o:0000000000000000001", 5, "Later");
const byVoice = press("o:0000000000000000002", 6, "Ship it", true);

test("a call's turn stays on the overlay past a card answered by hand, with the button its voice pressed under it", async () => {
  const bridge = await openOverlay(TITLES, null);
  let rounds = [byHand];
  bridge.answer("inf:call:shown", { shown: true });
  bridge.answer("inf:conversation:thread", () => ({ rounds, more: false }));
  await expect.poll(() => bridge.requests("inf:overlay:ready").length).toBe(1);
  const reads = () => bridge.requests("inf:conversation:thread").length;
  const before = reads();

  // Section: the record is read as the call starts, before any press.
  const turn = turnOf({ words: [words("Ship it, please.")] });
  bridge.push("inf:call:shared", sharedTurns(drawnTurn(turn, "", 1)));
  await expect.poll(reads).toBeGreaterThan(before);
  const bubble = () =>
    find('[data-overlay-turn] [data-last-turn-bubble="you"] [data-last-turn-words]')?.textContent;
  await expect.poll(bubble).toBe("Ship it, please.");

  // Section: the voice presses; its row stands under the turn, which stays.
  rounds = [byVoice, byHand];
  const pressing = turnOf({
    words: [words("Ship it, please.", { sent: true })],
    presses: [{ id: "p1", move: "card.press" }],
  });
  bridge.push("inf:call:shared", sharedTurns(drawnTurn(pressing, "", 1)));
  await expect
    .poll(() => find("[data-overlay-turn] [data-last-turn-press]")?.textContent)
    .toContain("Ship it");
  expect(bubble()).toBe("Ship it, please.");
});
