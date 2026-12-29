import { readFileSync, writeFileSync } from "node:fs";
import Database from "better-sqlite3";

/**
 * Overwrites pages of a closed word index file: every one past the first, or
 * the first page of the FTS5 table's own rows alone, which a start does not
 * read, so a search or a step is the first to meet it.
 */
export function damageTaskSearchFile(file: string, which: "all but the first" | "the words"): void {
  const db = new Database(file);
  const size = db.pragma("page_size", { simple: true }) as number;
  const pages = db.pragma("page_count", { simple: true }) as number;
  const words = db
    .prepare("SELECT rootpage FROM sqlite_master WHERE name = 'task_search_data'")
    .pluck()
    .get() as number;
  db.close();
  const bytes = readFileSync(file);
  const hit =
    which === "the words" ? [words] : Array.from({ length: pages - 1 }, (_, at) => at + 2);
  for (const page of hit) bytes.fill(0x5a, (page - 1) * size, page * size);
  writeFileSync(file, bytes);
}
