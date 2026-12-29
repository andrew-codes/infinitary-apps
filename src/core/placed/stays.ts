import { LOAD_ORDER } from "@shared/load";
import type { ComputerMove } from "@shared/placement";
import type { PlacedRosterTask } from "@shared/work";
import { judgeStay, type StayVerdict } from "@shared/workStay";
import { contractChange } from "../connection/contractChanges";
import type { TaskStay } from "../tasks/taskPlacement";
import type { TaskService } from "../tasks/taskService";

/**
 * A computer that lists this change keeps a task's stay with what it holds,
 * judges each order by it and names it on what it sends
 * (`stay-numbers.md`, docs/helper.md "A task's stay").
 */
export const STAY_NUMBERS = contractChange("stay-numbers");

const MOVE_CHECK = "inf:working-copy:move-check";

/** What the home's stay reads of a task: its stay and its move, when one is under way. */
export type StayFacts = { stay: TaskStay; move: ComputerMove | undefined };

/**
 * The stay an order about a task to `deviceId` is about, as the home alone
 * numbers it: the current stay on the computer it is on; on a moving or
 * undoing move's destination, and for a move's rehearsal (`landing`) on any
 * other computer, the stay it lands as; on a retiring move's source, the
 * stay that ended there. Undefined for a task with no number yet and for
 * any other computer, so the order goes unnamed, as before stays were
 * numbered.
 */
export function stayFor(facts: StayFacts, deviceId: string, landing = false): number | undefined {
  const { stay, move } = facts;
  if (stay.stay === 0) return undefined;
  if (stay.on === deviceId) return stay.stay;
  if (landing) return stay.stay + 1;
  if (move?.to === deviceId && (move.phase === "moving" || move.phase === "undoing"))
    return stay.stay + 1;
  if (move?.from === deviceId && move.phase === "retiring" && stay.stay > 1) return stay.stay - 1;
  return undefined;
}

/**
 * An order's arguments with the stay it is about named (`stayFor`): every
 * order that acts on a task (`ordered`'s `orderId` and `task`), a move's
 * rehearsal, as the landing, and each place a line order gives back. An
 * order already naming one keeps it.
 */
export function stampStay(
  channel: string,
  args: unknown,
  stayOf: (task: string, landing?: boolean) => number | undefined,
): unknown {
  if (!Array.isArray(args) || args.length === 0) return args;
  const [first, ...rest] = args as [unknown, ...unknown[]];
  if (typeof first !== "object" || first === null) return args;
  const fields = first as Record<string, unknown>;
  if (channel === LOAD_ORDER) {
    const places = fields.places;
    if (!Array.isArray(places)) return args;
    return [
      {
        ...fields,
        places: places.map((place: { taskId: string; stay?: number }) => {
          const stay = place.stay ?? stayOf(place.taskId);
          return stay === undefined ? place : { ...place, stay };
        }),
      },
      ...rest,
    ];
  }
  if (typeof fields.task !== "string" || fields.stay !== undefined) return args;
  const landing = channel === MOVE_CHECK;
  if (!landing && typeof fields.orderId !== "string") return args;
  const stay = stayOf(fields.task, landing);
  return stay === undefined ? args : [{ ...fields, stay }, ...rest];
}

/**
 * The home's one judgment of a stay a computer named for a task (`judgeStay`):
 * the task's current stay passes, and so does a stay unnamed, from a
 * computer without the change, or for a task the home holds no number of.
 * Its callers refuse or drop what any other verdict names (`StaleStay`).
 */
export function heardStay(held: number, named: number | undefined): StayVerdict {
  return held === 0 ? { kind: "unnamed" } : judgeStay(held, named);
}

/** The stay the home holds for `task` on `deviceId` (`stayFor`), read from its record. */
export function stayOn(
  tasks: Pick<TaskService, "get" | "placement">,
  task: string,
  deviceId: string,
  landing = false,
): number | undefined {
  return stayFor(
    { stay: tasks.placement.stayOf(task), move: tasks.get(task)?.shape?.computer_move },
    deviceId,
    landing,
  );
}

/**
 * The stay the home holds on `deviceId` (`stayOn`) of each task a roster
 * names with a stay, read at once: a task's record is composed only for one
 * not on that computer, whose move may name it.
 */
export function rosterStays(
  tasks: Pick<TaskService, "get" | "placement">,
  rows: readonly PlacedRosterTask[],
  deviceId: string,
): Map<string, number | undefined> {
  const named = rows.filter((row) => row.stay !== undefined).map((row) => row.task);
  const held = new Map<string, number | undefined>();
  for (const [task, stay] of tasks.placement.staysOf(named))
    held.set(
      task,
      stay.stay !== 0 && stay.on !== deviceId
        ? stayFor({ stay, move: tasks.get(task)?.shape?.computer_move }, deviceId)
        : stayFor({ stay, move: undefined }, deviceId),
    );
  return held;
}

/**
 * A roster row as the home reads it: a row naming a stay other than the one
 * the home holds for the task on that computer (`stayOn`) holds nothing of
 * that stay - no conversation, turn, events or account - since what it
 * describes is an ended stay's, that computer's to clear. Its working copy
 * and the task's presence there stay, for the sweeps that clear them.
 */
export function rosterRowOfStay(row: PlacedRosterTask, held: number | undefined): PlacedRosterTask {
  if (held === undefined || row.stay === undefined || row.stay === held) return row;
  const { state: _state, running: _running, accountId: _accountId, kept: _kept, ...rest } = row;
  return { ...rest, open: false, closed: false, seq: 0 };
}
