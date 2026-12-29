import { scrubbedWake } from "./inboxStore";
import { rowScrub, type ScrubRule } from "./outsideDataScrub";
import { type RunTexts, scrubbedRun } from "./scheduleStore";
import { FIRSTMATE_CLAUDE_SESSION } from "./settingsStore";
import { type SqliteStatement, sqliteThread } from "./sqliteThread";

/**
 * The words from outside in a first mate's database that a move or join set
 * aside (docs/task-retention.md, "Words from outside"): its rules' runs and
 * its messages, by the rewrite the live record's own stores use, and what
 * its panels saved. No store opens that database again and its format may be
 * an older one, so it is read as it is, never migrated, on the database
 * thread.
 */

/** The first mate's database, by its name in a data folder. */
export const DATABASE_FILE = "firstmate.db";

/** Freed bytes are zeroed, or the replaced words would stay readable in the file. */
// i18n-exempt: SQL, never shown to a person
const SETUP = "PRAGMA secure_delete = ON";

const RUN_TEXTS = ["prompt", "events", "found"] as const;

/**
 * Replaces what `rule` finds due, and answers how many it replaced and the
 * Claude session the first mate was in, which it had no copy of yet when
 * its first turn was still running. Every message still there is read, one
 * a turn was handed too: that turn ended with the first mate, and nothing
 * marks it waiting again here. A panel's saved entry that `entryDue` answers
 * for goes whole and is not counted, as the live app counts none. A person can
 * remove the folder at any moment (`SetAsideFolders.remove`), so a database
 * that is gone is an error and is never made again: an empty one would list
 * the removed copy once more. `entryDue` is absent where no panel read such
 * words, as in a database from before panels had a store.
 */
export async function rewriteSetAsideRecord(
  path: string,
  rule: ScrubRule,
  entryDue?: (slice: string, updatedAt: number) => boolean,
): Promise<{ replaced: number; claudeSession?: string }> {
  const scrub = rowScrub(rule);
  const thread = sqliteThread();
  const db = await thread.open(path, SETUP, { mustExist: true });
  try {
    const statements: SqliteStatement[] = [];
    let replaced = 0;

    // i18n-exempt: SQL, never shown to a person
    const columns = await thread.all(db, "SELECT name FROM pragma_table_info('schedule_runs')");
    const texts = RUN_TEXTS.filter((text) => columns.some((column) => column.name === text));
    if (texts.length > 0) {
      const rows = (await thread.all(
        db,
        // i18n-exempt: SQL, never shown to a person
        `SELECT id, fired_at, ${texts.join(", ")} FROM schedule_runs WHERE ${texts
          // i18n-exempt: SQL, never shown to a person
          .map((column) => `instr(${column}, '[[') > 0`)
          .join(" OR ")}`,
      )) as (Partial<RunTexts> & Pick<RunTexts, "fired_at" | "prompt"> & { id: number })[];
      for (const row of rows) {
        const run = scrubbedRun({ events: null, found: null, ...row }, scrub);
        if (run.replaced === 0) continue;
        replaced += run.replaced;
        statements.push([
          // i18n-exempt: SQL, never shown to a person
          `UPDATE schedule_runs SET ${texts.map((column) => `${column} = ?`).join(", ")} WHERE id = ?`,
          ...texts.map((column) => run[column]),
          row.id,
        ]);
      }
    }

    const messages = (await thread.all(
      db,
      // i18n-exempt: SQL, never shown to a person
      "SELECT id, payload, origin, created_at FROM inbox WHERE instr(payload, '[[') > 0",
    )) as { id: number; payload: string; origin: string | null; created_at: number }[];
    for (const row of messages) {
      const message = scrubbedWake(row, scrub);
      if (!message) continue;
      replaced += message.replaced;
      statements.push([
        // i18n-exempt: SQL, never shown to a person
        "UPDATE inbox SET payload = ?, content_hash = ? WHERE id = ?",
        message.payload,
        message.hash,
        row.id,
      ]);
    }

    if (entryDue) {
      const entries = (await thread.all(
        db,
        // i18n-exempt: SQL, never shown to a person
        "SELECT extension_id, key, updated_at FROM plugin_kv",
      )) as { extension_id: string; key: string; updated_at: number }[];
      for (const { extension_id, key, updated_at } of entries)
        if (entryDue(extension_id, updated_at))
          statements.push([
            // i18n-exempt: SQL, never shown to a person
            "DELETE FROM plugin_kv WHERE extension_id = ? AND key = ?",
            extension_id,
            key,
          ]);
    }

    if (statements.length > 0) await thread.write(db, statements);
    // i18n-exempt: SQL, never shown to a person
    const [session] = await thread.all(db, "SELECT value FROM settings WHERE key = ?", [
      FIRSTMATE_CLAUDE_SESSION,
    ]);
    const id: unknown = session && JSON.parse(String(session.value));
    return { replaced, ...(typeof id === "string" && id ? { claudeSession: id } : {}) };
  } finally {
    // The last connection's close folds the write-ahead log, which holds the old words, into the file and removes it.
    await thread.close(db);
  }
}
