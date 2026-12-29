import type { CommittedPlacement } from "@shared/placement";
import type { MoveEnding, StayHold, StayState, StayTaker } from "@shared/workStay";
import type { ConversationLane } from "../orchestrator/repairLane";
import { conversationOf } from "../session/tokenFile";
import type { AppDatabase } from "./db";
import { KeptTaskRecords } from "./keptTaskRecords";
import { prepared } from "./statements";

/**
 * A task's running work (INF-1296 piece 3, `docs/task-record.md` "A task's
 * execution record"): one row per task in `task_execution`, beside the
 * conversations `task_sessions` lists. The resume binding is the opaque
 * token the backend resumes from and, where that token belongs to a
 * recorded conversation, that conversation's key; the computer and account
 * the crewmate runs on; the placement committed for it; the idle clock and
 * the recovery ladder's rung; a manual start that did not begin; when a
 * started task went back to the backlog (INF-2062); and what
 * the current turn's report declared about whose turn follows it. A record
 * still reads every one of them where it read them before, so no reader
 * changes. Only TaskStore writes this table, beneath TaskService.
 */
export type TaskExecution = {
  sessionFile: string | null;
  /** The recorded conversation the resume token belongs to; null for a token none records. */
  conversation: string | null;
  deviceId: string | null;
  accountId: string | null;
  placement: CommittedPlacement | null;
  idleSince: number | null;
  recoveryRung: number;
  recoveryCount: number;
  recoveryAt: number | null;
  startNotice: string | null;
  /**
   * When this started task went back to the backlog (INF-2062,
   * `TaskService.starts.setQueued`): it waits there for a Start, its work kept,
   * and nothing the host sends wakes it. Null while it is not there.
   */
  backlogSince: number | null;
  /**
   * The container runtime its commands run in, fixed as it starts
   * (docs/worker-environments.md, "In the app"); null in a working copy.
   * As saved: `savedRunsIn` reads it where a command would run.
   */
  runsIn: string | null;
  /** The current turn's declarations, under the delivery fields a record reads them as. */
  turn: Record<string, unknown> | null;
  /**
   * The task's builder and repair conversations once its approved builder
   * rested, each with the level it opened at (INF-10951 part 2,
   * `repairLane.ts`); null until then.
   */
  conversations: ConversationLane | null;
  /**
   * The task's stay: one task's time on one computer, numbered from 1 by
   * this home alone (docs/helper.md, "A task's stay"); 0 before its first
   * start, and on a task from before stays were numbered until it starts.
   */
  stay: number;
  /** The computer the stay is on, by its device id; null for the first mate's own. */
  stayOn: string | null;
  /** Where the stay stands (docs/helper/stay-holder.md); `open` unless taken or ended. */
  stayState: StayState;
  /** What took the stay, while it is `ending`. */
  stayTaker: StayTaker | null;
  /** The task's last move's one ending, null before its first move ended. */
  moveEnding: MoveEnding | null;
};

/**
 * The delivery fields the execution record keeps: the current turn's
 * declarations (FI3-435, INF-1244), which stand from a report until its
 * task's next turn starts, then what the first mate has yet to hear of the
 * task's turns (#2004), which a delivered report wake clears. A record reads
 * them on its delivery facts, as it did before they had a row.
 */
export const TURN_DECLARATION_FIELDS = [
  "captainWait",
  "finishedAt",
  "needsFirstmate",
  "checkBack",
  "jobLeftAt",
  "reportCalls",
  "endedHold",
] as const;

export const EXECUTION_COLUMNS = {
  sessionFile: "session_file",
  deviceId: "device_id",
  accountId: "account_id",
  placement: "placement_json",
  idleSince: "idle_since",
  recoveryRung: "recovery_rung",
  recoveryCount: "recovery_count",
  recoveryAt: "recovery_at",
  startNotice: "start_notice",
  backlogSince: "backlog_since",
  runsIn: "runs_in",
} as const;
export type ExecutionField = keyof typeof EXECUTION_COLUMNS;

type Row = {
  task_id: string;
  session_file: string | null;
  conversation: string | null;
  device_id: string | null;
  account_id: string | null;
  placement_json: string | null;
  idle_since: number | null;
  recovery_rung: number;
  recovery_count: number;
  recovery_at: number | null;
  start_notice: string | null;
  backlog_since?: number | null;
  runs_in?: string | null;
  turn_json: string | null;
  conversations_json?: string | null;
  stay?: number | null;
  stay_on?: string | null;
  stay_state?: string | null;
  stay_taker?: string | null;
  move_ending_json?: string | null;
};

export const NO_EXECUTION: TaskExecution = {
  sessionFile: null,
  conversation: null,
  deviceId: null,
  accountId: null,
  placement: null,
  idleSince: null,
  recoveryRung: 0,
  recoveryCount: 0,
  recoveryAt: null,
  startNotice: null,
  backlogSince: null,
  runsIn: null,
  turn: null,
  conversations: null,
  stay: 0,
  stayOn: null,
  stayState: "open",
  stayTaker: null,
  moveEnding: null,
};

function parseObject<T>(text: string | null): T | null {
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

function fromRow(row: Row): TaskExecution {
  return {
    sessionFile: row.session_file,
    conversation: row.conversation,
    deviceId: row.device_id,
    accountId: row.account_id,
    placement: parseObject<CommittedPlacement>(row.placement_json),
    idleSince: row.idle_since,
    recoveryRung: row.recovery_rung ?? 0,
    recoveryCount: row.recovery_count ?? 0,
    recoveryAt: row.recovery_at,
    startNotice: row.start_notice,
    backlogSince: row.backlog_since ?? null,
    runsIn: row.runs_in ?? null,
    turn: parseObject<Record<string, unknown>>(row.turn_json),
    conversations: parseObject<ConversationLane>(row.conversations_json ?? null),
    stay: row.stay ?? 0,
    stayOn: row.stay_on ?? null,
    ...stayStateOf(row),
    moveEnding: parseObject<MoveEnding>(row.move_ending_json ?? null),
  };
}

function stayStateOf(
  row: Pick<Row, "stay_state" | "stay_taker">,
): Pick<TaskExecution, "stayState" | "stayTaker"> {
  return {
    stayState: row.stay_state === "ending" || row.stay_state === "ended" ? row.stay_state : "open",
    stayTaker:
      row.stay_taker === "move" || row.stay_taker === "close" || row.stay_taker === "discard"
        ? row.stay_taker
        : null,
  };
}

export function splitTurn<T extends object>(
  delivery: T | null | undefined,
): { delivery: T | null; turn: Record<string, unknown> | null } {
  if (!delivery) return { delivery: null, turn: null };
  const kept = { ...delivery } as Record<string, unknown>;
  const turn: Record<string, unknown> = {};
  for (const field of TURN_DECLARATION_FIELDS) {
    if (kept[field] !== undefined) turn[field] = kept[field];
    delete kept[field];
  }
  return { delivery: kept as T, turn: Object.keys(turn).length > 0 ? turn : null };
}

export function withTurn<T extends object>(
  delivery: T | null,
  turn: Record<string, unknown> | null,
): T | null {
  if (!delivery || !turn) return delivery;
  return { ...delivery, ...turn };
}

export const EXECUTION_OF_TASKS =
  "SELECT * FROM task_execution WHERE task_id IN (SELECT value FROM json_each(?))";

export class TaskExecutionStore {
  private present = false;
  private hasStays = false;
  private hasStates = false;

  constructor(private readonly db: AppDatabase) {}

  /** Whether this database has the table yet; migration tests read an older schema. */
  exists(): boolean {
    this.present ||= Boolean(
      prepared(
        this.db,
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'task_execution'",
      ).get(),
    );
    return this.present;
  }

  /**
   * Whether the table has its stay columns yet (`addTaskStays`): a migration
   * test writes a task through an older schema, where no stay is numbered.
   */
  private numbered(): boolean {
    this.hasStays ||=
      this.exists() &&
      Boolean(
        prepared(
          this.db,
          // i18n-exempt: SQL, never shown to a person
          "SELECT 1 FROM pragma_table_info('task_execution') WHERE name = 'stay'",
        ).get(),
      );
    return this.hasStays;
  }

  /** Whether the table has its stay state columns yet (`addTaskStayStates`), as `numbered` reads its numbers. */
  private stated(): boolean {
    this.hasStates ||=
      this.exists() &&
      Boolean(
        prepared(
          this.db,
          // i18n-exempt: SQL, never shown to a person
          "SELECT 1 FROM pragma_table_info('task_execution') WHERE name = 'stay_state'",
        ).get(),
      );
    return this.hasStates;
  }

  get(taskId: string): TaskExecution {
    if (!this.exists()) return NO_EXECUTION;
    const row = prepared(this.db, "SELECT * FROM task_execution WHERE task_id = ?").get(taskId) as
      | Row
      | undefined;
    return row ? fromRow(row) : NO_EXECUTION;
  }

  /** The task's stay and the computer it is on, in those columns alone, as `stayHold` reads its state. */
  stayOf(taskId: string): Pick<TaskExecution, "stay" | "stayOn"> {
    if (!this.numbered()) return { stay: 0, stayOn: null };
    const row = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      "SELECT stay, stay_on FROM task_execution WHERE task_id = ?",
    ).get(taskId) as Pick<Row, "stay" | "stay_on"> | undefined;
    return { stay: row?.stay ?? 0, stayOn: row?.stay_on ?? null };
  }

  /** Each named task's stay and the computer it is on, in one read; a task with no row has none. */
  staysOf(taskIds: readonly string[]): Map<string, { stay: number; stayOn: string | null }> {
    const stays = new Map<string, { stay: number; stayOn: string | null }>();
    if (!this.numbered() || taskIds.length === 0) return stays;
    const rows = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      "SELECT task_id, stay, stay_on FROM task_execution WHERE task_id IN (SELECT value FROM json_each(?))",
    ).all(JSON.stringify(taskIds)) as {
      task_id: string;
      stay: number | null;
      stay_on: string | null;
    }[];
    for (const row of rows) stays.set(row.task_id, { stay: row.stay ?? 0, stayOn: row.stay_on });
    return stays;
  }

  /**
   * The turn's declarations exactly as saved, or undefined when the task
   * has no execution row yet: what a delivery write compares its own with
   * before writing them again (INF-2220).
   */
  turnJson(taskId: string): string | null | undefined {
    if (!this.exists()) return undefined;
    const row = prepared(this.db, "SELECT turn_json FROM task_execution WHERE task_id = ?").get(
      taskId,
    ) as { turn_json: string | null } | undefined;
    return row ? row.turn_json : undefined;
  }

  listFor(taskIds: readonly string[]): Map<string, TaskExecution> {
    const byTask = new Map<string, TaskExecution>();
    if (taskIds.length === 0 || !this.exists()) return byTask;
    const rows = prepared(this.db, EXECUTION_OF_TASKS).all(JSON.stringify(taskIds)) as Row[];
    for (const row of rows) byTask.set(row.task_id, fromRow(row));
    return byTask;
  }

  /** The tasks whose committed placement still waits on its computer. */
  pendingPlacementIds(): string[] {
    if (!this.exists()) return [];
    return (
      prepared(
        this.db,
        "SELECT task_id FROM task_execution WHERE json_extract(placement_json, '$.reservation') = 'pending'",
      ).all() as { task_id: string }[]
    ).map((row) => row.task_id);
  }

  /**
   * Applies a change; only the named fields change. A new resume token
   * names the recorded conversation it belongs to, when `task_sessions`
   * records one for this task, and none otherwise: a token no conversation
   * records stays resumable without a conversation made up for it.
   */
  update(
    taskId: string,
    patch: Partial<
      Omit<
        TaskExecution,
        "conversation" | "stay" | "stayOn" | "stayState" | "stayTaker" | "moveEnding"
      >
    >,
  ): void {
    const sets: string[] = [];
    const values: unknown[] = [];
    for (const [field, column] of Object.entries(EXECUTION_COLUMNS) as [ExecutionField, string][]) {
      if (!(field in patch)) continue;
      sets.push(`${column} = ?`);
      const value = patch[field];
      if (field === "placement") values.push(value ? JSON.stringify(value) : null);
      else if (field === "recoveryRung" || field === "recoveryCount") values.push(value ?? 0);
      else values.push(value ?? null);
    }
    if ("sessionFile" in patch) {
      sets.push("conversation = ?");
      values.push(this.conversationFor(taskId, patch.sessionFile ?? null));
    }
    if ("turn" in patch) {
      sets.push("turn_json = ?");
      values.push(patch.turn ? JSON.stringify(patch.turn) : null);
    }
    if ("conversations" in patch) {
      sets.push("conversations_json = ?");
      values.push(patch.conversations ? JSON.stringify(patch.conversations) : null);
    }
    if (sets.length === 0) return;
    prepared(this.db, "INSERT INTO task_execution (task_id) VALUES (?) ON CONFLICT DO NOTHING").run(
      taskId,
    );
    this.db
      .prepare(`UPDATE task_execution SET ${sets.join(", ")} WHERE task_id = ?`)
      .run(...values, taskId);
  }

  /**
   * Starts the task's next stay, on `on` (a device id, null for the first
   * mate's own computer), and answers its number. Its callers are the
   * moments a stay begins: a task's first start, a move's one commit and a
   * home move's take-over; nothing else moves it, so a number names one
   * stay for good.
   */
  advanceStay(taskId: string, on: string | null): number {
    if (!this.numbered()) return 0;
    // i18n-exempt: SQL, never shown to a person
    prepared(this.db, "INSERT INTO task_execution (task_id) VALUES (?) ON CONFLICT DO NOTHING").run(
      taskId,
    );
    prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      "UPDATE task_execution SET stay = COALESCE(stay, 0) + 1, stay_on = ? WHERE task_id = ?",
    ).run(on, taskId);
    // A stay begins open, whatever took or ended the one before.
    this.setStayState(taskId, "open", null);
    return this.get(taskId).stay;
  }

  /**
   * The task's stay as its home holds it: number, state and taker. Every
   * door asks it, so it reads those columns alone: the whole row carries the
   * placement, turn and conversations as JSON to parse.
   */
  stayHold(taskId: string): StayHold {
    if (!this.stated()) return { stay: this.get(taskId).stay, state: "open" };
    const row = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      "SELECT stay, stay_state, stay_taker FROM task_execution WHERE task_id = ?",
    ).get(taskId) as Pick<Row, "stay" | "stay_state" | "stay_taker"> | undefined;
    if (!row) return { stay: 0, state: "open" };
    const stay = row.stay ?? 0;
    const { stayState, stayTaker } = stayStateOf(row);
    return stayTaker && stayState === "ending"
      ? { stay, state: stayState, taker: stayTaker }
      : { stay, state: stayState };
  }

  /** The tasks whose stay `taker` holds, by id. */
  takenBy(taker: StayTaker): string[] {
    if (!this.stated()) return [];
    const rows = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      "SELECT task_id FROM task_execution WHERE stay_state = 'ending' AND stay_taker = ?",
    ).all(taker) as { task_id: string }[];
    return rows.map((row) => row.task_id);
  }

  /**
   * Writes where the task's stay stands (docs/helper/stay-holder.md).
   * `TaskPlacement` alone calls it, at the moments the stay is taken, given
   * back or ended; a table without the columns keeps every stay open.
   */
  setStayState(taskId: string, state: StayState, taker: StayTaker | null): void {
    if (!this.stated()) return;
    // i18n-exempt: SQL, never shown to a person
    prepared(this.db, "INSERT INTO task_execution (task_id) VALUES (?) ON CONFLICT DO NOTHING").run(
      taskId,
    );
    prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      "UPDATE task_execution SET stay_state = ?, stay_taker = ? WHERE task_id = ?",
    ).run(state === "open" ? null : state, state === "ending" ? taker : null, taskId);
    // A list kept until a task write (`TaskStore.keptUntilWrite`) may be drawn
    // from stays, and taking or giving back a stay writes no task row.
    KeptTaskRecords.of(this.db).forget([taskId]);
  }

  /** Writes the task's last move's one ending (`TaskPlacement.writeMoveEnding` alone calls it). */
  setMoveEnding(taskId: string, ending: MoveEnding): void {
    if (!this.stated()) return;
    // i18n-exempt: SQL, never shown to a person
    prepared(this.db, "INSERT INTO task_execution (task_id) VALUES (?) ON CONFLICT DO NOTHING").run(
      taskId,
    );
    prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      "UPDATE task_execution SET move_ending_json = ? WHERE task_id = ?",
    ).run(JSON.stringify(ending), taskId);
  }

  private conversationFor(taskId: string, sessionFile: string | null): string | null {
    if (!sessionFile) return null;
    const conversation = conversationOf(sessionFile);
    return prepared(
      this.db,
      "SELECT 1 FROM task_sessions WHERE task_id = ? AND conversation = ?",
    ).get(taskId, conversation)
      ? conversation
      : null;
  }

  /**
   * Names an imported binding's conversation: the one its export recorded,
   * or, from an export before execution records, the recorded conversation
   * its token belongs to, as the migration named it.
   */
  pinConversation(taskId: string, exported: string | null | undefined): void {
    if (!this.exists()) return;
    const conversation =
      exported !== undefined
        ? exported
        : this.conversationFor(taskId, this.get(taskId).sessionFile);
    prepared(this.db, "UPDATE task_execution SET conversation = ? WHERE task_id = ?").run(
      conversation,
      taskId,
    );
  }

  deleteFor(taskId: string): void {
    if (!this.exists()) return;
    prepared(this.db, "DELETE FROM task_execution WHERE task_id = ?").run(taskId);
  }

  deleteAll(): void {
    if (!this.exists()) return;
    this.db.prepare("DELETE FROM task_execution").run();
  }
}
