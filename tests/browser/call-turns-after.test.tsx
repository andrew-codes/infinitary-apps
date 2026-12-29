import type { ConversationRound } from "@shared/conversation";
import { expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { READING_MS } from "../../src/renderer/src/app/lastTurnFade";
import { drawnTurn, find, openFollowing, sharedTurns, turnOf, words } from "./callTurnLine";
import { stageAtRest } from "./stack";

/**
 * Intent: docs/composer.md, "a press on a round opens the conversation at
 * that round", and docs/live-voice/the-words.md, "After the call": what no
 * request took "is on no record, so it dissolves", and only that. Fixture:
 * two exchanges of small talk after two typed messages, then a button
 * pressed by voice as the call ends. Failure: the older exchange opens at a
 * typed message, or the pressed button's row goes with the words or rises again.
 */

const typed = (n: number): ConversationRound => ({
  id: `a:000000000000000000${n}`,
  at: n,
  kind: "message",
  you: `typed ${n}`,
  reply: { text: "Noted.", eligibility: "completed" },
});
const pressed: ConversationRound = {
  id: "o:0000000000000000001",
  at: 20,
  kind: "choice",
  card: { id: "card-ship", title: "Ship the footer fix?", presentation: "decision" },
  label: "Ship it",
  spoken: true,
};

const small = (key: string, said: string) =>
  drawnTurn(turnOf({ key, words: [words(said)], closed: "quiet" }), "", 10);

test("a press on an exchange no request took opens the conversation at it, and after the call only its words dissolve", async () => {
  let rounds = [typed(2), typed(1)];
  const bridge = await openFollowing((window) =>
    window.answer("inf:conversation:thread", () => ({ rounds, more: false })),
  );

  // Section: the older of two exchanges opens the conversation at itself.
  bridge.push("inf:call:shared", sharedTurns(small("c.1", "Hello there"), small("c.2", "Thanks")));
  const older = '[data-round="call:c.1"] [data-last-turn-bubble="you"]';
  await expect.poll(() => find(older)?.textContent).toBe("Hello there");
  await userEvent.click(find(older) as HTMLElement);
  await expect
    .poll(() => find("[data-landed]")?.getAttribute("data-conversation-round"))
    .toBe("call:c.1");
  // The conversation closes on Escape only once it has arrived.
  await stageAtRest();
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => find(older)).not.toBeNull();

  // Section: a button pressed by voice stands under the words that asked for it.
  rounds = [pressed, ...rounds];
  const asking = turnOf({
    key: "c.3",
    words: [words("Ship it, please.", { sent: true })],
    presses: [{ id: "p1", move: "card.press" }],
  });
  bridge.push("inf:call:shared", sharedTurns(drawnTurn(asking, "", 10)));
  bridge.push("inf:cards", []);
  const row = () => find("[data-last-turn] [data-last-turn-press]");
  await expect.poll(row).not.toBeNull();

  // Section: the call ends; after a round's reading time the words go and the row stays.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    bridge.push("inf:call:shared", null);
    vi.advanceTimersByTime(READING_MS);
  } finally {
    vi.useRealTimers();
  }
  const strength = (node: Element | null | undefined) =>
    node ? Number(getComputedStyle(node).opacity) : null;
  await expect.poll(() => strength(row()?.previousElementSibling)).toBe(0);
  expect(strength(row())).toBe(1);
  expect(strength(row()?.parentElement)).toBe(1);

  // Section: the turn is let go, and its row goes on as the card's own round, never rising again.
  const { useEndedTurns } = await import("../../src/renderer/src/call/callController");
  useEndedTurns.setState({ turns: [], leaving: false });
  const own = () => find(`[data-round="${pressed.id}"]`);
  await expect.poll(own).not.toBeNull();
  expect(strength(own()?.firstElementChild)).toBe(1);
});
