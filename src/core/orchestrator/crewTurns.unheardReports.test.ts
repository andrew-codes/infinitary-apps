/**
 * What a task told while nobody was woken for it, and the hold a turn of its
 * ended (issue #2004, docs/report-sort.md "Reports that woke nobody"): the
 * task's next report wake names both, and a wake its reader took clears them.
 * Each case drives a real CrewSupervisor through the crew harness and a real
 * inbox (`wakesThroughInbox`). Every order of the kept calls is
 * `unheardReports.bounded.test.ts`'s.
 */
import { describe, expect, it } from "vitest";
import {
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  reboot,
  type SetupExtras,
} from "../../../tests/helpers/crewHarness";
import {
  idleLadderHarness,
  minutes,
  settle,
  wakesThroughInbox,
} from "../../../tests/helpers/idleLadderHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import type { WatchedReading } from "./checkWatch";

fakeCrewTimersEachTest();

const HEAD = "4f1c2a9e7b3d5c8a0e6f2b1d9c7a5e3f1b0d8c6a";
const FINDING = "The vendor's form refuses our plan, so the ticket needs the plan's owner.";

describe("reports that woke nobody", () => {
  const { clock, stopped } = idleLadderHarness();

  /** A stopped crewmate whose pushed version's checks the host watches. */
  async function watched(extras: SetupExtras = {}) {
    const read: { current: WatchedReading } = {
      current: {
        kind: "pending",
        change: "#12",
        head: HEAD,
        pending: [{ name: "Unit tests", state: "pending" }],
      },
    };
    const harness = await stopped({ readCheckWatch: async () => read.current, ...extras });
    seedDelivery(harness.tasks, harness.taskId, {
      headSha: HEAD,
      ciWatch: { head: HEAD, since: clock.now, nextAt: clock.now + minutes(1), tries: 0 },
    });
    /** One turn that reports `text` by the report tool. */
    const reports = async (text: string) => {
      await harness.supervisor.steer.steerCrewmate(harness.taskId, "Mail arrived; read it.");
      await settle();
      await harness.specs[0]?.onReport?.(text, undefined, {});
      await endTurn(harness.crewmate, harness.taskId, "Reported.");
    };
    const checksPass = async () => {
      clock.now += minutes(2);
      read.current = {
        kind: "finished",
        change: "#12",
        head: HEAD,
        checks: [{ name: "Unit tests", state: "pass" }],
      };
      await harness.supervisor.watch.pollCheckWatches(clock.now);
      await settle();
      await endTurn(harness.crewmate, harness.taskId, "The checks passed. Still waiting.");
    };
    return { ...harness, reports, checksPass };
  }

  it("names a report made under a check watch in the wake after the watch ends", async () => {
    const { ops, sorts, reports, checksPass, tasks, taskId } = await watched();
    const before = ops.length;
    await reports(FINDING);
    expect(sorts.at(-1)?.rule).toBe("still-moving");
    expect(ops).toHaveLength(before);

    await checksPass();
    expect(ops).toHaveLength(before + 1);
    expect(ops.at(-1)).toContain("The checks passed. Still waiting.");
    expect(ops.at(-1)).toContain("it made 1 earlier report that is new to you:\n- ");
    expect(ops.at(-1)).toContain(`: ${FINDING}\nRead them whole with`);
    expect(ops.at(-1)).toContain(`key ${tasks.get(taskId)?.key ?? taskId}, field reports`);

    // That wake was taken, so the next one names nothing again.
    await reports("The owner answered; the ticket is sent.");
    expect(ops).toHaveLength(before + 2);
    expect(ops.at(-1)).toContain("The owner answered; the ticket is sent.");
    expect(ops.at(-1)).not.toContain("new to you");
  });

  it("names the newest three and counts the rest", async () => {
    const { ops, reports, checksPass } = await watched();
    for (const day of ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"])
      await reports(`Nothing from the vendor on ${day}.`);
    await checksPass();
    const wake = ops.at(-1) ?? "";
    expect(wake).toContain("it made 5 earlier reports that are new to you:");
    expect(wake).toMatch(/Wednesday\.\n- .*Thursday\.\n- .*Friday\.\n- and 2 earlier ones\n/);
    expect(wake).not.toContain("Tuesday");
  });

  it("names them again until a wake is taken, across a restart", async () => {
    const harness = await watched();
    const { ops, inbox, reports, checksPass, tasks, taskId, paths, db, workspace, repos } = harness;
    wakesThroughInbox(harness, "paused");
    await reports(FINDING);
    await checksPass();
    expect(ops.at(-1)).toContain(FINDING);
    expect(tasks.turns.unheardReports(taskId, undefined, "Any other words.")?.lines).toHaveLength(
      1,
    );

    const next = reboot({ paths, db, workspace, repos }, async () => fakeCrewmate(), {
      now: () => clock.now,
      inbox,
    });
    const rows = inbox.allFor("firstmate").map((row) => row.id);
    inbox.markDelivered(rows);
    inbox.ack(rows);
    expect(tasks.turns.unheardReports(taskId, undefined, "Any other words.")).toBeUndefined();
    await next.disposeAll();
  });

  it("names the hold a turn ended, its reason and its time, until a wake is taken", async () => {
    const { ops, reports, checksPass, tasks, taskId } = await watched();
    const until = clock.now + minutes(600);
    expect(tasks.turns.hold(taskId, { until, reason: "the vendor answers the ticket" }).ok).toBe(
      true,
    );
    // The turn that ends the hold wakes nobody; the next wake still says so.
    await reports("The mail was not the vendor's.");
    expect(tasks.get(taskId)?.gate).toBeNull();
    await checksPass();
    expect(ops.at(-1)).toMatch(
      / A turn of its ended your hold until .+ \(the vendor answers the ticket\); hold it again if that still applies\./,
    );

    await reports("The vendor answered.");
    expect(ops.at(-1)).toContain("The vendor answered.");
    expect(ops.at(-1)).not.toContain("ended your hold");
  });

  it("says nothing of an ended hold once the task is held again", async () => {
    const { ops, reports, checksPass, tasks, taskId } = await watched();
    const hold = () =>
      tasks.turns.hold(taskId, {
        until: clock.now + minutes(600),
        reason: "the vendor answers the ticket",
      });
    hold();
    await reports("The mail was not the vendor's.");
    expect(tasks.get(taskId)?.delivery?.endedHold?.reason).toBe("the vendor answers the ticket");
    hold();
    expect(tasks.get(taskId)?.delivery?.endedHold).toBeUndefined();
    tasks.turns.hold(taskId, null);
    await checksPass();
    expect(ops.at(-1)).not.toContain("ended your hold");
  });
});
