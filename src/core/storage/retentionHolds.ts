import type { AppDatabase } from "./db";
import { hasQueryIndex, indexedByBuilt } from "./indexReadiness";
import { prepared } from "./statements";
import { SHAPE_RECORD_TABLES } from "./taskOwnedShapeStore";

/**
 * What JavaScript's `String.prototype.trim` takes from either end, as the
 * second argument of SQLite's `trim`: a reference is trimmed this way
 * before it names a task, in code and in a statement alike.
 */
const TRIMMED_SQL = `'${[
  "\t\n\v\f\r \u00a0\u1680\u2028\u2029\u202f\u205f\u3000\ufeff",
  ...Array.from({ length: 11 }, (_, n) => String.fromCharCode(0x2000 + n)),
].join("")}'`;

/** A task live work holds, and the held task its hold came through, or null for a live task. */
export type RetentionHold = { id: string; holder: string | null };

/**
 * The ids of every task live work builds on, the live tasks included,
 * through closed intermediates, in one statement that composes no record
 * (INF-3641): the live tasks, then from each held task the task it was
 * filed from (`discovered-from`), the tasks waiting on it or carrying it
 * on (`blocks`, `replaced-by`), its basis and the attempt it retries
 * (`retry-of`, read only on a task with a shape, as its record reads
 * them) and the attempts its `escalated` rows name. A reference names a
 * task by id or, failing that, by key, as `get` then `byKey` resolve it:
 * trimmed of what JavaScript's `trim` takes and upper-cased for the key.
 */
export function retentionHolds(
  db: AppDatabase,
  specifications: boolean,
  candidates?: readonly string[],
): RetentionHold[] {
  if (candidates?.length === 0) return [];
  // i18n-exempt: SQL, never shown to a person
  const named = (ref: string) =>
    `(SELECT COALESCE(
         (SELECT n.id FROM tasks n WHERE n.id = name.ref),
         (SELECT n.id FROM tasks n WHERE n.key = upper(name.ref)))
       FROM (SELECT NULLIF(trim(${ref}, ${TRIMMED_SQL}), '') AS ref) name)`;
  // A record reads its references only when it has a shape: once the
  // shape lives in its own tables, when one of them holds a row.
  // i18n-exempt: SQL, never shown to a person
  const shaped = specifications
    ? `(${SHAPE_RECORD_TABLES.map((table) => `EXISTS(SELECT 1 FROM ${table} s WHERE s.task_id = held.id)`).join(" OR ")})`
    : `(SELECT json_valid(s.shape_json) AND json_type(s.shape_json) = 'object'
           FROM tasks s WHERE s.id = held.id)`;
  // Left to itself SQLite seeks the escalations through task_events_ref
  // by kind alone and walks every escalation in the record for each held
  // task: 475 ms on a record of 2,946 held tasks and 462 escalations,
  // against 8.6 ms through this index (INF-15578's closed-task part). The
  // record process reads this too and hears nothing of a build the main
  // connection deferred, so the index is named only once it stands there.
  const escalations = hasQueryIndex(db, "task_events_escalated")
    ? indexedByBuilt(db, "task_events_escalated")
    : "";
  // Walk back through reached edges only: a closed cycle cannot witness
  // its own hold. Keep every path so either of two live holders suffices.
  // i18n-exempt: SQL, never shown to a person
  const result = candidates
    ? `, paths(id, holder) AS (
           SELECT id, holder FROM held WHERE id IN (SELECT value FROM json_each(?))
           UNION SELECT h.id, h.holder FROM paths p JOIN held h ON h.id = p.holder
         ) SELECT id, holder FROM paths`
    : `SELECT id, holder FROM held WHERE id IS NOT NULL`;
  // i18n-exempt: SQL, never shown to a person
  return prepared(
    db,
    `WITH RECURSIVE held(id, holder) AS (
         SELECT id, NULL FROM tasks WHERE status IN ('open', 'active')
         UNION SELECT ${named("l.to_id")}, held.id FROM held JOIN task_links l
           ON l.from_id = held.id AND l.type = 'discovered-from'
         UNION SELECT ${named("l.from_id")}, held.id FROM held JOIN task_links l
           ON l.to_id = held.id AND l.type IN ('blocks', 'replaced-by')
         UNION SELECT ${named("r.ref")}, held.id FROM held JOIN task_references r
           ON r.task_id = held.id AND r.kind IN ('basis', 'retry-of') AND ${shaped}
         UNION SELECT ${named("e.ref")}, held.id FROM held JOIN task_events e ${escalations}
           ON e.task_id = held.id AND e.kind = 'escalated' AND e.ref <> ''
           AND CASE WHEN json_valid(e.data_json)
             THEN json_type(e.data_json, '$.escalated_from') END = 'text'
       )
       ${result}`,
  ).all(...(candidates ? [JSON.stringify(candidates)] : [])) as RetentionHold[];
}
