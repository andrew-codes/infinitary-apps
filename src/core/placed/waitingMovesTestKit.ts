import type { LoadDemand, LoadRun } from "@shared/load";
import type { ComputerMove } from "@shared/placement";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import type { ComputerResourcesView } from "@shared/resources";
import type { WorkHours } from "@shared/workHours";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { WaitingMoves, type WaitingMovesHost } from "./waitingMoves";
import { hoursOpen } from "./workHours";

/**
 * Two computers around the sweep that moves waiting work: their lines and
 * readings, a real task record, and a move path the test drives. The record's
 * own writer keeps what each move, cancel and landing leaves (`wait_move`).
 */

export const GIB = 1024 ** 3;
export const MINUTE = 60_000;
/** The full computer is the first mate's own, the other a computer that runs work. */
export const OTHER = "875ece86-3e09-4c54-a108-15fafad9b31b";

/** A 14-processor Mac's recorded reading: room for 8.96 processors and 13.6 GiB. */
export const ROOM = {
  status: "fresh",
  ageMs: 0,
  memoryUsedBytes: 8 * GIB,
  observation: {
    epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
    sequence: 1,
    status: "sampled",
    sampleMs: 2000,
    cpu: { logicalCpus: 14, idleFraction: 0.8 },
    memory: {
      totalBytes: 24 * GIB,
      freeBytes: 16 * GIB,
      availableBytes: 16 * GIB,
      memoryPressure: "normal",
    },
  },
} as const satisfies ComputerResourcesView["computers"][number]["reading"];

export type Asked = { taskId: string; to: string | null; minutes: number; at: number };

export type WaitingRow = { taskId: string; demand: LoadDemand; joined: number; priority?: number };

/** Opening a database takes about a second and 60 MiB, so a check of many worlds shares one record and gives each its own task ids. */
export function worldRecord() {
  const clock = { now: 0 };
  return { clock, tasks: new TaskService({ db: openInMemoryDatabase(), now: () => clock.now }) };
}

export function waitingWorld(options: {
  start: number;
  record?: ReturnType<typeof worldRecord>;
  hoursOf?: (computerId: string | null) => WorkHours | undefined;
  overrides?: Partial<WaitingMovesHost>;
}) {
  const { clock, tasks } = options.record ?? worldRecord();
  clock.now = options.start;
  const own = new Set<string>();
  const lines = new Map<string | null, WaitingRow[]>([
    [null, []],
    [OTHER, []],
  ]);
  const asked: Asked[] = [];
  const named = new Set<string>();
  const kept = new Set<string>();
  const unread = new Set<string | null>();
  let runs = 0;
  let onSnapshot = () => {};
  const ids = new Map<WaitingRow, string>();
  const idOf = (row: WaitingRow) => {
    const id = ids.get(row) ?? `9fd82a8b-7d71-4f44-a0e1-${String(++runs).padStart(12, "0")}`;
    ids.set(row, id);
    return id;
  };
  const load = (computerId: string | null) => ({
    status: unread.has(computerId) ? ("unknown" as const) : ("fresh" as const),
    runs: (lines.get(computerId) ?? []).map(
      (row, ahead): LoadRun => ({
        id: idOf(row),
        taskId: row.taskId,
        demand: row.demand,
        state: "waiting",
        ahead,
        ageMs: clock.now - row.joined,
      }),
    ),
  });
  const view = (): ComputerResourcesView => ({
    computers: [
      // i18n-exempt: a test computer's name
      { computerId: null, label: "Mac mini", reading: ROOM, load: load(null) },
      // i18n-exempt: a test computer's name
      { computerId: OTHER, label: "MacBook Pro", reading: ROOM, load: load(OTHER) },
    ],
  });
  const host: WaitingMovesHost = {
    now: () => clock.now,
    snapshot: () => {
      onSnapshot();
      return view();
    },
    takesWork: () => true,
    inHours: (computerId) => hoursOpen(options.hoursOf?.(computerId), clock.now),
    task: (id) => tasks.get(id),
    active: () => tasks.listActive().filter((record) => own.has(record.id)),
    automatic: (record) => !named.has(record.id),
    kept: (record) => kept.has(record.id),
    movable: (record) => record.shape?.computer_move === undefined,
    clear: () => true,
    moveDestinations: async (_taskId, to) => to,
    choose: async (_record, to) => to[0] ?? "stays",
    asked: (id, demand) => tasks.placement.waitMoveAsked(id, demand),
    move: async (taskId, to, minutes) => {
      asked.push({ taskId, to, minutes, at: clock.now });
      tasks.placement.setComputerMove(taskId, {
        from: tasks.get(taskId)?.deviceId ?? RUNS_ON_THIS_MAC,
        to: to ?? RUNS_ON_THIS_MAC,
        by: "firstmate",
        at: clock.now,
        phase: "waiting",
        waited: minutes,
      });
      // The line lets a moving task's waiting run go.
      for (const [on, rows] of lines)
        lines.set(
          on,
          rows.filter((row) => row.taskId !== taskId),
        );
      return { ok: true, text: "" };
    },
    ...options.overrides,
  };
  const sweep = new WaitingMoves(host);
  return {
    clock,
    tasks,
    lines,
    asked,
    named,
    kept,
    unread,
    view,
    sweep,
    /** Called at each time the sweep reads the lines. */
    onSnapshot(read: () => void) {
      onSnapshot = read;
    },
    look: () => sweep.observe(view()),
    /** A started task whose run waits in a computer's line. */
    waits(row: WaitingRow, on: string | null = null) {
      own.add(row.taskId);
      if (!tasks.get(row.taskId)) {
        seedTask(tasks, {
          id: row.taskId,
          // i18n-exempt: a test task's title
          title: `Build ${row.taskId}`,
          status: "running",
          branch: `inf/${row.taskId}`,
          sessionFile: `/sessions/${row.taskId}.jsonl`,
          ...(on ? { deviceId: on } : {}),
        });
        if (row.priority !== undefined)
          tasks.updateFields(row.taskId, { priority: row.priority }, "firstmate");
      }
      lines.set(on, [...(lines.get(on) ?? []), row]);
    },
    /** The task's move lands; its run is not back in a line until `waits` says so. */
    lands(taskId: string, move?: ComputerMove) {
      const landing = move ?? tasks.get(taskId)?.shape?.computer_move;
      if (!landing) throw new Error(`${taskId} is not moving`);
      tasks.placement.commitComputerMove(taskId, {
        deviceId: landing.to === RUNS_ON_THIS_MAC ? null : landing.to,
        repoDir: "",
        worktreeDir: "",
        branch: `inf/${taskId}`,
        move: { ...landing, phase: "retiring" },
        actor: "host",
        // i18n-exempt: a test move's stand-in line, never shown to a person
        text: "moved",
      });
      tasks.placement.setComputerMove(taskId, null);
    },
  };
}

/**
 * A night on the full computer's line while the other opens at `openAt`,
 * looked at every 15 seconds from half an hour before. A move asked lands
 * after four minutes and its run joins the other line two minutes later, runs
 * there for 40 minutes and ends. `mostHeld` is the most the moved runs ever
 * declared together on the other computer, on their way there included;
 * `stopped` is each landing the sweep would not let through.
 */
export async function replayNight(input: {
  openAt: number;
  hours: WorkHours;
  runs: readonly {
    cpu: number;
    memoryMib: number;
    waitedMinutes: number;
    priority: number;
  }[];
  named: readonly number[];
  kept: readonly number[];
  until: number;
}) {
  const start = input.openAt - 30 * MINUTE;
  const w = waitingWorld({
    start,
    hoursOf: (computerId) => (computerId === OTHER ? input.hours : undefined),
  });
  const idOf = (index: number) => `night-${index}`;
  const demands = input.runs.map(({ cpu, memoryMib }) => ({
    cpu,
    memoryBytes: memoryMib * 1024 ** 2,
  }));
  input.runs.forEach((run, index) => {
    w.waits({
      taskId: idOf(index),
      demand: demands[index] as LoadDemand,
      joined: input.openAt - run.waitedMinutes * MINUTE,
      priority: run.priority,
    });
    if (input.named.includes(index)) w.named.add(idOf(index));
    if (input.kept.includes(index)) w.kept.add(idOf(index));
  });
  const mostHeld = { cpu: 0, memoryBytes: 0 };
  const stopped: Awaited<ReturnType<WaitingMoves["landing"]>>[] = [];
  const leave = (on: string | null, taskId: string) =>
    w.lines.set(
      on,
      (w.lines.get(on) ?? []).filter((row) => row.taskId !== taskId),
    );
  for (; w.clock.now <= input.until; w.clock.now += 15_000) {
    for (const move of w.asked) {
      const since = w.clock.now - move.at;
      if (since === 4 * MINUTE) {
        const record = w.tasks.get(move.taskId);
        if (record)
          stopped.push(
            await w.sweep.landing(record, {
              to: move.to ?? RUNS_ON_THIS_MAC,
              waited: move.minutes,
            }),
          );
        w.lands(move.taskId);
      }
      if (since === 6 * MINUTE) {
        const index = Number(move.taskId.replace("night-", ""));
        w.waits(
          {
            taskId: move.taskId,
            demand: demands[index] as LoadDemand,
            joined: input.openAt - (input.runs[index]?.waitedMinutes ?? 0) * MINUTE,
          },
          OTHER,
        );
      }
      if (since === 46 * MINUTE) leave(OTHER, move.taskId);
    }
    await w.look();
    const there = w.asked.filter((move) => w.clock.now - move.at < 46 * MINUTE);
    const held = (key: "cpu" | "memoryBytes") =>
      there.reduce((sum, move) => {
        const index = Number(move.taskId.replace("night-", ""));
        return sum + (demands[index]?.[key] ?? 0);
      }, 0);
    mostHeld.cpu = Math.max(mostHeld.cpu, held("cpu"));
    mostHeld.memoryBytes = Math.max(mostHeld.memoryBytes, held("memoryBytes"));
  }
  return {
    moves: w.asked.map((move) => ({ ...move, run: Number(move.taskId.replace("night-", "")) })),
    mostHeld,
    stopped: stopped.filter((why) => why !== undefined),
  };
}
