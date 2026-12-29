/**
 * A waiting Claude crewmate's client lets go after one minute with nothing
 * running, and its next message reattaches (the approved plan of INF-7775,
 * part A, with the minute the captain picked in INF-14715's plan;
 * docs/claude-client.md, "A waiting client lets go"). Each case
 * drives a real CrewSupervisor through the crew harness on the host's
 * clock, and reads what the scripted session was asked.
 */
import { describe, expect, it, vi } from "vitest";
import {
  type FakeCrewmate,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
} from "../../../tests/helpers/crewHarness";
import { idleLadderHarness, minutes, settle } from "../../../tests/helpers/idleLadderHarness";
import type { Repeat } from "../restClock";
import { Ticker } from "./ticker";

fakeCrewTimersEachTest();

const CLAUDE_ID = "0f3a2c1e-5b6d-4e7f-8a9b-0c1d2e3f4a5b";

describe("a waiting Claude crewmate's client", () => {
  const { clock, clockedSetup } = idleLadderHarness();

  /** A Claude crewmate that finished its first turn at `clock.now`. */
  async function waiting(
    crewmate: FakeCrewmate = claudeCrewmate(),
    extras: Parameters<typeof clockedSetup>[1] = {},
  ) {
    const harness = clockedSetup(crewmate, {
      alsoServes: ["claude"],
      bind: async (accountId) => ({ backend: "claude", accountId: accountId ?? "acct" }),
      ...extras,
    });
    const { taskId } = await harness.supervisor.intake.commission({
      title: "Count the rivets",
      intent: intentOf("Count the rivets"),
    });
    await settle();
    crewmate.emit({ type: "turn_end", taskId });
    crewmate.finishPrompt();
    await settle();
    const ended = clock.now;
    const tickAt = async (after: number) => {
      harness.supervisor.sessions.letGoIdleClients(ended + after);
      await settle();
    };
    return { ...harness, taskId, crewmate, tickAt };
  }

  function claudeCrewmate(): FakeCrewmate {
    return fakeCrewmate({
      sessionId: CLAUDE_ID,
      resume: { backend: "claude", sessionId: CLAUDE_ID },
    });
  }

  it("lets go after a minute waiting, once, and the next message reattaches it", async () => {
    const { supervisor, taskId, crewmate, tickAt } = await waiting();

    await tickAt(minutes(1) - 1);
    expect(crewmate.detaches).toBe(0);
    await tickAt(minutes(1));
    expect(crewmate.detaches).toBe(1);
    // The crewmate stays: only its client went.
    expect(supervisor.sessions.conversationHeld(taskId)).toBe(true);
    await tickAt(minutes(9));
    expect(crewmate.detaches).toBe(1);

    await supervisor.steer.steerCrewmate(taskId, "Count the port side too.");
    await settle();
    expect(crewmate.promptCalls.at(-1)).toContain("Count the port side too.");
    expect(crewmate.disposed).toBe(false);
  });

  it("is let go by the watchdog's own job, which asks every 15 seconds", async () => {
    const { supervisor, crewmate } = await waiting();
    const ticker = new Ticker({ now: () => clock.now });
    const looks: { everyMs: number; run: () => void }[] = [];
    const repeat: Repeat = (everyMs, run) => {
      looks.push({ everyMs, run });
      return () => undefined;
    };
    supervisor.watch.startWatchdog(ticker, repeat);
    const ended = clock.now;
    try {
      expect(looks.map((look) => look.everyMs)).toEqual([15_000, 30_000]);
      const [look] = looks;
      clock.now = ended + minutes(1) - 1;
      look?.run();
      await settle();
      expect(crewmate.detaches).toBe(0);
      clock.now = ended + minutes(1);
      look?.run();
      await settle();
      expect(crewmate.detaches).toBe(1);
    } finally {
      supervisor.watch.stopWatchdog();
    }
  });

  it("counts from the turn's end when the turn settles after its last event", async () => {
    const crewmate = claudeCrewmate();
    const harness = clockedSetup(crewmate, {
      alsoServes: ["claude"],
      bind: async (accountId) => ({ backend: "claude", accountId: accountId ?? "acct" }),
    });
    const { taskId } = await harness.supervisor.intake.commission({
      title: "Count the rivets",
      intent: intentOf("Count the rivets"),
    });
    await settle();
    crewmate.emit({ type: "turn_end", taskId });
    await settle();
    const lastEvent = clock.now;
    clock.now = lastEvent + minutes(6);
    crewmate.finishPrompt();
    await settle();
    const turnEnded = clock.now;
    harness.supervisor.sessions.letGoIdleClients(turnEnded + minutes(1) - 1);
    await settle();
    expect(crewmate.detaches).toBe(0);
    harness.supervisor.sessions.letGoIdleClients(turnEnded + minutes(1));
    await settle();
    expect(crewmate.detaches).toBe(1);
  });

  it("keeps the client while the task moves to another model", async () => {
    const { supervisor, taskId, crewmate, tickAt } = await waiting();
    const moving = supervisor.moves.runMove(taskId, { model: "openai/gpt-5", by: "captain" });
    await tickAt(minutes(60));
    expect(crewmate.detaches).toBe(0);
    await moving.catch(() => undefined);
  });

  it("is let go again after the next turn's wait", async () => {
    const { supervisor, taskId, crewmate, tickAt } = await waiting();
    await tickAt(minutes(1));
    await supervisor.steer.steerCrewmate(taskId, "Count the port side too.");
    await settle();
    crewmate.emit({ type: "turn_end", taskId });
    crewmate.finishPrompt();
    await settle();
    const ended = clock.now;

    supervisor.sessions.letGoIdleClients(ended + minutes(1));
    await settle();
    expect(crewmate.detaches).toBe(2);
  });

  it.each([
    ["names", { tasks: [{ id: "bybac1mss", description: "Run the long suite" }] }],
    ["only counts", {}],
  ])("keeps the client while background work it %s runs", async (_, named) => {
    const { crewmate, tickAt } = await waiting();
    crewmate.emit({ type: "background_work_changed", count: 1, ...named });
    await tickAt(minutes(60));
    expect(crewmate.detaches).toBe(0);
  });

  it("keeps the client while a job of the task's runs in the app's runner", async () => {
    let running = true;
    const { crewmate, tickAt } = await waiting(claudeCrewmate(), {
      hasRunningJobs: () => running,
    });
    await tickAt(minutes(60));
    expect(crewmate.detaches).toBe(0);
    running = false;
    await tickAt(minutes(61));
    expect(crewmate.detaches).toBe(1);
  });

  it("keeps the client while a message waits on the crewmate's lane", async () => {
    const { inbox, taskId, crewmate, tickAt } = await waiting();
    inbox.enqueue(taskId, "Check the hinge first.");
    await tickAt(minutes(60));
    expect(crewmate.detaches).toBe(0);
  });

  it("keeps the client while a turn runs, however long", async () => {
    const { supervisor, taskId, crewmate, tickAt } = await waiting();
    await supervisor.steer.steerCrewmate(taskId, "Count the port side too.");
    await settle();
    await tickAt(minutes(60));
    expect(crewmate.detaches).toBe(0);
  });

  it("never lets go of a Pi crewmate, whose conversation has no client of its own", async () => {
    const crewmate = fakeCrewmate();
    const { tickAt } = await waiting(crewmate, { bind: undefined, alsoServes: [] });
    await tickAt(minutes(60));
    expect(crewmate.detaches).toBe(0);
  });

  it("asks again on a later tick when the computer running the client kept it", async () => {
    const crewmate = claudeCrewmate();
    const letGoIdle = vi.fn(async () => false);
    Object.assign(crewmate, { letGoIdle });
    const { tickAt } = await waiting(crewmate);

    await tickAt(minutes(1));
    expect(letGoIdle).toHaveBeenCalledTimes(1);
    expect(crewmate.detaches).toBe(0);
    await tickAt(minutes(1) + 15_000);
    expect(letGoIdle).toHaveBeenCalledTimes(2);
  });
});
