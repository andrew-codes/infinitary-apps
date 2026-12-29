import { constants } from "node:fs";
import { mkdir, open, realpath } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { servedNumber } from "@shared/i18n/format";
import type { SqlParam, SqlRows, SqlValue } from "@shared/personal/contracts";
import { SQL_LIMITS } from "@shared/sql";
import { cutText } from "@shared/textCut";
import { encode } from "@toon-format/toon";

/**
 * What an agent's `sql` call answers (docs/ui-plugins.md, "Agents' queries"):
 * the engine's rows as one TOON table, kept out of the model's context past
 * `SERVED_CHARACTERS`, or, for a crewmate's `--out`, every row the engine
 * answered written to a file as JSON lines. The engine's own caps (2,000
 * rows, 256 KB) come first; these cut only what reaches the model.
 */

/** The most characters one answer serves, cut at a whole row. */
export const SERVED_CHARACTERS = 8_000;
/** The most characters one cell serves; a longer one names its length. */
export const CELL_CHARACTERS = 300;

/** Who reads the answer: a crewmate can write a file, the first mate cannot. */
export type SqlSeat = "crewmate" | "firstmate";

/**
 * A value for each `?`, as the command line gives it: text, except a plain
 * number with no leading zero, which binds as a number, so `closed_at > ?`
 * compares numbers. `0012` and `INF-12` stay text.
 */
const PLAIN_NUMBER = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/;

export function boundParams(values: readonly string[] | undefined): SqlParam[] {
  return (values ?? []).map((value) => (PLAIN_NUMBER.test(value) ? Number(value) : value));
}

function servedCell(value: SqlValue): SqlValue {
  if (typeof value !== "string" || value.length <= CELL_CHARACTERS) return value;
  // i18n-exempt: served to agents in English
  return `${cutText(value, CELL_CHARACTERS)}… (cut; ${value.length} characters)`;
}

function servedRow(columns: readonly string[], row: Record<string, SqlValue>) {
  return Object.fromEntries(columns.map((column) => [column, servedCell(row[column] ?? null)]));
}

// i18n-exempt: served to agents in English
function cutHelp(seat: SqlSeat, shown: number, total: number, engineCut: boolean): string[] {
  const help: string[] = [];
  const file =
    seat === "crewmate"
      ? // i18n-exempt: served to agents in English
        "or write every row to a file with --out <file>"
      : // i18n-exempt: served to agents in English
        "or have a crewmate write every row to a file with its --out";
  if (shown < total) {
    help.push(
      // i18n-exempt: served to agents in English
      `Showing ${shown} of ${total} rows: an answer stops at ${servedNumber(SERVED_CHARACTERS)} characters. Count or sum with GROUP BY, page with LIMIT and OFFSET, ${file}.`,
    );
  }
  if (engineCut) {
    help.push(
      // i18n-exempt: served to agents in English
      `The query stopped at ${total} rows, at most ${servedNumber(SQL_LIMITS.rows)} rows or ${SQL_LIMITS.resultBytes / 1024} KB a query: count with GROUP BY, or page with LIMIT and OFFSET.`,
    );
  }
  return help;
}

function document(rows: SqlRows, shown: number, seat: SqlSeat): Record<string, unknown> {
  const help = cutHelp(seat, shown, rows.rows.length, rows.truncated);
  return {
    columns: rows.columns,
    row_count: rows.rows.length,
    ...(shown < rows.rows.length ? { shown_rows: shown } : {}),
    elapsed_ms: rows.elapsedMs,
    engine_cut: rows.truncated,
    // i18n-exempt: served to agents in English
    rows:
      shown === 0 ? "0 rows" : rows.rows.slice(0, shown).map((row) => servedRow(rows.columns, row)),
    ...(help.length > 0 ? { help } : {}),
  };
}

function printed(doc: Record<string, unknown>): string {
  return `${encode(doc)}\n`;
}

/**
 * The rows as served: every row while the answer fits `SERVED_CHARACTERS`,
 * otherwise the most whole rows that fit beside the help that says so. The
 * search is over the printed text itself, so no estimate can let it pass.
 */
export function servedSqlRows(rows: SqlRows, seat: SqlSeat): string {
  const whole = printed(document(rows, rows.rows.length, seat));
  if (whole.length <= SERVED_CHARACTERS) return whole;
  let fits = 0;
  let over = rows.rows.length;
  while (over - fits > 1) {
    const middle = Math.floor((fits + over) / 2);
    if (printed(document(rows, middle, seat)).length <= SERVED_CHARACTERS) fits = middle;
    else over = middle;
  }
  return printed(document(rows, fits, seat));
}

/** Where a crewmate's `--out` may write: its working copy and its temporary folder. */
export type SqlOutFolders = { cwd: string; roots: readonly string[] };

function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === "" ? false : !rel.startsWith("..") && !isAbsolute(rel);
}

async function realFolder(path: string): Promise<string | undefined> {
  try {
    return await realpath(path);
  } catch {
    return undefined;
  }
}

async function nearestFolder(path: string): Promise<string> {
  let folder = path;
  while ((await realFolder(folder)) === undefined && dirname(folder) !== folder)
    folder = dirname(folder);
  return folder;
}

// i18n-exempt: served to agents in English
const OUT_PLACES = "--out names a file inside your working copy or your temporary folder";

/**
 * Every row the engine answered as JSON lines, one object a line in the
 * engine's column order, at `out`, resolved from the working copy. The path
 * is checked twice: as written, and once its folder exists, at the folder's
 * real place, so a link inside the working copy cannot lead out of it. An
 * existing link or folder at the path itself is refused, never followed.
 */
export async function writeSqlRows(
  rows: SqlRows,
  out: string,
  folders: SqlOutFolders,
): Promise<string> {
  const path = resolve(folders.cwd, out);
  const roots = (
    await Promise.all(folders.roots.map(async (root) => [resolve(root), await realFolder(root)]))
  ).flatMap(([lexical, real]) => [lexical, real].filter((p): p is string => p !== undefined));
  if (!roots.some((root) => inside(root, path))) {
    throw new Error(`${OUT_PLACES}; ${out} is not.`);
  }
  const realRoots = (await Promise.all(folders.roots.map(realFolder))).filter(
    (root): root is string => root !== undefined,
  );
  const withinReal = async (folder: string) => {
    const real = await realpath(folder);
    if (!realRoots.some((root) => real === root || inside(root, real))) {
      throw new Error(`${OUT_PLACES}; ${out} leads outside them.`);
    }
  };
  // The nearest folder that exists is checked before any is made, so a link
  // inside the working copy never gets a folder made at its far end.
  await withinReal(await nearestFolder(dirname(path)));
  await mkdir(dirname(path), { recursive: true });
  await withinReal(dirname(path));
  const text = rows.rows
    .map(
      (row) =>
        `${JSON.stringify(Object.fromEntries(rows.columns.map((c) => [c, row[c] ?? null])))}\n`,
    )
    .join("");
  // O_NOFOLLOW: a link put at the path after the checks is refused, never written through.
  const handle = await open(
    path,
    constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | (constants.O_NOFOLLOW ?? 0),
    0o644,
  ).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ELOOP" || error.code === "EISDIR" || error.code === "EMLINK") {
      throw new Error(`${OUT_PLACES}, never a folder or a link; ${out} is one.`);
    }
    throw error;
  });
  try {
    await handle.writeFile(text, "utf8");
  } finally {
    await handle.close();
  }
  const help = rows.truncated
    ? [
        // i18n-exempt: served to agents in English
        `The query stopped at ${rows.rows.length} rows, at most ${servedNumber(SQL_LIMITS.rows)} rows or ${SQL_LIMITS.resultBytes / 1024} KB a query: page with LIMIT and OFFSET into more files.`,
      ]
    : [];
  return printed({
    out: path,
    columns: rows.columns,
    row_count: rows.rows.length,
    bytes: Buffer.byteLength(text),
    elapsed_ms: rows.elapsedMs,
    engine_cut: rows.truncated,
    ...(help.length > 0 ? { help } : {}),
  });
}
