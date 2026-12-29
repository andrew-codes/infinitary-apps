import type { TaskBoard, TaskView } from "@shared/tasks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COALESCE_MS, type ReadApi, ReadExecutor } from "../plugins/reads/executor";
import { followStageBoard } from "./stageBoard";

// INF-16804: on a record the captain's size a window's start asked the first
// mate for the board twice, the stage's seating read and the shared board
// another reader had already subscribed to, and both answers held one turn
// of its main thread.

function row(id: string, activity: TaskView["activity"]): TaskView {
  return {
    id,
    key: `INF-${id}`,
    projectId: "infinitary",
    parentId: null,
    kind: "work",
    title: "Fix the reply row",
    goal: null,
    priority: 2,
    status: "active",
    activity,
    closedReason: null,
    startPolicy: "when-ready",
    flags: { blocked: false, held: false, needsYou: false, ready: false },
    blockedBy: [],
    blocks: [],
    children: { total: 0, closed: 0 },
    assignee: "crewmate 1",
    model: null,
    tier: null,
    repo: null,
    delivery: null,
    outcomeSummary: null,
    waitingCardId: null,
    createdAt: 1_000,
    updatedAt: 2_000,
    startedAt: 1_000,
    closedAt: null,
  };
}

function board(seq: number, tasks: TaskView[]): TaskBoard {
  return { seq, at: 2_000, projects: [], tasks, links: [], closedLeftOut: { done: {} } };
}

/** A first mate whose board answer comes when the test sends it, and whose pushes the test sends. */
function home() {
  const pushes = new Map<string, Set<(payload: unknown) => void>>();
  let answer: (value: TaskBoard) => void = () => {};
  const read = vi.fn(
    () =>
      new Promise<unknown>((resolve) => {
        answer = resolve;
      }),
  );
  const api: ReadApi = {
    read,
    onEvent: () => () => {},
    onPush: (channel, listener) => {
      const set = pushes.get(channel) ?? new Set();
      pushes.set(channel, set);
      set.add(listener);
      return () => set.delete(listener);
    },
  };
  return {
    executor: new ReadExecutor(api),
    read,
    answer: (value: TaskBoard) => answer(value),
    push: (channel: string, payload: unknown) => {
      for (const listener of pushes.get(channel) ?? []) listener(payload);
    },
  };
}

// Past the window a read asked again would wait for.
const settle = () => vi.advanceTimersByTimeAsync(COALESCE_MS * 2);

describe("the stage's board", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("seats the crew from the board another reader already asked for, asking nothing of its own", async () => {
    const first = home();
    const names: TaskBoard[] = [];
    first.executor.subscribe(
      "tasks.board",
      { closed: false },
      { onValue: (value) => names.push(value as TaskBoard), onError: () => {} },
    );
    const seated: TaskBoard[] = [];
    const moved: TaskBoard[] = [];
    followStageBoard(first.executor, {
      seat: (value) => seated.push(value),
      move: (value) => moved.push(value),
    });
    const start = board(4, [row("t-busy", "running"), row("t-idle", "idle")]);
    first.answer(start);
    await settle();

    expect(first.read).toHaveBeenCalledTimes(1);
    expect(first.read).toHaveBeenCalledWith("tasks.board", { closed: false }, {});
    expect(seated).toEqual([start]);
    expect(moved).toEqual([]);
    expect(names).toEqual([start]);
  });

  it("seats the crew from a board already held when it opens, then moves them with each board after it", async () => {
    const first = home();
    first.executor.subscribe(
      "tasks.board",
      { closed: false },
      { onValue: () => {}, onError: () => {} },
    );
    const start = board(4, [row("t-busy", "running")]);
    first.answer(start);
    await settle();
    const seated: TaskBoard[] = [];
    const moved: TaskBoard[] = [];
    followStageBoard(first.executor, {
      seat: (value) => seated.push(value),
      move: (value) => moved.push(value),
    });
    await settle();
    const next = board(5, [row("t-busy", "idle")]);
    first.push("inf:tasks", next);

    expect(first.read).toHaveBeenCalledTimes(1);
    expect(seated).toEqual([start]);
    expect(moved).toEqual([next]);
  });
});
