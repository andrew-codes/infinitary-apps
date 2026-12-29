import { addColumn } from "../addColumn";
import type { Migration } from "../migration";

/**
 * The public listing an added runbook or panel came by
 * (docs/personal-panels.md, "Adding a listed one"; docs/saved-data/plugin-listing.md):
 * null on every existing row, which was added by its address. `PluginRecords`
 * is the only writer; no published view reads it. Dropping the column
 * reverses it.
 */
export const migration: Migration = (db) => addColumn(db, "plugins", "listing_json", "TEXT");
