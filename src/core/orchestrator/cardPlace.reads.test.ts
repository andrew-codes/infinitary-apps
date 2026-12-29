/**
 * INF-15559, tonight's case: the captain put aside the automation card
 * whose one row was another task's question, and the first mate, reading
 * the row with no mark, told the captain it was on their stack. The
 * captain: "We need to be very clear about which cards are actually visible
 * by the user versus like it's put aside, waiting." Each agent's read of
 * the row, driven through a real CrewSupervisor (tests/helpers/crewHarness.ts),
 * names the same place: inside the automation card, wherever that card is.
 */

import { cardPlaceWords } from "@shared/cardPlace";
import { describe, expect, it } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reportTurn,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import type { SavedOrigin } from "../tasks/taskOrigin";
import { type OpenWorkHost, readOpenWork } from "./openWork";
import { runCardIdOf } from "./runCards";

fakeCrewTimersEachTest();

const RUN: SavedOrigin = {
  kind: "automation",
  ruleId: "r-weekly-reach",
  name: "Weekly reach export",
  run: 7,
};
const RUN_CARD = runCardIdOf("r-weekly-reach");

/** An open_work answer's body, below the line saying when it was read. */
const afterReadAt = (text: string) => text.slice(text.indexOf("\n") + 1);

/** An automation run's crew task asks a question, which the rule's card draws as its row. */
async function runWithOneRow() {
  const crewmate = fakeCrewmate();
  const h = setup(crewmate);
  const { taskId } = await h.supervisor.intake.commission({
    title: "Send the weekly reach export",
    intent: intentOf("send the weekly reach export"),
    origin: RUN,
  });
  await tick();
  const cardId = `card-${taskId}-export`;
  await h.specs
    .find((spec) => spec.taskId === taskId)
    ?.onCard?.({
      id: cardId,
      title: "Send this week's reach export?",
      body: "<p>The export is drafted for 14 subscribers.</p>",
      asking: true,
      actions: [
        { id: "send", label: "Send it", default: true },
        { id: "hold", label: "Hold it" },
      ],
    } as never);
  await reportTurn(crewmate, taskId, "I asked whether to send the export.");
  h.supervisor.cards.flushBroadcast();
  const key = h.tasks.get(taskId)?.key || taskId;
  const host: OpenWorkHost = {
    tasks: h.tasks,
    ending: h.supervisor.askEnding,
    openCards: () => h.supervisor.cards.snapshot(),
    storedCard: (id) => h.cardStore.get(id),
    pastCard: (id) => h.supervisor.cards.past(id),
    owed: (id) => h.supervisor.cards.owed(id),
    place: (id) => h.supervisor.cards.place(id),
    thread: (id) => h.supervisor.cards.thread(id),
    searchCards: (words, limit, before) => h.supervisor.cards.search(words, limit, before),
    served: h.supervisor.cards.threads,
  };
  /** Every agent's read of one card's place, as each serves it. */
  const reads = async (id: string) => {
    const index = (await readOpenWork(host, { index: true })).text
      .split("\n")
      .find((line) => line.includes(`"card_id":"${id}"`));
    return {
      cardRead: h.supervisor.cards.cardRead(id)?.place,
      openWorkCard: JSON.parse(afterReadAt((await readOpenWork(host, { card: id })).text)).place,
      openWorkIndex: JSON.parse(index ?? "{}").place,
      places: h.supervisor.cards.places().places.find((entry) => entry.id === id)?.place,
    };
  };
  return { h, taskId, cardId, key, reads };
}

describe("a row's place in every agent's read", () => {
  it("reads a row inside a put-aside automation card as inside it and put aside, the same in every read", async () => {
    const { h, taskId, cardId, reads } = await runWithOneRow();
    expect(h.cards().map((card) => card.id)).toContain(RUN_CARD);
    expect(h.cards().map((card) => card.id)).not.toContain(cardId);

    // The captain's minus on the automation card.
    h.supervisor.cards.setMinimized(RUN_CARD, true);
    const inside = { place: "inside", holder: RUN_CARD, holderPlace: { place: "aside" } } as const;
    expect(h.supervisor.cards.place(cardId)).toEqual(inside);
    const words = cardPlaceWords(inside, (id) => id);
    expect(words).toBe(
      `inside ${RUN_CARD}: a row of that automation card, shown only inside it, and that card is put aside by the captain, so it is off their stack until they bring it back or its author answers on it`,
    );
    expect(await reads(cardId)).toEqual({
      cardRead: words,
      openWorkCard: words,
      openWorkIndex: words,
      places: inside,
    });
    // The rows the views' stack leaves out come with their places.
    expect(h.supervisor.cards.places().rows.map((card) => card.id)).toEqual([cardId]);
    // Neither the report wake's list nor the steer check treats it as on the captain's screen.
    expect(h.supervisor.cards.shownCards(taskId)).toEqual([]);

    // Showing the row brings its automation card back, and the row with it.
    h.supervisor.cards.showOpenCard(cardId);
    const onStack = {
      place: "inside",
      holder: RUN_CARD,
      holderPlace: { place: "on_stack" },
    } as const;
    expect(h.supervisor.cards.place(cardId)).toEqual(onStack);
    expect(h.supervisor.cards.place(RUN_CARD)).toEqual({ place: "on_stack" });
    const shownWords = cardPlaceWords(onStack, (id) => id);
    expect(await reads(cardId)).toEqual({
      cardRead: shownWords,
      openWorkCard: shownWords,
      openWorkIndex: shownWords,
      places: onStack,
    });
    expect(h.supervisor.cards.shownCards(taskId).map((card) => card.id)).toEqual([cardId]);
  });
});
