import { lstatSync, renameSync, type Stats, statSync, utimesSync } from "node:fs";
import { type FileHandle, open, readdir, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, sep } from "node:path";
import { HANDOVER_FILE_NAME } from "@shared/work";
import { crewStore, standsStore } from "../antigravity/antigravityHomes";
import type { RunningOutput } from "../jobs/jobManager";
import {
  fenceMarks,
  JsonLineScrub,
  type LegacyCalls,
  NEWLINE,
  type SavedEdit,
  type Scrubbed,
  type ScrubRule,
  scrubText,
  scrubValue,
} from "../storage/outsideDataScrub";
import { HANDOVER_IN_DIR_NAME } from "../tasks/handoverFiles";
import { placeFiles } from "./livePlaces";
import { namesIn, textFilesUnder } from "./textFiles";

/**
 * The files a saved conversation is kept in, and replacing what is due in
 * them (INF-952, INF-1094; docs/task-retention.md, "Words from outside"):
 * the pass on the home (`SavedOutsideData`) and a computer that runs work,
 * for the conversations it holds (`SessionHost`), read and write them the
 * same way.
 */

/** The Claude client's session id, as the app's copies are named (`SessionRecordStore`). */
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9-]*$/;

/**
 * One kind's words due in a pass, as plain data a computer that runs work
 * can be sent: everything its label fenced and read by `until` goes, and
 * `note` stands where it was.
 */
export type DueKind = { label: string; until: number; note: string };

/** The rule a pass replaces by: a span is due once its kind's `until` is past its read time. */
export function dueRule(kinds: readonly DueKind[]): ScrubRule {
  const byLabel = new Map(kinds.map((kind) => [kind.label, kind]));
  return {
    due: (label, at) => {
      const until = byLabel.get(label)?.until;
      return until !== undefined && at <= until;
    },
    note: (label) => byLabel.get(label)?.note ?? label,
    labels: [...byLabel.keys()],
  };
}

/**
 * Removes files from outside, by kept name, from a task's hand-over folder,
 * and answers each that stays with why, such as one open in another program
 * on Windows. One already gone counts as removed.
 */
export async function removeSavedFiles(
  dir: string,
  files: readonly string[],
): Promise<{ file: string; error: unknown }[]> {
  const stays: { file: string; error: unknown }[] = [];
  for (const file of files)
    try {
      await rm(join(dir, file), { force: true });
    } catch (error) {
      stays.push({ file, error });
    }
  return stays;
}

/**
 * The kept name of a hand-over file where a text says its path, as the
 * answer that saved it does (`saveDeliveredFile`). A name alone may be that
 * of a file someone handed the task, which a place only repeats. The folder
 * is matched before the name, not looked back for from it: a look back reads
 * a run of slashes again from each one, and any sender can write a run long
 * enough to hold the main thread for minutes.
 */
const NAMED_FILE = new RegExp(
  `[\\\\/]${HANDOVER_IN_DIR_NAME}[\\\\/]+(${HANDOVER_FILE_NAME.source.slice(1, -1)})`,
  "g",
);

/**
 * Removes the hand-over files that only due words name (`DueFound.named`),
 * before those words go. A ledger that began from an older copy may list
 * none of them (`OutsideReads.oweWhole`), and then these words alone say one
 * is there. So one that cannot be removed throws, for the next pass to find
 * it named again. One the ledger lists (`listed`) is left to its own days
 * there, which start over when the same file is saved again.
 */
export async function removeNamedFiles(
  dir: string,
  named: readonly string[],
  listed: readonly string[] = [],
): Promise<void> {
  const [stays] = await removeSavedFiles(
    dir,
    named.filter((file) => !listed.includes(file)),
  );
  if (stays) throw stays.error;
}

/**
 * A crewmate's saved conversation, by its task's folder: what the list of
 * live places names there, the record its session names when that lies
 * outside it, and the Claude client's own files for each Claude session the
 * folder holds a copy of, where that computer keeps a Claude client's files.
 */
export async function conversationFiles(
  conversation: { dir: string; token?: string },
  claude: ClaudeFiles | undefined,
): Promise<string[]> {
  const { dir, token } = conversation;
  const files = await placeFiles("task", dir, "conversation");
  if (token?.endsWith(".jsonl") && !files.includes(token) && isFile(token)) files.push(token);
  if (!claude) return files;
  const ids = new Set(sessionIdsIn(join(dir, "sessions")));
  if (token && SESSION_ID.test(token)) ids.add(token);
  for (const id of ids) files.push(...claude.filesOf(id));
  return files;
}

/**
 * Where the Claude client keeps a session: its transcript, and the folder
 * beside it with the outputs too long for the transcript and its helpers'
 * own transcripts. Each Claude account may keep its sessions in a folder of
 * its own, and a conversation moved between accounts leaves a copy in each,
 * so every folder is searched and every copy found. A pass lists the
 * client's folders once, a folder at a time with the main thread let go
 * between reads, rather than searching them for each session: they run to
 * thousands of project folders, and a first mate keeps a hundred sessions.
 */
export class ClaudeFiles {
  private constructor(private readonly index: ReadonlyMap<string, readonly string[]>) {}

  static async list(configDirs: readonly string[]): Promise<ClaudeFiles> {
    const index = new Map<string, string[]>();
    for (const configDir of configDirs) {
      const projects = join(configDir, "projects");
      for (const dir of await entriesAt(projects)) {
        for (const name of await entriesAt(join(projects, dir))) {
          if (!name.endsWith(".jsonl")) continue;
          const id = name.slice(0, -".jsonl".length);
          index.set(id, [...(index.get(id) ?? []), join(projects, dir, name)]);
        }
      }
    }
    return new ClaudeFiles(index);
  }

  filesOf(sessionId: string): string[] {
    return (this.index.get(sessionId) ?? []).flatMap((transcript) => [
      transcript,
      ...textFilesUnder(join(dirname(transcript), sessionId)),
    ]);
  }
}

async function entriesAt(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch {
    return [];
  }
}

function isFile(path: string): boolean {
  try {
    return lstatSync(path).isFile();
  } catch {
    return false;
  }
}

/** The Claude session ids the app holds copies of in a record folder. */
export function sessionIdsIn(dir: string): string[] {
  return namesIn(dir)
    .filter((name) => name.endsWith(".jsonl") && !name.endsWith(".served.jsonl"))
    .map((name) => basename(name, ".jsonl"))
    .filter((id) => SESSION_ID.test(id) && !id.includes("_"));
}

/**
 * How much of a saved file is read at a time. A first mate keeps gigabytes
 * of conversations, and what a read holds lies outside the JavaScript heap,
 * where it is let go only at a full collection: files read whole added
 * gigabytes to the app's memory within one pass.
 */
export const PIECE_BYTES = 1 << 20;

/**
 * A saved JSONL record's whole lines, a piece at a time, each with where it
 * starts in the record. Every piece is read into the same buffer, so one is
 * gone once the next is asked for; only a line longer than the buffer makes
 * it grow. A newline is a byte no UTF-8 character holds inside it, so each
 * piece decodes on its own. The text after the record's last newline is given
 * last, and only when nothing writes the record any more (`noWriter`):
 * otherwise it may be a line still being written.
 */
async function* linePieces(
  source: FileHandle,
  noWriter = false,
): AsyncGenerator<{ start: number; lines: Buffer }> {
  let held = Buffer.allocUnsafe(PIECE_BYTES);
  let filled = 0;
  let start = 0;
  for (;;) {
    if (filled === held.length) held = Buffer.concat([held], held.length * 2);
    const { bytesRead } = await source.read(held, filled, held.length - filled, start + filled);
    if (bytesRead === 0) break;
    const newline = held.subarray(filled, filled + bytesRead).lastIndexOf(NEWLINE);
    const whole = filled + newline + 1;
    filled += bytesRead;
    if (newline === -1) continue;
    yield { start, lines: held.subarray(0, whole) };
    held.copyWithin(0, whole, filled);
    start += whole;
    filled -= whole;
  }
  if (noWriter && filled > 0) yield { start, lines: held.subarray(0, filled) };
}

/** Whether a text file holds one of these marks, wherever a piece of it ends. */
async function holdsMark(source: FileHandle, marks: readonly string[]): Promise<boolean> {
  const overlap = Math.max(0, ...marks.map((mark) => mark.length - 1));
  const held = Buffer.allocUnsafe(overlap + PIECE_BYTES);
  let kept = 0;
  for (let position = 0; ; ) {
    const { bytesRead } = await source.read(held, kept, PIECE_BYTES, position);
    if (bytesRead === 0) return false;
    const text = held.subarray(0, kept + bytesRead);
    if (marks.some((mark) => text.includes(mark))) return true;
    position += bytesRead;
    kept = Math.min(overlap, text.length);
    held.copyWithin(0, text.length - kept, text.length);
  }
}

/** Whether a saved file holds one of these texts; one that cannot be read may, so it answers that it does. */
export async function mayHold(file: string, texts: readonly string[]): Promise<boolean> {
  const source = await open(file).catch(() => undefined);
  if (!source) return true;
  try {
    return await holdsMark(source, texts);
  } catch {
    return true;
  } finally {
    await source.close();
  }
}

/** A saved text file other than a JSONL record, with its due words replaced. */
function scrubFile(file: string, content: string, rule: ScrubRule, at: number): Scrubbed<string> {
  if (extname(file) === ".json") {
    try {
      const done = scrubValue(JSON.parse(content), rule, at);
      return done.replaced
        ? { value: JSON.stringify(done.value), replaced: done.replaced }
        : { value: content, replaced: 0 };
    } catch {
      // Not JSON after all: its text, as written.
    }
  }
  return scrubText(content, rule, at);
}

/** What is due in an open file, in the order it stands there. */
async function* dueEdits(
  file: string,
  source: FileHandle,
  rule: ScrubRule,
  legacy: readonly LegacyCalls[],
  at: number,
): AsyncGenerator<SavedEdit> {
  if (extname(file) === ".jsonl") {
    const scrub = new JsonLineScrub(rule, at, legacy);
    for await (const { start, lines } of linePieces(source, rule.noWriter))
      yield* scrub.edits(lines, start);
    return;
  }
  // A passage may run over any number of a text's lines, so one that holds a mark is read whole.
  if (!(await holdsMark(source, fenceMarks(rule)))) return;
  const bytes = await source.readFile();
  const done = scrubFile(file, bytes.toString("utf8"), rule, at);
  if (done.replaced > 0)
    yield { from: 0, to: bytes.length, text: done.value, replaced: done.replaced };
}

/**
 * How much text a pass keeps for the rewrite, over the files of one
 * conversation it found something due in before letting it go. It keeps
 * only the lines that change, so this holds thousands of them; a delete can
 * find every file due at once, and the app's memory holds only so many.
 */
const KEPT_WRITES_MAX_BYTES = 16 * 1024 * 1024;

/** What a pass may still keep of what it would write, for one conversation's files. */
type KeptWrites = { bytes: number };

function keptWrites(): KeptWrites {
  return { bytes: KEPT_WRITES_MAX_BYTES };
}

/**
 * A file a pass found something due in: what takes the place of it, when
 * the pass could keep it, and the file's size and change time when read.
 * `writeDue` writes what was kept only while the file is still that size
 * and time.
 */
export type DueFile = {
  file: string;
  edits?: readonly SavedEdit[];
  replaced: number;
  size: number;
  mtimeMs: number;
};

/** What a read answers, or undefined for a file gone since it was listed; any other fault is thrown. */
async function unlessGone<T>(read: Promise<T>): Promise<T | undefined> {
  try {
    return await read;
  } catch (error) {
    if (isGone(error)) return undefined;
    throw error;
  }
}

function isGone(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}

/**
 * What is due in a file, read without changing it; undefined when nothing
 * is. What takes its place is kept while `kept` has room for it. Throws for
 * a file it could not read, which may hold something due.
 */
export async function dueIn(
  file: string,
  rule: ScrubRule,
  legacy: readonly LegacyCalls[],
  since: number | undefined,
  kept?: KeptWrites,
): Promise<DueFile | undefined> {
  const read = await readFor(file, rule, legacy, since, kept);
  return read && read.replaced > 0 ? read : undefined;
}

/** `dueIn` for a file whatever it holds; undefined for one last written before `since` or gone. */
async function readFor(
  file: string,
  rule: ScrubRule,
  legacy: readonly LegacyCalls[],
  since: number | undefined,
  kept: KeptWrites | undefined,
): Promise<DueFile | undefined> {
  const facts = await unlessGone(stat(file));
  if (!facts || (since !== undefined && facts.mtimeMs < since)) return undefined;
  const source = await unlessGone(open(file));
  if (!source) return undefined;
  try {
    let replaced = 0;
    let edits: SavedEdit[] | undefined = [];
    let room = kept?.bytes ?? 0;
    for await (const edit of dueEdits(file, source, rule, legacy, facts.mtimeMs)) {
      replaced += edit.replaced;
      room -= Buffer.byteLength(edit.text);
      if (room < 0) edits = undefined;
      edits?.push(edit);
    }
    if (kept && edits) kept.bytes = room;
    return {
      file,
      ...(edits ? { edits } : {}),
      replaced,
      size: facts.size,
      mtimeMs: facts.mtimeMs,
    };
  } finally {
    await source.close();
  }
}

/**
 * What is due in a conversation's files. `unread` says why each file that
 * could not be read was not: the others still go, and the caller never takes
 * that conversation for clean but reads it again later. `named` holds the
 * hand-over files that due words name, as an answer that saved one does, and
 * no words that stay: the same file saved again keeps its one kept name.
 */
export type DueFound = { due: DueFile[]; unread: string[]; named: string[] };

/** What `read` finds due by `rule` in each file, which share the room for what a pass keeps. */
async function eachDue(
  files: readonly string[],
  rule: ScrubRule,
  read: (
    file: string,
    rule: ScrubRule,
    kept: KeptWrites,
    stay: Set<string>,
  ) => Promise<DueFile | undefined>,
): Promise<DueFound> {
  const found = { due: [] as DueFile[], unread: [] as string[] };
  const named = new Set<string>();
  const stays = new Set<string>();
  const kept = keptWrites();
  for (const file of files) {
    // What words that stay in this file name, apart from the others' for `ClearedFiles`.
    const stay = new Set<string>();
    const naming: ScrubRule = {
      ...rule,
      due: (label, at, words) => {
        const due = rule.due(label, at, words);
        for (const [, name = ""] of words?.matchAll(NAMED_FILE) ?? [])
          (due ? named : stay).add(name);
        return due;
      },
    };
    try {
      const due = await read(file, naming, kept, stay);
      if (due) found.due.push(due);
    } catch (error) {
      found.unread.push(error instanceof Error ? error.message : String(error));
    }
    for (const name of stay) stays.add(name);
  }
  return { ...found, named: [...named].filter((name) => !stays.has(name)) };
}

/** What is due in a conversation's files, as `dueIn` finds it in each. */
export function dueAmong(
  files: readonly string[],
  rule: ScrubRule,
  legacy: readonly LegacyCalls[],
): Promise<DueFound> {
  return eachDue(files, rule, (file, naming, kept) => dueIn(file, naming, legacy, undefined, kept));
}

/**
 * Whether a command still running printed something due. Its file has a
 * writer until it ends, and only then does what it holds reach its
 * conversation, so both are looked at again once it has.
 */
export async function dueInRunning(
  running: readonly RunningOutput[],
  rule: ScrubRule,
  legacy: readonly LegacyCalls[],
  at: number,
): Promise<boolean> {
  for (const { text, file } of running) {
    if (scrubText(text, rule, at).replaced > 0) return true;
    if (file && (await dueIn(file, rule, legacy, undefined))) return true;
  }
  return false;
}

/**
 * The files one visit to a conversation read and found nothing due in, kept
 * until a visit finishes it: a visit that could not, because a turn came
 * meanwhile, is tried again within a minute, and each try would read a
 * first mate's gigabytes again. The next try opens a file only when it
 * changed since or something left in it has come due. It holds no words,
 * only each file's size and change time, when the earliest words left in it
 * were read, and which hand-over files they name (`DueFound.named`). A file
 * that could not be read is never one of them.
 */
export class ClearedFiles {
  private asked = "";
  private readonly files = new Map<
    string,
    { size: number; mtimeMs: number; left: number; stay: ReadonlySet<string> }
  >();

  /** What is due in a conversation's files, those last written before `since` left out. */
  async dueIn(
    files: readonly string[],
    {
      kinds,
      legacy,
      noWriter = false,
    }: { kinds: readonly DueKind[]; legacy: readonly LegacyCalls[]; noWriter?: boolean },
    since: number | undefined,
  ): Promise<DueFound> {
    const rule: ScrubRule = { ...dueRule(kinds), noWriter };
    // Another kind of words, another name for the calls that fetched them, or a last line a writer
    // was still on was not looked for.
    const asked = JSON.stringify([rule.labels, legacy, noWriter]);
    if (asked !== this.asked) this.files.clear();
    this.asked = asked;
    const until = Math.max(...kinds.map((kind) => kind.until));
    return eachDue(files, rule, async (file, naming, kept, stay) => {
      const cleared = await this.stillClear(file, until);
      if (cleared) {
        for (const name of cleared.stay) stay.add(name);
        return undefined;
      }
      let left = Number.POSITIVE_INFINITY;
      const noting: ScrubRule = {
        ...naming,
        due: (label, at, words) => {
          if (naming.due(label, at, words)) return true;
          if (rule.labels?.includes(label)) left = Math.min(left, at);
          return false;
        },
      };
      const read = await readFor(file, noting, legacy, since, kept);
      if (!read || read.replaced > 0) return read;
      this.files.set(file, { size: read.size, mtimeMs: read.mtimeMs, left, stay });
      return undefined;
    });
  }

  private async stillClear(
    file: string,
    until: number,
  ): Promise<{ stay: ReadonlySet<string> } | undefined> {
    const cleared = this.files.get(file);
    if (!cleared) return undefined;
    const facts = cleared.left > until ? await stat(file).catch(() => undefined) : undefined;
    if (facts?.size === cleared.size && facts.mtimeMs === cleared.mtimeMs) return cleared;
    this.files.delete(file);
    return undefined;
  }
}

/**
 * Whether the Antigravity program's own store in a conversation's record
 * goes with its due words, and which of its due files are then left to
 * write. The store's databases hold what the conversation read and are
 * never opened (docs/antigravity-client.md), so it goes on what is known
 * around it: `named`, the ledger says due words reached it, or some were
 * found due in the conversation's text. `outputs`, saved beside the
 * conversation, say nothing of it: one can stay due for passes after the
 * store went, and would take the next store for nothing.
 */
export async function storeDue(
  recordDir: string,
  due: readonly DueFile[],
  named: boolean,
  outputs: ReadonlySet<string>,
): Promise<{ store: string | undefined; due: readonly DueFile[] }> {
  const store = crewStore(recordDir);
  const told = named || due.some(({ file }) => !outputs.has(file));
  if (!told || !(await standsStore(store))) return { store: undefined, due };
  return { store, due: due.filter(({ file }) => !file.startsWith(store + sep)) };
}

/**
 * Write a file again with what is due replaced, keeping its mode and its
 * times. Answers how many it replaced; throws when the file could not be
 * read, or was written again each time its replacement was, so its caller
 * asks again later.
 */
export async function rewrite(
  file: string,
  rule: ScrubRule,
  legacy: readonly LegacyCalls[],
): Promise<number> {
  const found = await dueIn(file, rule, legacy, undefined, keptWhole());
  if (!found) return 0;
  const done = await writeDue([found], rule, legacy);
  if (!done.finished)
    throw new Error(`${basename(file)} was written again each time its due words were`);
  return done.replaced;
}

/** Room for everything that changes in a file: what reads it this way holds one file's at a time. */
function keptWhole(): KeptWrites {
  return { bytes: Number.POSITIVE_INFINITY };
}

/**
 * What writing a conversation's due files came to: how many it replaced and
 * in which files, and whether it finished them, which it has not when a
 * turn held the conversation at the check (`writeDue`'s `held`) or a file
 * was written again each time its replacement was.
 */
export type DueWritten = { replaced: number; changed: string[]; finished: boolean };

/** How many times a file written while its replacement was is read and written again in one pass. */
const WRITE_ROUNDS = 3;

/**
 * Write the files `dueIn` found something due in with it replaced, keeping
 * their mode and their times. Each replacement is written beside its file
 * first, a piece at a time with the main thread let go between pieces: from
 * what `dueIn` kept while the file is still the size and change time it was
 * read at, and otherwise from the file read again. Then `held` is asked, and
 * from it to the last rename only each file's size and change time are read
 * and the files renamed into place, so no turn opens one between the check
 * and its rename. A file written since its replacement was read is left as it is
 * and read again, so nothing a writer added is lost.
 */
export async function writeDue(
  due: readonly DueFile[],
  rule: ScrubRule,
  legacy: readonly LegacyCalls[],
  held: () => boolean = () => false,
): Promise<DueWritten> {
  const done: DueWritten = { replaced: 0, changed: [], finished: false };
  // A file listed twice, as when two login folders name one folder, has one replacement beside it.
  const once = new Map(due.map((read) => [read.file, read]));
  let pending: { file: string; read?: DueFile }[] = [...once].map(([file, read]) => ({
    file,
    read,
  }));
  for (let round = 0; round < WRITE_ROUNDS && pending.length > 0; round += 1) {
    const staged: Staged[] = [];
    const again: string[] = [];
    try {
      for (const { file, read } of pending) {
        const next = await stage(file, read, rule, legacy);
        if (next) staged.push(next);
      }
      // From here to the last rename nothing yields, so no turn opens these files between them.
      if (held()) return done;
      for (const next of staged) {
        const placed = place(next);
        if (placed === undefined) again.push(next.file);
        else if (placed > 0) {
          done.replaced += placed;
          done.changed.push(next.file);
        }
      }
    } finally {
      // What was renamed into place is gone from beside its file already.
      await Promise.all(staged.map(({ temp }) => rm(temp, { force: true })));
    }
    pending = again.map((file) => ({ file }));
  }
  done.finished = pending.length === 0;
  return done;
}

/**
 * A due file's replacement, written beside it, with the size and change
 * time of the file it was read from.
 */
type Staged = { file: string; temp: string; replaced: number; size: number; mtimeMs: number };

/**
 * Write a file's replacement beside it: what `read` kept, while the file is
 * still as it was read, and otherwise the file read and replaced again.
 */
async function stage(
  file: string,
  read: DueFile | undefined,
  rule: ScrubRule,
  legacy: readonly LegacyCalls[],
): Promise<Staged | undefined> {
  const facts = await unlessGone(stat(file));
  if (!facts) return undefined;
  const found =
    read?.edits && facts.size === read.size && facts.mtimeMs === read.mtimeMs
      ? read
      : await dueIn(file, rule, legacy, undefined, keptWhole());
  if (!found?.edits) return undefined;
  const source = await unlessGone(open(file));
  if (!source) return undefined;
  const temp = `${file}.${process.pid}.outside`;
  try {
    await writeFile(temp, withEdits(source, found.edits), { mode: facts.mode & 0o777 });
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  } finally {
    await source.close();
  }
  return { file, temp, replaced: found.replaced, size: found.size, mtimeMs: found.mtimeMs };
}

/**
 * A file's bytes from its start, each edit's text in place of what it
 * replaces, a piece at a time. A file cut shorter since it was read ends
 * there: `place` leaves it as it is.
 */
async function* withEdits(
  source: FileHandle,
  edits: readonly SavedEdit[],
): AsyncGenerator<Buffer | string> {
  const piece = Buffer.allocUnsafe(PIECE_BYTES);
  let position = 0;
  const end = { from: Number.POSITIVE_INFINITY, to: Number.POSITIVE_INFINITY, text: "" };
  for (const { from, to, text } of [...edits, end]) {
    while (position < from) {
      const length = Math.min(piece.length, from - position);
      const { bytesRead } = await source.read(piece, 0, length, position);
      if (bytesRead === 0) return;
      yield piece.subarray(0, bytesRead);
      position += bytesRead;
    }
    yield text;
    position = to;
  }
}

/**
 * Put a replacement in its file's place while the file is still the size
 * and change time it was read at, keeping the file's times: only the file's
 * facts are read and nothing yields. Answers how many it replaced, 0 for a
 * file gone since, or undefined for one written since or not to be read now.
 * The times stay because readers pick the live copy of a Claude
 * conversation, left in several login folders, by the one written last
 * (`carryTranscript`, `newestClientTranscript`): a scrub that dated a frozen
 * copy now would make it win over the conversation's live copy.
 */
function place(staged: Staged): number | undefined {
  let facts: Stats;
  try {
    facts = statSync(staged.file);
  } catch (error) {
    return isGone(error) ? 0 : undefined;
  }
  if (facts.size !== staged.size || facts.mtimeMs !== staged.mtimeMs) return undefined;
  renameSync(staged.temp, staged.file);
  utimesSync(staged.file, facts.atime, facts.mtime);
  return staged.replaced;
}
