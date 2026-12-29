/**
 * A crewmate's check-back wakes it at its time while its own decision card
 * still waits on the captain (#1318: the captain replied under a crewmate's
 * decision asking for it to come back in a couple of hours, the crewmate
 * set a two-hour check-back, and nothing woke it; INF-13176's plan, part
 * check-back-wakes-under-card, with the captain's pick to wake it anyway).
 * This is INF-13116's case A: a real CrewSupervisor through the crew harness
 * on the host's one clock. The crewmate shows its card, answers the
 * captain's thread message and reports through its own tools, and the test
 * reads what reached the crewmate, the stack and the task's Waiting on you.
 */
import type { Card } from "@shared/cards";
import { nowGroupOf } from "@shared/nowPanel";
import { describe, expect, it, vi } from "vitest";
import {
  askedOn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reboot,
} from "../../../tests/helpers/crewHarness";
import {
  idleLadderHarness,
  minutes,
  settle,
  wakesThroughInbox,
} from "../../../tests/helpers/idleLadderHarness";
import { EMIT_CARD_TOOL } from "../pi/cardTool";
import { REPLY_TOOL, REPORT_TOOL } from "../pi/crewmateTaskTools";
import { bindTool } from "../session/tools";
import { InboxStore } from "../storage/inboxStore";
import { TaskProtocol } from "../tasks/taskProtocol";
import type { CrewmateSpec } from "./crewSession";
import type { CrewSupervisor } from "./crewSupervisor";

fakeCrewTimersEachTest();

const QUESTION = {
  id: "windows-check",
  title: "Run the Windows check on your runner?",
  body: "<p>The check runs on your Windows runner.</p>",
  asking: true,
  continues: true,
  actions: [
    { id: "run", label: "Run it", default: true },
    { id: "not-now", label: "Not now", declines: true as const },
  ],
};
/** The captain's words, as #1318 put them. */
const LATER = "bring this back in a couple of hours";
/** The opening of the steer a timed wait's end sends (`timedWaitOver`). */
const TIME_HAS_COME = "The time this task was waiting for has come";

describe("a crewmate's check-back while its decision card waits on the captain", () => {
  const { clock, clockedSetup } = idleLadderHarness();

  /**
   * A crewmate that showed its decision, answered the captain's see-it-later
   * reply under it and ended its turn on a two-hour check-back, as #1318's did.
   */
  async function checkedBack() {
    const crewmate = fakeCrewmate();
    const h = wakesThroughInbox(clockedSetup(crewmate));
    const { taskId } = await h.supervisor.intake.commission({
      title: "Run the Windows check",
      intent: intentOf("run the Windows check on my runner, asking me first"),
    });
    await settle();
    const spec = h.specs.at(-1) as CrewmateSpec;
    const endTurn = async () => {
      crewmate.emit({ type: "turn_end", taskId });
      crewmate.finishPrompt();
      await settle();
    };
    await bindTool(EMIT_CARD_TOOL, spec).run(QUESTION);
    await endTurn();
    const card = h.supervisor.cards.snapshot().find((entry) => entry.taskId === taskId) as Card;
    h.supervisor.cardActions.replyToCard(card.id, LATER);
    await settle();
    await bindTool(REPLY_TOOL, spec).run({
      card_id: card.id,
      text: "I look again in two hours; the card stays up for your answer.",
      answers_message: askedOn(h.supervisor, card.id),
    });
    const reportedAt = clock.now;
    await bindTool(REPORT_TOOL, spec).run({
      text: "Waiting on the captain's answer on the Windows check card.",
      summary: "Waiting on the Windows check card",
      check_back: { minutes: 120, waiting_for: "the captain's see-it-later ask" },
    });
    await endTurn();
    const heard = () =>
      [...crewmate.promptCalls, ...crewmate.steer.mock.calls.map((call) => String(call[0]))].filter(
        (words) => words.includes(TIME_HAS_COME),
      );
    return { ...h, crewmate, taskId, card, reportedAt, heard };
  }

  /** The first mate's own decision about the task, whose answer wakes only the first mate. */
  const askAsFirstmate = (supervisor: CrewSupervisor, taskId: string, id: string) =>
    supervisor.cards.addFirstmateCard({ ...QUESTION, id, taskId });

  it("wakes the crewmate once at +120 minutes, leaving the card up and the task in Waiting on you", async () => {
    const h = await checkedBack();
    const { taskId, card, reportedAt, heard } = h;
    const sweep = async (at: number) => {
      clock.now = at;
      h.supervisor.watch.reconcileIdle(clock.now);
      await h.supervisor.watch.sweepGates(clock.now);
      await settle();
    };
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
    const shown = () => h.supervisor.cards.snapshot().find((entry) => entry.id === card.id);
    expect(h.tasks.get(taskId)?.gate).toMatchObject({ kind: "captain", ref: card.id });
    expect(waiting()).toBe(true);

    await sweep(reportedAt + minutes(119));
    expect(heard()).toEqual([]);

    await sweep(reportedAt + minutes(120));
    expect(heard()).toHaveLength(1);
    expect(heard()[0]).toContain(`${TIME_HAS_COME} (the captain's see-it-later ask).`);
    expect(heard()[0]).toContain(
      `The card "${QUESTION.title}" is still up and waits on the captain`,
    );
    expect(heard()[0]).toContain("asks nothing of them");
    // The gate and the card stay the captain's.
    expect(h.tasks.get(taskId)?.gate).toMatchObject({ kind: "captain", ref: card.id });
    expect(shown()?.actions.map((action) => action.id)).toEqual(
      card.actions.map((action) => action.id),
    );
    expect(shown()?.actions).not.toEqual([]);
    expect(waiting()).toBe(true);

    await sweep(reportedAt + minutes(121));
    await sweep(reportedAt + minutes(180));
    expect(heard()).toHaveLength(1);
  });

  // The review of #1318's fix, finding lost-when-card-leaves: a card held the
  // one gate slot as the check-back was reported, and its answer, which goes
  // to the first mate, starts no turn on the task.
  it("wakes the crewmate at its time after a card left without starting its turn", async () => {
    const h = await checkedBack();
    const { taskId, reportedAt, heard, tasks, supervisor } = h;
    supervisor.cards.close(h.card.id, { kind: "crewmate", taskId });
    const asked = askAsFirstmate(supervisor, taskId, "runner-choice");
    await settle();
    expect(tasks.get(taskId)?.gate).toMatchObject({ kind: "captain", ref: asked });
    supervisor.cards.close(asked, { kind: "firstmate" });
    await settle();
    const until = reportedAt + minutes(120);
    expect(tasks.get(taskId)?.gate).toMatchObject({ kind: "at-time", until });

    clock.now = until - 1;
    await supervisor.watch.sweepGates(clock.now);
    await settle();
    expect(heard()).toEqual([]);
    clock.now = until;
    await supervisor.watch.sweepGates(clock.now);
    await settle();
    expect(heard()).toHaveLength(1);
    expect(heard()[0]).not.toContain("waits on the captain");
  });

  // The same review, finding refused-steer-retried: a steer with no
  // conversation to resume records no name, and each sweep tried it again.
  it("tries a check-back's steer that cannot go once, not at every sweep", async () => {
    const h = await checkedBack();
    h.tasks.turns.setSessionFile(h.taskId, null);
    h.supervisor.disposeAll();
    const next = reboot(h, async () => fakeCrewmate(), { now: () => clock.now });
    next.setFirstmateHooks({ notifyOp: () => {}, retryConverse: () => {} });
    await settle();
    const refused = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const late of [0, 1, 2]) {
      clock.now = h.reportedAt + minutes(120 + late);
      await next.watch.sweepGates(clock.now);
      await settle();
    }
    expect(
      refused.mock.calls.filter(([line]) => String(line).includes("timed wait's steer")),
    ).toHaveLength(1);
    refused.mockRestore();
    next.disposeAll();
  });

  // INF-13176's plan, part check-back-wakes-under-card: "once even across a
  // restart". Rule: while no turn starts on the task, a check-back's crewmate
  // is sent one wake at the first sweep from its time on, and never another,
  // whatever cards come and go and however often the app restarts.
  // Bounded: every order of four steps over a card of the first mate's
  // going up, every card coming down, the time coming, a sweep and a restart.
  // The task is paused for its computer's work hours, which keeps its wake on
  // the lane, so no turn clears the check-back and only its name holds it to one.
  type Step = "card" | "down" | "due" | "sweep" | "restart";
  const STEPS: Step[] = ["card", "down", "due", "sweep", "restart"];
  const orders = (length: number): Step[][] =>
    length === 0
      ? [[]]
      : orders(length - 1).flatMap((rest) => STEPS.map((step) => [...rest, step]));
  const runs = orders(4);

  it(`sends one wake per check-back in every order of cards, sweeps and restarts (${runs.length} orders)`, async () => {
    for (const sequence of runs) {
      const h = await checkedBack();
      const { taskId } = h;
      h.tasks.placement.setHoursWatch(taskId, {
        paused: { on: null, workHours: true, at: clock.now },
      });
      let app = { supervisor: h.supervisor, inbox: h.inbox };
      const sent = () =>
        app.inbox.allFor(taskId).filter((row) => row.facts?.kind === "timed-wait-over").length;
      let due = false;
      let swept = false;
      // Every order ends on two sweeps past the time, so each one must send.
      for (const [index, step] of [...sequence, "due", "sweep", "sweep"].entries()) {
        const label = `${sequence.join(",")} @${index} ${step}`;
        const { supervisor } = app;
        if (step === "card") askAsFirstmate(supervisor, taskId, `question-${index}`);
        if (step === "down")
          for (const card of supervisor.cards.snapshot())
            supervisor.cards.takeDown(card.id, "The question is settled.");
        if (step === "due" && !due) {
          due = true;
          clock.now = h.reportedAt + minutes(120);
        }
        if (step === "restart") {
          supervisor.disposeAll();
          const inbox = new InboxStore(h.db, { now: () => clock.now });
          const next = reboot(
            { paths: h.paths, db: h.db, workspace: h.workspace },
            async () => fakeCrewmate(),
            {
              inbox,
              now: () => clock.now,
            },
          );
          next.setFirstmateHooks({ notifyOp: () => {}, retryConverse: () => {} });
          app = { supervisor: next, inbox };
        }
        if (step === "sweep") {
          await supervisor.watch.sweepGates(clock.now);
          swept ||= due;
        }
        await settle();
        if (!due) expect(sent(), label).toBe(0);
        else if (swept) expect(sent(), label).toBe(1);
        else expect(sent(), label).toBeLessThanOrEqual(1);
      }
      app.supervisor.disposeAll();
    }
  }, 240_000);
});
