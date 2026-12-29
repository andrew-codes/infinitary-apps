import { addColumn } from "../addColumn";
import type { Migration } from "../migration";

/**
 * What the public list last said of an added runbook or panel
 * (docs/personal-panels.md, "Updates and withdrawals";
 * docs/saved-data/plugin-listing-state.md): a newer version, a withdrawal
 * and whether that stopped it. Null on every existing row until the list is
 * next read. `PluginRecords` is the only writer; no published view reads it.
 * Dropping the column reverses it.
 */
export const migration: Migration = (db) => addColumn(db, "plugins", "listing_state_json", "TEXT");
