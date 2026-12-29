import { createHash } from "node:crypto";
import type { AppDatabase } from "./db";
import { prepared } from "./statements";
import {
  attachTaskSearch,
  deleteTaskSearchFile,
  noteTaskSearchDamage,
  taskSearchUnusable,
} from "./taskSearchFile";
import {
  allTaskParts,
  cardParts,
  messagePart,
  replyPart,
  reportPart,
  type TaskSearchPartWords,
  type TaskSearchSource,
  taskParts,
} from "./taskSearchParts";
import { indexWords } from "./taskSearchWords";

/**
 * Triggers on the record's own tables queue each changed part by what changed
 * (`task_search_queue`); nothing else in them, so they need no function of
 * the app's and any write, whoever makes it, is caught. `TaskSearchIndex` is
 * the one writer of the index: it reads each queued part from its row again.
 */
/**
 * Each change queues under a number of its own that no later change takes
 * again, and a part changed again moves to the end, so the writer keeps its
 * place in the queue by the last number it took and never writes the record.
 */
const queue = (kind: string, ref: string) =>
  // i18n-exempt: SQL, never shown to a person
  `DELETE FROM task_search_queue WHERE kind = '${kind}' AND ref = ${ref};
    INSERT INTO task_search_queue (kind, ref) VALUES ('${kind}', ${ref});`;

const TRIGGERS: Record<string, string> = {
  // i18n-exempt: SQL, never shown to a person
  task_search_tasks_insert: `AFTER INSERT ON tasks BEGIN
    ${queue("task", "NEW.id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_tasks_update: `AFTER UPDATE OF title, specification_id ON tasks BEGIN
    ${queue("task", "NEW.id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_tasks_delete: `AFTER DELETE ON tasks BEGIN
    ${queue("task", "OLD.id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_specifications_insert: `AFTER INSERT ON task_specifications BEGIN
    ${queue("task", "NEW.task_id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_specifications_update: `AFTER UPDATE OF goal, task_id ON task_specifications BEGIN
    ${queue("task", "NEW.task_id")}
    ${queue("task", "OLD.task_id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_events_insert: `AFTER INSERT ON task_events WHEN NEW.kind = 'report' BEGIN
    ${queue("event", "NEW.id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_events_update: `AFTER UPDATE OF text, kind, task_id ON task_events
    WHEN NEW.kind = 'report' OR OLD.kind = 'report' BEGIN
    ${queue("event", "NEW.id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_events_delete: `AFTER DELETE ON task_events WHEN OLD.kind = 'report' BEGIN
    ${queue("event", "OLD.id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_cards_insert: `AFTER INSERT ON cards BEGIN
    ${queue("card", "NEW.id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_cards_update: `AFTER UPDATE OF body, task_id, actions_json, answers_json, chosen_action,
    resolved_how, resolved_by, resolved_at ON cards BEGIN
    ${queue("card", "NEW.id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_cards_delete: `AFTER DELETE ON cards BEGIN
    ${queue("card", "OLD.id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_observations_insert: `AFTER INSERT ON card_observations
    WHEN NEW.kind IN ('offer', 'action') BEGIN
    ${queue("card", "NEW.card_id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_observations_delete: `AFTER DELETE ON card_observations
    WHEN OLD.kind IN ('offer', 'action') BEGIN
    ${queue("card", "OLD.card_id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_asks_insert: `AFTER INSERT ON captain_asks BEGIN
    ${queue("ask", "NEW.id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_asks_update: `AFTER UPDATE OF text, task_id ON captain_asks BEGIN
    ${queue("ask", "NEW.id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_asks_delete: `AFTER DELETE ON captain_asks BEGIN
    ${queue("ask", "OLD.id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_messages_insert: `AFTER INSERT ON card_messages BEGIN
    ${queue("reply", "NEW.id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_messages_update: `AFTER UPDATE OF text, card_id ON card_messages BEGIN
    ${queue("reply", "NEW.id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_messages_delete: `AFTER DELETE ON card_messages BEGIN
    ${queue("reply", "OLD.id")} END`,
};

/** The triggers that queue each changed row; dropping them and the record's two tables reverses the index. */
export const TASK_SEARCH_TRIGGER_NAMES = Object.keys(TRIGGERS);

function createTriggers(db: AppDatabase): void {
  for (const [name, body] of Object.entries(TRIGGERS))
    db.exec(`CREATE TRIGGER IF NOT EXISTS ${name} ${body}`);
}

/**
 * The generation a migration gives, the same on every record so two fresh ones
 * hold the same rows; the index's first open gives the record its own.
 */
const UNOPENED = "unopened";

/**
 * What the record itself holds for the task search index: the triggers' queue
 * of changed rows, and one row that says which index is this record's
 * (`generation`, a new one whenever the index has to start from nothing) and
 * the last queued change the main process deleted (`pruned`).
 * Additive: dropping the two tables and the triggers reverses it.
 */
export function addTaskSearchIndex(db: AppDatabase): void {
  // i18n-exempt: SQL, never shown to a person
  db.exec(`
    CREATE TABLE task_search_queue (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL,
      ref TEXT NOT NULL,
      UNIQUE (kind, ref)
    );
    CREATE TABLE task_search_record (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      generation TEXT NOT NULL,
      pruned INTEGER NOT NULL DEFAULT 0
    );
    INSERT INTO task_search_record (id, generation) VALUES (1, '${UNOPENED}');
  `);
  createTriggers(db);
}

/** Whether this record has the index: one opened at an earlier migration has not. */
export function hasTaskSearchIndex(db: AppDatabase): boolean {
  return (
    db
      // i18n-exempt: SQL, never shown to a person
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'task_search_record'")
      .get() !== undefined
  );
}

/** Tasks one fill step reads: a long task's parts are a few hundred rows. */
export const TASK_SEARCH_FILL_TASKS = 25;
/** Queued changes one catch-up step reads. */
export const TASK_SEARCH_DRAIN_ROWS = 200;
/**
 * Queued changes a full index leaves for the next search to take in, so a
 * few new reports or cards never start the record process. The main process
 * also deletes the changes taken in once there are more than this.
 */
export const TASK_SEARCH_WAITING_ROWS = 50;
/**
 * Characters of words one step writes before it stops at the end of a part,
 * so a long task never makes one step long: a search waits for the step the
 * record process is on, and a purge for that step's write lock.
 */
export const TASK_SEARCH_STEP_MAX_CHARS = 25_000;
/**
 * How far the rows written since the index was emptied may pass the rows it
 * holds, as a share of those, before it fills again from nothing. FTS5 keeps
 * every deleted row in the row and word totals bm25 ranks by, so the ranking
 * drifts from a fresh build's as parts are rewritten; a refill resets them.
 */
export const TASK_SEARCH_REFILL_SHARE = 0.5;

type QueueRow = { kind: "task" | "event" | "card" | "ask" | "reply"; ref: string };
type QueuedRow = QueueRow & { seq: number };
type FillRow = {
  generation: string;
  after_rowid: number | null;
  taken: number;
  written: number;
  live: number;
};

/** The queued change that writes a part again: a part's ref is that change's. */
const QUEUE_KIND: Record<Exclude<TaskSearchSource, "title" | "goal">, QueueRow["kind"]> = {
  report: "event",
  card: "card",
  closing: "card",
  answer: "card",
  message: "ask",
  reply: "reply",
};

/**
 * This record's index, or none for a record from before it. A file that
 * cannot be opened never fails the caller: a search then finds tasks by key,
 * title and goal. Only the main process's start may `remake` a damaged one
 * (`deleteTaskSearchFile`); the record process marks it and goes without.
 */
export function openTaskSearchIndex(
  db: AppDatabase,
  { remake }: { remake: boolean },
): TaskSearchIndex | undefined {
  if (!hasTaskSearchIndex(db)) return undefined;
  try {
    try {
      if (remake && taskSearchUnusable(db)) deleteTaskSearchFile(db);
      return new TaskSearchIndex(db);
    } catch (caught) {
      if (!noteTaskSearchDamage(db, caught) || !remake) throw caught;
      deleteTaskSearchFile(db);
      return new TaskSearchIndex(db);
    }
  } catch (caught) {
    // i18n-exempt: a developer log line
    console.warn(`[tasks] the word index could not be opened: ${String(caught)}`);
    return undefined;
  }
}

/**
 * The one writer of the task search index. In the app it writes from the
 * record process's own connection (`RecordReadEngine`): a search catches it
 * up before it reads (`catchUpForSearch`), and the core asks for one `step`
 * at a time while `hasWork` answers yes. That process only reads the record's
 * file and only writes the index's own. The main process queues changes
 * through the triggers, deletes the ones taken in (`prune`) and empties the
 * index in the purge.
 */
export class TaskSearchIndex {
  private lastFailure: string | undefined;
  /** Characters of words written since this index was opened, for the step bound. */
  private charsWritten = 0;
  /** `charsWritten` when the step under way began. */
  private stepStart = 0;

  constructor(
    private readonly db: AppDatabase,
    private readonly warn: (line: string) => void = console.warn,
  ) {
    attachTaskSearch(db);
    this.ensureTriggers();
    if (this.generation() === UNOPENED) this.db.transaction(() => this.startOver())();
    if (!this.ofThisRecord()) this.write(() => this.empty());
  }

  /**
   * Whether the file's rows are of this record as it went on: not of another
   * record, one put back from an older copy, or one whose purge or deleted
   * queue outlived the index's own last writes when the computer lost power.
   */
  private ofThisRecord(): boolean {
    const { generation, pruned } = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      "SELECT generation, pruned FROM task_search_record WHERE id = 1",
    ).get() as { generation: string; pruned: number };
    const fill = this.fill();
    return (
      fill.generation === generation && fill.taken >= pruned && fill.taken <= this.lastQueued()
    );
  }

  private generation(): string {
    // i18n-exempt: SQL, never shown to a person
    const sql = "SELECT generation FROM task_search_record WHERE id = 1";
    return prepared(this.db, sql).pluck().get() as string;
  }

  /** The number of the newest change ever queued. */
  private lastQueued(): number {
    // i18n-exempt: SQL, never shown to a person
    const sql = "SELECT seq FROM main.sqlite_sequence WHERE name = 'task_search_queue'";
    return (prepared(this.db, sql).pluck().get() as number | undefined) ?? 0;
  }

  private fill(): FillRow {
    // i18n-exempt: SQL, never shown to a person
    return prepared(this.db, "SELECT * FROM task_search_fill WHERE id = 1").get() as FillRow;
  }

  /**
   * A migration that rebuilds one of the record's tables drops its triggers,
   * and writes made meanwhile were never queued: the triggers come back and
   * the index fills again from nothing.
   */
  private ensureTriggers(): void {
    const names = new Set(
      (
        this.db
          .prepare(
            // i18n-exempt: SQL, never shown to a person
            "SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'task_search_%'",
          )
          .all() as { name: string }[]
      ).map((row) => row.name),
    );
    if (TASK_SEARCH_TRIGGER_NAMES.every((name) => names.has(name))) return;
    this.db.transaction(() => {
      createTriggers(this.db);
      this.startOver();
    })();
  }

  /**
   * One write of the index. Its first statement takes the index file's write
   * lock, so what it reads after cannot go stale before it writes, and the
   * record's rows are read as of one moment without a lock on the record.
   * Inside another transaction this is a savepoint.
   */
  private write<T>(fn: () => T): T {
    return this.db.transaction(() => {
      // i18n-exempt: SQL, never shown to a person
      prepared(this.db, "UPDATE task_search_fill SET id = 1 WHERE id = 1").run();
      return fn();
    })();
  }

  /**
   * Whether the background has a step to take: tasks the fill has not
   * reached, totals drifted past the refill share, parts of a long task left
   * for later, or more queued changes than a search takes in by itself (TASK_SEARCH_WAITING_ROWS). Small reads
   * only, so the main process can ask before it wakes the record process.
   */
  hasWork(): boolean {
    return !this.filled() || this.drifted() || this.queued(TASK_SEARCH_WAITING_ROWS);
  }

  /**
   * Empty the index, to fill again from the record's first task as it stands
   * now, every change queued so far included. FTS5's 'delete-all' drops its
   * segments and resets the row and word totals bm25 reads, which a DELETE of
   * its rows leaves as they were.
   */
  empty(): void {
    // i18n-exempt: SQL, never shown to a person
    this.db.exec(`INSERT INTO task_search (task_search) VALUES ('delete-all');
      DELETE FROM task_search_parts; DELETE FROM task_search_later;
      UPDATE task_search_fill SET written = 0, live = 0,
        generation = (SELECT generation FROM task_search_record WHERE id = 1),
        taken = ${this.lastQueued()},
        after_rowid = CASE WHEN EXISTS (SELECT 1 FROM tasks) THEN 0 END WHERE id = 1;`);
  }

  /**
   * Say in the record that its index starts from nothing, on the main process
   * alone, since it writes the record. The purge calls this inside its own
   * write, and `clear` once that is committed: SQLite refuses every later
   * statement of a transaction in which the FTS5 table met damage, so a
   * damaged index would take the purge back.
   */
  startOver(): void {
    this.db
      // i18n-exempt: SQL, never shown to a person
      .prepare("UPDATE task_search_record SET generation = lower(hex(randomblob(16))) WHERE id = 1")
      .run();
    // i18n-exempt: SQL, never shown to a person
    this.db.prepare("DELETE FROM task_search_queue").run();
  }

  /**
   * Empty the index after `startOver`. One that cannot be emptied, or that a
   * stop came before, keeps the old generation, which the next start empties;
   * no search serves its words meanwhile, since each find is joined to a task
   * of the record.
   */
  clear(): void {
    try {
      this.write(() => this.empty());
    } catch (caught) {
      this.failed(caught);
    }
  }

  /**
   * Delete the queued changes the index took in, on the main process alone,
   * once more than TASK_SEARCH_WAITING_ROWS of them stand. `pruned` says how
   * far, for an index file that lost its last writes (`ofThisRecord`).
   */
  prune(): void {
    const { taken } = this.fill();
    // i18n-exempt: SQL, never shown to a person
    const stands = prepared(
      this.db,
      "SELECT 1 FROM task_search_queue WHERE seq <= ? LIMIT 1 OFFSET ?",
    );
    if (stands.get(taken, TASK_SEARCH_WAITING_ROWS) === undefined) return;
    this.db.transaction(() => {
      // i18n-exempt: SQL, never shown to a person
      prepared(this.db, "DELETE FROM task_search_queue WHERE seq <= ?").run(taken);
      // i18n-exempt: SQL, never shown to a person
      prepared(this.db, "UPDATE task_search_record SET pruned = ? WHERE id = 1").run(taken);
    })();
  }

  /** Whether every task has been filled in once. */
  filled(): boolean {
    return this.fillCursor() === null;
  }

  private fillCursor(): number | null {
    return this.fill().after_rowid;
  }

  /**
   * Catch up with at most `limit` changes, a long task's parts left for later
   * first and then the queue in the order it was queued; answers whether more
   * are left.
   */
  catchUp(limit = TASK_SEARCH_DRAIN_ROWS): boolean {
    if (!this.queued()) return false;
    return this.write(() => {
      this.stepStart = this.charsWritten;
      const later = prepared(
        this.db,
        // i18n-exempt: SQL, never shown to a person
        "SELECT kind, ref FROM task_search_later LIMIT ?",
      ).all(limit) as QueueRow[];
      const forget = prepared(
        this.db,
        // i18n-exempt: SQL, never shown to a person
        "DELETE FROM task_search_later WHERE kind = ? AND ref = ?",
      );
      for (const row of later) {
        forget.run(row.kind, row.ref);
        this.apply(row);
        if (this.stepFull()) return this.queued();
      }
      const rows = prepared(
        this.db,
        // i18n-exempt: SQL, never shown to a person
        "SELECT seq, kind, ref FROM task_search_queue WHERE seq > ? ORDER BY seq LIMIT ?",
      ).all(this.fill().taken, limit - later.length) as QueuedRow[];
      let taken: number | undefined;
      for (const row of rows) {
        this.apply(row);
        taken = row.seq;
        if (this.stepFull()) break;
      }
      // i18n-exempt: SQL, never shown to a person
      const take = prepared(this.db, "UPDATE task_search_fill SET taken = ? WHERE id = 1");
      if (taken !== undefined) take.run(taken);
      return this.queued();
    });
  }

  /** Fill the next few tasks a first start has not reached; answers whether more are left. */
  fillStep(limit = TASK_SEARCH_FILL_TASKS): boolean {
    return this.write(() => {
      const after = this.fillCursor();
      if (after === null) return false;
      const tasks = prepared(
        this.db,
        // i18n-exempt: SQL, never shown to a person
        "SELECT rowid, id FROM tasks WHERE rowid > ? ORDER BY rowid LIMIT ?",
      ).all(after, limit) as { rowid: number; id: string }[];
      this.stepStart = this.charsWritten;
      let last = after;
      let more = tasks.length === limit;
      for (const task of tasks) {
        if (this.stepFull()) {
          more = true;
          break;
        }
        this.writeTask(task.id);
        last = task.rowid;
      }
      // i18n-exempt: SQL, never shown to a person
      prepared(this.db, "UPDATE task_search_fill SET after_rowid = ? WHERE id = 1").run(
        more ? last : null,
      );
      return more;
    });
  }

  /**
   * A search's catch-up: the whole of a queue the background leaves alone,
   * since each catch-up takes in at least one change, and one catch-up while
   * the index fills, whose queue may hold thousands. A failure is logged,
   * once until a catch-up passes, and the search goes on with the index as it
   * stands.
   */
  catchUpForSearch(): void {
    try {
      let left = this.filled() ? TASK_SEARCH_WAITING_ROWS : 1;
      while (this.catchUp() && --left > 0) {}
      this.lastFailure = undefined;
    } catch (caught) {
      this.failed(caught);
    }
  }

  /** Whether the index waits for the next start to make its damaged file again. */
  damaged(): boolean {
    try {
      return taskSearchUnusable(this.db);
    } catch {
      return true;
    }
  }

  /** Log a failure unless it is the one logged last, and mark a damaged file for the next start. */
  failed(caught: unknown, log: (line: string) => void = this.warn): void {
    noteTaskSearchDamage(this.db, caught);
    const line = `[tasks] the word index did not catch up: ${String(caught)}`;
    if (line !== this.lastFailure) log(line);
    this.lastFailure = line;
  }

  /** A step passed: the next failure is logged again. */
  passed(): void {
    this.lastFailure = undefined;
  }

  /** One step of background work: queued changes first, then the fill, then a refill once drifted. */
  step(): boolean {
    try {
      const more = this.catchUp() || this.fillStep() || this.refillIfDrifted() || this.queued();
      this.passed();
      return more;
    } catch (caught) {
      noteTaskSearchDamage(this.db, caught);
      throw caught;
    }
  }

  private drifted(): boolean {
    const { written, live } = this.fill();
    return written > live * (1 + TASK_SEARCH_REFILL_SHARE);
  }

  private refillIfDrifted(): boolean {
    if (!this.drifted()) return false;
    this.write(() => this.empty());
    return this.fillCursor() !== null;
  }

  /** Everything at once: for tests and a rebuild's comparison, never the main process at start. */
  catchUpAll(): void {
    while (this.step()) {}
  }

  /** The index built again from nothing, from the record as it stands. */
  rebuild(): void {
    this.write(() => {
      this.empty();
      while (this.fillStep()) {}
      while (this.catchUp()) {}
    });
  }

  private apply(row: QueueRow): void {
    switch (row.kind) {
      case "task": {
        // A task that is gone takes every part of its with it.
        const parts = taskParts(this.db, row.ref);
        if (parts.length === 0) {
          this.removeTask(row.ref);
          return;
        }
        if (!this.reached(row.ref)) return;
        // A task new to the index, such as one an import brings, is written
        // whole: rows already saved for it were never written as its parts.
        const known = prepared(
          this.db,
          // i18n-exempt: SQL, never shown to a person
          "SELECT 1 FROM task_search_parts WHERE task_id = ? LIMIT 1",
        ).get(row.ref);
        if (!known) {
          this.writeTask(row.ref);
          return;
        }
        this.replace(
          ["title", "goal"].map((source) => ({ source, ref: row.ref })),
          parts,
        );
        return;
      }
      case "event": {
        const part = reportPart(this.db, Number(row.ref));
        this.replace([{ source: "report", ref: row.ref }], this.reachedParts(part ? [part] : []));
        return;
      }
      case "ask": {
        const part = messagePart(this.db, row.ref);
        this.replace([{ source: "message", ref: row.ref }], this.reachedParts(part ? [part] : []));
        return;
      }
      case "reply": {
        const part = replyPart(this.db, Number(row.ref));
        this.replace([{ source: "reply", ref: row.ref }], this.reachedParts(part ? [part] : []));
        return;
      }
      case "card": {
        const parts = cardParts(this.db, row.ref);
        const old = prepared(
          this.db,
          // i18n-exempt: SQL, never shown to a person
          "SELECT source, ref FROM task_search_parts WHERE source IN ('card', 'closing', 'answer') AND ref = ?",
        ).all(row.ref) as { source: string; ref: string }[];
        this.replace(old, this.reachedParts(parts));
        // A card that moved to another task, or went, moves its thread with it.
        for (const { id } of prepared(
          this.db,
          // i18n-exempt: SQL, never shown to a person
          "SELECT id FROM card_messages WHERE card_id = ?",
        ).all(row.ref) as { id: number }[])
          this.apply({ kind: "reply", ref: String(id) });
        return;
      }
    }
  }

  /**
   * Whether the first fill has reached this task: one it has not yet reached
   * is written whole when it gets there, so a change to it waits until then.
   */
  private reached(taskId: string): boolean {
    const after = this.fillCursor();
    if (after === null) return true;
    // i18n-exempt: SQL, never shown to a person
    const row = prepared(this.db, "SELECT rowid FROM tasks WHERE id = ?").get(taskId) as
      | { rowid: number }
      | undefined;
    return row !== undefined && row.rowid <= after;
  }

  private reachedParts(parts: TaskSearchPartWords[]): TaskSearchPartWords[] {
    return parts.filter((part) => this.reached(part.taskId));
  }

  /**
   * A task's parts in place of its rows. Past the step's bound, the parts
   * after its title and goal are left for later, so a task of thousands of reports
   * fills over several steps; the fill's cursor is past the task by the time
   * a catch-up takes them in.
   */
  private writeTask(taskId: string): void {
    this.removeTask(taskId);
    // i18n-exempt: SQL, never shown to a person
    const later = prepared(
      this.db,
      "INSERT OR IGNORE INTO task_search_later (kind, ref) VALUES (?, ?)",
    );
    for (const part of allTaskParts(this.db, taskId)) {
      if (part.source === "title" || part.source === "goal" || !this.stepFull()) this.insert(part);
      else later.run(QUEUE_KIND[part.source], part.ref);
    }
  }

  private words(part: TaskSearchPartWords): string {
    return part.words.trim() ? indexWords(part.words) : "";
  }

  private stepFull(): boolean {
    return this.charsWritten - this.stepStart >= TASK_SEARCH_STEP_MAX_CHARS;
  }

  /** Whether a long task's part is left for later, or more than `beyond` queued changes are not taken in. */
  private queued(beyond = 0): boolean {
    const taken = this.fill().taken;
    return (
      prepared(
        this.db,
        // i18n-exempt: SQL, never shown to a person
        `SELECT 1 WHERE EXISTS (SELECT 1 FROM task_search_later)
          OR EXISTS (SELECT 1 FROM task_search_queue WHERE seq > ? LIMIT 1 OFFSET ?)`,
      ).get(taken, beyond) !== undefined
    );
  }

  private removeTask(taskId: string): void {
    // i18n-exempt: SQL, never shown to a person
    const ids = prepared(this.db, "SELECT id FROM task_search_parts WHERE task_id = ?").all(
      taskId,
    ) as { id: number }[];
    for (const { id } of ids) this.removeRow(id);
  }

  /**
   * Put `parts` in place of the rows `old` names. A part whose task and words
   * are as its row holds them keeps that row: every rewrite adds to the
   * totals FTS5 never lowers (TASK_SEARCH_REFILL_SHARE).
   */
  private replace(old: { source: string; ref: string }[], parts: TaskSearchPartWords[]): void {
    const kept = new Map(parts.map((part) => [`${part.source}\u0000${part.ref}`, part]));
    for (const key of old)
      if (!kept.has(`${key.source}\u0000${key.ref}`)) this.removeAt(key.source, key.ref);
    for (const part of parts) {
      const row = prepared(
        this.db,
        // i18n-exempt: SQL, never shown to a person
        "SELECT id, digest FROM task_search_parts WHERE source = ? AND ref = ?",
      ).get(part.source, part.ref) as { id: number; digest: string } | undefined;
      const words = this.words(part);
      if (row && words && row.digest === digest(part.taskId, words)) continue;
      if (row) this.removeRow(row.id);
      this.insert(part, words);
    }
  }

  private removeAt(source: string, ref: string): void {
    const row = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      "SELECT id FROM task_search_parts WHERE source = ? AND ref = ?",
    ).get(source, ref) as { id: number } | undefined;
    if (row) this.removeRow(row.id);
  }

  private removeRow(id: number): void {
    // i18n-exempt: SQL, never shown to a person
    prepared(this.db, "DELETE FROM task_search WHERE rowid = ?").run(id);
    // i18n-exempt: SQL, never shown to a person
    prepared(this.db, "DELETE FROM task_search_parts WHERE id = ?").run(id);
    // i18n-exempt: SQL, never shown to a person
    prepared(this.db, "UPDATE task_search_fill SET live = live - 1 WHERE id = 1").run();
  }

  private insert(part: TaskSearchPartWords, words = this.words(part)): void {
    if (!words) return;
    const { lastInsertRowid } = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      "INSERT INTO task_search_parts (task_id, source, ref, digest) VALUES (?, ?, ?, ?)",
    ).run(part.taskId, part.source, part.ref, digest(part.taskId, words));
    this.charsWritten += words.length;
    // i18n-exempt: SQL, never shown to a person
    prepared(this.db, "INSERT INTO task_search (rowid, words) VALUES (?, ?)").run(
      lastInsertRowid,
      words,
    );
    prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      "UPDATE task_search_fill SET written = written + 1, live = live + 1 WHERE id = 1",
    ).run();
  }
}

/** A part's task and indexed words, to tell an unchanged part from a rewritten one. */
function digest(taskId: string, words: string): string {
  return createHash("sha256").update(taskId).update("\u0000").update(words).digest("base64");
}

/** How often an idle index looks for changes the record's writes queued. */
export const TASK_SEARCH_IDLE_MS = 1_000;

/** The record process's reader, as the scheduler steps the index through it. */
type TaskSearchStepper = {
  readonly available: boolean;
  indexStep(): Promise<boolean>;
};

/**
 * Keep the index caught up one step at a time. Each step runs where the index
 * is written: the record process through `reader` when it is available at
 * the start (`RecordReader.indexStep`), this process on a host without one. The reader
 * is required so that a caller cannot leave the writer on the main process by
 * leaving it out. Each turn first asks `hasWork` here, so an index with
 * nothing to do, or a few changes a search can take in, never starts the
 * record process, and an idle index looks again every `idleMs`. Answers its
 * cancel.
 *
 * While more is left, the index rests after each step for as long as the step
 * took, at most `idleMs`, so a first fill takes half the record process's
 * time and a search or a crewmate's start waits for one step at most.
 */
export function scheduleTaskSearchIndex(
  index: TaskSearchIndex,
  options: {
    reader: TaskSearchStepper;
    idleMs?: number;
    log?: (line: string) => void;
    open?: () => boolean;
  },
): () => void {
  const idleMs = options.idleMs ?? TASK_SEARCH_IDLE_MS;
  // Read once: a reader disposed later, as a home move disposes it, must not
  // turn the later steps into writes on this process.
  const inRecordProcess = options.reader.available;
  const step = () => (inRecordProcess ? options.reader.indexStep() : index.step());
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const fillStart = index.filled() ? undefined : performance.now();
  let fillLogged = fillStart === undefined;
  const later = (ms: number) => {
    if (cancelled) return;
    timer = setTimeout(turn, ms);
    timer.unref?.();
  };
  const turn = async () => {
    timer = undefined;
    if (cancelled || options.open?.() === false) return;
    let more = false;
    const began = performance.now();
    try {
      if (index.hasWork()) more = await step();
      else index.prune();
      index.passed();
      if (!fillLogged && index.filled() && fillStart !== undefined) {
        fillLogged = true;
        options.log?.(
          `[tasks] the word index took in every task in ${Math.round(performance.now() - fillStart)} ms`,
        );
      }
    } catch (caught) {
      index.failed(caught, options.log);
      // No step can pass until the next start makes the file again.
      if (index.damaged()) return;
    }
    if (cancelled || options.open?.() === false) return;
    later(more ? Math.min(performance.now() - began, idleMs) : idleMs);
  };
  later(0);
  return () => {
    cancelled = true;
    if (timer) clearTimeout(timer);
  };
}
