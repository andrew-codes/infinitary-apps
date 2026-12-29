import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import Database from "better-sqlite3";
import { type LivePlaceId, livePlaceOf } from "../../src/core/integrations/livePlaces";

/** Where planted words stand: a file, or a `table.column` of the database in it. */
export type Found = { path: string; row?: string; words: string[] };

/** What a read answers, or undefined for a file the running app removed since it was listed. */
function unlessGone<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

function filesUnder(dir: string): string[] {
  const entries = unlessGone(() => readdirSync(dir, { withFileTypes: true })) ?? [];
  return entries.flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink()) return [];
    if (entry.isDirectory()) return filesUnder(path);
    return entry.isFile() ? [path] : [];
  });
}

const SQLITE = "SQLite format 3\0";

/** Each row a read answers, so the freed space inside the file is not looked through. */
function inDatabase(path: string, words: readonly string[]): Found[] {
  const db = new Database(path, { readonly: true });
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as {
      name: string;
    }[];
    return tables.flatMap(({ name }) => {
      const found = new Map<string, Set<string>>();
      for (const row of db.prepare(`SELECT * FROM "${name}"`).iterate() as Iterable<
        Record<string, unknown>
      >)
        for (const [column, value] of Object.entries(row)) {
          const text = Buffer.isBuffer(value) ? value.toString("latin1") : String(value ?? "");
          for (const word of words)
            if (text.includes(word))
              found.set(column, (found.get(column) ?? new Set<string>()).add(word));
        }
      return [...found].map(([column, hit]) => ({
        path,
        row: `${name}.${column}`,
        words: [...hit],
      }));
    });
  } finally {
    db.close();
  }
}

/**
 * Every file and database row under these folders that holds one of the
 * words, whatever it is and whoever writes it. A database's -wal and -shm
 * files are read through the database.
 */
export function scanFor(roots: readonly string[], words: readonly string[]): Found[] {
  return roots.flatMap((root) =>
    filesUnder(root).flatMap((path): Found[] => {
      if (/-(wal|shm)$/.test(path)) return [];
      const bytes = unlessGone(() => readFileSync(path));
      if (!bytes) return [];
      if (bytes.subarray(0, 16).toString("latin1") === SQLITE) return inDatabase(path, words);
      const hit = words.filter((word) => bytes.includes(word));
      return hit.length > 0 ? [{ path, words: hit }] : [];
    }),
  );
}

/** One computer's folders, as `LIVE_PLACES` counts its paths from them. */
export type PlaceFolders = {
  /** Holds one folder a task, on the computer that runs it or at home. */
  tasks: string;
  /** Holds one folder a closed task whose working files are kept. */
  kept: string;
  claude: readonly string[];
  data: string;
};

/** The place of the list a hit stands in, or undefined for a place the list does not name. */
export function placeOfHit(
  { path, row }: Pick<Found, "path" | "row">,
  { tasks, kept, claude, data }: PlaceFolders,
): LivePlaceId | undefined {
  if (row) return livePlaceOf({ row });
  const under = (dir: string) => {
    const at = relative(dir, path);
    return at.startsWith("..") ? undefined : at.split(sep);
  };
  const joined = (parts: readonly string[]) => parts.join("/");
  const task = under(tasks);
  if (task) return livePlaceOf({ root: "task", path: joined(task.slice(1)) });
  const kepts = under(kept);
  if (kepts) return livePlaceOf({ root: "kept", path: joined(kepts.slice(1)) });
  for (const dir of claude) {
    const at = under(dir);
    if (at) return livePlaceOf({ root: "claude", path: joined(at) });
  }
  const at = under(data);
  return at && livePlaceOf({ root: "data", path: joined(at) });
}

/** A hit as a failing check names it. */
export const hitLine = ({ path, row, words }: Found): string =>
  `${path}${row ? `#${row}` : ""}: ${words.join(", ")}`;
