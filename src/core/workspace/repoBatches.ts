import { type BatchRecord, batchRecordSchema, normalizeBatchRecord } from "@shared/batches";
import type { AppDatabase } from "../storage/db";
import { prepared } from "../storage/statements";

type BatchRead = { batch?: BatchRecord };

/**
 * Each project's batch record as last read from `repos.batch_json`, kept for
 * the connection every registry shares. A held batch's record runs to
 * hundreds of kilobytes and the app reads projects many times a second, so
 * a project's row says only whether one is saved (`ROW_COLUMNS`), and the
 * text leaves the database only when it may have changed.
 *
 * `saveBatchText` is the column's one writer and drops the copy with each
 * write; `data_version` covers commits through another connection. Every
 * reader shares one copy, frozen so that one changing it in place throws
 * instead of changing it for the next reader.
 */
const keptBatches = new WeakMap<AppDatabase, Map<string, { version: number; read: BatchRead }>>();

/** A project's saved line and open batch, parsed only when they may have changed. */
export function readBatch(db: AppDatabase, id: string): BatchRead {
  // i18n-exempt: a database statement, read by no person
  const version = prepared(db, "PRAGMA data_version").pluck().get() as number;
  const kept = keptBatches.get(db)?.get(id);
  if (kept?.version === version) return kept.read;
  // i18n-exempt: a database statement, read by no person
  const json = prepared(db, "SELECT batch_json FROM repos WHERE id = ?").pluck().get(id) as
    | string
    | null
    | undefined;
  const read = json ? frozen(batchOf(json)) : {};
  // What an open transaction wrote can still roll back, so it is never kept.
  // A copy kept before the transaction stands until a write drops it.
  if (!db.inTransaction) {
    let batches = keptBatches.get(db);
    if (!batches) {
      batches = new Map();
      keptBatches.set(db, batches);
    }
    batches.set(id, { version, read });
  }
  return read;
}

export function saveBatchText(db: AppDatabase, id: string, json: string | null): void {
  // i18n-exempt: a database statement, read by no person
  prepared(db, "UPDATE repos SET batch_json = ? WHERE id = ?").run(json, id);
  forgetBatch(db, id);
}

export function forgetBatch(db: AppDatabase, id: string): void {
  keptBatches.get(db)?.delete(id);
}

/** The saved line and open batch; a garbled value reads as none. */
function batchOf(json: string): BatchRead {
  try {
    const parsed = batchRecordSchema.safeParse(JSON.parse(json));
    return parsed.success ? { batch: normalizeBatchRecord(parsed.data) } : {};
  } catch {
    return {};
  }
}

function frozen<T>(value: T): T {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) frozen(child);
  return Object.freeze(value);
}
