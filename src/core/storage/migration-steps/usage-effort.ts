import { addColumn } from "../addColumn";
import type { Migration } from "../migration";

/**
 * The reasoning level each recorded request ran at (docs/usage.md, "What the
 * ledger records"; docs/saved-data/usage-effort.md): null on every existing
 * row, which reports no level. `UsageStore` is the only writer; no published
 * view reads it. Dropping the column reverses it.
 */
export const migration: Migration = (db) => addColumn(db, "usage_events", "effort", "TEXT");
