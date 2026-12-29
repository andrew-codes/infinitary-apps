/**
 * Many conversations opening again at once, each on a turn of the main
 * thread of its own (INF-17249: on a record with 46 finished jobs a start
 * held the thread 3 s in one turn, and a computer with 28 running tasks
 * coming back held it 1.6 s). Each case drives a real CrewSupervisor, and
 * the second a real PlacedSessions over a stand-in for the connection, with
 * every answer landing in one turn, as frames that waited while the thread
 * was busy do.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeCrewmate, reboot, setup } from "../../../tests/helpers/crewHarness";
import { THERE, workComputerCrew } from "../../../tests/helpers/workComputerCrew";
import type { SessionSpec } from "../session/session";
import { JobStore } from "../storage/jobStore";
import { seedTask } from "../tasks/seedTask";

const TASKS = ["task-one", "task-two", "task-three", "task-four"];

let stopCounting = () => {};
afterEach(() => stopCounting());

/** What happened to each task, and in which turn of the event loop. */
function journal() {
  let turn = 0;
  let counting = true;
  const next = () => {
    turn += 1;
    if (counting) setImmediate(next);
  };
  setImmediate(next);
  stopCounting = () => {
    counting = false;
  };
  const entries: { what: string; task: string; turn: number }[] = [];
  const of = (what: string) => entries.filter((entry) => entry.what === what);
  return {
    note: (what: string, task: string) => void entries.push({ what, task, turn }),
    tasks: (what: string) => of(what).map((entry) => entry.task),
    turns: (what: string) => of(what).map((entry) => entry.turn),
    at: (what: string, task: string) =>
      entries.findIndex((entry) => entry.what === what && entry.task === task),
  };
}

/** Answers that wait until every task's ask is in, then land in one turn. */
function together() {
  const waiting: (() => void)[] = [];
  return {
    answer: () =>
      new Promise<void>((resolve) => {
        waiting.push(resolve);
      }),
    land: async (count: number) => {
      await vi.waitFor(() => expect(waiting).toHaveLength(count));
      for (const resolve of waiting.splice(0)) resolve();
    },
  };
}

const eachOnItsOwnTurn = (turns: readonly number[]) => {
  expect(turns).toHaveLength(TASKS.length);
  expect(new Set(turns).size, `turns ${turns.join(", ")}`).toBe(TASKS.length);
};

describe("a start that finds many finished jobs", () => {
  it("opens and wakes each job's crewmate on a turn of its own, in the order the jobs began, each told once", async () => {
    const h = setup(fakeCrewmate());
    const jobs = new JobStore(h.db);
    for (const [index, id] of TASKS.entries()) {
      seedTask(h.tasks, {
        id,
        title: `Run suite ${index + 1}`,
        status: "idle",
        sessionFile: `/sessions/${id}.jsonl`,
        worktreeDir: `/worktrees/${id}`,
      });
      jobs.keep({
        id: `job-${id}`,
        ownerId: id,
        command: "pnpm test",
        startedAt: 1_000 + index,
        stoppedAt: 60_000,
      });
    }
    const { note, tasks, turns } = journal();
    const opens = together();
    const prompts: string[] = [];
    const fresh = reboot(h, async (spec: SessionSpec) => {
      const task = spec.owner;
      note("open", task);
      await opens.answer();
      const crewmate = fakeCrewmate({
        owner: task,
        resume: { backend: "pi", sessionFile: `/sessions/${task}.jsonl` },
      });
      const { prompt } = crewmate;
      crewmate.prompt = (text, images, order) => {
        note("prompt", task);
        prompts.push(text);
        return prompt(text, images, order);
      };
      return crewmate;
    });

    fresh.jobEnds.recover();
    await opens.land(TASKS.length);
    await vi.waitFor(() => expect(prompts).toHaveLength(TASKS.length));

    eachOnItsOwnTurn(turns("open"));
    eachOnItsOwnTurn(turns("prompt"));
    expect(tasks("prompt")).toEqual(TASKS);
    expect(prompts).toEqual(
      TASKS.map((id) =>
        expect.stringContaining(`[job] background job job-${id} did not finish: "pnpm test"`),
      ),
    );
    await fresh.disposeAll();
    await h.supervisor.disposeAll();
  });
});

// INF-15980's goal: only an open stay accepts work. An open that waits its turn has no crewmate yet
// for a move to wait for, so the move may take the stay between its door and its turn.
it("opens no conversation a move's stay overtook while it waited its turn, and opens it once when the stay is open again", async () => {
  const h = setup(fakeCrewmate());
  const pair = TASKS.slice(0, 2);
  for (const id of pair)
    seedTask(h.tasks, {
      id,
      title: `Run ${id}`,
      status: "idle",
      sessionFile: `/sessions/${id}.jsonl`,
      worktreeDir: `/worktrees/${id}`,
    });
  const [first = "", second = ""] = pair;
  const { note, tasks } = journal();
  const fresh = reboot(h, async (spec: SessionSpec) => {
    note("open", spec.owner);
    return fakeCrewmate({
      owner: spec.owner,
      resume: { backend: "pi", sessionFile: `/sessions/${spec.owner}.jsonl` },
    });
  });

  const opens = pair.map((id) => fresh.sessions.resumeTask(id, "lane-resume"));
  expect(h.tasks.stays.take(second, "move")).toBe(true);
  await opens[0];
  for (let turn = 0; turn < 10; turn++) await new Promise((resolve) => setImmediate(resolve));
  expect(tasks("open")).toEqual([first]);

  expect(h.tasks.placement.giveStayBack(second, "move")).toBe(true);
  await opens[1];
  expect(tasks("open")).toEqual([first, second]);
  await fresh.disposeAll();
  await h.supervisor.disposeAll();
});

/** Every task's conversation on one computer that runs work, its opens answered together. */
function workComputerWorld() {
  const events = journal();
  const opens = together();
  const world = workComputerCrew({
    tasks: TASKS.map((id, index) => ({ id, title: `Sort shelf ${index + 1}` })),
    open: opens.answer,
    heard: events.note,
  });
  return {
    ...world,
    events,
    opens,
    /** That computer in reach, every task's conversation open and at rest. */
    connected: async () => {
      world.contact("in-reach");
      // A task's folder there is known once what that computer holds is read.
      await world.placed.settled();
      const adopted = Promise.all(TASKS.map((task) => world.supervisor.adoptPlaced(task)));
      await opens.land(TASKS.length);
      await adopted;
    },
  };
}

describe("a computer coming back with many tasks", () => {
  it("hands on each lane's words on a turn of its own when it held every conversation open", async () => {
    const world = workComputerWorld();
    const { h, supervisor, events } = world;
    await world.connected();

    world.contact("gone");
    for (const task of TASKS) await supervisor.steer.steerCrewmate(task, `Now shelf ${task}`);
    expect(events.tasks("prompt")).toEqual([]);
    world.contact("in-reach");
    await vi.waitFor(() => expect(events.tasks("prompt")).toHaveLength(TASKS.length));

    eachOnItsOwnTurn(events.turns("prompt"));
    expect(events.tasks("prompt").toSorted()).toEqual(TASKS.toSorted());
    await supervisor.disposeAll();
    await h.supervisor.disposeAll();
  });

  it("takes each conversation it reopened and hands on each lane's words on a turn of its own, an event sent behind a reopen's answer after it", async () => {
    const world = workComputerWorld();
    const { h, supervisor, placed, events, opens } = world;
    await world.connected();

    world.contact("gone");
    world.restart();
    for (const task of TASKS) await supervisor.steer.steerCrewmate(task, `Now shelf ${task}`);
    expect(events.tasks("prompt")).toEqual([]);
    world.contact("in-reach");
    await opens.land(TASKS.length);
    // The next read of the connection, with most of the answers still to be taken.
    await new Promise((resolve) => setImmediate(resolve));
    const taken = Promise.all(
      TASKS.map(async (task) => {
        await placed.answer(THERE, "inf:work:events", {
          task,
          events: [
            {
              seq: 1,
              at: Date.now(),
              event: { type: "assistant_delta", taskId: task, text: "Back" },
            },
          ],
        });
        events.note("event taken", task);
      }),
    );
    await vi.waitFor(() => expect(events.tasks("prompt")).toHaveLength(TASKS.length));
    await taken;

    eachOnItsOwnTurn(events.turns("reopened"));
    eachOnItsOwnTurn(events.turns("prompt"));
    expect(events.tasks("prompt").toSorted()).toEqual(TASKS.toSorted());
    for (const task of TASKS)
      expect(events.at("event taken", task)).toBeGreaterThan(events.at("reopened", task));
    await supervisor.disposeAll();
    await h.supervisor.disposeAll();
  });
});
