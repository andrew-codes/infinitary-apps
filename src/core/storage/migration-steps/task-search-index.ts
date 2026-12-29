import type { Migration } from "../migration";
import { addTaskSearchIndex } from "../taskSearchIndex";

/**
 * The record's word index for the tasks search (docs/task-record.md,
 * "Searching the record by its words"). The words
 * themselves are in a file of their own (`attachTaskSearch`); no published
 * view reads either. Dropping the two tables and the triggers reverses it.
 */
export const migration: Migration = addTaskSearchIndex;
