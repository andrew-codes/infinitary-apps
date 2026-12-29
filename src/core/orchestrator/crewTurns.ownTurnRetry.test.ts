/**
 * A Claude crewmate's own turn - the one its client begins after a
 * background command's notice - that the provider failed is retried by
 * the host (the captain's "Start a task now to build it" on finding 2 of
 * the nightly session audit: crewmates whose own background job ended
 * during a network outage never tried again; docs/inbox.md, "The honest
 * retry"). Each case drives a real CrewSupervisor and its
 * inbox (tests/helpers/idleLadderHarness.ts) and reads the crewmate's
 * prompts, the lane's rows and the first mate's wakes.
 */
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { describe, expect, it } from "vitest";
import {
  endTurn,
  type FakeCrewmate,
  fakeCrewmate,
  fakeCrewTimersEachTest,
} from "../../../tests/helpers/crewHarness";
import {
  failTurn,
  idleLadderHarness,
  idleWakes,
  minutes,
  settle,
} from "../../../tests/helpers/idleLadderHarness";
import { PI_CONTROL_PROFILE } from "../pi/controlProfile";
import { inboxBackoffMs } from "../storage/inboxStore";

fakeCrewTimersEachTest();

/** The Claude client's words for each try during the audited outage. */
const OFFLINE = "Can't reach the API server — check your internet or DNS (ENOTFOUND)";

/** The carry-on row's words, typed from its served sentence (`turnWakes.ts`). */
const CARRY_ON =
  "Your last turn, one you began by yourself (such as after a background command ended), failed at its provider; this turn is the app's retry.";

function claudeCrewmate(): FakeCrewmate {
  return {
    ...fakeCrewmate(),
    controlProfile: { ...PI_CONTROL_PROFILE, backgroundWork: "client", failureSignals: "typed" },
    modelRef: () => ({ provider: CLAUDE_PROVIDER_ID, id: "claude-opus" }),
  } satisfies FakeCrewmate;
}

describe("a crewmate's own turn the provider failed", () => {
  const { clock, stopped, sweepWhenDue } = idleLadderHarness();

  const failedWakes = (ops: string[]) =>
    ops.filter((op) => op.includes("failed at the provider") || op.includes("hit a problem"));

  async function ownTurnFails(
    harness: Awaited<ReturnType<typeof stopped>>,
    error = OFFLINE,
    cutOff?: { class: "signed_out" },
  ) {
    harness.crewmate.emit({ type: "continuation_started" });
    harness.crewmate.emit({ type: "continuation_ended", error, ...(cutOff ? { cutOff } : {}) });
    await settle();
  }

  it("carries on by itself once the provider answers, with no steer", async () => {
    const harness = await stopped({}, claudeCrewmate());
    const { crewmate, taskId, inbox, ops } = harness;
    const prompts = crewmate.promptCalls.length;
    const failedAt = clock.now;

    await ownTurnFails(harness);
    // One host row waits on the lane, due after the first backoff.
    const [row] = inbox.allFor(taskId);
    expect(inbox.allFor(taskId)).toHaveLength(1);
    expect(row?.facts).toEqual({ kind: "turn-resumed", stopped: "provider" });
    expect(row?.failures).toBe(1);
    expect(row?.nextAttemptAt).toBe(failedAt + inboxBackoffMs(1));
    // The first mate hears once that the host retries, never that nothing will.
    expect(failedWakes(ops)).toHaveLength(1);
    expect(failedWakes(ops)[0]).toContain("Nothing was set aside: the host keeps its guidance");

    // The retry itself fails while the network is still down.
    await sweepWhenDue(harness, taskId);
    expect(crewmate.promptCalls).toHaveLength(prompts + 1);
    expect(crewmate.promptCalls.at(-1)).toContain(CARRY_ON);
    await failTurn(crewmate, taskId, OFFLINE);
    expect(inbox.allFor(taskId).map((each) => [each.id, each.failures])).toEqual([[row?.id, 2]]);
    expect(failedWakes(ops)).toHaveLength(1);

    // The provider answers: the crewmate goes on and its row is gone.
    await sweepWhenDue(harness, taskId);
    expect(crewmate.promptCalls).toHaveLength(prompts + 2);
    expect(crewmate.promptCalls.at(-1)).toContain(CARRY_ON);
    await endTurn(crewmate, taskId, "Picked up the test results and pushed the fix.");
    expect(inbox.allFor(taskId)).toEqual([]);
    // A lost connection's end is told once, by the computer's back wake
    // (docs/inbox.md, "A computer that cannot reach the provider").
    expect(ops.filter((op) => op.includes("reached the provider again"))).toEqual([
      `[fm-op] crewmate 1 on task ${taskId} "Job" reached the provider again from this computer, so its lost connection is over. A failure to reach the provider there wakes you again.`,
    ]);
    expect(ops.filter((op) => op.includes("is answering again"))).toEqual([]);
    expect(idleWakes(ops)).toEqual([]);
  });

  it("leaves one carry-on row when its own turn fails again before the retry", async () => {
    const harness = await stopped({}, claudeCrewmate());
    const { taskId, inbox } = harness;
    await ownTurnFails(harness);
    // A second background command ends and its turn fails too.
    await ownTurnFails(harness);
    expect(inbox.allFor(taskId).map((row) => [row.facts?.kind, row.failures])).toEqual([
      ["turn-resumed", 2],
    ]);
  });

  it("keeps a lost sign-in on the first mate's path, with no row to retry", async () => {
    const harness = await stopped({}, claudeCrewmate());
    const { crewmate, taskId, inbox, ops } = harness;
    const prompts = crewmate.promptCalls.length;
    await ownTurnFails(harness, "Failed to reach Claude.", { class: "signed_out" });
    expect(inbox.allFor(taskId)).toEqual([]);
    clock.now += minutes(15);
    await harness.supervisor.watch.sweepInbox(clock.now);
    await settle();
    expect(crewmate.promptCalls).toHaveLength(prompts);
    expect(ops.some((op) => op.includes("Nothing was set aside"))).toBe(false);
  });
});
