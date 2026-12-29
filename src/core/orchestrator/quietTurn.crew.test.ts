/**
 * A quiet turn in a new conversation (docs/report-sort.md, "The quiet look"
 * and "The priority notice"), from outside report #2004 and its approved
 * plan's part keep-hold: "a turn that reads only the app's quiet look or a
 * priority notice leaves the task as it was even when a conversation-restart
 * row rides it". The conversation is reopened as after an app update, by the
 * supervisor's own open, which queues the restart's reason itself.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { describe, expect, it, vi } from "vitest";
import {
  endTurn,
  type FakeCrewmate,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
} from "../../../tests/helpers/crewHarness";
import {
  failTurn,
  idleLadderHarness,
  minutes,
  settle,
  wakesThroughInbox,
} from "../../../tests/helpers/idleLadderHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { UsageStore } from "../storage/usageStore";
import { seedTask } from "../tasks/seedTask";
import { persistentBefore } from "./effortSwitches";
import { ModelWaitError } from "./moveErrors";
import { PRIORITY_NOTICE_LEAD } from "./priorityNotice";
import { QUIET_LOOK_OPENING } from "./quietLook";

fakeCrewTimersEachTest();

const RESTARTED = "Your conversation has restarted:";
const BRIEF = "Goal: bring back the support answer.";
const MODEL = { provider: CLAUDE_PROVIDER_ID, id: "claude-opus-5-5" };

describe("a quiet turn in a new conversation", () => {
  const { clock, hostClock, clockedSetup, stopped, sweepWhenDue } = idleLadderHarness();
  type Harness = ReturnType<typeof clockedSetup>;

  /** A task the first mate holds until an event, whose crewmate has no conversation open. */
  function held() {
    const earlier = join(scratchDir("quiet-turn-"), "earlier.jsonl");
    writeFileSync(earlier, "");
    const crewmate = fakeCrewmate({
      model: MODEL,
      sessionId: "s-new",
      resume: { backend: "pi", sessionFile: "/tmp/s-new.jsonl" },
      renewal: { from: earlier, changed: ["prompt"] },
    });
    const h = wakesThroughInbox(clockedSetup(crewmate, { usageLedger: { at: hostClock } }));
    const taskId = "t-held";
    seedTask(h.tasks, {
      id: taskId,
      title: "Ask support",
      status: "idle",
      sessionFile: earlier,
      createdAt: clock.now,
    });
    h.tasks.recordBrief(taskId, [BRIEF]);
    new UsageStore(h.db).record({
      taskId,
      accountId: "acct_claude",
      model: MODEL,
      usage: { input: 6, output: 38, cacheRead: 0, cacheWrite: 41_200, cacheLifetime: "1h" },
      requestStartedAt: clock.now,
      at: clock.now,
    });
    const held = h.tasks.turns.hold(taskId, {
      until: clock.now + minutes(600),
      reason: "support answers the ticket",
      ref: "rule-support-answers",
      update: { device: null, from: "0.8.19" },
    });
    expect(held.ok).toBe(true);
    // The idle clock a waiting task already has when its look comes due.
    h.tasks.turns.markIdle(taskId, { at: clock.now });
    expect(h.tasks.get(taskId)?.idleSince).toBe(clock.now);
    const kept = () => {
      const record = h.tasks.get(taskId);
      return {
        gate: record?.gate,
        idleSince: record?.idleSince,
        recoveryRung: record?.recoveryRung,
      };
    };
    const reports = () => h.tasks.timeline(taskId).filter((event) => event.kind === "report");
    const look = async () => {
      clock.now += minutes(54);
      h.supervisor.watch.sendQuietLooks();
      await settle();
      await settle();
    };
    const raise = async () => {
      h.tasks.updateFields(taskId, { priority: 0 }, "firstmate");
      expect(h.supervisor.notePriority(taskId, 2)).toBe(true);
      await h.supervisor.watch.sweepInbox(clock.now);
      await settle();
    };
    return { ...h, crewmate, taskId, kept, reports, look, raise };
  }

  it.each([
    { reads: "a quiet look", send: "look" as const, words: QUIET_LOOK_OPENING },
    { reads: "a priority notice", send: "raise" as const, words: PRIORITY_NOTICE_LEAD },
  ])("keeps a hold with its event through $reads", async ({ send, words }) => {
    const h = held();
    const before = h.kept();
    expect(before.gate).toMatchObject({
      ref: "rule-support-answers",
      update: { device: null, from: "0.8.19" },
    });
    await h[send]();
    expect(h.crewmate.promptCalls).toHaveLength(1);
    expect(h.crewmate.promptCalls[0]).toContain(RESTARTED);
    expect(h.crewmate.promptCalls[0]).toContain(words);
    await endTurn(h.crewmate, h.taskId, "Still waiting for support.");

    expect(h.kept()).toEqual(before);
    expect(h.reports()).toEqual([]);
    expect(h.ops).toEqual([]);
    expect(h.inbox.allFor(h.taskId)).toEqual([]);
  });

  it("drops only the look when its provider fails, so the next turn still reads why the conversation is new", async () => {
    const h = held();
    const before = h.kept();
    await h.look();
    await failTurn(h.crewmate, h.taskId, "upstream 529");
    expect(h.kept()).toEqual(before);
    expect(h.ops).toEqual([]);
    expect(h.crewmate.promptCalls).toHaveLength(1);

    await h.supervisor.steer.steerCrewmate(h.taskId, "Support answered; read it.");
    await settle();
    const next = h.crewmate.promptCalls.at(-1) ?? "";
    expect(next).toContain(RESTARTED);
    expect(next).toContain(BRIEF);
    expect(next).not.toContain(QUIET_LOOK_OPENING);
  });

  /** A crewmate whose conversation filled part way through its work, with a priority notice waiting for its turn's end. */
  async function cutMidWork(fresh: FakeCrewmate, beforeCut?: (h: Harness) => void) {
    const crewmate = fakeCrewmate();
    const h = wakesThroughInbox(clockedSetup(crewmate, { crewmates: [fresh] }));
    const { taskId } = await h.supervisor.intake.commission({
      title: "Read the big logs",
      intent: intentOf("read every log part and report"),
    });
    await settle();
    h.tasks.updateFields(taskId, { priority: 0 }, "firstmate");
    expect(h.supervisor.notePriority(taskId, 2)).toBe(true);
    beforeCut?.(h);
    crewmate.emit({
      type: "turn_failed",
      taskId,
      error: "This request exceeds the context window.",
      contextOverflow: true,
    });
    await endTurn(crewmate, taskId);
    await settle();
    return { ...h, taskId };
  }

  const reported = (h: Pick<Harness, "tasks">, taskId: string) =>
    h.tasks
      .timeline(taskId)
      .filter((event) => event.kind === "report")
      .map((event) => event.text);

  const inNewConversation = () =>
    fakeCrewmate({ sessionId: "s2", resume: { backend: "pi", sessionFile: "/tmp/s2.jsonl" } });

  // The rule must not reach work under way: the notice waits for the turn's end, and the fresh
  // conversation that goes on with the work reads it beside its restart's reason. The retry and
  // the wait for a model come from this change's review: the lane's sweep delivers the same rows.
  it.each([
    { delivery: "at once", cut: undefined },
    {
      delivery: "again after its provider failed the turn",
      cut: async (h: Harness, fresh: FakeCrewmate, taskId: string) => {
        await failTurn(fresh, taskId, "upstream 529");
        await sweepWhenDue(h, taskId);
      },
    },
  ])(
    "still reports the work a new conversation carries on beside a priority notice, delivered $delivery",
    async ({ cut }) => {
      const fresh = inNewConversation();
      const h = await cutMidWork(fresh);
      expect(fresh.promptCalls).toHaveLength(1);
      await cut?.(h, fresh, h.taskId);
      expect(fresh.promptCalls).toHaveLength(cut ? 2 : 1);
      expect(fresh.promptCalls[0]).toContain(RESTARTED);
      expect(fresh.promptCalls[0]).toContain(PRIORITY_NOTICE_LEAD);
      await endTurn(fresh, h.taskId, "The third log part holds the error.");
      expect(reported(h, h.taskId)).toEqual(["The third log part holds the error."]);
    },
  );

  it("still reports the work carried on by a restart that waited for a model", async () => {
    const fresh = inNewConversation();
    const h = await cutMidWork(fresh, ({ sessions }) => {
      const open = sessions.open as unknown as ReturnType<typeof vi.fn>;
      open.mockImplementationOnce(async () => {
        throw new ModelWaitError("No account serves this model yet.");
      });
    });
    expect(fresh.promptCalls).toEqual([]);
    await sweepWhenDue(h, h.taskId);
    expect(fresh.promptCalls).toHaveLength(1);
    expect(fresh.promptCalls[0]).toContain(RESTARTED);
    expect(fresh.promptCalls[0]).toContain(PRIORITY_NOTICE_LEAD);
    await endTurn(fresh, h.taskId, "The third log part holds the error.");
    expect(reported(h, h.taskId)).toEqual(["The third log part holds the error."]);
  });

  it("still reports the work a change of effort carries on in the same conversation after a failed turn", async () => {
    const resume = { backend: "pi" as const, sessionFile: "/tmp/s1.jsonl" };
    const crewmate = fakeCrewmate({ resume, reasoning: { level: "high" } });
    const reopened = fakeCrewmate({ resume, reasoning: { level: "low" } });
    const h = wakesThroughInbox(clockedSetup(crewmate, { crewmates: [reopened] }));
    const { taskId } = await h.supervisor.intake.commission({
      title: "Read the big logs",
      intent: intentOf("read every log part and report"),
    });
    await settle();
    const before = h.tasks.get(taskId)?.shape;
    h.tasks.updateFields(taskId, { reasoning: "low" }, "captain");
    h.supervisor.moves.efforts.asked(
      taskId,
      "captain",
      before?.override_reasoning,
      persistentBefore(before),
    );
    h.tasks.updateFields(taskId, { priority: 0 }, "firstmate");
    expect(h.supervisor.notePriority(taskId, 2)).toBe(true);
    expect((await h.supervisor.moves.switchEffort(taskId, "now")).ok).toBe(true);
    crewmate.finishPrompt();
    await settle();
    await settle();
    expect(reopened.promptCalls).toHaveLength(1);
    expect(reopened.promptCalls[0]).toContain(PRIORITY_NOTICE_LEAD);
    expect(reopened.promptCalls[0]).not.toContain(RESTARTED);
    await failTurn(reopened, taskId, "upstream 529");
    await sweepWhenDue(h, taskId);
    expect(reopened.promptCalls).toHaveLength(2);
    await endTurn(reopened, taskId, "The third log part holds the error.");
    expect(reported(h, taskId)).toEqual(["The third log part holds the error."]);
  });

  /** A crewmate on Claude, and the one its task's switch opens on Codex, which cannot reopen a Claude conversation. */
  function switchable() {
    const codex = { provider: "openai-codex", id: "gpt-6.1-sol" };
    const sessionId = "0f3a2c1e-5b6d-4e7f-8a9b-0c1d2e3f4a5b";
    const crewmate = fakeCrewmate({
      model: MODEL,
      sessionId,
      resume: { backend: "claude", sessionId },
    });
    const moved = fakeCrewmate({
      model: codex,
      sessionId: "s-moved",
      resume: { backend: "pi", sessionFile: "/tmp/s-moved.jsonl" },
    });
    const to = `${codex.provider}/${codex.id}`;
    const extras = {
      crewmates: [moved],
      routedModel: MODEL,
      movePick: (shape: { override_model_id?: string }) =>
        shape.override_model_id === to ? codex : undefined,
    };
    return { crewmate, moved, to, extras };
  }

  // From this change's second review: the switch cut no work, so the task stays as idle as it was.
  it("keeps an idle task's clock and reminder step through a notice read after a real switch", async () => {
    const { crewmate, moved, to, extras } = switchable();
    const h = await stopped(extras, crewmate);
    await h.at(minutes(30));
    await endTurn(crewmate, h.taskId);
    const episode = () => {
      const record = h.tasks.get(h.taskId);
      return {
        idleSince: record?.idleSince,
        rung: record?.recoveryRung,
        at: record?.recoveryAt,
      };
    };
    const before = episode();
    expect(before.idleSince).toBe(h.idleSince);
    expect(before.rung).toBeGreaterThan(0);
    const said = reported(h, h.taskId);

    expect(
      (await h.supervisor.moves.requestMove(h.taskId, { by: "firstmate", model: to })).ok,
    ).toBe(true);
    await settle();
    expect(h.tasks.get(h.taskId)?.model).toBe(to);
    expect(moved.promptCalls).toEqual([]);
    h.tasks.updateFields(h.taskId, { priority: 0 }, "firstmate");
    expect(h.supervisor.notePriority(h.taskId, 2)).toBe(true);
    await h.supervisor.watch.sweepInbox(clock.now);
    await settle();
    expect(moved.promptCalls).toHaveLength(1);
    expect(moved.promptCalls[0]).toContain("your task moved to Codex");
    expect(moved.promptCalls[0]).toContain(PRIORITY_NOTICE_LEAD);
    await endTurn(moved, h.taskId, "Noted.");

    expect(episode()).toEqual(before);
    expect(reported(h, h.taskId)).toEqual(said);
  });

  // The other side of the same review: this switch did stop work, and the lane was held as it ran.
  it("still reports the work Switch now stopped when the lane was held as it switched", async () => {
    const { crewmate, moved, to, extras } = switchable();
    const h = wakesThroughInbox(clockedSetup(crewmate, extras));
    const { taskId } = await h.supervisor.intake.commission({
      title: "Read the big logs",
      intent: intentOf("read every log part and report"),
    });
    await settle();
    await h.supervisor.moves.requestMove(taskId, { by: "captain", model: to });
    h.tasks.updateFields(taskId, { priority: 0 }, "firstmate");
    expect(h.supervisor.notePriority(taskId, 2)).toBe(true);
    const lane = vi.spyOn(h.supervisor.facts, "laneHeld").mockImplementation((id) => id === taskId);
    expect((await h.supervisor.moves.switchModel(taskId, "now")).ok).toBe(true);
    crewmate.finishPrompt();
    await settle();
    await settle();
    expect(h.tasks.get(taskId)?.model).toBe(to);
    expect(moved.promptCalls).toEqual([]);

    lane.mockRestore();
    await sweepWhenDue(h, taskId);
    expect(moved.promptCalls).toHaveLength(1);
    expect(moved.promptCalls[0]).toContain("your task moved to Codex");
    expect(moved.promptCalls[0]).toContain(PRIORITY_NOTICE_LEAD);
    await endTurn(moved, taskId, "The third log part holds the error.");
    expect(reported(h, taskId)).toEqual(["The third log part holds the error."]);
  });
});
