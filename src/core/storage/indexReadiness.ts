import type { AppDatabase } from "./db";
import { prepared } from "./statements";

/**
 * Tracks optional query indexes whose creation or rebuild was deferred past
 * `openCheckedDatabase` (INF-9443, INF-9464). Absent for synchronous opens so
 * `hasQueryIndex` stays true everywhere else without tracking every connection.
 */
const pendingByDb = new WeakMap<AppDatabase, Set<string>>();

export function setPendingQueryIndexes(db: AppDatabase, names: readonly string[]): void {
  if (names.length > 0) pendingByDb.set(db, new Set(names));
  else pendingByDb.delete(db);
}

export function markQueryIndexReady(db: AppDatabase, name: string): void {
  const pending = pendingByDb.get(db);
  if (!pending) return;
  pending.delete(name);
  if (pending.size === 0) pendingByDb.delete(db);
}

export function clearPendingQueryIndexes(db: AppDatabase): void {
  pendingByDb.delete(db);
}

/** Whether `name` is ready for `INDEXED BY` on this connection. */
export function hasQueryIndex(db: AppDatabase, name: string): boolean {
  return !(pendingByDb.get(db)?.has(name) ?? false);
}

/** `INDEXED BY <name>` once ready, or empty while a deferred build is pending. */
export function indexedBy(db: AppDatabase, name: string): string {
  // i18n-exempt: SQL, never shown to a person
  return hasQueryIndex(db, name) ? `INDEXED BY ${name}` : "";
}

/**
 * `indexedBy` for a read the record process also runs: its connection hears
 * nothing of a build the main one deferred, so this looks for the index
 * itself, and a read after an update goes without it until it stands.
 */
export function indexedByBuilt(db: AppDatabase, name: string): string {
  // i18n-exempt: SQL, never shown to a person
  const sql = "SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?";
  return prepared(db, sql).get(name) ? `INDEXED BY ${name}` : "";
}
