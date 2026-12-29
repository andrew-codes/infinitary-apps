import type { TaskRecord } from "../storage/taskRecords";

/**
 * The copy of its folder a task left on a computer it moved off while that
 * computer was out of reach (docs/helper.md, "Moving a task off a computer
 * that is out of reach"). The task's own visits read only where it runs now,
 * so until that computer removes the copy it is a reader of its own in the
 * ledger (`OutsideReads`), by `key`.
 */
export type LeftCopy = { key: string; taskId: string; from: string };

/** The copies `task` still has on computers it left. */
export function leftCopiesOf(task: TaskRecord | undefined): LeftCopy[] {
  if (!task) return [];
  return (task.shape?.away_copies ?? [])
    .filter((copy) => copy.kept?.removed === undefined)
    .map(({ from, at }) => ({ key: `${task.id}@${at}`, taskId: task.id, from }));
}

/**
 * One delete's visits, each copy's counted as its task's: a conversation that
 * still follows in any place is not said to be deleted from, and one that
 * waits in two places waits once.
 */
export function withCopyVisits<V extends string | object>(
  tasks: { readers: readonly string[]; visits: readonly V[] },
  copies: readonly LeftCopy[],
  copyVisits: readonly V[],
): { readers: string[]; visits: V[] } {
  const readers = [...tasks.readers];
  const visits = [...tasks.visits];
  for (const [index, visit] of copyVisits.entries()) {
    const reader = copies[index]?.taskId ?? "";
    const others = visits.filter((_, at) => readers[at] === reader);
    const follows = others.some((other) => other === "waiting" || typeof other === "object");
    if (visit === "changed" && follows) continue;
    if (visit === "waiting" && others.includes(visit)) continue;
    readers.push(reader);
    visits.push(visit);
  }
  return { readers, visits };
}
