import type { BatchChange } from "@shared/batches";
import { goesBehind } from "./lineBehind";

/**
 * One walk around a loop of line waits, as the note names it: `path` is each change walked
 * from this one, and `returnsTo` the change the last one waits on, absent when it is this one.
 */
export type LineLoop = { path: string[]; returnsTo?: string };

/**
 * Changes in `line` that each wait only on another change still in that set,
 * matched by version for a carried member and by task for the change it goes
 * behind (`goesBehind`). A member at another version is not a wait. The walk
 * is the note's path.
 */
export function lineLoops(line: readonly BatchChange[]): Map<string, LineLoop> {
  const byId = new Map(line.map((change) => [change.taskId, change]));
  const edges = new Map<string, string[]>();
  for (const change of line) {
    const targets: string[] = [];
    for (const member of change.onBatch?.members ?? []) {
      if (member.taskId === change.taskId) continue;
      const held = byId.get(member.taskId);
      if (held && held.head === member.head) targets.push(member.taskId);
    }
    const behind = goesBehind(change, line);
    if (behind && behind !== change.taskId && byId.has(behind)) targets.push(behind);
    edges.set(change.taskId, targets);
  }
  const stuck = new Set(line.map((change) => change.taskId));
  let moved = true;
  while (moved) {
    moved = false;
    for (const id of [...stuck]) {
      if (!(edges.get(id) ?? []).some((to) => stuck.has(to))) {
        stuck.delete(id);
        moved = true;
      }
    }
  }
  const notes = new Map<string, LineLoop>();
  for (const id of stuck) notes.set(id, loopPath(id, edges, stuck));
  return notes;
}

function loopPath(
  start: string,
  edges: ReadonlyMap<string, readonly string[]>,
  stuck: ReadonlySet<string>,
): LineLoop {
  const path: string[] = [];
  const seen = new Set<string>([start]);
  for (let cursor = start; ; ) {
    const nexts = (edges.get(cursor) ?? []).filter((to) => stuck.has(to));
    const next = nexts.includes(start) ? start : (nexts.find((to) => !seen.has(to)) ?? nexts[0]);
    // Every stuck change waits on another stuck change, so `next` is always there.
    if (next === undefined || next === start) return { path };
    if (seen.has(next)) return { path, returnsTo: next };
    path.push(next);
    seen.add(next);
    cursor = next;
  }
}
