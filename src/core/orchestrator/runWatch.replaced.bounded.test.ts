/**
 * Bounded check of the run watch over cancelled runs (docs/forge.md, "The run
 * watch"; the captain's pick "no wake for a run a newer one replaced"). Every
 * chain of up to three runs goes through the real `RunWatcher` over the real
 * task record, with a new watcher for each minute, as after a restart. In
 * each chain a run passes, fails, never ends or is cancelled, with no failed
 * job, one seen while it goes, or one first seen as it ends; a cancelled run
 * has a newer one, none, or one the host will not name; and the newer run is
 * unwatched, watched since the start, or watched and ended a minute sooner.
 *
 * The rule: a reading that finds a run cancelled for a newer one wakes nobody,
 * whatever jobs it shows failed, and that newer run is watched; everything else wakes the crewmate exactly once - a watched
 * run's first failure while it goes, its pass or fail, a watch that timed out, and a
 * cancelled run with no newer run or whose newer run cannot be read.
 */
import { expect, it, vi } from "vitest";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { ForgeError, type WorkflowRun } from "../forge";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { RUN_WATCH_BOUND_MS, type RunReading, RunWatcher } from "./runWatch";
import type { TypedWake } from "./wakes";

const START = Date.parse("2026-12-25T22:51:36Z");
const MAX_RUNS = 3;

type Failure = "none" | "while it goes" | "as it ends";
type Life = {
  end: "passed" | "failed" | "never" | "cancelled";
  failure: Failure;
  /** After a cancel: what the host says of a newer run. */
  newer?: "none" | "unreadable" | "yes";
  /** The read that finds it ended. */
  endsAt: number;
  watched: boolean;
};

function* chains(depth: number, endsAt = 3, watched = true): Generator<Life[]> {
  for (const failure of ["none", "while it goes", "as it ends"] as const) {
    for (const end of ["passed", "failed", "never"] as const)
      yield [{ end, failure, endsAt, watched }];
    for (const newer of ["none", "unreadable"] as const)
      yield [{ end: "cancelled", failure, newer, endsAt, watched }];
    if (depth === 1) continue;
    // A run that stands since the start stands beside the one before it.
    for (const [nextEnds, nextWatched] of [
      [3, false],
      [3, true],
      [2, true],
    ] as const)
      if (watched || !nextWatched)
        for (const rest of chains(depth - 1, nextEnds, nextWatched))
          yield [{ end: "cancelled", failure, newer: "yes", endsAt, watched }, ...rest];
  }
}

/** The wakes the rule asks for, worked out from the runs alone. */
function expectedWakes(chain: Life[]): string[] {
  return chain.flatMap((life, index) => {
    const replaced = life.newer === "yes";
    const wakes: string[] = [];
    // A failure first seen in the reading that ends a run has no wake of its own: a gate job
    // that always runs fails because of the cancel itself. A run that never ends still goes on.
    if (life.failure === "while it goes" || (life.failure === "as it ends" && life.end === "never"))
      wakes.push(`${index + 1} first-failure`);
    if (!replaced) wakes.push(`${index + 1} ${life.end === "never" ? "timed-out" : life.end}`);
    return wakes;
  });
}

/** One chain as one task: its runs as the host answers them, and the wakes its crewmate got. */
class Waiting {
  readonly wakes: TypedWake[] = [];
  private readonly reads = new Map<number, number>();
  private readonly started: Set<number>;

  constructor(readonly chain: Life[]) {
    this.started = new Set(chain.flatMap((life, index) => (life.watched ? [index + 1] : [])));
  }

  read(id: number): RunReading {
    const read = (this.reads.get(id) ?? 0) + 1;
    this.reads.set(id, read);
    const answer = this.at(id, read);
    // A newer run starts, and only then does the older one read cancelled.
    if (answer.run.conclusion === "cancelled" && this.life(id).newer === "yes")
      this.started.add(id + 1);
    return answer;
  }

  newerRun(id: number): WorkflowRun | undefined {
    const { newer } = this.life(id);
    if (newer === "unreadable") throw new ForgeError("transient", "The host did not answer.");
    if (newer !== "yes") return undefined;
    const newest = Math.max(...this.started);
    return this.at(newest, this.reads.get(newest) ?? 0).run;
  }

  private life(id: number): Life {
    const life = this.chain[id - 1];
    if (!life) throw new Error(`no run ${id}`);
    return life;
  }

  private at(id: number, read: number): RunReading {
    const life = this.life(id);
    const ended = life.end !== "never" && read >= life.endsAt;
    const failed =
      (life.failure === "while it goes" && read >= life.endsAt - 1) ||
      (life.failure === "as it ends" && read >= life.endsAt);
    return {
      run: {
        id,
        name: "ci",
        headSha: String(id).repeat(40),
        branch: "inf/state-four-limits",
        attempt: 1,
        status: ended ? "completed" : "in_progress",
        conclusion: ended ? CONCLUSIONS[life.end] : null,
        url: `https://github.com/octo/app/actions/runs/${id}`,
        startedAt: START + id * 1000,
      },
      list: {
        jobs: [
          {
            id: 900 + id,
            name: "unit",
            status: failed ? "completed" : "in_progress",
            conclusion: failed ? "failure" : null,
            failedAt: failed ? "Run unit tests" : null,
          },
        ],
        total: 1,
        complete: true,
      },
    };
  }
}

const CONCLUSIONS = { passed: "success", failed: "failure", cancelled: "cancelled", never: null };

it("wakes for everything but a run a newer one replaced, once each, in every chain of up to three runs", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  let now = START;
  const tasks = new TaskService({ db: openInMemoryDatabase(), strict: true, now: () => now });
  const waiting = new Map([...chains(MAX_RUNS)].map((chain, n) => [`t${n}`, new Waiting(chain)]));
  for (const [id, { chain }] of waiting) {
    seedTask(tasks, { id, title: "State the four limits", status: "running" });
    seedDelivery(tasks, id, {
      runWatches: chain.flatMap(({ watched }, index) =>
        watched ? [{ runId: index + 1, name: "ci", attempt: 1, since: START, nextAt: START }] : [],
      ),
    });
  }
  const of = (taskId: string): Waiting => {
    const found = waiting.get(taskId);
    if (!found) throw new Error(`no task ${taskId}`);
    return found;
  };
  const poll = async () => {
    await new RunWatcher({
      tasks,
      inbox: {
        woken: (ref, once) => of(ref as string).wakes.some((wake) => wake.once === once),
      },
      read: async (taskId, id) => of(taskId).read(id),
      newerRun: async (taskId, id) => of(taskId).newerRun(id),
      steer: async (taskId, wake) => of(taskId).wakes.push(wake),
    }).poll(now);
    now += 60_000;
  };
  // Three runs of three reads each, a minute apart, all end within twelve minutes.
  for (let minute = 0; minute < 12; minute++) await poll();
  now += RUN_WATCH_BOUND_MS;
  await poll();
  await poll();
  warn.mockRestore();
  for (const [id, { chain, wakes }] of waiting) {
    const told = wakes.map(({ facts }) =>
      facts.kind === "run-watch" ? `${facts.runId} ${facts.outcome}` : facts.kind,
    );
    const context = JSON.stringify(chain);
    expect(told.sort(), context).toEqual(expectedWakes(chain).sort());
    expect(tasks.get(id)?.delivery?.runWatches ?? [], context).toEqual([]);
  }
  // A last run ends 15 ways, and each of 3 failures goes on to an unwatched newer run or to 2
  // watched ones: 15 + 3 × ((15 + 3 × 15) + 2 × (15 + 3 × 3 × 15)).
  expect(waiting.size).toBe(1095);
});
