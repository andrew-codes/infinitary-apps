import { addColumn } from "../addColumn";
import type { Migration } from "../migration";

/**
 * A project's saved batch controls (docs/saved-data/project-batch-asks.md), as JSON
 * (`batchAsksSchema`): null on every existing project, which has none waiting. `RepoRegistry`
 * is the only writer; no published view reads it. Dropping the column reverses it.
 */
export const migration: Migration = (db) => addColumn(db, "repos", "batch_asks_json", "TEXT");
