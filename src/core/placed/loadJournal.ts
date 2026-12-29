import { mkdirSync } from "node:fs";
import { appendFile, readFile, rename, stat, truncate, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/** The journal keeps its newest lines within this size; the oldest half drops. */
export const JOURNAL_MAX_BYTES = 1024 * 1024;
/** The line's journal sits beside its saved holds. */
export const JOURNAL_FILE = "journal.jsonl";

/**
 * The entries waiting for each journal being written, and the end of that
 * writing. Kept by file, not by line, so a line opened on the file an earlier
 * one still writes, as after a restart in one process, adds its entries behind
 * that line's.
 */
const writing = new Map<string, { waiting: string[]; ended: Promise<void> }>();

/**
 * Adds an entry behind every entry given before it, and returns before the
 * disk is asked: one append on the main thread held the app for 2.3 seconds
 * while the disk was busy (INF-17611). The entry is read now, so a later
 * change to it changes nothing written.
 * Diagnostic only: a failed journal write never changes admission.
 */
export function appendJournal(file: string, entry: object): void {
  const line = `${JSON.stringify(entry)}\n`;
  const current = writing.get(file);
  if (current) {
    current.waiting.push(line);
    return;
  }
  const waiting = [line];
  writing.set(file, { waiting, ended: writeWaiting(file, waiting) });
}

/** Resolves once every entry given so far is in the journal, or its write failed. */
export function journalWritten(file: string): Promise<void> {
  return writing.get(file)?.ended ?? Promise.resolve();
}

/** One line's journal: where it is, its entries, and when they are written. */
export class LoadJournal {
  constructor(private readonly file: string) {
    try {
      // Once, here: an entry written after the folder is gone never makes it again.
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    } catch {
      // The line's first save makes the folder or stops the line; the journal alone never does.
    }
  }

  add(entry: object): void {
    appendJournal(this.file, entry);
  }

  /** Resolves once every entry given so far is written: a quit waits for it. */
  written(): Promise<void> {
    return journalWritten(this.file);
  }
}

async function writeWaiting(file: string, waiting: string[]): Promise<void> {
  // The entries one pass gives in this turn go to the disk in one write.
  await Promise.resolve();
  while (waiting.length) await writeLines(file, waiting.splice(0));
  // In the same turn as the last look at `waiting`, so no entry joins a finished writing.
  writing.delete(file);
}

async function writeLines(file: string, lines: string[]): Promise<void> {
  try {
    const before = await sizeOf(file);
    const text = lines.join("");
    try {
      await appendFile(file, text, { mode: 0o600 });
    } catch (error) {
      // A full disk can take part of a line, and the next entry would join that piece.
      await truncate(file, before);
      throw error;
    }
    if (before + Buffer.byteLength(text) <= JOURNAL_MAX_BYTES) return;
  } catch {
    // Each again by itself, so one the disk refuses takes no other with it.
    if (lines.length > 1) for (const line of lines) await writeLines(file, [line]);
    return;
  }
  try {
    const text = await readFile(file);
    const tail = text.subarray(text.length - JOURNAL_MAX_BYTES / 2);
    const temporary = `${file}.new`;
    await writeFile(temporary, tail.subarray(tail.indexOf(10) + 1), { mode: 0o600 });
    await rename(temporary, file);
  } catch {
    // Still whole, only longer: the next entry trims it.
  }
}

/** Only a missing file is empty: read as empty, any other would be cut to nothing by a failed append. */
async function sizeOf(file: string): Promise<number> {
  try {
    return (await stat(file)).size;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw error;
  }
}
