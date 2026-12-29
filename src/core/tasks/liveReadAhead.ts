import type { TaskWriter } from "./taskWriter";

/**
 * Reads ahead, into the current projection, what a pass over these tasks
 * reads of each one alone: its links both ways, the row facts of the
 * tasks at the other end of its waits, its live children, its latest
 * stop line and its first start go, one statement per kind for them all. The pass takes what it
 * finds there and reads anything else itself, so its answer is the same.
 * Read a task at a time, a long record's minute pass runs thousands of
 * statements, and reads again every pass each closed task its waits name,
 * which no kept copy holds. Outside a projection it reads nothing.
 */
export function readAheadLive(writer: TaskWriter, ids: readonly string[]): void {
  const projection = writer.projection;
  if (!projection) return;
  writer.links.prime(ids, writer.store);
  // Outgoing waits and incoming lists already cached before this pass
  // may still name ends whose row facts the link read did not supply.
  const asked = new Set(ids);
  const ends = new Set<string>();
  for (const id of ids) {
    for (const link of projection.linksTo.get(id) ?? [])
      if (link.type === "blocks" && !asked.has(link.fromId)) ends.add(link.fromId);
    for (const link of projection.linksFrom.get(id) ?? [])
      if (link.type === "blocks" && !asked.has(link.toId)) ends.add(link.toId);
  }
  writer.store.primeCoverageFields([...ends]);
  writer.store.primeLiveChildren(ids);
  const unstopped = ids.filter((id) => !projection.stopLines.has(id));
  const lines = writer.events.latestStopLines(unstopped);
  for (const id of unstopped) projection.stopLines.set(id, lines.get(id));
  const unread = ids.filter((id) => !projection.startGoes.has(id));
  const goes = writer.events.startGoAtEach(unread);
  for (const id of unread) projection.startGoes.set(id, goes.get(id));
}
