/**
 * The approved plan for bringing up a card from loose words (the captain: "when I
 * ask to bring up a card I can actually bring up precisely that card even
 * when I don't write the title exactly the same as the crew wrote it", and
 * "ask which" when two fit). Before it the first mate answered
 * that it could not bring a card to the front: show-card was named only in
 * app_state's catalog. The first mate's own context and tools, as a real
 * FirstmateAgent serves them, now name the move beside its open cards and
 * find a closed card by loose words.
 */

import type { Card } from "@shared/cards";
import { describe, expect, it, vi } from "vitest";
import {
  crewCard,
  decodeContext,
  fakeClockEachTest,
  setup,
  toolsOf,
} from "../../../tests/helpers/firstmateHarness";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeClockEachTest();

describe("the first mate brings up the card the captain names", () => {
  it("names show-card and card-aside beside its open cards, with the search for one they do not list", () => {
    const { agent } = setup({
      seedTasks: [{ id: "t58", title: "Check if PR 58 merged", status: "idle" }],
      seedCards: [crewCard("card-t58-1", "t58", "PR 58 is merged", "<p>Merged.</p>")],
    });
    const context = decodeContext(agent.buildContextBlock());
    const note = String(context.open_cards_note);
    expect(note).toContain(
      "infinitary-app-axi change show-card or card-aside with value.cardId set to a card_id from open_cards",
    );
    expect(note).toContain("infinitary-task-axi open-work search");
    expect(note).toContain("ask which, naming the two or three closest titles");
    // The note sits beside the rows it points into.
    const keys = Object.keys(context);
    expect(keys.indexOf("open_cards_note")).toBe(keys.indexOf("open_cards") - 1);
  });

  it("finds a closed card through its open_work tool by words from the task's title", async () => {
    const reach = crewCard(
      "card-reach-1",
      "reach",
      "Allow this week's reach audit export?",
      "<p>The export is drafted for 14 subscribers.</p>",
    );
    const { agent, supervisor, specs } = setup({
      seedTasks: [{ id: "reach", title: "Send the weekly subscriber export", status: "idle" }],
      seedCards: [reach],
    });
    supervisor.cards.resolve(supervisor.cards.get(reach.id) as Card, "closed", "closed");
    await agent.converse("bring up the subscriber export card");
    const read = toolsOf(specs).get("open_work");
    const result = await read?.execute("s1", { search: "subscriber export" });
    const text = (result?.content[0] as { text?: string } | undefined)?.text ?? "";
    const rows = text
      .split("\n")
      .slice(2)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(rows).toEqual([
      expect.objectContaining({
        card_id: reach.id,
        title: "Allow this week's reach audit export?",
        task_title: "Send the weekly subscriber export",
        closed: expect.any(String),
      }),
    ]);
  });
});
