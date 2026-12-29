import type { Card, CardAction, CardEffect } from "@shared/cards";
import { describe, expect, it } from "vitest";
import { fakeCrewmate, fakeCrewTimersEachTest, setup } from "../../../tests/helpers/crewHarness";
import { lintCardShape } from "../pi/cardLint";
import { CardStore } from "../storage/cardStore";
import { seedTask } from "../tasks/seedTask";

/**
 * The rules, from issue #3161, where a card sent both the captain's answers
 * and their Not now into a discard with no question:
 *
 * 1. Every button that discards a task asks before it is sent, whoever wrote
 *    the card and however it came to be shown; no other button does.
 * 2. A card never goes up with a discard on two buttons, on the one marked
 *    as its author's no, or on the default while it asks a named question;
 *    any other card with a discard does.
 *
 * Bounded checks: every combination of the facts below, on the real code.
 */
fakeCrewTimersEachTest();

const DISCARD: CardEffect = { kind: "settle", mode: "discard" };
const QUESTIONS = {
  none: "",
  radio: `<fieldset><legend>Which depth unit?</legend>
<label><input type="radio" name="unit" value="metres" required data-inf-recommended> Metres</label>
<label><input type="radio" name="unit" value="fathoms"> Fathoms</label>
<label><input type="radio" name="unit" value="else" data-inf-write-in> Something else</label></fieldset>`,
  checkbox: `<label><input type="checkbox" name="legend" value="yes"> Draw a legend too</label>`,
  select: `<label for="unit">Which depth unit?</label><select id="unit" name="unit" required><option value="">Choose</option><option value="metres">Metres</option><option value="else" data-inf-write-in>Something else</option></select>`,
  text: `<label for="name">What is the chart called?</label><input id="name" name="chart-name">`,
  textarea: `<label for="note">What should the note say?</label><textarea id="note" name="note"></textarea>`,
} as const;

describe("a discard that cannot be meant (#3161)", () => {
  it("refuses exactly the three shapes, over every card of two or three buttons", () => {
    const wrong: unknown[] = [];
    let refused = 0;
    let passed = 0;
    for (const count of [2, 3])
      for (let discards = 0; discards < 2 ** count; discards++)
        for (let byDefault = 0; byDefault < count; byDefault++)
          for (let declines = -1; declines < count; declines++)
            for (const asks of Object.keys(QUESTIONS) as (keyof typeof QUESTIONS)[]) {
              const drops = (at: number) => Math.floor(discards / 2 ** at) % 2 === 1;
              const buttons = Array.from({ length: count }, (_, at) => at);
              const refusal = lintCardShape({
                title: "The harbour chart needs a depth unit",
                body: `<p>The chart is half drawn.</p>${QUESTIONS[asks]}`,
                actions: buttons.map((at) => ({
                  id: `choice-${at}`,
                  label: `Choice ${at}`,
                  ...(at === byDefault ? { default: true } : {}),
                  ...(at === declines ? { declines: true as const } : {}),
                  ...(drops(at) ? { effect: DISCARD } : {}),
                })),
              });
              const meant =
                buttons.filter(drops).length < 2 &&
                !(declines >= 0 && drops(declines)) &&
                !(asks !== "none" && drops(byDefault));
              if (meant) passed++;
              else refused++;
              if (
                meant ? refusal !== undefined : !refusal?.includes("settle discard on one button")
              )
                wrong.push({ count, discards, byDefault, declines, asks, refusal });
            }
    expect(wrong).toEqual([]);
    expect([refused, passed].every((n) => n > 0)).toBe(true);
  });
});

describe("a discard asks before it is sent (#3161)", () => {
  const EFFECTS: Record<string, CardEffect | undefined> = {
    none: undefined,
    discard: DISCARD,
    "discard confirmed": { ...DISCARD, confirm: true },
    merge: { kind: "merge", after: "close" },
    open: { kind: "open", target: "settings" },
    host: { kind: "host", op: "continue-task", arg: "chart" },
  };

  const cases = (["crewmate", "firstmate", "host"] as const).flatMap((author) =>
    (["written", "revised", "saved before the mark"] as const).map((shown) => ({ author, shown })),
  );

  it.each(cases)(
    "$author's card, $shown: marks each discard and nothing else",
    ({ author, shown }) => {
      const { supervisor, tasks, cardStore, db } = setup(fakeCrewmate());
      seedTask(tasks, { id: "chart", title: "Chart the harbour", status: "idle" });
      const actions = Object.entries(EFFECTS).map(
        ([id, effect]): CardAction => ({ id, label: id, ...(effect ? { effect } : {}) }),
      );
      const card: Card = {
        id: "card-chart",
        taskId: "chart",
        author,
        priority: 30,
        title: "The chart's branch adds nothing",
        meta: "",
        body: "<p>Main already holds this chart.</p>",
        actions,
        status: "ready",
        createdAt: 1000,
      };
      if (shown === "saved before the mark") cardStore.upsert(card);
      else supervisor.cards.put(shown === "revised" ? { ...card, actions: [] } : card);
      if (shown === "revised") supervisor.cards.put(card, { revise: true });
      const read =
        shown === "saved before the mark"
          ? new CardStore(db).listOpen().find((open) => open.id === card.id)
          : supervisor.cards.get(card.id);
      expect(
        read?.actions.filter((action) => action.confirmDiscard).map((action) => action.id),
      ).toEqual(["discard", "discard confirmed"]);
    },
  );
});
