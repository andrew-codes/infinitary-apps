import { addColumn } from "../addColumn";
import type { Migration } from "../migration";

/**
 * Whether the share service's newest answer about a new link counted no open links for this first mate
 * (docs/card-links.md, "The allowance"; docs/saved-data/card-link-unlimited.md). Null on every existing row, which
 * reads as counted. `CardLinkStore` is the only writer and no published view reads it; dropping the column reverses it.
 */
export const migration: Migration = (db) =>
  addColumn(db, "card_link_fingerprint", "unlimited", "INTEGER");
