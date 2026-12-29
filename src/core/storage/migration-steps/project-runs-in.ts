import { addColumn } from "../addColumn";
import type { AppDatabase } from "../db";
import type { Migration } from "../migration";

/**
 * Where a project's crewmates run their commands, and where one started
 * task's do (docs/saved-data/project-runs-in.md): a container runtime's name,
 * or null for a working copy, as every existing row reads.
 * `RepoRegistry.configure` alone writes the project's, and `TaskPlacement`
 * the task's, once, at its start. Dropping both columns reverses it.
 */
export function addRunsIn(db: AppDatabase): void {
  addColumn(db, "repos", "runs_in", "TEXT");
  // i18n-exempt: SQL, never shown to a person
  const columns = db.prepare("PRAGMA table_info(task_execution)").all() as { name: string }[];
  if (columns.length > 0) addColumn(db, "task_execution", "runs_in", "TEXT");
}

export const migration: Migration = addRunsIn;
