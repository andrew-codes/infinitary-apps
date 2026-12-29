/**
 * A put-off card comes back with what the captain left on it (#578: a way
 * to put any card off and have it come back "keeping the answers they had
 * started"; INF-13176's approved plan, part put-off-keeps-picks). Before,
 * the write that resolved the card deleted its draft and the raise opened
 * the card anew, so it came back empty. Each case drives a real
 * CrewSupervisor through the crew harness with the drafts' real writer
 * (`CardDrafts`) on the same database, beside a real Scheduler wired as the
 * app wires it, and reads the draft every window and phone reads
 * (`inf:cards:drafts`) once the card is back. The model picked on a review
 * button comes back too: "The pick stays with the card's unsent answers"
 * (INF-17040's approved plan, part review-model-menu).
 */

import type { CardNote } from "@shared/cardNotes";
import type { Card } from "@shared/cards";
import type { StoredReviewModelPick } from "@shared/reviewModelPick";
import { describe, expect, it } from "vitest";
import {
  askedOn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
} from "../../../tests/helpers/crewHarness";
import {
  idleLadderHarness,
  minutes,
  settle,
  wakesThroughInbox,
} from "../../../tests/helpers/idleLadderHarness";
import { EMIT_CARD_TOOL } from "../pi/cardTool";
import { REPLY_TOOL } from "../pi/crewmateTaskTools";
import { bindTool } from "../session/tools";
import { ScheduleStore } from "../storage/scheduleStore";
import type { CrewmateSpec } from "./crewSession";
import { waitThroughAutomation } from "./putOffs";
import { Scheduler } from "./scheduler";
import { withTaskEvents } from "./taskEvents";

fakeCrewTimersEachTest();

const QUESTION = {
  id: "release-day",
  title: "Which day should the release go out?",
  body: `<fieldset><legend>Release day</legend>
<label><input type="radio" name="day" value="tuesday" data-inf-recommended> Tuesday</label>
<label><input type="radio" name="day" value="thursday"> Thursday</label>
<label><input type="radio" name="day" value="other" data-inf-write-in> Something else</label>
</fieldset>`,
  asking: true,
  continues: true,
};
const SHIP = { id: "ship", label: "Ship on that day", default: true };
const HOLD = { id: "hold", label: "Hold the release", declines: true };
/** The captain picked Thursday, not the recommended Tuesday. */
const THURSDAY = { name: "day", values: ["thursday"], labels: ["Thursday"], changed: true };
const WORDS = "Check the translations are in first";
const NOTE: CardNote = {
  start: 0,
  key: "fieldset0",
  kind: "fieldset",
  excerpt: "Release day",
  comment: "Not a Friday",
  line: 1,
};

const MODEL_PICK: StoredReviewModelPick = {
  actionId: "critique",
  pick: { model: "openai/gpt-6.2-sol" },
  name: "GPT-6.2 Sol",
  level: "high",
};

describe("a put-off card comes back with what the captain left on it", () => {
  const { clock, clockedSetup } = idleLadderHarness();

  async function cardUp(actions: object[]) {
    const crewmate = fakeCrewmate();
    const h = wakesThroughInbox(clockedSetup(crewmate));
    const { taskId } = await h.supervisor.intake.commission({
      title: "Ship the release",
      intent: intentOf("ship the release on the day I pick"),
    });
    await settle();
    const spec = h.specs.at(-1) as CrewmateSpec;
    const reply = bindTool(REPLY_TOOL, spec);
    const putOffs = h.supervisor.cards.putOffs;
    const scheduler = new Scheduler({
      store: new ScheduleStore(h.db),
      notify: () => null,
      broadcastEvent: () => {},
      now: () => clock.now,
      events: withTaskEvents(h.tasks),
      raise: (cardId) => void putOffs.raiseCard(cardId),
    });
    waitThroughAutomation(putOffs, scheduler, h.tasks);
    const tick = async () => {
      scheduler.tick(clock.now);
      await scheduler.settled();
      await h.supervisor.watch.sweepGates(clock.now);
      await settle();
      await scheduler.settled();
    };
    await bindTool(EMIT_CARD_TOOL, spec).run({ ...QUESTION, actions });
    crewmate.emit({ type: "turn_end", taskId });
    crewmate.finishPrompt();
    await settle();
    const card = h.supervisor.cards.snapshot().find((entry) => entry.taskId === taskId) as Card;
    const shown = () => h.supervisor.cards.snapshot().find((entry) => entry.id === card.id);
    /** The draft as every window reads it at its welcome, this card's alone. */
    const read = () => h.cardDrafts.read().find((draft) => draft.cardId === card.id);
    return { ...h, taskId, card, reply, tick, shown, read };
  }

  it("brings back the picks, field words and notes when its crewmate put it off on the captain's words", async () => {
    const h = await cardUp([SHIP, HOLD]);
    // The captain picks, writes in the card's field and leaves a note, as a window sends them.
    h.cardDrafts.change(h.card.id, {
      since: 0,
      ...(h.card.lifecycleId ? { lifecycle: h.card.lifecycleId } : {}),
      answers: [THURSDAY],
      words: WORDS,
      notes: [NOTE],
    });
    h.supervisor.cardActions.replyToCard(h.card.id, "show me this again in two hours");
    await settle();
    const replyAt = clock.now;
    await h.reply.run({
      card_id: h.card.id,
      text: "I put it off for two hours.",
      answers_message: askedOn(h.supervisor, h.card.id),
      puts_off: { kind: "date", at: new Date(replyAt + minutes(120)).toISOString() },
    });
    await settle();
    expect(h.shown()?.actions ?? []).toEqual([]);
    expect(h.read()).toBeUndefined();

    clock.now = replyAt + minutes(121);
    await h.tick();
    const back = h.shown() as Card;
    expect(back.actions.map((action) => action.id)).toEqual(
      h.card.actions.map((action) => action.id),
    );
    expect(back.lifecycleId).not.toBe(h.card.lifecycleId);
    expect(h.read()).toMatchObject({
      lifecycle: back.lifecycleId,
      answers: [THURSDAY],
      words: WORDS,
      notes: [NOTE],
    });
  });

  it("brings back a put-off on the captain's word with its picks when the first mate raises it", async () => {
    const h = await cardUp([SHIP, HOLD]);
    h.cardDrafts.change(h.card.id, {
      since: 0,
      ...(h.card.lifecycleId ? { lifecycle: h.card.lifecycleId } : {}),
      answers: [THURSDAY],
    });
    h.supervisor.cardActions.replyToCard(h.card.id, "hold this until I say");
    await settle();
    await h.reply.run({
      card_id: h.card.id,
      text: "I put it off until you say.",
      answers_message: askedOn(h.supervisor, h.card.id),
      puts_off: { kind: "word" },
    });
    await settle();
    expect(h.read()).toBeUndefined();

    expect(h.supervisor.cards.putOffs.raiseForTask(h.taskId)).toBe(1);
    await settle();
    const back = h.shown() as Card;
    expect(h.read()).toMatchObject({ lifecycle: back.lifecycleId, answers: [THURSDAY], words: "" });
  });

  it("brings back a model picked on the review button alone, put off by a reply or by a Not until click", async () => {
    for (const way of ["reply", "click"] as const) {
      const h = await cardUp([
        SHIP,
        { id: "later", label: "Not until I say", until: { kind: "word" } },
      ]);
      h.cardDrafts.change(h.card.id, {
        since: 0,
        ...(h.card.lifecycleId ? { lifecycle: h.card.lifecycleId } : {}),
        reviewModel: MODEL_PICK,
      });
      if (way === "click")
        h.supervisor.cardActions.act(h.card.id, "later", "chrome", { answers: [] });
      else {
        h.supervisor.cardActions.replyToCard(h.card.id, "hold this until I say");
        await settle();
        await h.reply.run({
          card_id: h.card.id,
          text: "I put it off until you say.",
          answers_message: askedOn(h.supervisor, h.card.id),
          puts_off: { kind: "word" },
        });
      }
      await settle();
      expect(h.shown(), way).toBeUndefined();
      expect(h.read(), way).toBeUndefined();

      expect(h.supervisor.cards.putOffs.raiseForTask(h.taskId), way).toBe(1);
      await settle();
      const back = h.shown() as Card;
      expect(h.read(), way).toMatchObject({
        lifecycle: back.lifecycleId,
        answers: [],
        reviewModel: MODEL_PICK,
      });
    }
  });

  it("brings back a Not until click's sent answers as the card's picks, leaving out the words that went", async () => {
    const h = await cardUp([
      SHIP,
      { id: "later", label: "Not until tomorrow", until: { kind: "word" } },
    ]);
    const typed = { name: "anything_else", values: [], changed: true, written: WORDS };
    h.supervisor.cardActions.act(h.card.id, "later", "chrome", { answers: [THURSDAY, typed] });
    await settle();
    expect(h.shown()).toBeUndefined();
    expect(h.read()).toBeUndefined();

    expect(h.supervisor.cards.putOffs.raiseForTask(h.taskId)).toBe(1);
    await settle();
    const back = h.shown() as Card;
    expect(back.actions.map((action) => action.id)).toEqual(
      h.card.actions.map((action) => action.id),
    );
    expect(h.read()).toMatchObject({ lifecycle: back.lifecycleId, answers: [THURSDAY], words: "" });
  });
});
