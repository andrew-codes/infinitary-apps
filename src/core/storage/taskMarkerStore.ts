import type { AppDatabase } from "./db";
import { prepared } from "./statements";

/**
 * The markers each task carries (docs/task-record.md, "A task's markers"),
 * one `task_markers` row per task and marker with who set it. Written only
 * through `TaskService`, whose writer holds this store. A marker is a whole
 * string the app stores and matches; it never splits or reads one. A task's
 * rows go with it through the table's `ON DELETE CASCADE`, so no delete here
 * keeps them in step.
 */

export type MarkerSetter = "firstmate" | "crewmate" | "host";

/** A find by one whole marker, or by every marker that starts with a prefix. */
export type MarkerMatch = { marker: string } | { prefix: string };

/** A marker a task is found by, and the id of the task it came from when that is another. */
export type CarriedMarker = { marker: string; fromId?: string };

/**
 * One past the last character a marker may hold (`markerRefusal` keeps
 * them to printable ASCII), so every marker starting with a prefix sorts
 * at or after the prefix and before the prefix with this appended, and a
 * prefix find seeks the marker index between the two.
 */
const PAST_LAST = "\x7f";

/** A find's parameters: the whole marker, or the range every marker under the prefix sorts in. */
function matchParams(match: MarkerMatch): string[] {
  return "prefix" in match ? [match.prefix, `${match.prefix}${PAST_LAST}`] : [match.marker];
}

/**
 * Every task a marker finds, with the marker and the task that carries it:
 * a task carrying it itself, and the task a closed task's work moved on
 * into, through chains of closed tasks. Work moves on through a
 * `replaced-by` link, or into the fresh attempt whose `retry-of` reference
 * names the closed task after a stronger-model move, which closes the old
 * attempt with no `replaced-by` link; `carriedInto` walks the same two
 * steps back. A reference names its task as `TaskService.resolve` reads a
 * name, an id exactly or a key in any case, never by its recorded
 * `target_id`, which is provenance (`TaskGraph.referenceTarget`); the
 * forward step seeks the name through `task_references_name`, as
 * `TaskReferenceStore.taskIdsNaming` does. The task ids
 * a find keeps are those that carry it into the end of each link; `UNION`
 * drops a row met twice, so a loop of links ends.
 */
function carriedSql(match: MarkerMatch): { sql: string; params: string[] } {
  const prefix = "prefix" in match;
  return {
    // i18n-exempt: SQL, never shown to a person
    sql: `WITH RECURSIVE carried(task_id, marker, from_id) AS (
      SELECT task_id, marker, task_id FROM task_markers
      WHERE ${prefix ? "marker >= ? AND marker < ?" : "marker = ?"}
      UNION
      SELECT l.to_id, c.marker, c.from_id FROM carried c
      JOIN tasks s ON s.id = c.task_id AND s.status IN ('done', 'dropped')
      JOIN task_links l ON l.from_id = c.task_id AND l.type = 'replaced-by'
      UNION
      SELECT r.task_id, c.marker, c.from_id FROM carried c
      JOIN tasks s ON s.id = c.task_id AND s.status IN ('done', 'dropped')
      JOIN task_references r ON r.kind = 'retry-of'
        AND upper(trim(r.ref)) IN (upper(s.id), upper(s.key))
        AND (trim(r.ref) = s.id OR upper(trim(r.ref)) = upper(s.key))
    )`,
    params: matchParams(match),
  };
}

/**
 * The selection's clause for tasks a marker finds (`selectTasks`), with its
 * parameters; `carriedInto` reads the same rule for a page's rows. `alias`
 * is the selection's prefix for its task table, such as `t.`.
 */
export function markerSelectionClause(
  match: MarkerMatch,
  alias = "",
): { sql: string; params: string[] } {
  const carried = carriedSql(match);
  return {
    // i18n-exempt: SQL, never shown to a person
    sql: `${alias}id IN (${carried.sql} SELECT task_id FROM carried)`,
    params: carried.params,
  };
}

type Row = { task_id: string; marker: string; set_by: MarkerSetter; at: number };

export class TaskMarkerStore {
  private present: boolean | undefined;
  constructor(private readonly db: AppDatabase) {}

  /** A record opened at an older version has no markers table and reads none. */
  exists(): boolean {
    this.present ??=
      this.db
        // i18n-exempt: SQL, never shown to a person
        .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'task_markers'")
        .get() !== undefined;
    return this.present;
  }

  /** A task's own markers, in code point order. */
  of(taskId: string): string[] {
    if (!this.exists()) return [];
    return (
      prepared(
        this.db,
        // i18n-exempt: SQL, never shown to a person
        "SELECT marker FROM task_markers WHERE task_id = ? ORDER BY marker",
      ).all(taskId) as Pick<Row, "marker">[]
    ).map((row) => row.marker);
  }

  /**
   * The markers that find each of these tasks under `match`, by task id:
   * each its own first, then those carried in, each naming the task it
   * came from, in marker order. It walks back from the page's own tasks
   * through `replaced-by` links (the `task_links_to` index) and `retry-of`
   * references out of closed tasks, a reference sought by its primary key
   * (the unary `+` keeps the planner off `task_references_name`, which
   * would scan every retry-of) and its task by id or `tasks_key`, the same rule `carriedSql`
   * walks forward from the markers, so
   * its cost follows the page rather than the record (`taskMarkers.bounded.test.ts`
   * checks the two agree).
   */
  carriedInto(taskIds: readonly string[], match: MarkerMatch): Map<string, CarriedMarker[]> {
    const found = new Map<string, CarriedMarker[]>();
    if (!this.exists() || taskIds.length === 0) return found;
    const prefix = "prefix" in match;
    const rows = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      `WITH RECURSIVE origins(task_id, from_id) AS (
         SELECT value, value FROM json_each(?)
         UNION
         SELECT o.task_id, l.from_id FROM origins o
         JOIN task_links l ON l.to_id = o.from_id AND l.type = 'replaced-by'
         JOIN tasks s ON s.id = l.from_id AND s.status IN ('done', 'dropped')
         UNION
         SELECT o.task_id, s.id FROM origins o
         JOIN task_references r ON r.task_id = o.from_id AND +r.kind = 'retry-of'
         JOIN tasks s ON (s.id = trim(r.ref) OR s.key = upper(trim(r.ref)))
           AND s.status IN ('done', 'dropped')
       )
       SELECT o.task_id, m.marker, o.from_id FROM origins o
       JOIN task_markers m ON m.task_id = o.from_id
       WHERE ${prefix ? "m.marker >= ? AND m.marker < ?" : "m.marker = ?"}
       ORDER BY o.task_id, o.from_id <> o.task_id, m.marker, o.from_id`,
    ).all(JSON.stringify(taskIds), ...matchParams(match)) as {
      task_id: string;
      marker: string;
      from_id: string;
    }[];
    for (const row of rows) {
      const list = found.get(row.task_id) ?? [];
      list.push(
        row.from_id === row.task_id
          ? { marker: row.marker }
          : { marker: row.marker, fromId: row.from_id },
      );
      found.set(row.task_id, list);
    }
    return found;
  }

  add(taskId: string, marker: string, by: MarkerSetter, at: number): void {
    prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      "INSERT INTO task_markers (task_id, marker, set_by, at) VALUES (?, ?, ?, ?) ON CONFLICT (task_id, marker) DO NOTHING",
    ).run(taskId, marker, by, at);
  }

  remove(taskId: string, marker: string): void {
    prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      "DELETE FROM task_markers WHERE task_id = ? AND marker = ?",
    ).run(taskId, marker);
  }
}
