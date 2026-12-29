import type { Said } from "@shared/i18n/said";
import type { HoursWatch } from "@shared/placement";
import type { WorkHours } from "@shared/workHours";
import type { TaskRecord } from "../storage/taskRecords";
import { quarterHourOf } from "./computerChoice";
import { HoursEnd, type HoursEndHost } from "./hoursEnd";

/**
 * A stand-in for the crew around the hours-end sweep: tasks as the record
 * keeps them and the person's two computers. A move it is asked for lands
 * at once on the computer asked, the way the move path's commit moves the
 * record and keeps its mark without a pause (`commitComputerMove`), unless
 * `moves` is wait: then it stays waiting as the record's `computer_move`,
 * as one behind the move path's own safe pause does.
 */
export const MINI = {
  computerId: "875ece86-3e09-4c54-a108-15fafad9b31b",
  // i18n-exempt: a test computer's name
  name: "Kun's Mac mini",
};
export const MACBOOK = {
  computerId: null,
  // i18n-exempt: a test computer's name
  name: "Kun's MacBook Pro",
};

/** The Mac mini's hours in these tests: every day from 9 PM to 7 AM in Los Angeles. */
export const NIGHTS: WorkHours = {
  zone: "America/Los_Angeles",
  windows: [{ days: [0, 1, 2, 3, 4, 5, 6], from: 21 * 60, to: 7 * 60 }],
};

export type TaskFacts = { automatic: boolean; kept: boolean; movable: boolean; safePause: boolean };

export type Seen =
  | { kind: "move"; taskId: string; to: string | null; quarter: number; at: Where }
  | { kind: "pause"; taskId: string; quarter: number; at: Where; text: string; said: Said }
  | { kind: "resume"; taskId: string; quarter: number; at: Where; text?: string; said?: Said }
  | { kind: "deliver"; taskId: string; quarter: number };

/** What a task stood on when the sweep moved, paused or resumed it. */
export type Where = TaskFacts & { on: string | null; moving: boolean };

export function hoursTask(
  id: string,
  title: string,
  on: string | null,
  watch?: HoursWatch,
): TaskRecord {
  return {
    id,
    key: id.toUpperCase(),
    title,
    prompt: title,
    kind: "work",
    status: "active",
    repoId: "ledger",
    sessionFile: `/sessions/${id}.jsonl`,
    branch: `inf/${id}`,
    deviceId: on,
    shape: watch ? { hours_watch: watch } : {},
  } as unknown as TaskRecord;
}

export function hoursHost(input: {
  tasks: TaskRecord[];
  facts: (taskId: string) => TaskFacts;
  now: () => number;
  /** A move asked lands at once, or waits behind the move path's own safe pause for the rest of the run. */
  moves?: "land" | "wait";
  /** Whether a computer's rehearsal of the move takes the task now; absent, every one does. */
  takes?: HoursEndHost["takes"];
  /** Each computer's own work hours. */
  hoursOf: HoursEndHost["hoursOf"];
}): { sweep: HoursEnd; seen: Seen[] } {
  const seen: Seen[] = [];
  const records = new Map(input.tasks.map((task) => [task.id, task]));
  const quarter = () => quarterHourOf(input.now());
  const where = (taskId: string): Where => {
    const record = records.get(taskId) as TaskRecord;
    return {
      ...input.facts(taskId),
      on: record.deviceId ?? null,
      moving: record.shape?.computer_move !== undefined,
    };
  };
  const host: HoursEndHost = {
    now: input.now,
    hoursOf: input.hoursOf,
    active: () => [...records.values()],
    computers: () => [MACBOOK.computerId, MINI.computerId],
    inReach: () => true,
    automatic: (record) => input.facts(record.id).automatic,
    movable: (record) => input.facts(record.id).movable,
    kept: (record) => input.facts(record.id).kept,
    safePause: (taskId) => input.facts(taskId).safePause,
    takes: input.takes ?? (async () => true),
    move: async (record, to) => {
      seen.push({ kind: "move", taskId: record.id, to, quarter: quarter(), at: where(record.id) });
      const now = records.get(record.id) as TaskRecord;
      if (input.moves === "wait") {
        records.set(record.id, {
          ...now,
          shape: {
            ...now.shape,
            computer_move: { to: to ?? "this-mac", phase: "waiting" },
          } as TaskRecord["shape"],
        });
        return;
      }
      const { paused: _gone, ...watch } = now.shape?.hours_watch ?? {};
      records.set(record.id, {
        ...now,
        deviceId: to,
        shape: { ...now.shape, hours_watch: watch } as TaskRecord["shape"],
      });
    },
    setWatch: (taskId, watch: HoursWatch | null, line) => {
      const now = records.get(taskId) as TaskRecord;
      const was = now.shape?.hours_watch?.paused;
      if (watch?.paused && !was && line)
        seen.push({
          kind: "pause",
          taskId,
          quarter: quarter(),
          at: where(taskId),
          text: line.text,
          said: line.said,
        });
      if (!watch?.paused && was)
        seen.push({
          kind: "resume",
          taskId,
          quarter: quarter(),
          at: where(taskId),
          ...(line ? { text: line.text, said: line.said } : {}),
        });
      const shape = { ...now.shape };
      if (watch) shape.hours_watch = watch;
      else delete shape.hours_watch;
      records.set(taskId, { ...now, shape: shape as TaskRecord["shape"] });
    },
    deliver: (taskId) => {
      seen.push({ kind: "deliver", taskId, quarter: quarter() });
    },
    nameOf: (computerId) => (computerId === MINI.computerId ? MINI.name : MACBOOK.name),
  };
  return { sweep: new HoursEnd(host), seen };
}
