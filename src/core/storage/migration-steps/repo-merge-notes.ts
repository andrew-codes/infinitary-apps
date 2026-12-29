import { addColumn } from "../addColumn";
import type { Migration } from "../migration";

/**
 * Whether work that merges in a repository with no click of the person's
 * leaves a note (docs/saved-data/repo-merge-notes.md): null on every existing
 * row, which reads on, and 0 only once a person turns it off.
 * `RepoRegistry.configure` is the only writer. Dropping the column reverses it.
 */
export const migration: Migration = (db) => addColumn(db, "repos", "merge_notes", "INTEGER");
