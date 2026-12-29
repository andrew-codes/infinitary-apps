import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeCrewmate, setup } from "../../../tests/helpers/crewHarness";
import { freshDatabase } from "../../../tests/helpers/database";
import { standingApproval } from "../../../tests/helpers/settleHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import type { MergeQuestionInput } from "../recordReads/protocol";
import { DecisionStore } from "../storage/decisionStore";
import type { MergeAuthorization, TaskRecord } from "../storage/taskRecords";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { seedProject } from "../workspace/seedProject";
import { MergeQuestionReads, type MergeReadsAhead } from "./mergeQuestionReads";

// INF-17161: after a restart of the computer the merge question's first pass over the approved
// changes read every one's rows and files from disk in one stretch of the main thread. A start
// reads them ahead, off that thread, and whoever reads the question for all of them waits.

/** The main thread's turns, counted, so a test can tell which reads shared one. */
let turn = 0;
let beat: ReturnType<typeof setImmediate> | undefined;
beforeEach(() => {
  turn = 0;
  const next = () => {
    turn += 1;
    beat = setImmediate(next);
  };
  beat = setImmediate(next);
});
afterEach(() => {
  if (beat) clearImmediate(beat);
  vi.restoreAllMocks();
});
const turns = async (count: number) => {
  const until = turn + count;
  await vi.waitFor(() => expect(turn).toBeGreaterThanOrEqual(until), { interval: 1 });
};
const deferred = () => {
  let resolve = () => {};
  let reject = (_error: Error) => {};
  const promise = new Promise<{ rows: number }>((done, fail) => {
    resolve = () => done({ rows: 0 });
    reject = fail;
  });
  return { promise, resolve: () => resolve(), reject: (error: Error) => reject(error) };
};

const HEAD = "5d41402abc4b2a76b9719d911017c592ae0b7d21";
/** An approval the merge question answered for, as the merge card's click keeps it. */
const asksTheQuestion = (patch: Partial<MergeAuthorization> = {}) =>
  standingApproval({ approvedHead: HEAD, questionHead: HEAD, ...patch });

/** The grant of a direction whose answer the ledger no longer holds, so a check of it runs the merge. */
const DIRECTION = {
  id: "d-meter",
  revision: 1,
  words: "Merge meter-only changes",
  head: HEAD,
  row: 2,
  cardId: "card-done",
};

function readsOver(count: number, ahead: MergeReadsAhead, spend = () => {}) {
  const tasks = new TaskService({ db: freshDatabase(), now: () => 1 });
  for (let index = 0; index < count; index++) {
    seedTask(tasks, { id: `change-${index}`, title: "Fix the export", status: "idle" });
    seedDelivery(tasks, `change-${index}`, { mergeAuthorization: asksTheQuestion() });
  }
  const on = { use: true };
  const asked: { taskId: string; head: string | undefined; turn: number }[] = [];
  const reads = new MergeQuestionReads(
    tasks,
    {
      enabled: () => on.use,
      ledgerTarget: (record: TaskRecord) => `the change of ${record.id}`,
      current: (record: TaskRecord, _review?: string, head?: string) => {
        asked.push({ taskId: record.id, head, turn });
        spend();
        return undefined;
      },
    },
    ahead,
  );
  return { tasks, on, asked, reads };
}

describe("a start's read ahead of what the merge question reads", () => {
  it("asks no change's question before its rows and files were read, a few changes at a time", async () => {
    const groups: { input: MergeQuestionInput; answer: ReturnType<typeof deferred> }[] = [];
    const files: string[] = [];
    const { reads, asked } = readsOver(18, {
      rowsAhead: (input) => {
        const answer = deferred();
        groups.push({ input, answer });
        return answer.promise;
      },
      wordsAhead: async (record) => {
        files.push(record.id);
      },
    });
    const reading = reads.out();
    expect(reading).toBeInstanceOf(Promise);
    expect(reads.out()).toBe(reading);
    await turns(3);
    expect(groups).toHaveLength(1);
    expect(asked).toEqual([]);

    const read: string[] = [];
    for (let index = 0; index < 3; index++) {
      await vi.waitFor(() => expect(groups).toHaveLength(index + 1));
      const group = groups[index];
      if (!group) throw new Error("no group was read");
      const ids = group.input.tasks.map((task) => task.taskId);
      expect(ids.length).toBeLessThanOrEqual(8);
      expect(group.input.tasks.map((task) => task.targets)).toEqual(
        ids.map((id) => [`the change of ${id}`]),
      );
      expect(asked.map((entry) => entry.taskId)).toEqual(read);
      read.push(...ids);
      group.answer.resolve();
    }
    await reading;
    expect(asked.map((entry) => [entry.taskId, entry.head])).toEqual(read.map((id) => [id, HEAD]));
    expect(new Set(read).size).toBe(18);
    expect(files).toEqual(read);
    // Once over, nothing waits for it again.
    expect(reads.out()).toBeUndefined();
  });

  it("gives each change its own turn where nothing can read ahead and each read is slow", async () => {
    const { reads, asked } = readsOver(9, {}, () => {
      const until = performance.now() + 12;
      while (performance.now() < until);
    });
    await reads.out();
    expect(asked).toHaveLength(9);
    expect(new Set(asked.map((entry) => entry.turn)).size).toBe(9);
  });

  it("asks a record process that failed no more, and still asks every change's question", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    const rowsAhead = vi.fn(async () => {
      throw new Error("the record reader did not open in time");
    });
    const { reads, asked } = readsOver(18, { rowsAhead });
    await reads.out();
    expect(rowsAhead).toHaveBeenCalledTimes(1);
    expect(asked).toHaveLength(18);
    expect(warned).toHaveBeenCalledTimes(1);
  });

  it("never fails whoever waits for it: a question that throws ends it, and the pass reads the rest", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { reads } = readsOver(2, {}, () => {
      throw new Error("The database connection is not open");
    });
    await expect(reads.out()).resolves.toBeUndefined();
    expect(reads.out()).toBeUndefined();
    expect(warned).toHaveBeenCalledTimes(1);
  });

  it("reads nothing while the merge use is off, and reads ahead once it is turned on", async () => {
    const rowsAhead = vi.fn(async () => ({ rows: 0 }));
    const { reads, on, asked } = readsOver(1, { rowsAhead });
    on.use = false;
    expect(reads.out()).toBeUndefined();
    on.use = true;
    await reads.out();
    expect(rowsAhead).toHaveBeenCalledTimes(1);
    expect(asked).toHaveLength(1);
  });

  it("waits for nothing where no kept approval asks the question", () => {
    const rowsAhead = vi.fn(async () => ({ rows: 0 }));
    const { reads, tasks } = readsOver(1, { rowsAhead });
    const { questionHead: _asked, ...plain } = asksTheQuestion();
    seedDelivery(tasks, "change-0", { mergeAuthorization: plain });
    expect(reads.out()).toBeUndefined();
    expect(rowsAhead).not.toHaveBeenCalled();
  });
});

describe("a start's kept approvals", () => {
  /** A home started again with three kept approvals, while the read ahead of their rows is out. */
  function startedAgain(patch: Partial<MergeAuthorization> = {}) {
    const answer = deferred();
    const on = { use: false };
    const asked: { taskId: string; turn: number }[] = [];
    const h = setup(fakeCrewmate(), {
      mergeDecision: (db) => {
        const ledger = new DecisionStore(db);
        const merge = ledger.merge.bind(ledger);
        vi.spyOn(ledger, "merge").mockImplementation((taskId, target) => {
          asked.push({ taskId, turn });
          return merge(taskId, target);
        });
        return {
          ledger,
          words: () => "Fix the meter export.",
          directions: () => [],
          models: { allowsUse: () => on.use, switchMark: () => 0, decide: async () => ({}) },
          rowsAhead: () => answer.promise,
        };
      },
    });
    const project = seedProject(h.db, {
      id: "meter",
      name: "meter",
      path: "/not-mounted/meter",
      origin: "https://github.com/octo/meter.git",
      delivery: "direct-pr",
    });
    const ids = ["export-format", "legend-order", "parser-zone"];
    for (const id of ids) {
      const branch = `inf/${id}`;
      seedTask(h.tasks, { id, title: id, status: "idle", repoId: project.id, branch });
      const approval = asksTheQuestion({ id: `approval-${id}`, ...patch });
      seedDelivery(h.tasks, id, {
        headSha: HEAD,
        mergeAuthorization: {
          ...approval,
          target: { ...approval.target, repoId: project.id, branch },
        },
      });
    }
    on.use = true;
    const { kept } = h.supervisor.settling;
    const ran = vi.spyOn(kept, "runMergeAuthorization");
    const started = () => [...new Set(ran.mock.calls.map(([taskId]) => taskId))];
    return { answer, asked, ids, kept, ran, started, supervisor: h.supervisor };
  }

  it("run once their reads were read ahead, each on a turn of its own", async () => {
    const { answer, asked, ids, kept, ran, started, supervisor } = startedAgain();
    // The app starts again: its boot pass resumes the kept approvals.
    kept.resumeMergeAuthorizations();
    kept.directionsChanged();
    await turns(3);
    expect(asked).toEqual([]);
    expect(ran).not.toHaveBeenCalled();

    answer.resolve();
    await supervisor.mergeDirections?.approvalsRead();
    const readAhead = asked.length;
    expect(asked.map((entry) => entry.taskId)).toEqual(ids);
    await vi.waitFor(() => expect(started()).toEqual(ids));
    await turns(2);
    const resumed = ids.map((id) => asked.slice(readAhead).find((entry) => entry.taskId === id));
    expect(new Set(resumed.map((entry) => entry?.turn)).size).toBe(ids.length);
    expect(resumed.every((entry) => entry !== undefined)).toBe(true);
  });

  it("wait for that read when one runs meanwhile, as when its checks end", async () => {
    const { answer, asked, kept } = startedAgain();
    void kept.runMergeAuthorization("legend-order");
    await turns(5);
    expect(asked).toEqual([]);

    answer.resolve();
    const own = () => asked.filter((entry) => entry.taskId === "legend-order");
    // The read ahead asks once for each approval, and the run asks for its own again.
    await vi.waitFor(() => expect(own().length).toBeGreaterThan(1));
  });

  it("are checked against a changed direction only after that read", async () => {
    const { answer, asked, ids, kept, ran, started } = startedAgain({
      issuer: "direction",
      direction: DIRECTION,
    });
    kept.directionsChanged();
    await turns(5);
    expect(asked).toEqual([]);
    expect(ran).not.toHaveBeenCalled();

    answer.resolve();
    await vi.waitFor(() => expect(started()).toEqual(ids));
  });
});
