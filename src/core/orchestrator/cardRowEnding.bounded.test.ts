import {
  ANSWER_DONE_ACTION_ID,
  NOTE_DONE_ACTION_ID,
  SIGNED_OFF_ACTION_ID,
} from "@shared/cardLeave";
import type { Card, CardAction } from "@shared/cards";
import { SETTLED_BY_REPLY_ACTION_ID } from "@shared/endedCard";
import { describe, expect, it, vi } from "vitest";
import {
  crewCard,
  decodeContext,
  fakeClockEachTest,
  setup,
} from "../../../tests/helpers/firstmateHarness";
import { answeredWithOf } from "../cardLinks/homeCardLinks";
import { knowledgeApprovalOf } from "../knowledge/homeKnowledge";
import type { CardRowActor, CardRowEnding } from "../storage/cardRowEnding";
import { CardStore } from "../storage/cardStore";
import { UsageStore } from "../storage/usageStore";
import { readWrappedStep, usageWrapped } from "../storage/usageWrapped";

/**
 * The rule, from the goal: whatever id a card declares, every reader of the
 * card's row reads the captain's pick of it as that choice, and every other
 * ending - the app's or an agent's pick, an author's sign-off or
 * withdrawal, the host taking it down, a settled task retiring it, a
 * duplicate flag - as no choice of the captain's, even when its reason is
 * spelled like one of the card's ids.
 *
 * A bounded check: every id below, on a first mate's card and on a
 * crewmate's card, under each ending, run on the real card service over one
 * database, with every reader of the row read after each ending and the
 * outcome worked out from the rule.
 */

/**
 * An ordinary id, and every spelling a reader of the row compared an action
 * with: the note's `close`, the app's ending names, the `host:` and
 * `script:` marks and the ids of the app's own buttons.
 */
const IDS = [
  "yes",
  "close",
  "closed",
  "dismissed",
  "duplicate",
  "host:go",
  "script:go",
  NOTE_DONE_ACTION_ID,
  ANSWER_DONE_ACTION_ID,
  SIGNED_OFF_ACTION_ID,
  SETTLED_BY_REPLY_ACTION_ID,
] as const;
const ENDINGS = [
  "captain picks",
  "app picks",
  "agent picks",
  "author signs off",
  "author withdraws naming the id",
  "host takes it down naming the id",
  "task retires it naming the id",
  "duplicate flag",
] as const;
type Ending = (typeof ENDINGS)[number];
const OWNERS = ["first mate card", "crewmate card"] as const;
type Owner = (typeof OWNERS)[number];

/** A first mate's card belongs to no task, so no task's close retires it. */
function* cases() {
  for (const owner of OWNERS)
    for (const id of IDS)
      for (const ending of ENDINGS)
        if (owner === "crewmate card" || ending !== "task retires it naming the id")
          yield { owner, id, ending };
}
const CASES = [...cases()];

/** The row's ending the rule gives `ending` by the card's author, `choice` the declared id. */
function expectedEnding(ending: Ending, owner: Owner, choice: string): CardRowEnding {
  const author: CardRowActor = owner === "first mate card" ? "firstmate" : "crewmate";
  switch (ending) {
    case "captain picks":
      return { how: "chose", by: "captain", choice };
    case "app picks":
      return { how: "chose", by: "host", choice };
    case "agent picks":
      return { how: "chose", by: author, choice };
    case "author signs off":
      return { how: "signed-off", by: author };
    case "author withdraws naming the id":
      return { how: "author-withdrawal", by: author };
    case "host takes it down naming the id":
      return { how: "host-withdrawal", by: "host" };
    case "task retires it naming the id":
      return { how: "task-retired", by: "host" };
    case "duplicate flag":
      return { how: "duplicate", by: "firstmate" };
  }
}

/** The past card's ending read off the row alone, when no closing observation is readable. */
function expectedPast(ending: Ending, owner: Owner, choice: string, label: string) {
  const row = expectedEnding(ending, owner, choice);
  if (row.how === "chose")
    return {
      how: "chose",
      actionId: choice,
      label,
      ...(row.by === "captain" ? {} : { by: row.by }),
    };
  if (row.how === "signed-off") return { how: "unknown" };
  return { how: row.how, by: row.by };
}

/** What the first mate's context line for the card says the captain did, after its card's words. */
function contextLine(agent: { buildContextBlock(): string }, cardId: string) {
  const lines = (decodeContext(agent.buildContextBlock()).captain_resolutions ?? []) as string[];
  const line = lines.find((entry) => entry.startsWith(`- card ${cardId} `));
  return line?.slice(line.lastIndexOf(": ") + 2);
}

fakeClockEachTest();

describe("a card row's readers tell the captain's choice from every other ending", () => {
  it("reads every ending as the rule says, over every id, owner and ending", async () => {
    const crewCases = CASES.flatMap((c, n) => (c.owner === "crewmate card" ? [{ ...c, n }] : []));
    const caseCard = (n: number, id: string): Card => ({
      ...crewCard(`card-t${n}-case`, `t${n}`, `Which export, case ${n}?`, "<p>CSV or JSON.</p>"),
      actions: [
        { id, label: `Choice ${n}` },
        { id: "other", label: "Something else", default: true },
      ],
    });
    const { agent, supervisor, db } = setup({
      seedTasks: crewCases.map(({ n }) => ({
        id: `t${n}`,
        title: `Export case ${n}`,
        status: "idle" as const,
      })),
      // Each crewmate task holds an earlier card the captain chose on, so its
      // newest answer is that one unless the case card is the captain's.
      seedCards: crewCases.flatMap(({ n, id }) => [
        {
          ...crewCard(`card-t${n}-earlier`, `t${n}`, "Which format?", "<p>CSV.</p>"),
          actions: [{ id: "csv", label: "Use CSV", default: true }],
          // Older than the case card: answersForTask orders by creation.
          createdAt: Date.now() - 1000,
        },
        caseCard(n, id),
      ]),
    });
    const cards = supervisor.cards;
    const store = new CardStore(db);
    const original = cards.addFirstmateCard({
      title: "Which export format should the report use?",
      body: "<p>CSV or JSON.</p>",
      actions: [{ id: "csv", label: "Use CSV" }],
    });
    let captainPicks = 0;
    for (const [n, c] of CASES.entries()) {
      vi.advanceTimersByTime(1000);
      const where = JSON.stringify(c);
      const label = `Choice ${n}`;
      const taskId = `t${n}`;
      let cardId: string;
      if (c.owner === "crewmate card") {
        const earlier = cards.shown(`card-t${n}-earlier`) as Card;
        cards.resolve(earlier, "csv", "csv");
        vi.advanceTimersByTime(1000);
        cardId = `card-t${n}-case`;
      } else {
        cardId = cards.addFirstmateCard({
          title: `Which export, case ${n}?`,
          body: "<p>CSV or JSON.</p>",
          actions: [
            { id: c.id, label } satisfies CardAction,
            { id: "other", label: "Something else", default: true },
          ],
        });
      }
      const card = cards.shown(cardId) as Card;
      expect(
        card?.actions.map((action) => action.id),
        where,
      ).toContain(c.id);
      const author = c.owner === "first mate card" ? "firstmate" : "crewmate";
      const actor =
        c.owner === "first mate card"
          ? ({ kind: "firstmate" } as const)
          : ({ kind: "crewmate", taskId } as const);
      if (c.ending === "captain picks") cards.resolve(card, c.id, c.id);
      else if (c.ending === "app picks") cards.resolve(card, c.id, c.id, undefined, "host");
      else if (c.ending === "agent picks") cards.resolve(card, c.id, c.id, undefined, author);
      else if (c.ending === "author signs off")
        cards.resolve(
          { ...card, actions: [{ id: SIGNED_OFF_ACTION_ID, label: "Done" }] },
          SIGNED_OFF_ACTION_ID,
          SIGNED_OFF_ACTION_ID,
          undefined,
          author,
          undefined,
          undefined,
          { by: author },
        );
      else if (c.ending === "author withdraws naming the id") cards.close(cardId, actor, c.id);
      else if (c.ending === "host takes it down naming the id") cards.takeDown(cardId, c.id);
      else if (c.ending === "task retires it naming the id") cards.retireTaskCards(taskId, c.id);
      else cards.flagDuplicate({ cardId, duplicateOf: original, note: "same ask" });
      expect(cards.shown(cardId), where).toBeUndefined();

      const byCaptain = c.ending === "captain picks";
      if (byCaptain) captainPicks += 1;
      const ending = expectedEnding(c.ending, c.owner, c.id);
      expect(store.ending(cardId), where).toEqual(ending);
      expect(cards.resolutionOf(cardId)?.ending, where).toEqual(ending);
      expect(
        cards.captainResolutionHeadsSince(0).some((head) => head.cardId === cardId),
        where,
      ).toBe(byCaptain);
      expect(contextLine(agent, cardId), where).toBe(
        byCaptain ? `chose "${label}", just now` : undefined,
      );
      const { at: _at, ...past } = store.past(cardId, [])?.ending ?? { at: 0 };
      expect(past, where).toEqual(expectedPast(c.ending, c.owner, c.id, label));
      expect(answeredWithOf(store.ending(cardId), card.actions), where).toEqual(
        byCaptain || c.ending === "app picks" ? { said: label } : {},
      );
      if (c.owner === "crewmate card") {
        const resolution = cards.newestResolutionForTask(taskId, cardId);
        expect(resolution?.card.id, where).toBe(byCaptain ? cardId : undefined);
        expect(cards.newestResolutionForTask(taskId, cardId, true)?.card.id, where).toBe(
          byCaptain || c.ending === "app picks" ? cardId : undefined,
        );
        expect(resolution && knowledgeApprovalOf(`T-${n}`, resolution).action, where).toBe(
          byCaptain ? c.id : undefined,
        );
        expect(cards.answersForTask(taskId)[0]?.id, where).toBe(
          byCaptain ? cardId : `card-t${n}-earlier`,
        );
      }
    }
    // Two owners, eleven ids, eight endings, less the task's close on a first mate's card.
    expect(CASES).toHaveLength(11 * 8 + 11 * 7);
    // Every captain pick on a case card changed the recommendation; every
    // earlier card's pick kept it; no other ending is a decision.
    const names = { model: (ref: { id: string }) => ref.id, provider: (id: string) => id };
    const usage = new UsageStore(db);
    const wrapped = await usageWrapped(
      (step) => readWrappedStep(usage, step),
      { period: "all" },
      { now: Date.now(), names },
    );
    expect(wrapped.decisions).toEqual({
      made: crewCases.length + captainPicks,
      kept: crewCases.length,
      changed: captainPicks,
    });
  });

  it("reads a note's Got it as the captain's read of it, which chooses nothing", () => {
    const { supervisor, db } = setup({
      seedTasks: [{ id: "t1", title: "Check the reply", status: "idle" }],
      seedCards: [crewCard("card-t1-note", "t1", "The reply is ready", "<p>It reads well.</p>")],
    });
    supervisor.pressNote("card-t1-note");
    const store = new CardStore(db);
    expect(store.ending("card-t1-note")).toEqual({ how: "note-read", by: "captain" });
    const resolution = supervisor.cards.newestResolutionForTask("t1");
    expect(resolution?.card.id).toBe("card-t1-note");
    expect(resolution && knowledgeApprovalOf("T-1", resolution)).not.toHaveProperty("action");
    expect(answeredWithOf(store.ending("card-t1-note"), [])).toEqual({});
    expect(store.past("card-t1-note", [])?.ending.how).toBe("dismissed");
  });
});
