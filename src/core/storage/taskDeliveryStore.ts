import type { AppDatabase } from "./db";
import { hasQueryIndex, indexedBy } from "./indexReadiness";
import { outsideMarkIn } from "./outsideDataScrub";
import { prepared } from "./statements";
import {
  type EvidenceRow,
  PERMISSION_COLUMNS,
  type PermissionRow,
  splitDelivery,
} from "./taskDeliveryFields";

export {
  composeDelivery,
  type EvidenceRow,
  type PermissionRow,
  splitDelivery,
} from "./taskDeliveryFields";

/** The permission row's columns, every one of them a JSON value or null. */
const PERMISSION_ROW_COLUMNS = [
  ...Object.values(PERMISSION_COLUMNS),
  "validation_permissions_json",
  "pending_settle_json",
] as const;

/**
 * What saving a delivery writes (`TaskDeliveryStore.planDelivery`): the
 * history its column keeps; the evidence row to save, null to remove it,
 * or undefined when it already holds this; and only the delivery
 * permission columns whose saved value moves.
 */
export type DeliverySave = {
  history: Record<string, unknown> | null;
  evidence: Omit<EvidenceRow, "task_id"> | null | undefined;
  permissions: Record<string, string | null>;
};

/** Whether a save writes the evidence or the permission record. */
export function deliverySaveMoves(save: DeliverySave): boolean {
  return save.evidence !== undefined || Object.keys(save.permissions).length > 0;
}

/** The columns a delivery write replaces: all but a settle that has not run, a field of the record. */
const DELIVERY_PERMISSION_COLUMNS = PERMISSION_ROW_COLUMNS.filter(
  (column) => column !== "pending_settle_json",
);

function tableExists(db: AppDatabase, name: string): boolean {
  return Boolean(
    prepared(db, "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name),
  );
}

/**
 * A task's change evidence and its permissions and effects (INF-1296 piece
 * 4, `docs/task-record.md` "A task's change evidence and permissions"): one
 * `task_delivery_evidence` row and one `task_permissions` row per task that
 * has any. A record still reads every field on its delivery facts, and its
 * settle that has not run under `pendingSettle`, so no reader changes.
 * Only TaskStore writes these tables, beneath TaskService.
 */
/**
 * A task's approval record holding a merge sent whose outcome was never read
 * back: an attempt, or unsettled entries carried past it (INF-5193). Kept
 * after the task closes, so the partial index `task_permissions_unresolved_send`
 * (queryIndexes.ts) seeks those rows alone, never closed history.
 */
// i18n-exempt: SQL, never shown to a person
export const UNRESOLVED_SEND = `CASE WHEN json_valid(merge_authorization_json)
  THEN json_type(merge_authorization_json, '$.attempt') = 'object'
    OR json_type(merge_authorization_json, '$.unsettled') = 'array' END`;

/** Kept calls that may hold words from outside; the `task_permissions_outside` index repeats this text. */
export const OUTSIDE_ASK = outsideMarkIn("write_asks_json");

/**
 * A plan card's chain that start_plan never filed and whose first mate was not
 * yet told so (docs/task-graph.md, "An approved plan's chain"). The gate sweep
 * reads these rows at least once a minute, so the partial index
 * `task_permissions_unfiled_chain` (queryIndexes.ts) holds them alone: seeking
 * finished tasks by status instead read every finished task's row, about 42 MB
 * on a record of 11,000 finished tasks, and stalled the main thread for up to a
 * second each time those pages were out of memory.
 */
// i18n-exempt: SQL, never shown to a person
export const UNFILED_CHAIN = `CASE WHEN json_valid(required_action_offer_json)
  THEN json_type(required_action_offer_json, '$.chain') = 'object'
    AND json_type(required_action_offer_json, '$.chain.filed') IS NULL
    AND json_type(required_action_offer_json, '$.chain.remindedAt') IS NULL END`;

/**
 * A press on an approval card whose asker was not told what came of it
 * (`WriteAsk.untold`). The first mate's and a panel's row closes with the
 * press, so the partial index `task_permissions_untold_press`
 * (queryIndexes.ts) holds these rows alone and a start reads no finished
 * task. An index takes no subquery over the list, so it reads the saved
 * text: inside a saved string the key's quotes are escaped, so no call's own
 * words match.
 */
// i18n-exempt: SQL, never shown to a person
export const UNTOLD_PRESS = `instr(write_asks_json, '"untold":') > 0`;

export const EVIDENCE_OF_TASKS =
  "SELECT * FROM task_delivery_evidence WHERE task_id IN (SELECT value FROM json_each(?))";
export const PERMISSIONS_OF_TASKS =
  "SELECT * FROM task_permissions WHERE task_id IN (SELECT value FROM json_each(?))";

export class TaskDeliveryStore {
  private present = false;

  constructor(private readonly db: AppDatabase) {}

  /** Whether this database has the tables yet; migration tests read an older schema. */
  exists(): boolean {
    this.present ||= tableExists(this.db, "task_delivery_evidence");
    return this.present;
  }

  queueRemovalTaskIds(): string[] {
    if (!this.exists()) return [];
    const rows = prepared(
      this.db,
      `SELECT task_id FROM task_permissions
      WHERE json_valid(merge_authorization_json)
        AND json_type(merge_authorization_json, '$.queueRemovals') = 'array'`,
    ).all() as { task_id: string }[];
    return rows.map((row) => row.task_id);
  }

  /** The tasks whose kept calls hold words from outside, or undefined while their index is still being built. */
  outsideAskTaskIds(): string[] | undefined {
    if (!hasQueryIndex(this.db, "task_permissions_outside")) return undefined;
    if (!this.exists()) return [];
    const rows = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      `SELECT task_id FROM task_permissions ${indexedBy(this.db, "task_permissions_outside")}
       WHERE ${OUTSIDE_ASK}`,
    ).all() as { task_id: string }[];
    return rows.map((row) => row.task_id);
  }

  unresolvedSendTaskIds(): string[] {
    if (!this.exists()) return [];
    const rows = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      `SELECT task_id FROM task_permissions
      WHERE (${UNRESOLVED_SEND}) = 1`,
    ).all() as { task_id: string }[];
    return rows.map((row) => row.task_id);
  }

  untoldPressTaskIds(): string[] {
    if (!this.exists()) return [];
    const rows = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      `SELECT task_id FROM task_permissions
      WHERE (${UNTOLD_PRESS}) = 1`,
    ).all() as { task_id: string }[];
    return rows.map((row) => row.task_id);
  }

  /**
   * The approval records of a project's live tasks, then of those that closed
   * at or after `closedSince`, the last closed first. At most `limit`: a merge
   * card's redraw reads them on the main thread, and a long record holds
   * thousands of merged tasks.
   */
  approvalsOf(
    repoId: string,
    closedSince: number,
    limit: number,
  ): { taskId: string; approval: string }[] {
    if (!this.exists()) return [];
    // i18n-exempt: SQL, never shown to a person
    const approvals = `SELECT t.id AS taskId, p.merge_authorization_json AS approval
      FROM tasks t CROSS JOIN task_permissions p ON p.task_id = t.id
      WHERE t.repo_id = ? AND p.merge_authorization_json IS NOT NULL`;
    type Row = { taskId: string; approval: string };
    // i18n-exempt: SQL, never shown to a person
    const live = prepared(this.db, `${approvals} AND t.status IN ('open', 'active') LIMIT ?`).all(
      repoId,
      limit,
    ) as Row[];
    // i18n-exempt: SQL, never shown to a person
    const closed = prepared(
      this.db,
      `${approvals} AND t.closed_at >= ? ORDER BY t.closed_at DESC LIMIT ?`,
    ).all(repoId, closedSince, limit - live.length) as Row[];
    return [...live, ...closed];
  }

  evidence(taskId: string): EvidenceRow | undefined {
    if (!this.exists()) return undefined;
    return prepared(this.db, "SELECT * FROM task_delivery_evidence WHERE task_id = ?").get(
      taskId,
    ) as EvidenceRow | undefined;
  }

  permissions(taskId: string): PermissionRow | undefined {
    if (!this.exists()) return undefined;
    return prepared(this.db, "SELECT * FROM task_permissions WHERE task_id = ?").get(taskId) as
      | PermissionRow
      | undefined;
  }

  listFor(taskIds: readonly string[]): {
    evidence: Map<string, EvidenceRow>;
    permissions: Map<string, PermissionRow>;
  } {
    const evidence = new Map<string, EvidenceRow>();
    const permissions = new Map<string, PermissionRow>();
    if (taskIds.length === 0 || !this.exists()) return { evidence, permissions };
    const ids = JSON.stringify(taskIds);
    for (const row of prepared(this.db, EVIDENCE_OF_TASKS).all(ids) as EvidenceRow[])
      evidence.set(row.task_id, row);
    for (const row of prepared(this.db, PERMISSIONS_OF_TASKS).all(ids) as PermissionRow[])
      permissions.set(row.task_id, row);
    return { evidence, permissions };
  }

  /**
   * What saving a task's whole delivery facts moves, read against the rows
   * it is saved in (INF-2220): the evidence row when any of its columns
   * would hold another value, and each delivery permission column whose
   * value would change. A record already holding what it would be given is
   * not written again, so a CI read that moved only its evidence leaves the
   * permissions as they stand.
   */
  planDelivery(taskId: string, delivery: object | null): DeliverySave {
    const split = delivery ? splitDelivery(delivery) : null;
    const next = split?.evidence ?? null;
    const stored = this.evidence(taskId);
    const evidence =
      next === null
        ? stored
          ? null
          : undefined
        : stored &&
            stored.format === next.format &&
            stored.mode === next.mode &&
            stored.head_sha === next.head_sha &&
            stored.evidence_json === next.evidence_json
          ? undefined
          : next;
    const saved = this.permissions(taskId);
    const permissions: Record<string, string | null> = {};
    for (const column of DELIVERY_PERMISSION_COLUMNS) {
      const value = split?.permissions?.[column] ?? null;
      if ((saved?.[column] ?? null) !== value) permissions[column] = value;
    }
    return { history: split?.history ?? null, evidence, permissions };
  }

  /**
   * Writes a task's whole delivery facts, as the delivery column took them
   * before: its evidence and its delivery permissions are replaced, and
   * what is history is returned for the column. A settle that has not run
   * is the record's own field and stays. Only what moves is written
   * (`planDelivery`).
   */
  setDelivery(taskId: string, delivery: object | null): Record<string, unknown> | null {
    const save = this.planDelivery(taskId, delivery);
    if (save.evidence) {
      prepared(
        this.db,
        `INSERT INTO task_delivery_evidence (task_id, format, mode, head_sha, evidence_json)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (task_id) DO UPDATE SET format = excluded.format, mode = excluded.mode,
           head_sha = excluded.head_sha, evidence_json = excluded.evidence_json`,
      ).run(
        taskId,
        save.evidence.format,
        save.evidence.mode,
        save.evidence.head_sha,
        save.evidence.evidence_json,
      );
    } else if (save.evidence === null) {
      prepared(this.db, "DELETE FROM task_delivery_evidence WHERE task_id = ?").run(taskId);
    }
    if (Object.keys(save.permissions).length > 0) this.writePermissions(taskId, save.permissions);
    return save.history;
  }

  setPendingSettle(taskId: string, pending: unknown): void {
    this.writePermissions(taskId, {
      pending_settle_json:
        pending === null || pending === undefined ? null : JSON.stringify(pending),
    });
  }

  /** Writes these permission columns; a row left with none is removed. */
  private writePermissions(taskId: string, columns: Record<string, string | null>): void {
    const names = Object.keys(columns);
    const named = Object.values(columns).some((value) => value !== null);
    if (named)
      prepared(
        this.db,
        "INSERT INTO task_permissions (task_id) VALUES (?) ON CONFLICT DO NOTHING",
      ).run(taskId);
    this.db
      .prepare(
        `UPDATE task_permissions SET ${names.map((name) => `${name} = ?`).join(", ")} WHERE task_id = ?`,
      )
      .run(...Object.values(columns), taskId);
    prepared(
      this.db,
      `DELETE FROM task_permissions WHERE task_id = ? AND ${PERMISSION_ROW_COLUMNS.map((column) => `${column} IS NULL`).join(" AND ")}`,
    ).run(taskId);
  }

  deleteFor(taskId: string): void {
    if (!this.exists()) return;
    prepared(this.db, "DELETE FROM task_delivery_evidence WHERE task_id = ?").run(taskId);
    prepared(this.db, "DELETE FROM task_permissions WHERE task_id = ?").run(taskId);
  }

  deleteAll(): void {
    if (!this.exists()) return;
    this.db.prepare("DELETE FROM task_delivery_evidence").run();
    this.db.prepare("DELETE FROM task_permissions").run();
  }
}
