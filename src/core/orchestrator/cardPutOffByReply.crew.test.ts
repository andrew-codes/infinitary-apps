/**
 * A crewmate's decision put off on the captain's see-it-later words comes
 * back at that moment (#1318: the captain replied under a crewmate's
 * decision asking for it to come back in a couple of hours, the crewmate
 * promised to raise it then, and the card stayed in Waiting on you;
 * INF-13176's plan, part put-off-by-reply). This is INF-13116's case A with
 * puts_off: a real CrewSupervisor through the crew harness on the host's
 * one clock, beside a real Scheduler wired as the app wires it. The
 * crewmate shows its card and answers through its own tools, the captain
 * types in the card's thread, and the test reads the stack, the task's
 * Waiting on you and the rule.
 */
import type { Card } from "@shared/cards";
import { nowGroupOf } from "@shared/nowPanel";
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
import { TaskProtocol } from "../tasks/taskProtocol";
import type { CrewmateSpec } from "./crewSession";
import { waitThroughAutomation } from "./putOffs";
import { Scheduler } from "./scheduler";
import { withTaskEvents } from "./taskEvents";

fakeCrewTimersEachTest();

const QUESTION = {
  id: "windows-check",
  title: "Run the Windows check on your runner?",
  body: "<p>The check runs on your Windows runner.</p>",
  asking: true,
  continues: true,
  actions: [
    { id: "run", label: "Run it", default: true },
    { id: "not-now", label: "Not now", declines: true },
  ],
};
/** The captain's words, as #1318 put them. */
const LATER = "bring this back in a couple of hours";

describe("a crewmate's decision put off on the captain's see-it-later words", () => {
  const { clock, clockedSetup } = idleLadderHarness();

  async function cardUp() {
    const crewmate = fakeCrewmate();
    const h = wakesThroughInbox(clockedSetup(crewmate));
    const { taskId } = await h.supervisor.intake.commission({
      title: "Run the Windows check",
      intent: intentOf("run the Windows check on my runner, asking me first"),
    });
    await settle();
    const spec = h.specs.at(-1) as CrewmateSpec;
    const emitCard = bindTool(EMIT_CARD_TOOL, spec);
    const reply = bindTool(REPLY_TOOL, spec);
    const endTurn = async () => {
      crewmate.emit({ type: "turn_end", taskId });
      crewmate.finishPrompt();
      await settle();
    };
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
    await emitCard.run(QUESTION);
    await endTurn();
    const card = h.supervisor.cards.snapshot().find((entry) => entry.taskId === taskId) as Card;
    // The Tasks board's own read of the task, as the window groups it.
    const protocol = new TaskProtocol({
      tasks: h.tasks,
      repos: h.repos,
      cards: {
        listOpen: () => h.cardStore.listOpen(),
        snapshot: () => h.supervisor.cards.snapshot(),
      },
      broadcastEvent: () => {},
      emit: () => {},
    });
    const waiting = () => nowGroupOf(protocol.detail(taskId) as never) === "waiting";
    return { ...h, crewmate, taskId, card, reply, endTurn, tick, waiting };
  }

  it("leaves Waiting on you at once and comes back by itself at the moment the crewmate named", async () => {
    const h = await cardUp();
    expect(h.waiting()).toBe(true);

    h.supervisor.cardActions.replyToCard(h.card.id, LATER);
    await settle();
    // The wake that carries the captain's words tells the crewmate the mark
    // exists, so a model can take it (the thread steer, INF-13176 item 5).
    const heard = [
      ...h.crewmate.promptCalls,
      ...h.crewmate.steer.mock.calls.map((call) => String(call[0])),
    ].join("\n");
    expect(heard).toContain(LATER);
    expect(heard).toContain("answer naming answers_message with puts_off");
    expect(heard).toContain("A check_back hides no card");
    const replyAt = clock.now;
    const at = new Date(replyAt + minutes(120)).toISOString();
    const answer = await h.reply.run({
      card_id: h.card.id,
      text: "I put it off; it comes back in two hours.",
      answers_message: askedOn(h.supervisor, h.card.id),
      puts_off: { kind: "date", at },
    });
    expect(answer.text).toContain("puts the card off");
    await h.endTurn();

    // Off the stack and out of Waiting on you; the task stays open, held
    // by the captain's put-off rather than by a crewmate's promise.
    const shown = () => h.supervisor.cards.snapshot().find((entry) => entry.id === h.card.id);
    expect(shown()?.actions ?? []).toEqual([]);
    expect(h.waiting()).toBe(false);
    expect(h.tasks.get(h.taskId)).toMatchObject({ status: "active", closedReason: null });
    expect(h.supervisor.cards.putOffs.forTask(h.taskId)).toHaveLength(1);

    clock.now = replyAt + minutes(119);
    await h.tick();
    expect(shown()?.actions ?? []).toEqual([]);
    expect(h.waiting()).toBe(false);

    clock.now = replyAt + minutes(121);
    await h.tick();
    const back = shown() as Card;
    expect(back).toMatchObject({ id: h.card.id, title: QUESTION.title, body: h.card.body });
    expect(back.actions.map((action) => action.id)).toEqual(
      h.card.actions.map((action) => action.id),
    );
    expect(back.ended).toBeUndefined();
    expect(h.waiting()).toBe(true);
    expect(h.supervisor.cards.putOffs.forTask(h.taskId)).toEqual([]);
  });
});
