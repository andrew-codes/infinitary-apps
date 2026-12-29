import { addColumn } from "../addColumn";
import type { AppDatabase } from "../db";
import type { Migration } from "../migration";

/**
 * How a card's row ended and who ended it (docs/saved-data/card-row-endings.md):
 * null on every existing row, which reads by its `chosen_action` spelling as
 * before (`rowEnding`). `CardStore.resolve` is the only writer; no published
 * view reads them. Dropping the two columns reverses it.
 */
export function addCardRowEndings(db: AppDatabase): void {
  addColumn(db, "cards", "resolved_how", "TEXT");
  addColumn(db, "cards", "resolved_by", "TEXT");
}

export const migration: Migration = addCardRowEndings;
