import { addColumn } from "../addColumn";
import type { AppDatabase } from "../db";
import type { Migration } from "../migration";

/**
 * A note Infinitary wrote from its own copy (docs/saved-data/card-app-note.md),
 * as 1: the startup note and the first crewmate's note, whose arrival makes no
 * notification (#656). Null on every other card and on every card written
 * before it, which notify as before. `CardStore` is the only writer; no
 * published view reads it. Dropping the column reverses it.
 */
export function addCardAppNote(db: AppDatabase): void {
  addColumn(db, "cards", "app_note", "INTEGER");
}

export const migration: Migration = addCardAppNote;
