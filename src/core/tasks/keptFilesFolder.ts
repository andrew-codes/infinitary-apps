import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { formatDate } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { z } from "zod";
import { lstat, mkdir, rm } from "../plainFs";
import { makeWritable, renameUnlocking } from "../removePastRefusals";
import { HANDOVER_IN_DIR_NAME } from "./handoverFiles";
import { NEVER_KEPT_PARTS, sizeOf, trashParts } from "./taskLeftovers";
import { OLDER_TEMP_MARKER_NAME, TEMP_DIR_NAME, TEMP_MARKER_NAME } from "./taskTemp";

/**
 * The Kept working files folder's layout, which `KeptFilesStore` writes on
 * every computer, and `bringKeptFiles` below as a hand-over moves one folder
 * into another (docs/task-retention.md, "Keeping working files longer"): one
 * owner-only folder per task key beside a note saying the files are not the
 * task's record, each with its `.kept.json` entry, and an `index.json`
 * listing every entry so a reader never walks the folder.
 */

/** The folder's name, the same in the first mate's data folder and in the work folder of a computer that runs work. */
export const KEPT_FILES_DIR = "kept-files";
const INDEX_FILE = "index.json";
/** The index while it is written, which a crash can leave. */
const NEXT_INDEX_FILE = `${INDEX_FILE}.next`;
const ENTRY_FILE = ".kept.json";
// i18n-exempt: a file name, the same in every language so a language change never leaves a second note
const NOTE_FILE = "ABOUT THESE FILES.txt";
/** The long tool answers inside a temporary folder (`serveAnswerFiles`), which may hold words from outside. */
const ANSWERS_DIR_NAME = "answers";

export const keptEntrySchema = z.object({
  taskId: z.string().min(1),
  key: z.string().min(1),
  closedAt: z.number(),
  bytes: z.number().nonnegative(),
  /**
   * The home's clock when the first of these files moved here since the
   * person's last Remove, which a later Remove compares with (`keptBy`).
   * Absent from entries the first mate's computer kept before it recorded
   * any Remove's time.
   */
  keptAt: z.number().optional(),
});
export type KeptEntry = z.infer<typeof keptEntrySchema>;
const indexSchema = z.object({ entries: z.array(keptEntrySchema) });

/** A task key as a folder name: its own characters where they are safe in a path. */
export function keptFolderName(key: string): string {
  const safe = key.replace(/[^A-Za-z0-9._-]/g, "-").replace(/^\.+/, "");
  return safe || "task";
}

/** The folder itself, made owner-only when it is not there yet. */
export function keptRoot(dir: string): string {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

/**
 * The task's kept folder inside `dir`, owner-only, with its note written in
 * the language the app speaks now: a person reads it in their own file browser.
 */
export async function keptTaskFolder(
  dir: string,
  task: { key: string; title: string; closedAt: number; until: number },
): Promise<string> {
  const into = join(keptRoot(dir), keptFolderName(task.key));
  await mkdir(into, { recursive: true, mode: 0o700 });
  const note = [
    `${task.key}: ${task.title}`.trimEnd(),
    "",
    m.taskKeptAboutWhat(),
    m.taskKeptAboutRecord(),
    m.taskKeptAboutClosed({ closed: formatDate(task.closedAt, { dateStyle: "long" }) }),
    Number.isFinite(task.until)
      ? m.taskKeptAboutUntil({ until: formatDate(task.until, { dateStyle: "long" }) })
      : m.taskKeptAboutForever(),
    "",
  ].join("\n");
  writeFileSync(join(into, NOTE_FILE), note, { mode: 0o600 });
  return into;
}

const entryText = (entry: KeptEntry) => `${JSON.stringify(entry)}\n`;

/** Writes one task's entry beside its files. */
export function writeKeptEntry(dir: string, entry: KeptEntry): void {
  writeFileSync(join(dir, keptFolderName(entry.key), ENTRY_FILE), entryText(entry), {
    mode: 0o600,
  });
}

/** What `dir` holds, by name: nothing where there is no such folder. */
function namesIn(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch (caught) {
    if ((caught as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw caught;
  }
}

/** Every entry the folder lists, or, when its index is missing or cut short, each task folder's own. */
export function readKeptIndex(dir: string): Map<string, KeptEntry> {
  try {
    const parsed = indexSchema.parse(JSON.parse(readFileSync(join(dir, INDEX_FILE), "utf8")));
    return new Map(parsed.entries.map((entry) => [entry.key, entry]));
  } catch {
    // No index, or one a crash cut short: each kept folder's own entry still says it.
  }
  const entries = new Map<string, KeptEntry>();
  let names: string[];
  try {
    names = namesIn(dir);
  } catch {
    return entries;
  }
  for (const name of names) {
    try {
      if (!lstatSync(join(dir, name)).isDirectory()) continue;
      const entry = keptEntrySchema.parse(
        JSON.parse(readFileSync(join(dir, name, ENTRY_FILE), "utf8")),
      );
      entries.set(entry.key, entry);
    } catch {
      // A folder without an entry was not written by the app; it stays for the person.
    }
  }
  return entries;
}

const indexText = (entries: Iterable<KeptEntry>) =>
  `${JSON.stringify({ entries: [...entries] })}\n`;

/** The index written whole, then moved into place, so a quit never leaves half of it. */
export function writeKeptIndex(dir: string, entries: Iterable<KeptEntry>): void {
  const next = join(keptRoot(dir), NEXT_INDEX_FILE);
  writeFileSync(next, indexText(entries), { mode: 0o600 });
  renameSync(next, join(dir, INDEX_FILE));
}

/**
 * Brings all that one Kept working files folder holds into another, as a
 * computer's work is handed to the first mate living there, and answers how
 * many folders and files came. Files kept for a task `to` already keeps some
 * for come as an entry of their own, `<key>-2`: each entry ends by its own
 * close and `keptAt`, and as one entry a Remove pressed between the two would
 * also delete what was kept after it. `from`'s spent index goes to `spent`.
 *
 * `to`'s index is written before the first folder moves and `from`'s goes
 * last, so a stop anywhere leaves every folder listed by one of them, and
 * bringing the same folder again finishes it under the same names. It all
 * runs in one turn of the event loop, as `KeptFilesStore`'s other writers need.
 */
export function bringKeptFiles(
  from: string,
  to: string,
  spent: string,
  disk: { write: (path: string, text: string) => void; rename: (from: string, to: string) => void },
): number {
  const names = namesIn(from);
  if (names.length === 0) return 0;
  const isIndex = (name: string) => name === INDEX_FILE || name === NEXT_INDEX_FILE;
  const listed = readKeptIndex(from);
  const byFolder = new Map([...listed].map(([key, entry]) => [keptFolderName(key), entry]));
  const entries = readKeptIndex(to);
  // Macs and Windows usually take two names that differ only in case for one.
  const folded = (name: string) => name.toLowerCase();
  const held = new Set(namesIn(to).map(folded));
  // A new name is none of `from`'s either, so no two of its folders ever name one key.
  const taken = new Set([...held, ...names.map(folded)]);
  const coming = names
    .filter((name) => !isIndex(name))
    .map((name) => {
      let into = name;
      if (held.has(folded(name)))
        for (let n = 2; taken.has(folded(into)); n++) into = `${name}-${n}`;
      const entry = byFolder.get(name);
      const brought = entry && into !== name ? { ...entry, key: into } : entry;
      if (brought) entries.set(brought.key, brought);
      return { name, into, renamed: brought !== entry ? brought : undefined };
    });
  if (coming.length > 0) disk.write(join(to, INDEX_FILE), indexText(entries.values()));
  for (const { name, into, renamed } of coming) {
    if (renamed) disk.write(join(from, name, ENTRY_FILE), entryText(renamed));
    disk.rename(join(from, name), join(to, into));
  }
  for (const name of names.filter(isIndex)) disk.rename(join(from, name), join(spent, name));
  return coming.length;
}

/** `name` inside `dir`, or `name-2`, `name-3`... when a part of that name is already kept there. */
export async function freeKeptName(dir: string, name: string): Promise<string> {
  for (let n = 1; ; n++) {
    const candidate = join(dir, n === 1 ? name : `${name}-${n}`);
    if (!(await lstat(candidate).catch(() => undefined))) return candidate;
  }
}

/**
 * Deletes, inside a temporary folder about to be kept, what Google's clock
 * owns: each hand-over file the outside-data ledger names (`named`) and the
 * long tool answers. Answers what went, by its path from the task's folder.
 */
export async function dropOutsideWords(
  temp: string,
  named: readonly string[],
  trash: Trash,
): Promise<string[]> {
  const gone: string[] = [];
  // A name the ledger keeps is a file's own name in the hand-over folder; one
  // that would reach outside it, as a name sent by another computer could, is
  // never followed.
  const files = named.filter((file) => file === basename(file) && file !== "." && file !== "..");
  if (files.length > 0) {
    const handover = join(temp, HANDOVER_IN_DIR_NAME);
    await makeWritable(handover);
    for (const file of files) await rm(join(handover, file), { force: true });
    gone.push(...files.map((file) => `${TEMP_DIR_NAME}/${HANDOVER_IN_DIR_NAME}/${file}`));
  }
  const answers = join(temp, ANSWERS_DIR_NAME);
  if (await lstat(answers).catch(() => undefined)) {
    await trashParts(temp, [ANSWERS_DIR_NAME], trash.dir, trash.taskId, trash.deleteInBackground);
    gone.push(`${TEMP_DIR_NAME}/${ANSWERS_DIR_NAME}`);
  }
  return gone;
}

type Trash = { dir: string; taskId: string; deleteInBackground: (dir: string) => void };

/**
 * Moves these leftovers of a task's folder apart: what the app derives
 * goes to the trash as before, a temporary folder first loses what Google's
 * clock owns (`outside`, the ledger's names), and everything else is
 * renamed into the task's kept folder (`into`), one rename per part, each
 * told to `kept` as it lands. A part that cannot be renamed stays in place
 * and the call throws, so the pass tries again; nothing kept is deleted here.
 */
export async function keepParts(options: {
  folder: string;
  names: readonly string[];
  outside: readonly string[];
  into: () => Promise<string>;
  kept: (bytes: number) => void;
  trash: Trash;
  /** What else this computer derives in a task's folder, beside `NEVER_KEPT_PARTS`. */
  derived?: ReadonlySet<string>;
}): Promise<{ keptFiles: string[]; removedFiles: string[]; bytes: number; removedBytes: number }> {
  const { folder, names, trash } = options;
  const never = names.filter(
    (name) =>
      NEVER_KEPT_PARTS.has(name) ||
      options.derived?.has(name) ||
      name === TEMP_MARKER_NAME ||
      name === OLDER_TEMP_MARKER_NAME,
  );
  const keep = names.filter((name) => !never.includes(name));
  const removedBytes = await trashParts(
    folder,
    never,
    trash.dir,
    trash.taskId,
    trash.deleteInBackground,
  );
  const removedFiles = [...never];
  if (keep.includes(TEMP_DIR_NAME)) {
    removedFiles.push(
      ...(await dropOutsideWords(join(folder, TEMP_DIR_NAME), options.outside, trash)),
    );
  }
  let bytes = 0;
  if (keep.length > 0) {
    const into = await options.into();
    for (const name of keep) {
      const size = await sizeOf(join(folder, name));
      await renameUnlocking(join(folder, name), await freeKeptName(into, name));
      options.kept(size);
      bytes += size;
    }
  }
  return { keptFiles: keep, removedFiles, bytes, removedBytes };
}

/**
 * A provisioned temporary folder at its task's close: what Google's clock
 * owns goes, then the folder is renamed into the task's kept folder as
 * `temp`. Answers whether it moved and its bytes.
 */
export async function keepTempFolder(options: {
  temp: string;
  outside: readonly string[];
  into: () => Promise<string>;
  trash: Trash;
}): Promise<{ moved: boolean; bytes: number }> {
  await dropOutsideWords(options.temp, options.outside, options.trash);
  const bytes = await sizeOf(options.temp);
  const into = await options.into();
  const moved = await renameUnlocking(options.temp, await freeKeptName(into, TEMP_DIR_NAME)).then(
    () => true,
    () => false,
  );
  return { moved, bytes };
}
