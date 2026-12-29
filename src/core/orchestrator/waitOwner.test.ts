/**
 * Who owns a wait (INF-15889's approved plan, part owner-first;
 * docs/report-sort.md, "Who owns a wait"). The captain's words: "in general,
 * the first mate needs to try to resolve such gaps by itself here, not
 * letting a meaningless decision reach the user". A wait the first mate owns
 * wakes it again while it stands and never reaches the captain; a waiter
 * behind a chain is read through to the chain's end.
 *
 * Each case drives a real CrewSupervisor through the crew harness on seeded
 * tasks and reads what the first mate was served, the cards and the record.
 */

import { describe, expect, it } from "vitest";
import { fakeCrewmate, fakeCrewTimersEachTest } from "../../../tests/helpers/crewHarness";
import {
  idleLadderHarness,
  minutes,
  settle,
  wakesThroughInbox,
} from "../../../tests/helpers/idleLadderHarness";
import { seedTask } from "../tasks/seedTask";
import { IDLE_IGNORED_MS, JOB_BOUND_MS, STALL_WAKE_MS } from "./idleLadder";
import { nextMoveCardId } from "./nextMove";

fakeCrewTimersEachTest();

describe("a wait the first mate owns wakes it again and never asks the captain (INF-15889)", () => {
  const { clock, clockedSetup } = idleLadderHarness();

  function harness() {
    const h = wakesThroughInbox(clockedSetup(fakeCrewmate()));
    const start = clock.now;
    const at = async (ms: number) => {
      clock.now = start + ms;
      h.supervisor.watch.reconcileIdle(clock.now);
      await h.supervisor.watch.sweepGates(clock.now);
      await settle();
    };
    const cardsAbout = (taskId: string) => h.cards().filter((card) => card.taskId === taskId);
    return { ...h, start, at, cardsAbout };
  }

  // INF-14128 and INF-13321: side-effect tasks whose waits closed with
  // nothing merged got one wake and then nothing for days.
  it("wakes the first mate about a side-effect task waiting for its go each repeat time, with no card", async () => {
    const h = harness();
    seedTask(h.tasks, {
      id: "plan",
      title: "Plan the negative reading fix",
      status: "queued",
      startPolicy: "on-request",
      createdAt: h.start,
    });
    seedTask(h.tasks, {
      id: "tell-item",
      title: "Tell the issue how the fix ended",
      status: "queued",
      blockedBy: ["plan"],
      shape: { kind: "unclear", side_effect: true },
      createdAt: h.start,
    });
    h.tasks.close("plan", { status: "done", reason: "answered", actor: "host" });
    const told = () => h.inbox.wokenTimes("tell-item", "nothing-merged:plan").length;
    await h.at(0);
    expect(told()).toBe(1);
    await h.at(IDLE_IGNORED_MS - minutes(1));
    expect(told()).toBe(1);
    await h.at(IDLE_IGNORED_MS);
    expect(told()).toBe(2);
    await h.at(2 * IDLE_IGNORED_MS);
    expect(told()).toBe(3);
    for (const later of [120, 240, 600]) await h.at(minutes(later));
    expect(told()).toBeGreaterThan(3);
    expect(h.cardsAbout("tell-item")).toEqual([]);
  });

  // Review finding at the first version: the go's repeats ignored the owner,
  // so they went on while the captain held the question.
  it("stops waking the first mate about a task's go once its card asks the captain", async () => {
    const h = harness();
    seedTask(h.tasks, {
      id: "plan",
      title: "Plan the negative reading fix",
      status: "queued",
      startPolicy: "on-request",
      createdAt: h.start,
    });
    seedTask(h.tasks, {
      id: "tell-item",
      title: "Tell the issue how the fix ended",
      status: "queued",
      blockedBy: ["plan"],
      shape: { kind: "unclear", side_effect: true },
      createdAt: h.start,
    });
    h.tasks.close("plan", { status: "done", reason: "answered", actor: "host" });
    const told = () => h.inbox.wokenTimes("tell-item", "nothing-merged:plan").length;
    await h.at(0);
    expect(told()).toBe(1);
    h.supervisor.cards.addFirstmateCard({
      taskId: "tell-item",
      title: "Tell the issue the plan ended with nothing merged?",
      body: "<p>The plan was answered without a fix.</p>",
      actions: [
        { id: "tell", label: "Tell the issue", default: true },
        { id: "drop", label: "Drop it" },
      ],
    });
    h.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
    for (const later of [30, 60, 120, 240, 600]) await h.at(minutes(later));
    expect(told()).toBe(1);
  });

  it("wakes the first mate about a crew stop it owns each repeat time, with no card", async () => {
    const h = harness();
    seedTask(h.tasks, {
      id: "review",
      title: "Review outside pull request #519",
      status: "idle",
      createdAt: h.start,
    });
    const stopped = h.supervisor.hostOps.crewStop("review", {
      by: "crewmate",
      why: "the reply on #519 is the first mate's to send",
      until: "the first mate sends the reply on #519",
      owner: "firstmate",
    });
    expect(stopped.ok).toBe(true);
    await settle();
    const key = h.tasks.get("review")?.key;
    const told = () =>
      h.ops.filter((line) => line.includes(`task ${key} "`) && line.includes("This wait is yours"));
    for (let repeat = 0; repeat <= 4; repeat += 1)
      await h.at(STALL_WAKE_MS + repeat * IDLE_IGNORED_MS);
    expect(told()).toHaveLength(5);
    expect(told()[0]).toContain("This wait is yours (its stop said you end the wait)");
    expect(h.cards().find((card) => card.id === nextMoveCardId("review"))).toBeUndefined();
    expect(h.sorts.filter((row) => row.taskId === "review").map((row) => row.rule)).toEqual(
      Array(5).fill("next-move-wake"),
    );
  });
});

describe("a waiter behind a chain is read through to the chain's end (INF-15889)", () => {
  const { clock, clockedSetup } = idleLadderHarness();

  /**
   * Started work parked in the backlog waits on a part that waits in turn on
   * the part at the chain's end, which waits on nothing.
   */
  async function chain() {
    const h = wakesThroughInbox(clockedSetup(fakeCrewmate()));
    const start = clock.now;
    seedTask(h.tasks, {
      id: "callers",
      title: "Read secrets through the owner",
      status: "idle",
      createdAt: start,
    });
    for (const [id, title] of [
      ["owner", "Add the secrets owner"],
      ["schema", "Settle the owner's schema"],
    ] as const)
      seedTask(h.tasks, {
        id,
        title,
        status: "queued",
        startPolicy: "on-request",
        createdAt: start,
      });
    h.tasks.graph.link("schema", "owner", "blocks", "firstmate");
    h.tasks.graph.link("owner", "callers", "blocks", "firstmate");
    h.supervisor.hostOps.moveToBacklog("callers", {
      actor: "firstmate",
      via: "tool",
      decision: null,
    });
    await settle();
    const at = async (ms: number) => {
      clock.now = start + ms;
      h.supervisor.watch.reconcileIdle(clock.now);
      await settle();
    };
    const key = (id: string) => h.tasks.get(id)?.key;
    const told = (id: string) =>
      h.ops.filter((line) => line.includes(`task ${key(id)} "`) && line.includes("is begun work"));
    return { ...h, at, key, told };
  }

  it("wakes the first mate about the chain's end alone", async () => {
    const h = await chain();
    for (let repeat = 0; repeat <= 2; repeat += 1)
      await h.at(STALL_WAKE_MS + repeat * IDLE_IGNORED_MS);
    expect(h.told("schema")).toHaveLength(2);
    expect(h.told("schema")[0]).toContain(`started work waits on it: ${h.key("owner")}`);
    expect(h.told("owner")).toEqual([]);
    expect(h.told("callers")).toEqual([]);
    expect(h.cards().map((card) => card.id)).toEqual([nextMoveCardId("schema")]);
  });

  it("names the chain's end in the refusal of the first mate's start of a waiter", async () => {
    const h = await chain();
    const refused = await h.supervisor.starts.startQueuedNow("callers");
    expect(refused).toContain(`it waits on ${h.key("owner")} "Add the secrets owner".`);
    expect(refused).toContain(
      `That work waits in turn; the end of the chain is ${h.key("schema")} "Settle the owner's schema", which is queued: its move ends every wait behind it, so give that task its move rather than this one.`,
    );
    expect(h.tasks.get("callers")?.backlogSince).not.toBeNull();
    // A waiter one step from the end names no chain.
    const near = await h.supervisor.starts.startQueuedNow("owner");
    expect(near).toContain(`it waits on ${h.key("schema")} "Settle the owner's schema".`);
    expect(near).not.toContain("the end of the chain");
  });
});

// Review finding at the second version: the check-back rule reached the
// backlog, where on main a timed gate keeps parked work quiet.
describe("a check-back past a job's bound leaves no owner only on started work outside the backlog (INF-15889)", () => {
  const { clock, clockedSetup } = idleLadderHarness();

  it("keeps parked work with its crewmate's check-back quiet past the bound", async () => {
    const h = wakesThroughInbox(clockedSetup(fakeCrewmate()));
    const start = clock.now;
    seedTask(h.tasks, { id: "parked", title: "Tidy the export", status: "idle", createdAt: start });
    h.tasks.turns.recordReport("parked", {
      text: "Waiting on the nightly run.",
      declared: { checkBack: { minutes: 24 * 60, waitingFor: "the nightly run" } },
    });
    h.supervisor.hostOps.moveToBacklog("parked", {
      actor: "firstmate",
      via: "tool",
      decision: null,
    });
    await settle();
    expect(h.tasks.get("parked")?.backlogSince).not.toBeNull();
    for (let pass = 0; pass <= 8; pass += 1) {
      clock.now = start + JOB_BOUND_MS + STALL_WAKE_MS + pass * IDLE_IGNORED_MS;
      h.supervisor.watch.reconcileIdle(clock.now);
      await settle();
    }
    const key = h.tasks.get("parked")?.key;
    expect(h.ops.filter((line) => line.includes(`task ${key} "`))).toEqual([]);
    expect(h.cards().filter((card) => card.taskId === "parked")).toEqual([]);
  });
});
