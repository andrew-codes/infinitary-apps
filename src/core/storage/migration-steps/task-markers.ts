import type { Migration } from "../migration";

/**
 * Task markers (docs/task-record.md, "A task's markers"): short strings a
 * task's filer sets so later work finds it, one row per task and marker
 * with who set it. The marker index serves a marker or prefix find.
 * Empty on every existing install. `TaskService` is the only writer; no
 * published view reads it. Dropping the table reverses it.
 */
// i18n-exempt: SQL, never shown
export const migration: Migration = `
  CREATE TABLE IF NOT EXISTS task_markers (
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    marker TEXT NOT NULL,
    set_by TEXT NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (task_id, marker)
  ) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS task_markers_marker ON task_markers (marker, task_id);
`;
