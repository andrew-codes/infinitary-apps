import { describe, expect, it } from "vitest";
import { rowWrites } from "../../../tests/helpers/rowWrites";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { ForgeAllowanceSpent, ForgeError } from "../forge";
import { openInMemoryDatabase } from "../storage/db";
import type { TaskRecord } from "../storage/taskRecords";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { quietLookWait } from "./quietLook";
import { type RunReading, RunWatcher } from "./runWatch";
import type { TypedWake } from "./wakes";
import { ROUND_REST_MS } from "./watchGate";

const MINUTE = 60_000;

/**
 * INF-2149: a spent hourly allowance ended every run watch as unreadable and
 * woke its crewmate, though the run was still going. The watch now keeps
 * standing and reads again at the reset GitHub named.
 */
describe("RunWatcher on a spent allowance (INF-2149)", () => {
  it("keeps the watch standing, wakes no one, and reads again at GitHub's reset", async () => {
    const start = Date.parse("2026-11-01T00:36:45Z");
    const resetAt = Date.parse("2026-11-01T00:42:42Z");
    const db = openInMemoryDatabase();
    const tasks = new TaskService({ db, strict: true, now: () => start });
    seedTask(tasks, { id: "t1", title: "Fix the phone check", status: "running" });
    const watch = {
      runId: 18_993_001_244,
      name: "phone",
      attempt: 1,
      since: start - 30 * 60_000,
      nextAt: start,
      failureSeen: false,
    };
    seedDelivery(tasks, "t1", { runWatches: [watch] });
    const reads: number[] = [];
    const steers: TypedWake[] = [];
    let answer: () => RunReading = () => {
      throw new ForgeAllowanceSpent(
        resetAt,
        "GitHub answered 403 to GET /repos/o/r/actions/runs/18993001244: API rate limit exceeded for user ID 3233006. (the hourly allowance is spent)",
      );
    };
    const watcher = new RunWatcher({
      tasks,
      inbox: { woken: () => false },
      read: async () => {
        reads.push(reads.length);
        return answer();
      },
      steer: async (_taskId, wake) => {
        steers.push(wake);
      },
    });
    await watcher.poll(start);
    expect(steers).toEqual([]);
    expect(tasks.get("t1")?.delivery?.runWatches).toEqual([{ ...watch, nextAt: resetAt }]);
    await watcher.poll(start + MINUTE);
    expect(reads).toHaveLength(1);
    answer = () => ({
      run: {
        id: watch.runId,
        name: "phone",
        headSha: "c342747a2d8f3e8b1c6e4f0a9b7d5e3c1a2b4d6f",
        branch: "fm/task-t1",
        attempt: 1,
        status: "completed",
        conclusion: "success",
        url: "https://github.com/kunchenguid/infinitary/actions/runs/18993001244",
      },
      list: { jobs: [], total: 0, complete: true },
    });
    await watcher.poll(resetAt);
    expect(reads).toHaveLength(2);
    expect(steers).toHaveLength(1);
    expect(steers[0]).toMatchObject({ facts: { kind: "run-watch", outcome: "passed" } });
  });
});

// INF-18500: a refusal past a watch's own bound ended it as unreadable, though
// it says nothing about the run; the next answered read ends it with its result.
describe("RunWatcher refused past its three hours (INF-18500)", () => {
  it("waits until the time GitHub named, then wakes with how the run ended", async () => {
    const start = Date.parse("2026-12-25T18:00:00Z");
    const at = start + 181 * 60_000;
    const resetAt = at + 2 * 60_000;
    const db = openInMemoryDatabase();
    const tasks = new TaskService({ db, strict: true, now: () => start });
    seedTask(tasks, { id: "t1", title: "Fix the phone check", status: "running" });
    const watch = {
      runId: 51_848_594_131,
      name: "journeys",
      attempt: 1,
      since: start,
      nextAt: at,
      failureSeen: false,
    };
    seedDelivery(tasks, "t1", { runWatches: [watch] });
    const steers: TypedWake[] = [];
    let refused = true;
    const watcher = new RunWatcher({
      tasks,
      inbox: { woken: () => false },
      read: async () => {
        if (refused) throw new ForgeAllowanceSpent(resetAt, "a secondary rate limit");
        return {
          run: {
            id: watch.runId,
            name: "journeys",
            headSha: "f552d61e2a7c1c0b8b8d3f5f1a2e9c4d6b7a8f90",
            branch: "inf/journeys",
            attempt: 1,
            status: "completed",
            conclusion: "success",
            url: "https://github.com/acme/meter/actions/runs/51848594131",
          },
          list: { jobs: [], total: 0, complete: true },
        };
      },
      steer: async (_taskId, wake) => {
        steers.push(wake);
      },
    });
    await watcher.poll(at);
    expect(steers).toEqual([]);
    expect(tasks.get("t1")?.delivery?.runWatches).toEqual([{ ...watch, nextAt: resetAt }]);
    refused = false;
    await watcher.poll(resetAt);
    expect(steers).toMatchObject([{ facts: { kind: "run-watch", outcome: "passed" } }]);
  });
});

/**
 * INF-2220: every run-watch read rewrote the task's whole delivery three
 * times - its checks, its failures and its watch, each its own write - and
 * each write saved the evidence again together with every permission
 * column, the history row and the turn's declarations, then moved the
 * board. A captain's 380 ms freeze sat in that write. An ordinary read now
 * commits once and saves only the evidence that moved: the read's own time
 * and when the next read is due.
 */
describe("RunWatcher's ordinary read (INF-2220)", () => {
  it("saves each read's time and next read once, leaving permissions, history and declarations unwritten", async () => {
    const start = Date.parse("2026-11-06T21:17:00Z");
    let now = start;
    const db = openInMemoryDatabase();
    const tasks = new TaskService({ db, strict: true, now: () => now });
    seedTask(tasks, { id: "t1", title: "Fix the phone check", status: "running" });
    const watch = {
      runId: 41_478_071_255,
      name: "journeys",
      attempt: 1,
      since: start - 10 * 60_000,
      nextAt: start,
      failureSeen: false,
    };
    const refusal = {
      at: start - 60_000,
      title: "Phone check fixed",
      reason: "checks" as const,
      why: "The checks had not finished.",
    };
    const checkBack = { at: start - 60_000, until: start + 30 * 60_000, waitingFor: "journeys" };
    seedDelivery(tasks, "t1", { runWatches: [watch], checkBack });
    tasks.delivery.recordPermissionRecords("t1", { cardRefusal: refusal });
    const writes = rowWrites(db);
    const changes: number[] = [];
    tasks.onChange((change) => changes.push(change.seq));
    const running: RunReading = {
      run: {
        id: watch.runId,
        name: "journeys",
        headSha: "c4d0a220c089e1d83092fead988848b4fed1e80a",
        branch: "fm/task-t1",
        attempt: 1,
        status: "in_progress",
        conclusion: null,
        url: "https://github.com/octo/app/actions/runs/41478071255",
      },
      list: { jobs: [], total: 0, complete: true },
    };
    const watcher = new RunWatcher({
      tasks,
      inbox: { woken: () => false },
      read: async () => running,
      steer: async () => undefined,
    });

    for (const at of [start, start + MINUTE]) {
      now = at;
      await watcher.poll(at);
      const delivery = tasks.get("t1")?.delivery;
      // The read's own time and the next read move on every read, the run unchanged.
      expect(delivery?.runChecks).toMatchObject({ runId: watch.runId, state: "running", at });
      expect(delivery?.runWatches).toEqual([
        {
          ...watch,
          nextAt: at + ROUND_REST_MS,
          // No job has a machine yet: the run reads as queued since the first read.
          reading: {
            head: running.run.headSha,
            url: running.run.url,
            state: "queued",
            since: start,
            at,
          },
          // Every read since the watch began found it waiting, with nothing else counted running.
          queue: { waitedMs: at - watch.since, heldMs: 0, at },
        },
      ]);
      expect(delivery?.cardRefusal).toEqual(refusal);
      expect(delivery?.checkBack).toEqual(checkBack);
      expect(writes.take()).toEqual([
        "task_delivery_evidence UPDATE",
        "tasks UPDATE",
        "task_board UPDATE",
      ]);
    }
    expect(changes).toHaveLength(2);
  });
});

/**
 * INF-4574 change 3: a crewmate watching a batch run it has no change in was
 * woken to diagnose a failure the batch's repair owns. The wake now carries
 * the batch the app knows the run checks, read only when a wake goes.
 */
describe("RunWatcher on a batch run", () => {
  it("carries the batch the run checks on its wake, and reads it only for a wake", async () => {
    const start = Date.parse("2026-11-16T18:02:00Z");
    const db = openInMemoryDatabase();
    const tasks = new TaskService({ db, strict: true, now: () => start });
    seedTask(tasks, { id: "t1", title: "Keep the feed's last line", status: "running" });
    const watch = {
      runId: 19_461_022_517,
      name: "Batch pull request",
      attempt: 1,
      since: start - 10 * 60_000,
      nextAt: start,
      failureSeen: false,
    };
    seedDelivery(tasks, "t1", { runWatches: [watch] });
    const run = {
      id: watch.runId,
      name: "Batch pull request",
      headSha: "a93f07b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7",
      branch: "infinitary-batch/b1",
      attempt: 1,
      status: "in_progress" as const,
      conclusion: null as string | null,
      url: "https://github.com/example/app/actions/runs/19461022517",
    };
    const batch = {
      change: "#1766",
      head: run.headSha,
      members: [{ task: "INF-4518", title: "Keep the feed's last line when a task closes" }],
      current: true,
    };
    const asked: string[] = [];
    const steers: TypedWake[] = [];
    let reading: RunReading = { run, list: { jobs: [], total: 0, complete: true } };
    const watcher = new RunWatcher({
      tasks,
      inbox: { woken: () => false },
      read: async () => reading,
      steer: async (_taskId, wake) => {
        steers.push(wake);
      },
      batchOf: (taskId, read) => {
        asked.push(`${taskId} ${read.branch}`);
        return batch;
      },
    });
    await watcher.poll(start);
    expect(asked).toEqual([]);
    reading = {
      run: { ...run, status: "completed", conclusion: "success" },
      list: { jobs: [], total: 0, complete: true },
    };
    await watcher.poll(start + MINUTE);
    expect(asked).toEqual(["t1 infinitary-batch/b1"]);
    expect(steers).toHaveLength(1);
    expect(steers[0]).toMatchObject({ facts: { kind: "run-watch", outcome: "passed", batch } });
  });
});

/**
 * The approved plan for a CI that takes few runs at once (docs/forge.md, "The
 * run watch"): a run waiting for a machine while another run of the project
 * runs does not use up its three hours, and with nothing else running it does.
 */
describe("RunWatcher while its run waits in its CI's queue", () => {
  const start = Date.parse("2026-12-21T09:00:00Z");
  const runId = 51_000_000_001;
  const run = (
    status: string,
    conclusion: string | null,
    jobs: RunReading["list"]["jobs"] = [],
  ): RunReading => ({
    run: {
      id: runId,
      name: "journeys",
      headSha: "d749195a2d8f3e8b1c6e4f0a9b7d5e3c1a2b4d6f",
      branch: "fm/task-t1",
      attempt: 1,
      status,
      conclusion,
      url: `https://github.com/octo/app/actions/runs/${runId}`,
    },
    // A run its concurrency group holds has no job yet.
    list: { jobs, total: jobs.length, complete: true },
  });
  function setup(others: boolean) {
    let now = start;
    const db = openInMemoryDatabase();
    const tasks = new TaskService({ db, strict: true, now: () => now });
    seedTask(tasks, { id: "t1", title: "Fix the phone check", status: "running" });
    seedDelivery(tasks, "t1", {
      runWatches: [
        { runId, name: "journeys", attempt: 1, since: start, nextAt: start, failureSeen: false },
      ],
    });
    let answer = run("pending", null);
    const asked: { run?: number; head?: string }[] = [];
    const steers: TypedWake[] = [];
    const watcher = new RunWatcher({
      tasks,
      inbox: { woken: () => false },
      read: async () => answer,
      steer: async (_taskId, wake) => {
        steers.push(wake);
      },
      othersRunning: async (_taskId, own) => {
        asked.push(own);
        return others;
      },
    });
    return {
      steers,
      asked,
      answer: (next: RunReading) => {
        answer = next;
      },
      until: async (ms: number) => {
        for (; now <= start + ms; now += MINUTE) await watcher.poll(now);
      },
    };
  }

  it("keeps watching past three hours while another run runs, and wakes when the run ends", async () => {
    const { steers, asked, answer, until } = setup(true);
    await until(4 * 60 * 60_000);
    expect(steers).toEqual([]);
    expect(asked[0]).toEqual({ run: runId });
    answer(run("completed", "success"));
    await until(4 * 60 * 60_000 + MINUTE);
    expect(steers).toHaveLength(1);
    expect(steers[0]).toMatchObject({ facts: { kind: "run-watch", outcome: "passed" } });
  });

  const job = (id: number, name: string, status: string, conclusion: string | null) => ({
    id,
    name,
    status,
    conclusion,
    failedAt: null,
  });

  // The review of the CI queue reading: a job waiting for an environment's approval waits for a
  // person, not a machine, so its wait counts even while another run of the project runs.
  it("ends at three hours while a job waits for approval, though another run runs", async () => {
    const { steers, answer, until } = setup(true);
    answer(run("waiting", null, [job(1, "deploy", "waiting", null)]));
    await until(3 * 60 * 60_000);
    expect(steers).toHaveLength(1);
    expect(steers[0]).toMatchObject({ facts: { kind: "run-watch", outcome: "timed-out" } });
    expect(steers[0]?.facts).not.toHaveProperty("notStarted");
  });

  // The review of the CI queue reading: a run whose first job finished did start, so its wake
  // names the wait without saying the run has not started.
  it("does not say a run whose first job finished has not started", async () => {
    const { steers, answer, until } = setup(false);
    answer(
      run("in_progress", null, [
        job(1, "lint", "completed", "success"),
        job(2, "test", "pending", null),
      ]),
    );
    await until(3 * 60 * 60_000);
    expect(steers).toHaveLength(1);
    expect(steers[0]).toMatchObject({ facts: { kind: "run-watch", outcome: "timed-out" } });
    expect(steers[0]?.facts).toHaveProperty("queuedMs");
    expect(steers[0]?.facts).not.toHaveProperty("notStarted");
  });

  it("ends at three hours with nothing else running, saying the run never started", async () => {
    const { steers, until } = setup(false);
    await until(3 * 60 * 60_000);
    expect(steers).toHaveLength(1);
    expect(steers[0]).toMatchObject({
      facts: { kind: "run-watch", outcome: "timed-out", notStarted: true },
    });
  });
});

/**
 * The captain's pick on INF-18127: a run a newer one replaced wakes nobody.
 * `runWatch.replaced.bounded.test.ts` holds which wakes go; these hold what
 * the newer run's wake says and when following ends.
 */
describe("RunWatcher once a newer run replaced its run", () => {
  const start = Date.parse("2026-12-25T22:51:36Z");
  const reading = (id: number, conclusion: string | null): RunReading => ({
    run: {
      id,
      name: "ci",
      headSha: "d749195a2d8f3e8b1c6e4f0a9b7d5e3c1a2b4d6f",
      branch: "main",
      attempt: 1,
      status: conclusion ? "completed" : "in_progress",
      conclusion,
      url: `https://github.com/octo/app/actions/runs/${id}`,
    },
    list: { jobs: [], total: 0, complete: true },
  });
  function setup() {
    let now = start;
    const tasks = new TaskService({ db: openInMemoryDatabase(), strict: true, now: () => now });
    seedTask(tasks, { id: "t1", title: "Wait for main's checks", status: "running" });
    seedDelivery(tasks, "t1", {
      runWatches: [
        { runId: 1, name: "ci", attempt: 1, since: start, nextAt: start, failureSeen: false },
      ],
    });
    const steers: TypedWake[] = [];
    /** The newest run there is: every run before it reads cancelled. */
    let newest = 1;
    let conclusion: string | null = null;
    let gone = false;
    const watcher = new RunWatcher({
      tasks,
      inbox: { woken: () => false },
      read: async (_taskId, id) => {
        if (gone) throw new ForgeError("not-found", "No such run.");
        return reading(id, id < newest ? "cancelled" : conclusion);
      },
      newerRun: async (_taskId, id) => (id < newest ? reading(newest, conclusion).run : undefined),
      steer: async (_taskId, wake) => {
        steers.push(wake);
      },
    });
    return {
      steers,
      watches: () => tasks.get("t1")?.delivery?.runWatches,
      look: () => quietLookWait(tasks.get("t1") as TaskRecord),
      replace: () => {
        newest++;
      },
      end: (as: string) => {
        conclusion = as;
      },
      remove: () => {
        gone = true;
      },
      at: async (ms: number) => {
        now = start + ms;
        await watcher.poll(now);
      },
    };
  }

  // The review of this change: a wake that a run is gone named only a run the crewmate never asked about.
  it("names the run the crewmate asked about when the newer run cannot be read", async () => {
    const { steers, replace, remove, at } = setup();
    replace();
    await at(0);
    remove();
    await at(MINUTE);
    expect(steers).toHaveLength(1);
    expect(steers[0]).toMatchObject({ facts: { outcome: "gone", runId: 2, replaced: 1 } });
  });

  it("names the run the crewmate asked about, through every run between them", async () => {
    const { steers, watches, look, replace, end, at } = setup();
    await at(0);
    replace();
    await at(MINUTE);
    replace();
    await at(2 * MINUTE);
    expect(steers).toEqual([]);
    // Each run gets its own three hours.
    expect(watches()).toMatchObject([{ runId: 3, since: start + 2 * MINUTE }]);
    expect(look()).toMatchObject({ kind: "run", runId: 3, replaced: 1 });
    end("success");
    await at(3 * MINUTE);
    expect(steers).toHaveLength(1);
    expect(steers[0]).toMatchObject({ facts: { outcome: "passed", runId: 3, replaced: 1 } });
  });

  it("tells the next cancel once runs replaced each other for three hours", async () => {
    const { steers, watches, replace, at } = setup();
    const HOUR = 60 * 60_000;
    for (const hours of [0, 1, 2, 3]) {
      replace();
      await at(hours * HOUR);
    }
    // Replaced first at hour 0, so hour 3 reaches the bound.
    expect(steers).toHaveLength(1);
    expect(steers[0]).toMatchObject({ facts: { outcome: "cancelled", runId: 4, replaced: 1 } });
    expect(watches()).toEqual([]);
  });
});
