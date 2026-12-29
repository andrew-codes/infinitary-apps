import type { CommittedPlacement } from "@shared/placement";
import type { WorkShape } from "@shared/routingPolicy";
import type { SpawnIntent } from "../orchestrator/intentBrief";
import type { AppDatabase } from "./db";
import type { MergeEvent } from "./mergeReceipt";
import { prepared } from "./statements";
import { deliverySaveMoves, splitDelivery, type TaskDeliveryStore } from "./taskDeliveryStore";
import {
  EXECUTION_COLUMNS,
  NO_EXECUTION,
  splitTurn,
  type TaskExecution,
  type TaskExecutionStore,
} from "./taskExecutionStore";
import type { TaskOwnedShapeStore } from "./taskOwnedShapeStore";
import { splitPolicies, type TaskPolicyStore } from "./taskPolicyStore";
import type { PendingSettleIntent, TaskDelivery, TaskGate, TaskRecord } from "./taskRecordTypes";
import {
  REFERENCE_SHAPE_FIELDS,
  TASK_REFERENCE_KINDS,
  type TaskReferenceStore,
} from "./taskReferenceStore";
import type { TaskSpecificationStore } from "./taskSpecificationStore";

/**
 * The shape as the record stores it. The basis verdict is derived at every
 * read (`TaskService.graph.basisHolds`) and never stored: a stamp goes stale the
 * moment the basis answers. The relationships a shape is read with live in
 * `task_references` (INF-1296 piece 2), so they never reach the column.
 */
function shapeJson(shape: WorkShape | null | undefined): string | null {
  if (!shape) return null;
  const {
    basis_verified: _derived,
    basis: _basis,
    branch_from: _branch,
    escalate_from: _retry,
    ...recorded
  } = shape;
  return JSON.stringify(recorded);
}

/** The app update an `at-time` hold also ends on, as its column keeps it (`TaskGate.update`). */
function updateJson(gate: TaskGate | null | undefined): string | null {
  return gate?.update ? JSON.stringify(gate.update) : null;
}

const PATCH_COLUMNS = {
  key: "key",
  seq: "seq",
  projectId: "project_id",
  parentId: "parent_id",
  title: "title",
  shortTitle: "short_title",
  goal: "goal",
  prompt: "prompt",
  repoId: "repo_id",
  repoDir: "repo_dir",
  worktreeDir: "worktree_dir",
  branch: "branch",
  sessionFile: "session_file",
  accountId: "account_id",
  deviceId: "device_id",
  status: "status",
  activity: "activity",
  closedReason: "closed_reason",
  priority: "priority",
  startPolicy: "start_policy",
  workspaceState: "workspace_state",
  outcome: "outcome",
  outcomeSummary: "outcome_summary",
  assignee: "assignee",
  model: "model",
  difficulty: "difficulty",
  idleSince: "idle_since",
  recoveryRung: "recovery_rung",
  recoveryCount: "recovery_count",
  recoveryAt: "recovery_at",
  updatedAt: "updated_at",
  startedAt: "started_at",
  closedAt: "closed_at",
  testPath: "test_path",
  captainOpenedAt: "captain_opened_at",
  verdict: "verdict",
  startNotice: "start_notice",
  pinnedAt: "pinned_at",
  backlogSince: "backlog_since",
  runsIn: "runs_in",
} as const;

type PatchField = keyof typeof PATCH_COLUMNS;

export type TaskPatch = Partial<Pick<TaskRecord, PatchField>> & {
  merges?: readonly import("./mergeReceipt").MergeEvent[];
  placement?: CommittedPlacement | null;
  intent?: SpawnIntent | null;
  /** The work shape (S3): written as JSON, like the other structured columns. */
  shape?: WorkShape | null;
  gate?: TaskGate | null;
  delivery?: TaskDelivery | null;
  pendingSettle?: PendingSettleIntent | null;
};

/** The patch fields that can move the change a task carries (INF-1868 piece 1). */
const CHANGE_PATCH_FIELDS: readonly (keyof TaskPatch)[] = [
  "delivery",
  "status",
  "closedReason",
  "closedAt",
  "branch",
  "repoId",
  "shape",
];

/**
 * What a record's write reaches: the record store's own instances, and its
 * projection of the change a saved record describes.
 */
export type TaskRecordWriteStores = {
  readonly references: TaskReferenceStore;
  readonly execution: TaskExecutionStore;
  readonly policies: TaskPolicyStore;
  readonly delivery: TaskDeliveryStore;
  readonly specifications: TaskSpecificationStore;
  readonly shapes: TaskOwnedShapeStore;
  readonly projectChange: (id: string, events?: readonly MergeEvent[], importing?: boolean) => void;
};

/**
 * How a task record is saved: its row in `tasks` and the rows its other
 * facts have in their own stores, each write in one transaction. Only
 * `TaskStore` (taskRecords.ts) holds one, and answers its callers through it.
 */
export class TaskRecordWrites {
  private taskColumns: Set<string> | undefined;
  private readonly references: TaskReferenceStore;
  private readonly execution: TaskExecutionStore;
  private readonly policies: TaskPolicyStore;
  private readonly delivery: TaskDeliveryStore;
  private readonly specifications: TaskSpecificationStore;
  private readonly shapes: TaskOwnedShapeStore;
  private readonly projectChange: TaskRecordWriteStores["projectChange"];

  constructor(
    private readonly db: AppDatabase,
    stores: TaskRecordWriteStores,
  ) {
    this.references = stores.references;
    this.execution = stores.execution;
    this.policies = stores.policies;
    this.delivery = stores.delivery;
    this.specifications = stores.specifications;
    this.shapes = stores.shapes;
    this.projectChange = stores.projectChange;
  }

  /** Column names as this database has them. Migration tests seed on an older schema. */
  columns(): Set<string> {
    this.taskColumns ??= new Set(
      (this.db.prepare("PRAGMA table_info(tasks)").all() as { name: string }[]).map(
        (column) => column.name,
      ),
    );
    return this.taskColumns;
  }

  insert(record: TaskRecord): void {
    this.db.transaction(() => this.insertRows(record))();
  }

  private insertRows(record: TaskRecord): void {
    this.assertReferencesKept(record.id, record.shape);
    const filing = this.columns().has("test_path");
    // The running work and the policy inputs have rows of their own once
    // their tables exist (INF-1296 piece 3); before, the row holds them.
    const executing = this.execution.exists();
    const { shape, row: policies } = this.policies.exists()
      ? splitPolicies(record.shape)
      : { shape: record.shape, row: null };
    const { delivery, turn } = executing
      ? splitTurn(record.delivery)
      : { delivery: record.delivery, turn: null };
    const kept = executing ? NO_EXECUTION : record;
    // The change evidence and permissions have rows of their own once their
    // tables exist (INF-1296 piece 4); the column keeps the history.
    const delivering = this.delivery.exists();
    const history = delivering && delivery ? splitDelivery(delivery).history : delivery;
    if (this.specifications.exists()) {
      const values = {
        id: record.id,
        key: record.key,
        seq: record.seq,
        project_id: record.projectId,
        parent_id: record.parentId,
        kind: record.kind,
        title: record.title,
        repo_id: record.repoId,
        repo_dir: record.repoDir,
        worktree_dir: record.worktreeDir,
        branch: record.branch,
        difficulty: record.difficulty,
        gate_kind: record.gate?.kind ?? null,
        gate_ref: record.gate?.ref ?? null,
        gate_until: record.gate?.until ?? null,
        gate_reason: record.gate?.reason ?? null,
        status: record.status,
        activity: record.activity,
        closed_reason: record.closedReason,
        priority: record.priority,
        start_policy: record.startPolicy,
        workspace_state: record.workspaceState,
        outcome: record.outcome,
        outcome_summary: record.outcomeSummary,
        assignee: record.assignee,
        model: record.model,
        created_at: record.createdAt,
        updated_at: record.updatedAt,
        started_at: record.startedAt,
        closed_at: record.closedAt,
        test_path: record.testPath ?? null,
        captain_opened_at: record.captainOpenedAt ?? null,
        verdict: record.verdict ?? null,
        // The pin rides an imported task's line (INF-3127); a record from
        // before its column keeps the row unpinned.
        ...(this.columns().has("pinned_at") ? { pinned_at: record.pinnedAt ?? null } : {}),
        ...(this.columns().has("short_title") ? { short_title: record.shortTitle ?? null } : {}),
        ...(this.columns().has("gate_cause") ? { gate_cause: record.gate?.cause ?? null } : {}),
        ...(this.columns().has("gate_update_json")
          ? { gate_update_json: updateJson(record.gate) }
          : {}),
      };
      const fields = Object.keys(values);
      this.db
        .prepare(
          `INSERT INTO tasks (${fields.join(",")}) VALUES (${fields.map(() => "?").join(",")})`,
        )
        .run(...Object.values(values));
      this.specifications.revise(record.id, {
        goal: record.goal,
        prompt: record.prompt,
        intent: record.intent,
      });
      this.shapes.replace(record.id, shape ? JSON.parse(shapeJson(shape)!) : null);
      this.db
        .prepare("INSERT INTO task_record_history (task_id, delivery_json) VALUES (?, ?)")
        .run(record.id, history ? JSON.stringify(history) : null);
    } else {
      this.db
        .prepare(
          `INSERT INTO tasks (
           id, key, seq, project_id, parent_id, kind, title, goal, intent_json, prompt,
           repo_id, repo_dir, worktree_dir, branch, session_file, account_id, difficulty, shape_json,
           gate_kind, gate_ref, gate_until, gate_reason, status, activity, closed_reason,
           priority, start_policy, workspace_state, outcome, outcome_summary, delivery_json,
           pending_settle_json, assignee, model, created_at, updated_at, started_at, closed_at,
           idle_since, recovery_rung, recovery_count, recovery_at${filing ? ",\n           test_path, captain_opened_at, verdict" : ""}
         ) VALUES (
           ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
           ?, ?, ?, ?, ?, ?, ?, ?,
           ?, ?, ?, ?, ?, ?, ?,
           ?, ?, ?, ?, ?, ?,
           ?, ?, ?, ?, ?, ?, ?,
           ?, ?, ?, ?${filing ? ",\n           ?, ?, ?" : ""}
         )`,
        )
        .run(
          record.id,
          record.key,
          record.seq,
          record.projectId,
          record.parentId,
          record.kind,
          record.title,
          record.goal,
          record.intent ? JSON.stringify(record.intent) : null,
          record.prompt,
          record.repoId,
          record.repoDir,
          record.worktreeDir,
          record.branch,
          kept.sessionFile,
          kept.accountId,
          record.difficulty,
          shapeJson(shape),
          record.gate?.kind ?? null,
          record.gate?.ref ?? null,
          record.gate?.until ?? null,
          record.gate?.reason ?? null,
          record.status,
          record.activity,
          record.closedReason,
          record.priority,
          record.startPolicy,
          record.workspaceState,
          record.outcome,
          record.outcomeSummary,
          history ? JSON.stringify(history) : null,
          !delivering && record.pendingSettle ? JSON.stringify(record.pendingSettle) : null,
          record.assignee,
          record.model,
          record.createdAt,
          record.updatedAt,
          record.startedAt,
          record.closedAt,
          kept.idleSince ?? null,
          kept.recoveryRung ?? 0,
          kept.recoveryCount ?? 0,
          kept.recoveryAt ?? null,
          ...(filing
            ? [record.testPath ?? null, record.captainOpenedAt ?? null, record.verdict ?? null]
            : []),
        );
    }
    if (policies) this.policies.set(record.id, policies);
    if (delivering) {
      this.delivery.setDelivery(record.id, delivery);
      if (record.pendingSettle) this.delivery.setPendingSettle(record.id, record.pendingSettle);
    }
    if (executing) {
      const running: Partial<TaskExecution> = {
        ...(record.sessionFile ? { sessionFile: record.sessionFile } : {}),
        ...(record.accountId ? { accountId: record.accountId } : {}),
        ...(record.idleSince != null ? { idleSince: record.idleSince } : {}),
        ...(record.recoveryRung ? { recoveryRung: record.recoveryRung } : {}),
        ...(record.recoveryCount ? { recoveryCount: record.recoveryCount } : {}),
        ...(record.recoveryAt != null ? { recoveryAt: record.recoveryAt } : {}),
        ...(record.placement
          ? { placement: record.placement, deviceId: record.placement.snapshot.computerId }
          : {}),
        ...(turn ? { turn } : {}),
      };
      this.execution.update(record.id, running);
    } else if (record.placement && this.columns().has("placement_json"))
      this.update(record.id, {
        placement: record.placement,
        deviceId: record.placement.snapshot.computerId,
      });
    this.projectChange(record.id, [], true);
  }

  /** Apply a patch; only the named fields change, the task's own records with its row. */
  update(id: string, patch: TaskPatch): void {
    this.db.transaction(() => this.updateRows(id, patch))();
  }

  private updateRows(id: string, patch: TaskPatch): void {
    const sets: string[] = [];
    const values: unknown[] = [];
    // The running work goes to its own row once the table exists (INF-1296 piece 3).
    const executing = this.execution.exists();
    const running: Partial<TaskExecution> = {};
    for (const [field, column] of Object.entries(PATCH_COLUMNS) as [PatchField, string][]) {
      if (!(field in patch)) continue;
      if (this.specifications.exists() && (field === "goal" || field === "prompt")) continue;
      if (executing && field in EXECUTION_COLUMNS) {
        (running as Record<string, unknown>)[field] = patch[field] ?? null;
        continue;
      }
      sets.push(`${column} = ?`);
      values.push(patch[field] ?? null);
    }
    if (
      this.specifications.exists() &&
      ("goal" in patch || "prompt" in patch || "intent" in patch)
    ) {
      this.specifications.revise(id, {
        ...("goal" in patch ? { goal: patch.goal ?? null } : {}),
        ...("prompt" in patch ? { prompt: patch.prompt ?? "" } : {}),
        ...("intent" in patch ? { intent: patch.intent ?? null } : {}),
      });
    }
    if ("intent" in patch && !this.specifications.exists()) {
      sets.push("intent_json = ?");
      values.push(patch.intent ? JSON.stringify(patch.intent) : null);
    }
    if ("shape" in patch) {
      this.assertReferencesKept(id, patch.shape);
      // A shape names the policy inputs it is read with, so its write replaces them.
      const split = this.policies.exists()
        ? splitPolicies(patch.shape)
        : { shape: patch.shape ?? null, row: undefined };
      if (split.row !== undefined) this.policies.set(id, split.row);
      if (this.shapes.exists())
        this.shapes.replace(id, split.shape ? JSON.parse(shapeJson(split.shape)!) : null);
      else {
        sets.push("shape_json = ?");
        values.push(shapeJson(split.shape));
      }
    }
    if ("gate" in patch) {
      const gate = patch.gate ?? null;
      sets.push("gate_kind = ?", "gate_ref = ?", "gate_until = ?", "gate_reason = ?");
      values.push(gate?.kind ?? null, gate?.ref ?? null, gate?.until ?? null, gate?.reason ?? null);
      if (this.columns().has("gate_cause")) {
        sets.push("gate_cause = ?");
        values.push(gate?.cause ?? null);
      }
      if (this.columns().has("gate_update_json")) {
        sets.push("gate_update_json = ?");
        values.push(updateJson(gate));
      }
    }
    if ("delivery" in patch) {
      // A delivery names the current turn's declarations it is read with, so its write replaces them.
      // Each record is written again only when its saved value moves (INF-2220).
      const split = executing
        ? splitTurn(patch.delivery)
        : { delivery: patch.delivery ?? null, turn: undefined };
      if (split.turn !== undefined && this.turnMoves(id, split.turn)) running.turn = split.turn;
      // Its change evidence and permissions go to their own rows (INF-1296 piece 4).
      const history = this.delivery.exists()
        ? this.delivery.setDelivery(id, split.delivery)
        : split.delivery;
      const historyJson = history ? JSON.stringify(history) : null;
      if (this.specifications.exists()) {
        if (this.savedHistory(id) !== historyJson)
          prepared(
            this.db,
            `INSERT INTO task_record_history (task_id, delivery_json) VALUES (?, ?)
             ON CONFLICT(task_id) DO UPDATE SET delivery_json = excluded.delivery_json`,
          ).run(id, historyJson);
      } else {
        sets.push("delivery_json = ?");
        values.push(historyJson);
      }
    }
    if ("placement" in patch) {
      if (executing) running.placement = patch.placement ?? null;
      else {
        sets.push("placement_json = ?");
        values.push(patch.placement ? JSON.stringify(patch.placement) : null);
      }
    }
    if ("pendingSettle" in patch && this.delivery.exists()) {
      this.delivery.setPendingSettle(id, patch.pendingSettle ?? null);
    } else if ("pendingSettle" in patch) {
      sets.push("pending_settle_json = ?");
      values.push(patch.pendingSettle ? JSON.stringify(patch.pendingSettle) : null);
    }
    if (Object.keys(running).length > 0) this.execution.update(id, running);
    if (sets.length > 0) {
      values.push(id);
      this.db.prepare(`UPDATE tasks SET ${sets.join(", ")} WHERE id = ?`).run(...values);
    }
    // The change a task carries follows the facts that can move it (INF-1868 piece 1).
    if (CHANGE_PATCH_FIELDS.some((field) => field in patch)) this.projectChange(id, patch.merges);
  }

  /**
   * Whether saving this delivery would change any row it is saved in
   * (INF-2220): the turn's declarations, the history its column keeps, its
   * change evidence or its permissions. A write that moves none of them is
   * an exact no-op. A database from before those records is written whole,
   * as before.
   */
  deliveryMoves(id: string, delivery: TaskDelivery | null): boolean {
    if (!this.execution.exists() || !this.delivery.exists() || !this.specifications.exists())
      return true;
    const split = splitTurn(delivery);
    if (this.turnMoves(id, split.turn)) return true;
    const save = this.delivery.planDelivery(id, split.delivery);
    return (
      deliverySaveMoves(save) ||
      this.savedHistory(id) !== (save.history ? JSON.stringify(save.history) : null)
    );
  }

  /** Whether these declarations differ from the turn's saved ones, or the task has no execution row. */
  private turnMoves(id: string, turn: Record<string, unknown> | null): boolean {
    const saved = this.execution.turnJson(id);
    return saved === undefined || saved !== (turn ? JSON.stringify(turn) : null);
  }

  /** The history the delivery column keeps, exactly as saved; undefined with no history row. */
  private savedHistory(id: string): string | null | undefined {
    const row = prepared(
      this.db,
      "SELECT delivery_json FROM task_record_history WHERE task_id = ?",
    ).get(id) as { delivery_json: string | null } | undefined;
    return row ? row.delivery_json : undefined;
  }

  /**
   * A shape write never changes a relationship (INF-1296 piece 2): those go
   * through TaskService's checked relationship operations. A shape that names
   * one other than the record's is a writer's mistake, refused before it
   * writes; one that leaves it out leaves the relationship standing.
   */
  private assertReferencesKept(id: string, shape: WorkShape | null | undefined): void {
    if (!shape) return;
    const stored = new Map(
      this.references.list(id).map((reference) => [reference.kind, reference.ref]),
    );
    for (const kind of TASK_REFERENCE_KINDS) {
      const named = shape[REFERENCE_SHAPE_FIELDS[kind]];
      if (typeof named !== "string" || !named.trim() || named === stored.get(kind)) continue;
      throw new Error(
        `${REFERENCE_SHAPE_FIELDS[kind]} is the task's ${kind} relationship; set it through TaskService, not the shape.`,
      );
    }
  }
}
