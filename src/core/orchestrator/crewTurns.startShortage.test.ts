/**
 * A crewmate's turn whose client the system refused to start for want of
 * room (`ClientStartShortage`): the task stays open, its words wait unspent
 * and go again after a growing pause, and its timeline says what it waits
 * for. Each case drives a real CrewSupervisor and its inbox
 * (tests/helpers/idleLadderHarness.ts) and reads the record and the lane.
 */
import { failureProblem } from "@shared/plainProblem";
import { describe, expect, it } from "vitest";
import { endTurn, fakeCrewTimersEachTest } from "../../../tests/helpers/crewHarness";
import { idleLadderHarness, settle } from "../../../tests/helpers/idleLadderHarness";
import { ClientStartShortage } from "../session/session";
import { inboxBackoffMs } from "../storage/inboxStore";

fakeCrewTimersEachTest();

const REFUSED = "Failed to spawn Claude Code process: spawn /opt/claude EAGAIN";
const GUIDANCE = "check the hinge before the latch";

describe("a crewmate's client the computer had no room to start", () => {
  const { clock, stopped, sweepWhenDue } = idleLadderHarness();

  it("keeps the task open and sends the same words again after growing pauses", async () => {
    const harness = await stopped();
    const { supervisor, crewmate, taskId, inbox, tasks } = harness;
    await supervisor.steer.steerCrewmate(taskId, GUIDANCE);
    await settle();
    const prompts = crewmate.promptCalls.length;
    expect(crewmate.promptCalls.at(-1)).toBe(GUIDANCE);

    const failedAt = clock.now;
    crewmate.failPrompt(new ClientStartShortage("EAGAIN", REFUSED));
    await settle();

    expect(tasks.get(taskId)?.status).toBe("active");
    expect(inbox.allFor(taskId)).toMatchObject([
      { deliveredAt: null, failures: 1, refusals: 0, nextAttemptAt: failedAt + inboxBackoffMs(1) },
    ]);
    const failed = tasks.timeline(taskId).filter((event) => event.kind === "failed");
    expect(failed).toHaveLength(1);
    const data = failed[0]?.data as Record<string, unknown>;
    expect(data).toMatchObject({ startShortage: true, retry: { failures: 1 } });
    expect(failureProblem(data, failed[0]?.text ?? "", true)).toBe(
      "the computer had no room to start the crewmate's program - the app tries again on its own",
    );

    // The retry meets the same shortage: the pause grows, and the task stays open.
    await sweepWhenDue(harness, taskId);
    expect(crewmate.promptCalls).toHaveLength(prompts + 1);
    expect(crewmate.promptCalls.at(-1)).toBe(GUIDANCE);
    const againAt = clock.now;
    crewmate.failPrompt(new ClientStartShortage("EAGAIN", REFUSED));
    await settle();
    expect(tasks.get(taskId)?.status).toBe("active");
    expect(inbox.allFor(taskId)).toMatchObject([
      { failures: 2, nextAttemptAt: againAt + inboxBackoffMs(2) },
    ]);
    expect(inboxBackoffMs(2)).toBeGreaterThan(inboxBackoffMs(1));

    // Once the computer has room the same words go through, once.
    await sweepWhenDue(harness, taskId);
    expect(crewmate.promptCalls).toHaveLength(prompts + 2);
    expect(crewmate.promptCalls.at(-1)).toBe(GUIDANCE);
    await endTurn(crewmate, taskId, "Checked the hinge.");
    expect(inbox.allFor(taskId)).toEqual([]);
    expect(tasks.get(taskId)?.status).toBe("active");
  });

  it("still ends a task whose client is missing, which waiting does not fix", async () => {
    const harness = await stopped();
    const { supervisor, crewmate, taskId, tasks } = harness;
    await supervisor.steer.steerCrewmate(taskId, GUIDANCE);
    await settle();

    crewmate.failPrompt("Failed to spawn Claude Code process: spawn /opt/claude ENOENT");
    await settle();

    expect(tasks.get(taskId)?.status).not.toBe("active");
    expect(
      tasks
        .timeline(taskId)
        .some((event) => event.kind === "failed" && event.data?.startShortage === true),
    ).toBe(false);
  });
});
