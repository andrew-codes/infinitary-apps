import type { ClosedBlocker, TaskLink } from "../storage/taskLinkStore";
import type { TaskRecord } from "../storage/taskRecords";
import { liveGates } from "./taskHolds";

/** What a graph answers for one task, worked out when it is asked. */
export type Lookup<T> = { get(id: string): T };

/**
 * The records and edges a task graph is read from (`Graph`, `taskView.ts`),
 * each found by the task it touches. The board keeps one between its reads
 * (`BoardCache`, `boardCache.ts`) and changes only what a write reached:
 * sorting every edge and grouping every record again on each push was most
 * of what the push cost on a long record.
 *
 * A task's edges stand in the order the store reads them in
 * (`TaskLinkStore.listAll`), whatever order they arrived in, so a list read
 * from an index kept through many changes is the list one built from
 * nothing gives.
 */
export class GraphIndex {
  private readonly rows = new Map<string, TaskRecord>();
  private readonly blockers = new Map<string, ClosedBlocker>();
  private readonly into = new Map<string, TaskLink[]>();
  private readonly outOf = new Map<string, TaskLink[]>();
  /** By parent. A closed blocker and a record with its id never share one entry. */
  private readonly rowParts = new Map<string, Set<string>>();
  private readonly blockerParts = new Map<string, Set<string>>();
  /** By the card a live gate waits on. */
  private readonly gated = new Map<string, Set<string>>();
  private readonly activeRows = new Set<string>();
  private readonly closedMoves = new Set<string>();

  constructor(records: Iterable<TaskRecord> = [], links: Iterable<TaskLink> = []) {
    for (const record of records) this.keep(record);
    for (const link of links) this.link(link);
  }

  get records(): ReadonlyMap<string, TaskRecord> {
    return this.rows;
  }

  /** Closed tasks held only for the live work they block, which never become records. */
  get closed(): ReadonlyMap<string, ClosedBlocker> {
    return this.blockers;
  }

  /** The active records: the only ones whose wait line or standing waits a view names. */
  get active(): ReadonlySet<string> {
    return this.activeRows;
  }

  /** The closed records still holding a computer move (`BoardReads.recheckMoves`). */
  get movers(): ReadonlySet<string> {
    return this.closedMoves;
  }

  keep(record: TaskRecord): void {
    this.drop(record.id);
    this.rows.set(record.id, record);
    if (record.parentId) add(this.rowParts, record.parentId, record.id);
    const card = liveGates(record).decision?.ref;
    if (card) add(this.gated, card, record.id);
    if (record.status === "active") this.activeRows.add(record.id);
    else if (record.status !== "open" && record.shape?.computer_move != null)
      this.closedMoves.add(record.id);
  }

  drop(id: string): void {
    const record = this.rows.get(id);
    if (!record) return;
    this.rows.delete(id);
    if (record.parentId) remove(this.rowParts, record.parentId, id);
    const card = liveGates(record).decision?.ref;
    if (card) remove(this.gated, card, id);
    this.activeRows.delete(id);
    this.closedMoves.delete(id);
  }

  keepClosed(blocker: ClosedBlocker): void {
    this.dropClosed(blocker.id);
    this.blockers.set(blocker.id, blocker);
    if (blocker.parentId) add(this.blockerParts, blocker.parentId, blocker.id);
  }

  dropClosed(id: string): void {
    const blocker = this.blockers.get(id);
    if (!blocker) return;
    this.blockers.delete(id);
    if (blocker.parentId) remove(this.blockerParts, blocker.parentId, id);
  }

  /** Adds an edge the index does not hold. */
  link(link: TaskLink): void {
    insert(this.into, link.toId, link);
    insert(this.outOf, link.fromId, link);
  }

  /** Takes every edge that touches this task out of the index, and answers them. */
  unlink(id: string): TaskLink[] {
    const into = this.into.get(id) ?? [];
    const outOf = this.outOf.get(id) ?? [];
    this.into.delete(id);
    this.outOf.delete(id);
    for (const link of into) without(this.outOf, link.fromId, link);
    for (const link of outOf) without(this.into, link.toId, link);
    return [...into, ...outOf];
  }

  /** Every edge, those into one task together. */
  *links(): Iterable<TaskLink> {
    for (const links of this.into.values()) yield* links;
  }

  linksInto(id: string): readonly TaskLink[] {
    return this.into.get(id) ?? [];
  }

  linksOutOf(id: string): readonly TaskLink[] {
    return this.outOf.get(id) ?? [];
  }

  /** The tasks in hand that a `blocks` edge into this one runs from. */
  blockersOf(id: string): (TaskRecord | ClosedBlocker)[] {
    if (!this.rows.has(id)) return [];
    return this.linksInto(id).flatMap((link) =>
      link.type === "blocks"
        ? (this.rows.get(link.fromId) ?? this.blockers.get(link.fromId) ?? [])
        : [],
    );
  }

  /** The records a `blocks` edge out of this task runs to. */
  blockedBy(id: string): TaskRecord[] {
    return this.linksOutOf(id).flatMap((link) =>
      link.type === "blocks" ? (this.rows.get(link.toId) ?? []) : [],
    );
  }

  /** The records this task is the parent of. */
  partRecords(id: string): TaskRecord[] {
    return [...(this.rowParts.get(id) ?? [])].flatMap((part) => this.rows.get(part) ?? []);
  }

  /** `partRecords`, and the closed blockers that are also its parts. */
  partsOf(id: string): (TaskRecord | ClosedBlocker)[] {
    const closed = [...(this.blockerParts.get(id) ?? [])];
    return [...closed.flatMap((part) => this.blockers.get(part) ?? []), ...this.partRecords(id)];
  }

  /** The records whose live gate waits on this card. */
  gatedBy(card: string): TaskRecord[] {
    return [...(this.gated.get(card) ?? [])].flatMap((id) => this.rows.get(id) ?? []);
  }
}

/** The store's own order (`TaskLinkStore.listAll`); the type settles two edges it leaves tied. */
function compareLinks(a: TaskLink, b: TaskLink): number {
  return (
    a.createdAt - b.createdAt ||
    compareText(a.fromId, b.fromId) ||
    compareText(a.toId, b.toId) ||
    compareText(a.type, b.type)
  );
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function insert(lists: Map<string, TaskLink[]>, id: string, link: TaskLink): void {
  const list = lists.get(id);
  if (!list) {
    lists.set(id, [link]);
    return;
  }
  // From the end: a read hands its edges over in order, so each lands last.
  let at = list.length;
  while (at > 0 && compareLinks(list[at - 1] as TaskLink, link) > 0) at -= 1;
  list.splice(at, 0, link);
}

function without(lists: Map<string, TaskLink[]>, id: string, link: TaskLink): void {
  const left = lists.get(id)?.filter((each) => each !== link);
  if (!left) return;
  if (left.length > 0) lists.set(id, left);
  else lists.delete(id);
}

function add(sets: Map<string, Set<string>>, key: string, id: string): void {
  const set = sets.get(key);
  if (set) set.add(id);
  else sets.set(key, new Set([id]));
}

function remove(sets: Map<string, Set<string>>, key: string, id: string): void {
  const set = sets.get(key);
  set?.delete(id);
  if (set?.size === 0) sets.delete(key);
}
