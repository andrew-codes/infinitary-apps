/**
 * The first mate's card search (the approved plan for bringing up a card
 * from loose words; the captain: "when I ask to bring up a card I can
 * actually bring up precisely that card even when I don't write the title
 * exactly the same as the crew wrote it"). Before it the first
 * mate could not bring up "the card asking whether to allow this week's
 * reach audit export": a closed card was reachable only through a task
 * whose title or goal held the typed phrase whole. The search reads open
 * and closed cards by every word in the card's title or its task's title,
 * newest first, and says where each stands, driven here through a real
 * CrewSupervisor (tests/helpers/crewHarness.ts).
 */

import { cardPlaceWords } from "@shared/cardPlace";
import type { Card } from "@shared/cards";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reportTurn,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { ON_STACK_PLACE, type OpenWorkHost, readOpenWork } from "./openWork";

fakeCrewTimersEachTest();

/** An open_work answer's body, below the line saying when it was read. */
const afterReadAt = (text: string) => text.slice(text.indexOf("\n") + 1);

type Row = { card_id: string; title: string; task?: string; task_title?: string } & (
  | { place: string }
  | { closed: string }
);

/** A search answer as its lead line and rows. */
function rowsOf(text: string): { lead: string; rows: Row[] } {
  const [lead = "", ...lines] = afterReadAt(text).split("\n");
  return { lead, rows: lines.map((line) => JSON.parse(line) as Row) };
}

function harness() {
  const crewmate = fakeCrewmate();
  const h = setup(crewmate);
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
  /** A crew task whose crewmate asks one question on a card. */
  const asked = async (taskTitle: string, cardTitle: string) => {
    const { taskId } = await h.supervisor.intake.commission({
      title: taskTitle,
      intent: intentOf(taskTitle.toLowerCase()),
    });
    await tick();
    const cardId = `card-${taskId}-ask`;
    await h.specs
      .find((spec) => spec.taskId === taskId)
      ?.onCard?.({
        id: cardId,
        title: cardTitle,
        body: "<p>One question.</p>",
        asking: true,
        actions: [
          { id: "yes", label: "Yes", default: true },
          { id: "no", label: "No" },
        ],
      } as never);
    await reportTurn(crewmate, taskId, `I asked: ${cardTitle}`);
    h.supervisor.cards.flushBroadcast();
    // Each card a moment after the one before, so newest first has an order to keep.
    vi.advanceTimersByTime(60_000);
    return { taskId, cardId, key: h.tasks.get(taskId)?.key || taskId };
  };
  const search = async (words: string) =>
    rowsOf((await readOpenWork(host, { search: words })).text);
  return { h, host, asked, search };
}

describe("open_work search", () => {
  it("finds a closed card by words of its title and an open one by its task's title, saying where each stands", async () => {
    const { h, asked, search } = harness();
    const reach = await asked(
      "Send the weekly reach export",
      "Allow this week's reach audit export?",
    );
    const corners = await asked(
      "Curve the card corners on every surface",
      "fix(ui): keep accent edges on rounded cards",
    );
    const review = await asked(
      "Review outside pull request #1309",
      "Run the checks on outside pull request #1309?",
    );
    h.supervisor.cards.resolve(h.supervisor.cards.get(reach.cardId) as Card, "yes", "yes");
    h.supervisor.cards.setMinimized(corners.cardId, true);

    // The words in any order, folded, each in the card's title.
    const closed = await search("Export REACH audit");
    expect(closed.rows).toEqual([
      {
        card_id: reach.cardId,
        title: "Allow this week's reach audit export?",
        task: reach.key,
        task_title: "Send the weekly reach export",
        closed: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
      },
    ]);

    // "corners" is only in the task's title: the captain's words, not the crew's.
    expect((await search("card corners")).rows).toEqual([
      {
        card_id: corners.cardId,
        title: "fix(ui): keep accent edges on rounded cards",
        task: corners.key,
        task_title: "Curve the card corners on every surface",
        place: cardPlaceWords({ place: "aside" }, (id) => id),
      },
    ]);

    expect((await search("pull request")).rows).toEqual([
      expect.objectContaining({ card_id: review.cardId, place: ON_STACK_PLACE }),
    ]);

    // Every word must match: one word from each of two cards finds neither.
    expect((await search("reach corners")).rows).toEqual([]);
    // A word all three hold lists them newest first, open and closed alike.
    expect((await search("the")).rows.map((row) => row.card_id)).toEqual([
      review.cardId,
      corners.cardId,
      reach.cardId,
    ]);
  });

  it("lists twenty a page, newest first, and the next page continues from the last row", async () => {
    const { h, search, host } = harness();
    // Twenty-one closed weekly export cards, as an automation leaves one each week.
    const week = 7 * 24 * 60 * 60 * 1000;
    const start = Date.UTC(2026, 6, 6, 17);
    for (let n = 1; n <= 21; n += 1) {
      h.cardStore.upsert({
        id: `card-weekly-export-${String(n).padStart(2, "0")}`,
        author: "firstmate",
        priority: 30,
        title: `Send week ${n}'s reach export?`,
        meta: "first mate",
        body: "<p>The export is drafted.</p>",
        actions: [{ id: "send", label: "Send it", default: true }],
        status: "ready",
        createdAt: start + n * week,
      });
      h.cardStore.resolve(`card-weekly-export-${String(n).padStart(2, "0")}`, "send");
    }
    const first = await search("reach export");
    expect(first.rows.map((row) => row.title)).toEqual(
      Array.from({ length: 20 }, (_, i) => `Send week ${21 - i}'s reach export?`),
    );
    const next = first.lead.match(/next "([^"]+)"/)?.[1];
    expect(next).toBeDefined();
    const second = rowsOf((await readOpenWork(host, { next })).text);
    expect(second.rows.map((row) => row.title)).toEqual(["Send week 1's reach export?"]);
    expect(second.lead).toContain("No more.");
  });

  it("reads one of ask, card, index or search at a time", async () => {
    const { host } = harness();
    expect((await readOpenWork(host, { card: "card-x", search: "reach" })).text).toBe(
      "Read one: ask, card, index or search.",
    );
  });
});
