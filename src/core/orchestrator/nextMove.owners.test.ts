/**
 * The next-move check reads every owner of a wait the same for open work and
 * for started work in the backlog (INF-15889's approved plan, part
 * backlog-waits; docs/report-sort.md, "The next-move check"). The captain's
 * words: "the first mate needs to try to resolve such gaps by itself here,
 * not letting a meaningless decision reach the user". Outside reports #1250
 * (a standing-still card over a recorded wait) and #1799 (Start it offered
 * on a task the first mate holds) are cases of the rule below.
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
import type { TaskGate } from "../storage/taskRecords";
import { seedTask } from "../tasks/seedTask";
import { IDLE_IGNORED_MS, STALL_WAKE_MS } from "./idleLadder";
import { nextMoveCardId } from "./nextMove";

fakeCrewTimersEachTest();

type State = "open-part" | "backlog" | "backlog-crew-stop";
type Gate = "none" | "at-time" | "quota-reset";
type Owners = {
  state: State;
  blocker: boolean;
  gate: Gate;
  job: boolean;
  firstmate: boolean;
};

const STATES: State[] = ["open-part", "backlog", "backlog-crew-stop"];
const GATES: Gate[] = ["none", "at-time", "quota-reset"];

/** Every combination of the owners the rule names, in each waiting state: 3 × 2 × 3 × 2 × 2 = 72. */
function everyCase(): Owners[] {
  const cases: Owners[] = [];
  for (const state of STATES)
    for (const blocker of [false, true])
      for (const gate of GATES)
        for (const job of [false, true])
          for (const firstmate of [false, true])
            cases.push({ state, blocker, gate, job, firstmate });
  return cases;
}

/**
 * The rule, written from the plan before the code: a wait has an owner other
 * than the captain and the first mate when a live blocks link, a time gate or
 * a running job holds it; a quota-reset gate is ended only by open work's
 * start sweep, so on started work it has no owner. Part owner-first: work
 * assigned to the first mate is the first mate's own wait, so it is woken
 * each repeat time and the captain never asked.
 */
function othersHold(c: Owners): boolean {
  return (
    c.blocker ||
    c.job ||
    c.gate === "at-time" ||
    (c.gate === "quota-reset" && c.state === "open-part")
  );
}

/**
 * What the case shows a settle time plus three repeat times after it stood:
 * nothing while others hold it; a wake each repeat time and no card while the
 * first mate owns it; two unanswered wakes and then one card with no owner.
 */
function outcome(c: Owners): string {
  if (othersHold(c)) return "wakes=0 card=false";
  if (c.firstmate) return "wakes=4 card=false";
  return "wakes=2 card=true";
}

function label(c: Owners): string {
  return `${c.state} blocker=${c.blocker} gate=${c.gate} job=${c.job} firstmate=${c.firstmate}`;
}

describe("the next-move check reads each wait's owner for open and backlog work (INF-15889)", () => {
  const { clock, clockedSetup } = idleLadderHarness();

  function harness(running: Set<string> = new Set()) {
    const h = wakesThroughInbox(
      clockedSetup(fakeCrewmate(), { hasRunningJobs: (taskId) => running.has(taskId) }),
    );
    const start = clock.now;
    const at = async (ms: number) => {
      clock.now = start + ms;
      h.supervisor.watch.reconcileIdle(clock.now);
      await settle();
    };
    /** The next-move wakes about the task: begun work with no next move, or a crew stop's. */
    const told = (taskId: string) =>
      h.ops.filter(
        (line) =>
          line.includes(`task ${h.tasks.get(taskId)?.key} "`) &&
          (line.includes("is begun work") || line.includes("was stopped by")),
      );
    const card = (taskId: string) => h.cards().find((shown) => shown.id === nextMoveCardId(taskId));
    return { ...h, start, at, told, card };
  }

  function seed(h: ReturnType<typeof harness>, c: Owners): string {
    const gate: TaskGate | null =
      c.gate === "at-time"
        ? { kind: "at-time", until: h.start + 24 * 60 * minutes(1), reason: "the nightly run" }
        : c.gate === "quota-reset"
          ? { kind: "quota-reset", ref: "bucket:anthropic" }
          : null;
    const shape = c.firstmate
      ? { shape: { kind: "chore" as const, doer: "firstmate" as const } }
      : {};
    if (c.state === "open-part") {
      const main = seedTask(h.tasks, {
        id: "main",
        title: "Move secrets behind one owner",
        status: "queued",
        startPolicy: "on-request",
        createdAt: h.start,
      });
      seedTask(h.tasks, {
        id: "first",
        title: "Add the secrets owner",
        parentId: main.id,
        status: "running",
        createdAt: h.start,
      });
      seedTask(h.tasks, {
        id: "part",
        title: "Read secrets through the owner",
        parentId: main.id,
        status: "queued",
        startPolicy: "on-request",
        gate,
        createdAt: h.start,
        ...shape,
      });
    } else {
      seedTask(h.tasks, {
        id: "part",
        title: "Watch the nightly build",
        status: "idle",
        createdAt: h.start,
        ...shape,
      });
      // A start clears the gate, so a started task's timed wait (a
      // check-back's) is written after it, as the crewmate's report writes it.
      if (gate) h.tasks.placement.setGate("part", gate);
    }
    if (c.blocker) {
      seedTask(h.tasks, {
        id: "blocker",
        title: "Add the owner's table",
        status: "running",
        createdAt: h.start,
      });
      h.tasks.graph.link("blocker", "part", "blocks", "firstmate");
    }
    if (c.state === "backlog")
      h.supervisor.hostOps.moveToBacklog("part", {
        actor: "firstmate",
        via: "tool",
        decision: null,
      });
    if (c.state === "backlog-crew-stop")
      h.supervisor.hostOps.crewStop("part", {
        by: "crewmate",
        why: "the release must publish first",
        until: "the release is out",
      });
    return "part";
  }

  // Formal verification, bounded check: every combination above, run on the
  // real check. Rule: no next-move wake or card goes up for a task while a
  // live blocks link, a gate with its own owner or a running job holds it;
  // the first mate's own assignment wakes it each repeat time and never
  // raises a card; with no owner, the captain's card follows two unanswered
  // wakes.
  it("asks the captain only after two unanswered wakes about a wait nobody else owns, in all 72 cases", async () => {
    const results: string[] = [];
    const expected: string[] = [];
    for (const c of everyCase()) {
      const h = harness(c.job ? new Set(["part"]) : new Set());
      const id = seed(h, c);
      await settle();
      for (let repeat = 0; repeat <= 3; repeat += 1)
        await h.at(STALL_WAKE_MS + repeat * IDLE_IGNORED_MS);
      results.push(`${label(c)}: wakes=${h.told(id).length} card=${h.card(id) !== undefined}`);
      expected.push(`${label(c)}: ${outcome(c)}`);
    }
    expect(results).toEqual(expected);
  });

  // #357's choice kept: the first mate starts a stopped task citing a
  // cleared reason, so the wake names the close it may cite.
  it("names the closed wait in the wake of started work in the backlog, with or without a crew stop", async () => {
    for (const state of ["backlog", "backlog-crew-stop"] as const) {
      const h = harness();
      seed(h, { state, blocker: true, gate: "none", job: false, firstmate: false });
      await settle();
      await h.at(minutes(30));
      expect(h.told("part")).toEqual([]);
      h.tasks.close("blocker", { status: "done", reason: "answered", actor: "host" });
      await h.at(minutes(30) + STALL_WAKE_MS);
      const key = h.tasks.get("blocker")?.key;
      const wake = h.told("part");
      expect(wake).toHaveLength(1);
      expect(wake.at(-1)).toContain(
        `The last work it waited on closed done: ${key} "Add the owner's table"`,
      );
      expect(wake.at(-1)).toContain("start_now and reason naming that close");
    }
  });

  it("refuses the first mate's start of backlog work a live wait holds, naming it, and lets the captain's Start through", async () => {
    const h = harness();
    seed(h, { state: "backlog", blocker: true, gate: "none", job: false, firstmate: false });
    await settle();
    const key = h.tasks.get("blocker")?.key;
    const refused = await h.supervisor.starts.startQueuedNow("part");
    expect(refused).toContain(`it waits on ${key} "Add the owner's table"`);
    expect(h.tasks.get("part")?.backlogSince).not.toBeNull();
    const started = await h.supervisor.starts.startQueuedNow("part", { audience: "captain" });
    expect(started).toContain("again from the backlog");
    expect(h.tasks.get("part")?.backlogSince).toBeNull();
  });
});
