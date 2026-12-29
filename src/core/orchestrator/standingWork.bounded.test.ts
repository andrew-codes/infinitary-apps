import { expect, it } from "vitest";
import { seedTask } from "../tasks/seedTask";
import { fixture, HOUR, T0 } from "./standingWork.fixture";

/**
 * The rule, from the approved plan for "how can we treat that task as not progressing": no begun,
 * unfinished task stands still past its look time without being on a due row, itself or through
 * what it waits for. What it waits for is moving, and it with it, while that works or took a real
 * step within the last 2 hours. A review is its builder's own work: its steps are the builder's, and
 * its row is. An idle reviewer handed its verdict back, so its builder waits on it
 * only for what it waits for itself.
 *
 * The plan lists each wait's end once, so the test also refuses a task on a row of its own while a
 * wait of its own is open.
 *
 * Bound: three tasks, each in one of six states, with every way for one to wait on a later one -
 * no wait, a blocking link, a part of it or its review. Naming the tasks in every state covers every
 * loop-free set of waits among three. The two ways a turn is cut off are covered for every two
 * tasks. Tasks none of which is owed a look cannot break the rule, so they are left out. The rule is
 * read off each path of waits, never off the code's ends.
 */
const STATES = ["never started", "stopped", "working", "stepped", "looked at", "owed"] as const;
/** Owed a look at a turn a quit interrupted, or one on a computer out of reach. */
const CUT_OFF = ["interrupted", "out of reach"] as const;
type State = (typeof STATES)[number] | (typeof CUT_OFF)[number];
const WAITS = ["none", "link", "part", "review"] as const;
type Wait = (typeof WAITS)[number];
/** `[waiter, waited on]` for each pair. */
const PAIRS = [
  [0, 1],
  [0, 2],
  [1, 2],
] as const;

const NOW = 100 * HOUR;
const begun = (state: State) => state !== "never started" && state !== "stopped";
const moving = (state: State) => state === "working" || state === "stepped";
const owed = (state: State) =>
  state === "owed" || state === "interrupted" || state === "out of reach";
/** A begun task with no turn, which as a review holds nothing up. */
const idle = (state: State) => state === "stepped" || state === "looked at" || state === "owed";
const child = (wait: Wait) => wait === "part" || wait === "review";

function worlds() {
  const all: { states: State[]; waits: Wait[] }[] = [];
  const add = (states: State[], waits: Wait[]) => {
    // A task is under one task only, so no world puts one under both others. The host raises a
    // review only on work that was begun and is no review itself, and nothing else waits on it.
    const oneParent = !child(waits[1]!) || !child(waits[2]!);
    const ownReview =
      (waits[1] !== "review" || waits[2] === "none") &&
      (waits[2] !== "review" || waits[1] === "none");
    const reviewed = PAIRS.every(
      ([on], pair) =>
        waits[pair] !== "review" ||
        (begun(states[on]!) && !PAIRS.some(([, of], at) => of === on && waits[at] === "review")),
    );
    if (states.some(owed) && oneParent && ownReview && reviewed) all.push({ states, waits });
  };
  for (const a of STATES)
    for (const b of STATES)
      for (const c of STATES)
        for (const first of WAITS)
          for (const second of WAITS)
            for (const third of WAITS) add([a, b, c], [first, second, third]);
  for (const cut of CUT_OFF)
    for (const other of [...STATES, ...CUT_OFF])
      for (const wait of WAITS) {
        add([cut, other, "never started"], [wait, "none", "none"]);
        if (other !== "interrupted" && other !== "out of reach")
          add([other, cut, "never started"], [wait, "none", "none"]);
      }
  return all;
}

it("lists every standing task on a due row, itself or through what it waits for, for every three tasks", () => {
  const away = new Set<string>();
  const f = fixture({ outOfReach: (ref) => away.has(ref) });
  const all = worlds();
  const id = (world: number, task: number) => `w${world}-${task}`;
  f.db.transaction(() => {
    for (const [world, { states, waits }] of all.entries()) {
      for (const [task, state] of states.entries()) {
        const parent = PAIRS.findIndex(([, on], pair) => on === task && child(waits[pair]!));
        const running = state === "working" || state === "out of reach";
        if (state === "out of reach") away.add(id(world, task));
        f.at(owed(state) ? NOW - 3 * HOUR : NOW - 30 * HOUR);
        seedTask(f.tasks, {
          id: id(world, task),
          title: `Task ${task}`,
          status: !begun(state)
            ? "queued"
            : running
              ? "running"
              : state === "interrupted"
                ? "interrupted"
                : "idle",
          ...(state === "out of reach" ? { deviceId: `pc-${id(world, task)}` } : {}),
          ...(waits[parent] === "review"
            ? { shape: { kind: "review" as const, kind_source: "host:review" as const } }
            : {}),
          ...(begun(state) ? {} : { startPolicy: "on-request" as const }),
          ...(parent < 0 ? {} : { parentId: id(world, PAIRS[parent]![0]) }),
        });
        if (state === "stopped") f.tasks.starts.declareCaptainStop(id(world, task), "firstmate");
        if (state === "stepped") {
          f.at(NOW - HOUR);
          f.worked(id(world, task), 30);
        }
        // Standing 30 hours, its look at 16 hours given and answered, on whichever row its wait
        // ended on, and the next due at 32. It stands before an owed task's last step, so it is no
        // look at that one.
        if (states.includes("looked at")) {
          const at = T0 + NOW - 5 * HOUR;
          const row = id(world, task);
          f.inbox.looks.noteInspection(row, at);
          for (const other of states.keys())
            f.inbox.looks.noteInspection(id(world, other), at, row);
          f.inbox.looks.noteWait(row, { at, weighed: "Start it.", why: "Its base lands first." });
        }
      }
      f.at(NOW - 30 * HOUR);
      for (const [pair, [waiter, on]] of PAIRS.entries())
        if (waits[pair] === "link")
          f.tasks.graph.link(id(world, on), id(world, waiter), "blocks", "firstmate");
    }
  })();
  f.at(NOW);
  const due = new Set(
    f
      .read()
      .rows.filter(f.due)
      .map((row) => row.id),
  );
  const missed: string[] = [];
  const unasked: string[] = [];
  const twice: string[] = [];
  for (const [world, { states: own, waits }] of all.entries()) {
    const states = own.map((state, task): State => {
      const reviews = PAIRS.flatMap(([on, of], pair) =>
        on === task && waits[pair] === "review" ? [own[of]!] : [],
      );
      if (state === "working") return state;
      if (reviews.includes("stepped")) return "stepped";
      return state === "looked at" && reviews.some(owed) ? "owed" : state;
    });
    const next = (task: number): number[] =>
      PAIRS.flatMap(([waiter, on], pair) =>
        waiter === task &&
        (waits[pair] === "link" ||
          (waits[pair] === "review" && (!idle(own[on]!) || next(on).length > 0)) ||
          (waits[pair] === "part" && begun(states[on]!)))
          ? [on]
          : [],
      );
    const behind = (task: number): number[] => [task, ...next(task).flatMap(behind)];
    const listed = (task: number) =>
      due.has(id(world, task)) || due.has(`line:computer:pc-${id(world, task)}`);
    /** The task whose review it is, whose row and steps are the review's too. */
    const builder = (task: number): number | undefined =>
      PAIRS[PAIRS.findIndex(([, on], pair) => on === task && waits[pair] === "review")]?.[0];
    /** Whether each way out of the wait meets a due row before it ends, or work that moves. */
    const seen = (task: number): boolean => {
      const on = next(task).map((one) => moving(states[one]!) || seen(one));
      return listed(task) || (on.length > 0 && on.every(Boolean));
    };
    const covered = (task: number): boolean => {
      const under = builder(task);
      return seen(task) || (under !== undefined && (moving(states[under]!) || seen(under)));
    };
    for (const [task, state] of states.entries())
      if (owed(state) && !covered(task))
        missed.push(`${own.join(", ")} / ${waits.join(", ")} / task ${task}`);
    // The other side: a row nobody's owed look leads to would be noise, or a second ask.
    const reached = new Set(
      states.flatMap((state, task) =>
        owed(state) ? [...behind(task), builder(task) ?? task] : [],
      ),
    );
    for (const task of [0, 1, 2])
      if (listed(task) && !reached.has(task))
        unasked.push(`${own.join(", ")} / ${waits.join(", ")} / task ${task}`);
    // A review cut off or not begun is listed on its builder's own row, beside its other waits.
    for (const task of [0, 1, 2])
      if (
        due.has(id(world, task)) &&
        next(task).length > 0 &&
        !next(task).some((on) => builder(on) === task && next(on).length === 0)
      )
        twice.push(`${own.join(", ")} / ${waits.join(", ")} / task ${task}`);
  }
  expect(all.length).toBeGreaterThan(3_000);
  expect({
    missed: missed.slice(0, 5),
    unasked: unasked.slice(0, 5),
    twice: twice.slice(0, 5),
  }).toEqual({ missed: [], unasked: [], twice: [] });
}, 120_000);
