import type { Card } from "@shared/cards";
import type { ConversationPageRequest, ConversationRound } from "@shared/conversation";
import { expect, test } from "vitest";
import { fakeBridge } from "./bridge";
import { freshHome, subscribed } from "./freshHome";
import { SHOWN_ENTRY } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * Intent: the round a new message pushes out of the strip above the message
 * box leaves over `--dur-fast` and is then gone (docs/composer.md, "The last
 * turn", "What stays" and "Motion"), including when a card comes up during
 * its leave. A bug left it in the page, unseen, until the next new round: a
 * change to the strip during the leave, such as its page read again after the
 * message or a card coming up, called off the clock that takes it away.
 * Fixture: four messages the captain sends from a fresh home, each paged
 * back as the core keeps it, and the first mate's note that comes up as the
 * fourth message pushes the second one out. Failure: a pushed-out round's
 * words still in the strip after its leave.
 */

const MESSAGES = [
  { you: "Why was last night's backup slow?", reply: "I started a crewmate on the backup." },
  {
    you: "Check the build machine's free disk too",
    reply: "A crewmate is measuring the build machine's disk.",
  },
  { you: "Which of those finishes first?", reply: "The disk check, in about two minutes." },
  { you: "Tell me when the backup report is ready", reply: "I will put it up as a card." },
] as const;

type Sent = 0 | 1 | 2 | 3;

const NOTE: Card = {
  id: "card-backup-report",
  status: "ready",
  author: "firstmate",
  priority: 10,
  title: "Last night's backup took 41 minutes",
  meta: "first mate",
  body: "<p>One folder of build caches, 18 GB, took 33 of the 41 minutes.</p>",
  actions: [],
  createdAt: Date.now(),
};

/** The captain's words in each message round the strip holds, the round leaving included. */
const stripWords = () =>
  [
    ...document.querySelectorAll(
      "[data-last-turn] [data-round] [data-last-turn-bubble='you'] [data-last-turn-words]",
    ),
  ].map((words) => words.textContent);

const leaving = () => document.querySelector("[data-last-turn] > [data-outgoing]");

test("a round a new message pushes out of the strip goes once its leave has run, a card coming up during it included", async () => {
  const start = Date.now() - 10 * 60_000;
  /** The conversation as the core pages it, newest first. */
  let rounds: ConversationRound[] = [];
  const bridge = fakeBridge(subscribed(freshHome()));
  bridge.answer("inf:conversation:thread", (request?: ConversationPageRequest) => ({
    rounds: rounds.slice(0, request?.limit ?? rounds.length),
    more: rounds.length > (request?.limit ?? rounds.length),
  }));
  bridge.answer("inf:cards:seen-update", { ok: true });
  // The note's thread, which nobody has written in yet.
  bridge.answer("inf:cards:thread", (cardId) => ({ cardId, messages: [] }));
  await openSize();
  await openWindow(bridge);

  /** The captain sends message `n`: the core keeps it, then tells the window. */
  const send = (n: Sent) => {
    const askId = `ask-${n + 1}`;
    const at = start + n * 60_000;
    rounds = [{ id: askId, at, kind: "message", you: MESSAGES[n].you, reply: null }, ...rounds];
    bridge.push("inf:event", { type: "user_turn", text: MESSAGES[n].you, askId, sentAt: at });
  };
  /** The turn that read message `n` closes with its reply line. */
  const reply = (n: Sent) => {
    const askId = `ask-${n + 1}`;
    const line = { text: MESSAGES[n].reply, eligibility: "completed" as const };
    rounds = rounds.map((round) =>
      round.id === askId && round.kind === "message" ? { ...round, reply: line } : round,
    );
    bridge.push("inf:event", { type: "firstmate_reply", askId, ...line });
  };

  send(0);
  reply(0);
  send(1);
  reply(1);
  await expect.poll(stripWords).toEqual([MESSAGES[0].you, MESSAGES[1].you]);

  // Section: the third message pushes the first round out; it leaves, and then it is gone.
  send(2);
  await expect.poll(leaving, { message: "the first round leaves" }).not.toBeNull();
  expect(stripWords()).toContain(MESSAGES[0].you);
  reply(2);
  await expect.poll(stripWords).toEqual([MESSAGES[1].you, MESSAGES[2].you]);
  expect(leaving()).toBeNull();

  // Section: the fourth message pushes the second round out, and the first
  // mate's note comes up as it starts to leave; it still goes.
  // The note is pushed as the leaving round enters the page, and whether
  // that round was still there is read as the strip first draws one round.
  let noteSent = false;
  let cardUpWhileLeaving: boolean | undefined;
  const watch = new MutationObserver(() => {
    if (!noteSent && leaving()) {
      noteSent = true;
      bridge.push("inf:cards", [NOTE]);
    }
    const strip = document.querySelector("[data-last-turn]");
    if (noteSent && cardUpWhileLeaving === undefined)
      if (strip?.getAttribute("data-last-turn-rounds") === "1")
        cardUpWhileLeaving = leaving() !== null;
  });
  watch.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["data-last-turn-rounds"],
  });
  try {
    send(3);
    await expect
      .poll(() => document.querySelector(`${SHOWN_ENTRY} [data-card-title]`)?.textContent)
      .toBe(NOTE.title);
    expect(cardUpWhileLeaving, "the note came up while the second round left").toBe(true);
    await expect.poll(stripWords).toEqual([MESSAGES[3].you]);
    expect(leaving()).toBeNull();
  } finally {
    watch.disconnect();
  }
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
