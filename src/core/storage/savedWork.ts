import type { AppDatabase } from "./db";

/** One commit the record says a task's work was saved as, and the ref it was saved on. */
export type SavedWork = {
  /** The project whose repository holds it; null for the app's own default workspace. */
  repoId: string | null;
  ref: string;
  sha: string;
};

/** One bounded read of the record's saves, oldest first; `next` is where the next one starts. */
export type SavedWorkPage = { saves: SavedWork[]; next: number | null };

/**
 * A note that a closing task's work was saved (`retireClosedCopy`), its
 * columns named through `of` beside another table's. The
 * `task_events_saved_work` index repeats this text as its filter, and SQLite
 * uses a partial index only for a query holding that same term.
 */
export const savedWorkNote = (of = ""): string =>
  // i18n-exempt: SQL, never shown to a person
  `${of}kind = 'note'
  AND CASE WHEN json_valid(${of}data_json) THEN json_type(${of}data_json, '$.saved.ref') END = 'text'`;

/**
 * The saves the record names, a page of notes at a time: what each closed
 * task's work was saved as, then, on the last page, what a copy left on
 * another computer held once it came home (`PlacedCopies.keepAwayCopy`). A
 * ref saved more than once comes once per save, its newest last.
 */
export function savedWorkPage(db: AppDatabase, after: number, limit: number): SavedWorkPage {
  const notes = db
    .prepare(
      // i18n-exempt: SQL, never shown to a person
      `SELECT e.id, t.repo_id AS repoId, json_extract(e.data_json, '$.saved.ref') AS ref,
         json_extract(e.data_json, '$.saved.sha') AS sha
       FROM task_events e INDEXED BY task_events_saved_work JOIN tasks t ON t.id = e.task_id
       WHERE ${savedWorkNote("e.")} AND e.id > ?
       ORDER BY e.id LIMIT ?`,
    )
    .all(after, limit) as (Saved & { id: number })[];
  const next = notes.length === limit ? (notes.at(-1)?.id ?? null) : null;
  const away =
    next === null
      ? (db
          .prepare(
            // i18n-exempt: SQL, never shown to a person
            `SELECT t.repo_id AS repoId, json_extract(copy.value, '$.kept.ref') AS ref,
               json_extract(copy.value, '$.kept.sha') AS sha
             FROM task_placement_requests p INDEXED BY task_placement_requests_away_copies
             JOIN tasks t ON t.id = p.task_id, json_each(p.value_json, '$.away_copies') copy
             WHERE json_type(p.value_json, '$.away_copies') = 'array'`,
          )
          .all() as Saved[])
      : [];
  return {
    saves: [...notes, ...away].filter(named).map(({ repoId, ref, sha }) => ({ repoId, ref, sha })),
    next,
  };
}

/** A closed task whose working copy went with no save on its record, though part of its history was folded. */
export type LostSave = { taskId: string; repoId: string | null; closedAt: number };

/**
 * The tasks an earlier version may have lost a save of: it folded the note
 * that names one on a long timeline. A task whose history never folded says
 * all it ever said, so it is not asked about.
 */
export function lostSaves(db: AppDatabase): LostSave[] {
  return db
    .prepare(
      // i18n-exempt: SQL, never shown to a person
      `SELECT t.id AS taskId, t.repo_id AS repoId, t.closed_at AS closedAt FROM tasks t
       WHERE t.status IN ('done', 'dropped') AND t.workspace_state = 'removed'
         AND t.closed_at IS NOT NULL
         AND EXISTS (SELECT 1 FROM task_events e WHERE e.task_id = t.id AND e.kind = 'compacted')
         AND NOT EXISTS (SELECT 1 FROM task_events e
           WHERE e.task_id = t.id AND ${savedWorkNote("e.")})`,
    )
    .all() as LostSave[];
}

type Saved = { repoId: string | null; ref: unknown; sha: unknown };

function named(saved: Saved): saved is SavedWork {
  return typeof saved.ref === "string" && typeof saved.sha === "string";
}
