import type { AppDatabase } from "./db";
import { presentationRead } from "./presentationReads";
import { prepared } from "./statements";
import type { TaskEventActor } from "./taskEventStore";
import type { CoverageRow, TaskStore } from "./taskRecords";
import type { TaskRecord } from "./taskRecordTypes";

/**
 * Typed edges between tasks (task-system design section 4.3). `blocks`:
 * `to` does not start until `from` is done, and does not close while
 * `from` is open or active (INF-3167).
 * `holdsMerge` records that the writer promised the close hold, as a
 * `blocks_me` filing does (INF-416 piece E); it is kept as history and no
 * reader branches on it. `related` is informational;
 * `discovered-from` is provenance with no readiness effect; `replaced-by`:
 * `to` does `from`'s work now (FI3-1189's rule 1), with no readiness effect
 * of its own; writing it moves `from`'s live waits to `to` (INF-1826). P0
 * carries the after-task wait on `blocks`; the full graph (cycle refusal,
 * parents, the ready query) is P2.
 */

export type TaskLinkType = "blocks" | "related" | "discovered-from" | "replaced-by";

export type TaskLink = {
  fromId: string;
  toId: string;
  type: TaskLinkType;
  actor: TaskEventActor;
  createdAt: number;
  /**
   * Whether the writer promised the close hold; history only, since every
   * blocks edge holds the waiter's close. False on every other type.
   */
  holdsMerge: boolean;
};

export type ClosedBlocker = Pick<
  TaskRecord,
  "id" | "key" | "parentId" | "createdAt" | "closedAt" | "activity"
> & { status: "done" | "dropped" };

// The board orders equal-time links by endpoint, but listTo breaks ties by type and insertion.
const insertion = new WeakMap<TaskLink, number>();

type Row = {
  from_id: string;
  to_id: string;
  type: TaskLinkType;
  actor: TaskEventActor;
  created_at: number;
  holds_merge: number;
};

/**
 * One type's links from a task's list of every type. Both orders are total
 * for one task (the primary key or rowid ends them), so the list of one type
 * keeps the order the typed statement gives.
 */
function ofType(links: readonly TaskLink[], type: TaskLinkType | undefined): TaskLink[] {
  return type ? links.filter((link) => link.type === type) : [...links];
}

function sharedList(
  lists: Map<string, TaskLink[]>,
  id: string,
  read: () => TaskLink[],
): TaskLink[] {
  const known = lists.get(id);
  if (known) return known;
  const links = read();
  lists.set(id, links);
  return links;
}

/** Which links touch either list of tasks, each given as JSON, in the order `prime` publishes them. */
// i18n-exempt: SQL, never shown to a person
const INCIDENT = `WHERE l.to_id IN (SELECT value FROM json_each(?))
                         OR l.from_id IN (SELECT value FROM json_each(?))
                      ORDER BY l.created_at, l.to_id, l.type, l.rowid`;

/** The links into the first list of tasks and out of the second, each `blocks` link with its blocker's row facts. */
// i18n-exempt: SQL, never shown to a person
export const LINKS_WITH_BLOCKERS = `SELECT l.*, t.id, t.key, t.title, t.status, t.closed_reason,
                  t.created_at AS blocker_created_at, t.started_at
             FROM task_links l LEFT JOIN tasks t ON l.type = 'blocks' AND t.id = l.from_id
             ${INCIDENT}`;

/** Every link touching the tasks, given twice as JSON, each `blocks` link with its closed blocker's row facts. */
// i18n-exempt: SQL, never shown to a person
export const LINKS_WITH_CLOSED_BLOCKERS = `SELECT l.*, l.rowid AS insertion, t.key, t.parent_id, t.status, t.activity,
              t.created_at AS task_created_at, t.closed_at
       FROM task_links l LEFT JOIN tasks t ON l.type = 'blocks' AND t.id = l.from_id AND t.status IN ('done','dropped')
       WHERE l.from_id IN (SELECT value FROM json_each(?))
          OR l.to_id IN (SELECT value FROM json_each(?))
       ORDER BY l.created_at, l.from_id, l.to_id`;

type WithBlocker = Row &
  ({ id: null } | (Omit<CoverageRow, "created_at"> & { blocker_created_at: number }));

function fromRow(row: Row): TaskLink {
  return {
    fromId: row.from_id,
    toId: row.to_id,
    type: row.type,
    actor: row.actor,
    createdAt: row.created_at,
    holdsMerge: row.holds_merge === 1,
  };
}

/**
 * Each task's links in and out, every type, as one synchronous read has
 * read them so far (the task writer's read projection). A write hides both
 * maps from its own reads and empties them when it ends, so what they hold
 * is never older than the read that holds them.
 */
export type SharedLinkReads = {
  linksTo: Map<string, TaskLink[]>;
  linksFrom: Map<string, TaskLink[]>;
};

export class TaskLinkStore {
  constructor(
    private readonly db: AppDatabase,
    private readonly shared: () => SharedLinkReads | undefined = () => undefined,
  ) {}

  /**
   * Idempotent: the same edge twice is one row. A repeat that promises a
   * merge hold sets the mark; a repeat never clears one. Returns whether
   * the edge was new.
   */
  insert(link: TaskLink): boolean {
    const result = this.db
      .prepare(
        "INSERT OR IGNORE INTO task_links (from_id, to_id, type, actor, created_at, holds_merge) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run(link.fromId, link.toId, link.type, link.actor, link.createdAt, link.holdsMerge ? 1 : 0);
    if (result.changes === 0 && link.holdsMerge) {
      this.db
        .prepare(
          "UPDATE task_links SET holds_merge = 1 WHERE from_id = ? AND to_id = ? AND type = ? AND holds_merge = 0",
        )
        .run(link.fromId, link.toId, link.type);
    }
    return result.changes === 1;
  }

  delete(fromId: string, toId: string, type: TaskLinkType): boolean {
    const result = this.db
      .prepare("DELETE FROM task_links WHERE from_id = ? AND to_id = ? AND type = ?")
      .run(fromId, toId, type);
    return result.changes === 1;
  }

  /**
   * Edges pointing at a task (its blockers, for type blocks). Links made in
   * the same millisecond keep the order the `task_links_to` index gave them
   * (type, then rowid), as `listFrom`'s keep the primary key's (to_id, type):
   * readers such as the report's waiting list show that order, and the
   * batched reads below must give the same.
   */
  listTo(toId: string, type?: TaskLinkType): TaskLink[] {
    const shared = this.shared();
    if (shared)
      return ofType(
        sharedList(shared.linksTo, toId, () => this.readTo(toId)),
        type,
      );
    return type ? this.readTo(toId, type) : this.readTo(toId);
  }

  private readTo(toId: string, type?: TaskLinkType): TaskLink[] {
    const rows = (
      type
        ? prepared(
            this.db,
            "SELECT * FROM task_links WHERE to_id = ? AND type = ? ORDER BY created_at, type, rowid",
          ).all(toId, type)
        : presentationRead(this.db, "task_links", toId, "incoming", () =>
            prepared(
              this.db,
              "SELECT * FROM task_links WHERE to_id = ? ORDER BY created_at, type, rowid",
            ).all(toId),
          )
    ) as Row[];
    return rows.map(fromRow);
  }

  /**
   * Edges leaving a task (what it blocks, for type blocks). Compiled once, as
   * `listTo` is: a tasks listing reads it several times for every row (INF-3412).
   */
  listFrom(fromId: string, type?: TaskLinkType): TaskLink[] {
    const shared = this.shared();
    if (shared)
      return ofType(
        sharedList(shared.linksFrom, fromId, () => this.readFrom(fromId)),
        type,
      );
    return type ? this.readFrom(fromId, type) : this.readFrom(fromId);
  }

  /**
   * The OR returns an internal edge once. For a fixed destination the
   * to_id term is constant, so this order also gives listTo's rowid ties.
   * Only publish complete lists: the other end can have unrelated links.
   */
  prime(ids: readonly string[], blockers?: TaskStore): void {
    const shared = this.shared();
    if (!shared) return;
    const to = new Map<string, TaskLink[]>();
    const from = new Map<string, TaskLink[]>();
    for (const id of ids) {
      if (!shared.linksTo.has(id)) to.set(id, []);
      if (!shared.linksFrom.has(id)) from.set(id, []);
    }
    if (!to.size && !from.size) return;
    const args = [JSON.stringify([...to.keys()]), JSON.stringify([...from.keys()])];
    // i18n-exempt: SQL, never shown to a person
    const sql = blockers ? LINKS_WITH_BLOCKERS : `SELECT l.* FROM task_links l ${INCIDENT}`;
    const rows: unknown[] = prepared(this.db, sql).all(...args);
    for (const row of rows as (Row | WithBlocker)[]) {
      const link = fromRow(row);
      to.get(link.toId)?.push(link);
      from.get(link.fromId)?.push(link);
      if (blockers && "id" in row && row.id !== null && !from.has(row.id))
        blockers.primeCoverageRow({ ...row, created_at: row.blocker_created_at });
    }
    for (const [id, links] of to) shared.linksTo.set(id, links);
    for (const [id, links] of from) shared.linksFrom.set(id, links);
  }

  private readFrom(fromId: string, type?: TaskLinkType): TaskLink[] {
    const rows = (
      type
        ? prepared(
            this.db,
            "SELECT * FROM task_links WHERE from_id = ? AND type = ? ORDER BY created_at, to_id, type",
          ).all(fromId, type)
        : prepared(
            this.db,
            "SELECT * FROM task_links WHERE from_id = ? ORDER BY created_at, to_id, type",
          ).all(fromId)
    ) as Row[];
    return rows.map(fromRow);
  }

  /** Every edge, oldest first (the board builder resolves them in one pass). */
  listAll(): TaskLink[] {
    const rows = this.db
      .prepare("SELECT * FROM task_links ORDER BY created_at, from_id, to_id")
      .all() as Row[];
    return rows.map(fromRow);
  }

  /** Only a shown row has its complete incoming list, including an empty one. */
  shareIncoming(id: string, links: readonly TaskLink[]): void {
    const shared = this.shared();
    if (!shared || shared.linksTo.has(id)) return;
    shared.linksTo.set(
      id,
      [...links].sort(
        (a, b) =>
          a.createdAt - b.createdAt ||
          (a.type < b.type ? -1 : a.type > b.type ? 1 : 0) ||
          (insertion.get(a) ?? 0) - (insertion.get(b) ?? 0),
      ),
    );
  }

  /** Every edge from or to one of these tasks, oldest first, as `listAll` orders them. */
  listTouching(ids: readonly string[], closed?: Map<string, ClosedBlocker>): TaskLink[] {
    if (ids.length === 0) return [];
    const json = JSON.stringify(ids);
    if (closed) {
      const rows = prepared(this.db, LINKS_WITH_CLOSED_BLOCKERS).all(json, json) as (Row & {
        insertion: number;
        key: string | null;
        parent_id: string | null;
        status: ClosedBlocker["status"] | null;
        activity: ClosedBlocker["activity"];
        task_created_at: number;
        closed_at: number | null;
      })[];
      return rows.map((row) => {
        const link = fromRow(row);
        insertion.set(link, row.insertion);
        if (row.status)
          closed.set(link.fromId, {
            id: link.fromId,
            key: row.key ?? "",
            parentId: row.parent_id,
            status: row.status,
            activity: row.activity,
            createdAt: row.task_created_at,
            closedAt: row.closed_at,
          });
        return link;
      });
    }
    const rows = prepared(
      this.db,
      `SELECT * FROM task_links
       WHERE from_id IN (SELECT value FROM json_each(?))
          OR to_id IN (SELECT value FROM json_each(?))
       ORDER BY created_at, from_id, to_id`,
    ).all(json, json) as Row[];
    return rows.map(fromRow);
  }

  deleteFor(taskId: string): void {
    this.db.prepare("DELETE FROM task_links WHERE from_id = ? OR to_id = ?").run(taskId, taskId);
  }

  deleteAll(): void {
    this.db.prepare("DELETE FROM task_links").run();
  }
}
