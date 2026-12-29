import type { AppDatabase } from "./db";
import { prepared } from "./statements";

/**
 * Points every task of a project, open and closed, whose record names the
 * folder `from` at `to`, and answers their ids: the rows of a project whose
 * folder moved change together, in one statement, since a long record holds
 * thousands of them. A task's working copy is its own folder and stays named
 * as it is. Runs inside the task writer's transaction (`TaskService.followFolder`).
 */
export function pointTasksAtFolder(
  db: AppDatabase,
  repoId: string,
  from: string,
  to: string,
): string[] {
  const rows = prepared(
    db,
    // i18n-exempt: SQL, never shown
    "UPDATE tasks SET repo_dir = ? WHERE repo_id = ? AND repo_dir = ? RETURNING id",
  ).all(to, repoId, from) as { id: string }[];
  return rows.map((row) => row.id);
}
