/**
 * INF-17647: the start's idle sweep goes over the live tasks a page per turn
 * of the main thread (`IdleLadder.reconcileIdleInTurns`), where the minute's
 * pass takes them in one. Each case drives a real CrewSupervisor through the
 * crew harness and reads what the first mate was served, the cards and the
 * record.
 */

import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  reopensRecorded,
} from "../../../tests/helpers/crewHarness";
import {
  idleLadderHarness,
  idleWakes,
  minutes,
  settle,
  wakesThroughInbox,
} from "../../../tests/helpers/idleLadderHarness";
import { seedTask } from "../tasks/seedTask";
import { IDLE_IGNORED_MS, STALL_WAKE_MS } from "./idleLadder";
import { IDLE_NUDGE_TEXT } from "./idleWakes";
import { nextMoveCardId } from "./nextMove";

fakeCrewTimersEachTest();

/** One more than the parts a turn of the sweep reads, and two more than its started tasks. */
const PARTS = 101;
const STARTED = 7;

describe("the start's idle sweep, a page of tasks per turn (INF-17647)", () => {
  const { clock, clockedSetup } = idleLadderHarness();

  function harness() {
    const { open, prompts } = reopensRecorded();
    const h = wakesThroughInbox(clockedSetup(fakeCrewmate(), { open }));
    /** One sweep, `between` run before each of its turns; answers how many turns it took. */
    const sweep = async (between: (turn: number) => void = () => {}) => {
      let turns = 0;
      await h.supervisor.watch.reconcileIdleInTurns(
        () => clock.now,
        async () => {
          between(turns);
          turns += 1;
        },
      );
      await settle();
      return turns;
    };
    const pass = async () => {
      h.supervisor.watch.reconcileIdle(clock.now);
      await settle();
    };
    const idle = (id: string) =>
      seedTask(h.tasks, {
        id,
        title: `Watch build ${id}`,
        status: "completed",
        sessionFile: `/tmp/${id}.jsonl`,
        createdAt: clock.now,
      });
    /** Begun work with `parts` parts nobody started. */
    const workstream = (parts: number) => {
      const main = seedTask(h.tasks, {
        id: "main",
        title: "Move secrets behind one owner",
        status: "queued",
        startPolicy: "on-request",
        createdAt: clock.now,
      });
      seedTask(h.tasks, {
        id: "owner",
        title: "Add the secrets owner",
        parentId: main.id,
        status: "running",
        createdAt: clock.now,
      });
      return Array.from({ length: parts }, (_, at) => {
        const id = `part-${String(at).padStart(3, "0")}`;
        seedTask(h.tasks, {
          id,
          title: `Read store ${at} through the owner`,
          parentId: main.id,
          status: "queued",
          startPolicy: "on-request",
          createdAt: clock.now,
        });
        return id;
      });
    };
    const card = (id: string) => h.cards().find((shown) => shown.id === nextMoveCardId(id));
    return { ...h, prompts, sweep, pass, idle, workstream, card };
  }

  it("does what the pass in one turn does, for tasks past its first page of each kind", async () => {
    const start = clock.now;
    const seen = [];
    for (const way of ["pass", "sweep"] as const) {
      clock.now = start;
      const h = harness();
      for (let at = 0; at < STARTED; at += 1) h.idle(`idle-${at}`);
      const parts = h.workstream(PARTS);
      let turns = 0;
      for (const at of [0, STALL_WAKE_MS]) {
        clock.now = start + at;
        if (way === "sweep") turns = await h.sweep();
        else await h.pass();
      }
      // The nudged conversations open again one per turn of the main thread (INF-17249).
      await vi.waitFor(() => expect(h.prompts()).toEqual(Array(STARTED).fill(IDLE_NUDGE_TEXT)));
      expect(h.ops.filter((line) => line.includes("is begun work"))).toHaveLength(PARTS);
      if (way === "sweep") expect(turns).toBe(2 + 2 + 1);
      seen.push({
        ops: h.ops,
        sorts: h.sorts,
        cards: h.cards(),
        clocks: h.tasks
          .listLive()
          .map(({ id, idleSince, recoveryRung, recoveryAt }) => [
            id,
            idleSince,
            recoveryRung,
            recoveryAt,
          ]),
      });
      expect(h.tasks.get(parts.at(-1) as string)?.status).toBe("open");
    }
    expect(seen[1]).toEqual(seen[0]);
  });

  it("reads each task as it stands on its turn: one closed since the sweep began is left alone", async () => {
    const h = harness();
    const ids = Array.from({ length: STARTED }, (_, at) => h.idle(`idle-${at}`).id);
    await h.sweep();
    clock.now += STALL_WAKE_MS;
    const [closed, ...others] = ids.toReversed() as [string, ...string[]];
    await h.sweep((turn) => {
      if (turn === 1)
        h.tasks.close(closed, { status: "dropped", reason: "cancelled", actor: "captain" });
    });
    expect(h.sorts.map((sort) => [sort.taskId, sort.rule]).toSorted()).toEqual(
      others.map((id) => [id, "idle-nudge"]).toSorted(),
    );
    expect(idleWakes(h.ops)).toEqual([]);
  });

  it("says nothing of a part closed since the sweep began", async () => {
    const h = harness();
    const [closed, open] = h.workstream(2) as [string, string];
    await h.sweep();
    clock.now += STALL_WAKE_MS;
    // The turn of the one page of parts.
    await h.sweep((turn) => {
      if (turn === 1)
        h.tasks.close(closed, { status: "dropped", reason: "cancelled", actor: "captain" });
    });
    const told = h.ops.filter((line) => line.includes("is begun work"));
    expect(told).toHaveLength(1);
    expect(told[0]).toContain(h.tasks.get(open)?.key);
  });

  it("takes down the card of a part the captain stopped between its page's turn and the last", async () => {
    const h = harness();
    const [part] = h.workstream(1) as [string];
    for (const later of [0, STALL_WAKE_MS, IDLE_IGNORED_MS, IDLE_IGNORED_MS]) {
      clock.now += later;
      await h.pass();
    }
    expect(h.card(part)).toBeDefined();
    clock.now += minutes(1);
    // One page of started tasks, one of parts, then the cards.
    const turns = await h.sweep((turn) => {
      if (turn === 2) h.tasks.starts.declareCaptainStop(part, "firstmate");
    });
    expect(turns).toBe(3);
    expect(h.card(part)).toBeUndefined();
  });

  it("keeps the card a minute's pass raised between two of its turns", async () => {
    const h = harness();
    const [part] = h.workstream(1) as [string];
    for (const later of [0, STALL_WAKE_MS, IDLE_IGNORED_MS]) {
      clock.now += later;
      await h.pass();
    }
    expect(h.card(part)).toBeUndefined();
    await h.sweep((turn) => {
      if (turn !== 2) return;
      clock.now += IDLE_IGNORED_MS;
      h.supervisor.watch.reconcileIdle(clock.now);
      expect(h.card(part)).toBeDefined();
    });
    expect(h.card(part)).toBeDefined();
  });
});
