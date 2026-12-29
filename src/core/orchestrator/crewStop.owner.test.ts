/**
 * A crewmate's stop names who ends its wait (INF-15889's approved plan, part
 * wait-owner). The captain's words: "the first mate needs to try to resolve
 * such gaps by itself here, not letting a meaningless decision reach the
 * user". Every crew stop so far reached the captain as a standing-still
 * card, though each named another task or the first mate in its until.
 *
 * Each case drives a real CrewSupervisor through the crew harness and reads
 * the record, the cards and what the first mate was served.
 */

import type { CrewStopOwner } from "@shared/crewStopOwners";
import { describe, expect, it } from "vitest";
import { endTurn, fakeCrewTimersEachTest } from "../../../tests/helpers/crewHarness";
import { idleLadderHarness, minutes, settle } from "../../../tests/helpers/idleLadderHarness";
import { seedTask } from "../tasks/seedTask";
import { STALL_WAKE_MS } from "./idleLadder";
import { nextMoveCardId } from "./nextMove";

fakeCrewTimersEachTest();

const WHY = "CONTRIBUTING.md says the review waits for the accepted label";
const UNTIL = "pull request #519 carries the accepted label";

describe("a crew stop names its wait's owner (INF-15889, part wait-owner)", () => {
  const { clock, stopped } = idleLadderHarness();

  async function stopping() {
    const h = await stopped();
    const blocker = seedTask(h.tasks, {
      id: "send",
      title: "Send the accepted reply on #519",
      status: "running",
      createdAt: clock.now,
    });
    await h.supervisor.steer.steerCrewmate(h.taskId, "Review the pull request.");
    await settle();
    const report = (declared: Record<string, unknown>) =>
      h.specs.at(-1)?.onReport?.("The review waits for the accepted label.", undefined, declared);
    const told = () =>
      h.ops.filter(
        (line) =>
          line.includes(`task ${h.tasks.get(h.taskId)?.key} "`) &&
          (line.includes("is begun work") || line.includes("was stopped by")),
      );
    const card = () => h.cards().find((shown) => shown.id === nextMoveCardId(h.taskId));
    const passAt = async (ms: number) => {
      clock.now = (h.tasks.get(h.taskId)?.backlogSince ?? clock.now) + ms;
      h.supervisor.watch.reconcileIdle(clock.now);
      await settle();
    };
    return { ...h, blocker, report, told, card, passAt };
  }

  it("records a task-owned stop's wait as a blocks link, and asks nobody while that work is open", async () => {
    const h = await stopping();
    await h.report({
      stop: { why: WHY, until: UNTIL, owner: "task" },
      waitsOn: [h.blocker.key],
    });
    await endTurn(h.crewmate, h.taskId);
    expect(h.tasks.get(h.taskId)?.backlogSince).not.toBeNull();
    const record = h.tasks.get(h.taskId);
    expect(record && h.tasks.starts.crewStopOf(record)?.owner).toBe("task");
    expect(h.tasks.graph.waitingOn(h.taskId).map((waited) => waited.id)).toEqual(["send"]);
    await h.passAt(STALL_WAKE_MS);
    await h.passAt(STALL_WAKE_MS + minutes(1));
    expect(h.told()).toEqual([]);
    expect(h.card()).toBeUndefined();
  });

  it("refuses a task-owned stop with no waits_on, moving nothing", async () => {
    const h = await stopping();
    await expect(
      Promise.resolve().then(() => h.report({ stop: { why: WHY, until: UNTIL, owner: "task" } })),
    ).rejects.toThrow(
      "Report refused: stop owner task needs the task it waits on in waits_on, which records the wait.",
    );
    expect(h.tasks.get(h.taskId)?.backlogSince ?? null).toBeNull();
    expect(h.tasks.graph.waitingOn(h.taskId)).toEqual([]);
  });

  // Each owner leads the wake with whose move ends the wait; every wake on
  // started work names the link and the close settle_task takes, and none
  // names update_task drop, which the tools refuse for started work.
  const leads: [CrewStopOwner | undefined, string][] = [
    [
      "firstmate",
      "Its stop said you end the wait: do what it waits until, then start it with reason naming what you did.",
    ],
    [
      "outside",
      "Its stop said someone outside the captain and crew ends the wait: once that has happened, start it with reason naming it.",
    ],
    ["captain", "Its stop said the captain ends the wait."],
    [undefined, "Its stop names no owner, so read its why and until for who ends the wait."],
  ];
  for (const [owner, lead] of leads)
    it(`leads the first mate's wake with the stop's owner: ${owner ?? "none saved"}`, async () => {
      const h = await stopping();
      await h.report({ stop: { why: WHY, until: UNTIL, ...(owner ? { owner } : {}) } });
      await endTurn(h.crewmate, h.taskId);
      await h.passAt(STALL_WAKE_MS);
      const wake = h.told();
      expect(wake).toHaveLength(1);
      const key = h.tasks.get(h.taskId)?.key;
      expect(wake[0]).toContain(lead);
      expect(wake[0]).toContain(
        `link it with infinitary-task-axi link blocks from that task to ${key}`,
      );
      expect(wake[0]).toContain("infinitary-task-axi settle done why carried_on and carried_by");
      expect(wake[0]).not.toContain("update_task drop");
      expect(wake[0]).toContain(
        owner === "captain"
          ? "Put it to them on a card naming it in task_id"
          : "Only when the captain owns the wait, put it to them on a card naming it in task_id",
      );
    });

  it("names the work a task-owned stop waited on when it closed without finishing", async () => {
    const h = await stopping();
    await h.report({
      stop: { why: WHY, until: UNTIL, owner: "task" },
      waitsOn: [h.blocker.key],
    });
    await endTurn(h.crewmate, h.taskId);
    h.tasks.close("send", { status: "dropped", reason: "superseded", actor: "host" });
    clock.now += STALL_WAKE_MS;
    h.supervisor.watch.reconcileIdle(clock.now);
    await settle();
    const wake = h.told();
    expect(wake).toHaveLength(1);
    expect(wake[0]).toContain("Its stop said other work ends the wait, and that work closed.");
    expect(wake[0]).toContain(
      `Work it waited on closed without finishing, so that wait never ends and its start is refused while the dead edge stands: ${h.blocker.key} "Send the accepted reply on #519". When another task carries that work, move the wait onto it with infinitary-task-axi link replaced-by from the closed task to that task; otherwise remove the dead edge (blocks ${h.blocker.key} -> ${h.tasks.get(h.taskId)?.key}) with infinitary-task-axi link remove, or close it.`,
    );
  });
});
