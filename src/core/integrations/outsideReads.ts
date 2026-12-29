import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { LeftCopy } from "./leftCopies";

/**
 * Where fenced words from outside went, and when (INF-952;
 * docs/task-retention.md, "Words from outside"): for each conversation that
 * received some - a task's, or the first mate's - the hours in which it did.
 * The pass that replaces due words reads only those conversations, once an
 * hour's words are all due, so it never walks every saved session to find
 * them. It holds no words, only who and when, the files from outside saved
 * into a task's hand-over folder (by kept name, kind and time), the
 * last delete of every kind's words read before it, and each kind's own
 * last delete: a row of that kind removed, or a delete that named the kind.
 *
 * One file, `userData/integrations/outside-reads.json`, 0600 in a 0700
 * folder, written whole. An unreadable file reads as empty: what it named
 * still goes when the captain deletes everything.
 */

const FILE = "outside-reads.json";

/** One hour, the grain the ledger counts in: words go at most this long after they are due. */
export const READ_HOUR_MS = 60 * 60 * 1000;

/** The first mate's conversation; every other key is a task's id. */
export const FIRSTMATE_READER = "firstmate";

/** Words in a store whose kind no ledger kept: due with whichever kind is. */
const UNKNOWN_KIND = "";

/**
 * What the last pass over the first mate's `overflow/` folder left there
 * (`OverflowWords`): the kinds it looked for, the moment it covers every
 * change up to, and for each file it left some words in, when the earliest
 * of each kind were read.
 */
const overflowReadSchema = z.object({
  kinds: z.array(z.string()),
  since: z.number(),
  left: z.record(z.string(), z.record(z.string(), z.number())),
});
export type OverflowRead = z.infer<typeof overflowReadSchema>;

const fileSchema = z.object({
  /** The last delete of every kind: everything read before it is due. */
  deleteBefore: z.number().nullable(),
  /** Each kind's last delete by its label, from a removed row or a delete naming the kind: its words read before it are due. */
  deleteBeforeOf: z.record(z.string().min(1).max(64), z.number()).default({}),
  /** The copies of task folders on computers their tasks left (`LeftCopy`) that `hours` and `files` already follow, by key. */
  left: z.array(z.string()).default([]),
  /** Each conversation's hours (`at / READ_HOUR_MS`, floored) that hold words not yet replaced. */
  hours: z.record(z.string().min(1).max(64), z.array(z.number().int().nonnegative())),
  /** Each task's files from outside in its hand-over folder: kept name, its kind's label, and when. */
  files: z
    .record(
      z.string().min(1).max(64),
      z.array(z.object({ file: z.string().min(1).max(255), label: z.string(), at: z.number() })),
    )
    .default({}),
  /**
   * When the earliest words of each kind the Antigravity program's store of
   * a conversation may hold were read, by the kind's label, to the moment, so
   * words read just after a delete are told from those before it; empty once
   * it went or there was none (`storeWent`). Absent in a ledger an earlier
   * version wrote, whose first hour says it, of a kind not known (`UNKNOWN_KIND`).
   */
  storeReads: z
    .record(z.string().min(1).max(64), z.record(z.string().max(64), z.number()))
    .default({}),
  /** Whether the conversations cleaned before their stores went too were looked for, once. */
  storesOwed: z.boolean().default(false),
  /**
   * The computers whose tasks' saved outputs were put in line once
   * (`readOutputs`), by device id; this one's is empty.
   */
  outputsRead: z.array(z.string().max(128)).default([]),
  /**
   * Conversations that may hold words no hour here names, each to be read
   * whole once everything read before `at` is due (`oweWhole`). Absent in a
   * ledger an earlier version wrote.
   */
  wholeReads: z.array(z.object({ at: z.number(), readers: z.array(z.string()) })).optional(),
  overflow: overflowReadSchema.optional(),
});

/** One file from outside a task's hand-over folder holds (`OutsideReads.saved`). */
export type OutsideFile = { file: string; label: string; at: number };
type LedgerFile = z.infer<typeof fileSchema>;
type WholeRead = NonNullable<LedgerFile["wholeReads"]>[number];

/** The ledger's file in the first mate's `integrations/` folder. */
export const outsideReadsFile = (root: string): string => join(root, FILE);

function ledgerIn(file: string): LedgerFile {
  try {
    return fileSchema.parse(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return fileSchema.parse({ deleteBefore: null, hours: {}, wholeReads: [] });
  }
}

const ledgerText = (state: LedgerFile): string => `${JSON.stringify(state)}\n`;

/**
 * What the ledger in `file` says once the first mate it came with lives on
 * `computer`, whose tasks are its own from then on (docs/devices.md, "The
 * work already there"). The mark for its own computer spoke of the one it
 * left, so it stays only where `computer`'s saved outputs were read too:
 * otherwise the next sweep reads them. One that took over (`tookOver`) began
 * from a copy, which may lack the last hours the one before it noted while
 * the computers that kept working hold the words. Undefined when it stays as
 * it is.
 */
export function ledgerArrivedOn(
  file: string,
  computer: string,
  tookOver?: WholeRead,
): string | undefined {
  const state = ledgerIn(file);
  const read = new Set(state.outputsRead);
  if (!read.delete(computer)) read.delete("");
  if (!tookOver && read.size === state.outputsRead.length) return undefined;
  return ledgerText({
    ...state,
    outputsRead: [...read],
    ...(tookOver ? { wholeReads: [...(state.wholeReads ?? []), tookOver] } : {}),
  });
}

export class OutsideReads {
  private state: LedgerFile;

  constructor(private readonly root: string) {
    this.state = ledgerIn(outsideReadsFile(root));
  }

  /** Words of the kind `label` names reached a conversation at `at`. */
  note(reader: string, at: number, label: string): void {
    const inStore = this.inStore(reader);
    const first = inStore[label] === undefined;
    if (first) this.state.storeReads[reader] = { ...inStore, [label]: at };
    if (this.addHour(reader, Math.floor(at / READ_HOUR_MS)) || first) this.write();
  }

  /**
   * A pass could not finish this conversation (it was working), or settled it
   * without files that came since (`SavedOutsideData.readAgain`): the next
   * sweep looks at every file of it, whatever their age, and opens those the
   * pass did not already find clear (`ClearedFiles`).
   */
  retry(reader: string): void {
    if (this.addHour(reader, 0)) this.write();
  }

  private addHour(reader: string, hour: number): boolean {
    const hours = this.state.hours[reader] ?? [];
    if (hours.includes(hour)) return false;
    this.state.hours[reader] = [...hours, hour].sort((a, b) => a - b);
    return true;
  }

  /**
   * Whether words now due, each kind's by its own `until`, may be in the
   * store a conversation has now, by what reached the conversation alone:
   * the store is another program's, and is never read.
   */
  mayBeInStore(
    reader: string,
    kinds: readonly { readonly label: string; readonly until: number }[],
  ): boolean {
    const latest = Math.max(...kinds.map((kind) => kind.until));
    return Object.entries(this.inStore(reader)).some(
      ([label, at]) => at <= (kinds.find((kind) => kind.label === label)?.until ?? latest),
    );
  }

  private inStore(reader: string): Record<string, number> {
    const known = this.state.storeReads[reader];
    if (known) return known;
    const hour = this.state.hours[reader]?.find((entry) => entry > 0);
    return hour === undefined ? {} : { [UNKNOWN_KIND]: hour * READ_HOUR_MS };
  }

  /** A conversation has no store that holds what it read until now, so a later pass leaves its next one be. */
  storeWent(reader: string): void {
    if (Object.keys(this.inStore(reader)).length === 0) return;
    this.state.storeReads[reader] = {};
    this.write();
  }

  /** Whether `oweStores` ran. */
  storesWereOwed(): boolean {
    return this.state.storesOwed;
  }

  /**
   * These conversations lost their due words before their stores went too,
   * so no hour names those: each has one from now on, long due.
   */
  oweStores(readers: readonly string[]): void {
    for (const reader of readers) {
      this.state.storeReads[reader] = { ...this.inStore(reader), [UNKNOWN_KIND]: READ_HOUR_MS };
      this.addHour(reader, 1);
    }
    this.state.storesOwed = true;
    this.write();
  }

  /**
   * Puts in line the conversations owed a whole read (`wholeReads`) once
   * everything read before then is due. An earlier version noted no hour for
   * a place's words in a refusal, so its ledger owes one of each of
   * `readers`, from the first sweep after it. Hour 0 says nothing of the
   * Antigravity program's store, which goes only on what is known of it.
   */
  oweWhole(now: number, cutoff: number, readers: () => string[]): void {
    const reads = this.state.wholeReads ?? [{ at: now, readers: readers() }];
    const later = reads.filter(({ at }) => at > cutoff);
    if (this.state.wholeReads?.length === later.length) return;
    for (const reader of reads.flatMap((read) => (read.at > cutoff ? [] : read.readers)))
      this.addHour(reader, 0);
    this.state.wholeReads = later;
    this.write();
  }

  /** Whether a computer's tasks had their saved outputs put in line (`readOutputs`). */
  outputsWereRead(computer: string): boolean {
    return this.state.outputsRead.includes(computer);
  }

  /**
   * These tasks of a computer may still hold saved outputs nobody looked
   * through: the pass once read conversations alone, and settled what it
   * found due in them, so no hour here names those outputs. The next sweep
   * reads every file of each task, once for that computer.
   */
  readOutputs(computer: string, tasks: readonly string[]): void {
    for (const task of tasks) this.addHour(task, 0);
    this.state.outputsRead = [...this.state.outputsRead, computer];
    this.write();
  }

  /** What the last pass over the overflow folder left there; undefined before the first. */
  overflow(): OverflowRead | undefined {
    return this.state.overflow;
  }

  keepOverflow(read: OverflowRead): void {
    this.state.overflow = read;
    this.write();
  }

  /** A file from outside was saved into a task's hand-over folder at `at`. */
  saved(reader: string, file: string, label: string, at: number): void {
    const files = (this.state.files[reader] ?? []).filter((entry) => entry.file !== file);
    this.state.files[reader] = [...files, { file, label, at }];
    this.write();
  }

  filesOf(reader: string): readonly OutsideFile[] {
    return this.state.files[reader] ?? [];
  }

  /** These files are gone from the task's hand-over folder. */
  removed(reader: string, files: readonly string[]): void {
    const kept = this.state.files[reader];
    if (!kept || files.length === 0) return;
    const left = kept.filter((entry) => !files.includes(entry.file));
    if (left.length) this.state.files[reader] = left;
    else delete this.state.files[reader];
    this.write();
  }

  /**
   * A task's files from outside now due: each by its own kind's moment in
   * `ofKind`, or `cutoff`. A file one kind's delete could not remove is due
   * at once, however long another kind's words still stay.
   */
  dueFiles(
    reader: string,
    cutoff: number,
    ofKind: ReadonlyMap<string, number> = new Map(),
  ): string[] {
    return this.filesOf(reader)
      .filter((entry) => entry.at <= (ofKind.get(entry.label) ?? cutoff))
      .map((entry) => entry.file);
  }

  /** Every conversation holding an hour whose words were all read by `cutoff`, or a file now due (`dueFiles`). */
  due(cutoff: number, ofKind?: ReadonlyMap<string, number>): string[] {
    const readers = new Set(
      Object.entries(this.state.hours)
        .filter(([, hours]) => hours.some((hour) => (hour + 1) * READ_HOUR_MS <= cutoff))
        .map(([reader]) => reader),
    );
    for (const reader of Object.keys(this.state.files))
      if (this.dueFiles(reader, cutoff, ofKind).length > 0) readers.add(reader);
    return [...readers];
  }

  /** The earliest moment in a conversation's due hours, so a pass reads only files written since. */
  earliestDue(reader: string, cutoff: number): number | undefined {
    const hour = this.state.hours[reader]?.find((entry) => (entry + 1) * READ_HOUR_MS <= cutoff);
    return hour === undefined ? undefined : hour * READ_HOUR_MS;
  }

  /** A pass replaced everything read by `cutoff` in this conversation. */
  settle(reader: string, cutoff: number): void {
    const hours = this.state.hours[reader];
    if (!hours) return;
    const left = hours.filter((hour) => (hour + 1) * READ_HOUR_MS > cutoff);
    if (left.length === hours.length) return;
    if (left.length) this.state.hours[reader] = left;
    else {
      delete this.state.hours[reader];
      delete this.state.storeReads[reader];
    }
    this.write();
  }

  /**
   * Copies of a task's folder on computers it left are read as conversations
   * of their own from here on, each starting with every hour and file still
   * listed for the task. Hour 0 with them has the first read take the whole
   * copy: what a version that followed none settled for the task may be due there.
   */
  followLeft(copies: readonly LeftCopy[]): void {
    const fresh = copies.filter(({ key }) => !this.state.left.includes(key));
    if (fresh.length === 0) return;
    for (const { key, taskId } of fresh) {
      this.state.hours[key] = [...new Set([0, ...(this.state.hours[taskId] ?? [])])];
      const files = this.state.files[taskId];
      if (files) this.state.files[key] = [...files];
    }
    this.state.left.push(...fresh.map(({ key }) => key));
    this.write();
  }

  /** Every followed copy not in `copies` is gone from its computer. */
  keepLeft(copies: readonly LeftCopy[]): void {
    const keys = new Set(copies.map(({ key }) => key));
    const gone = this.state.left.filter((key) => !keys.has(key));
    if (gone.length === 0) return;
    for (const key of gone) {
      delete this.state.hours[key];
      delete this.state.files[key];
    }
    this.state.left = this.state.left.filter((key) => keys.has(key));
    this.write();
  }

  /** A conversation that no longer exists. */
  forget(reader: string): void {
    if (!(reader in this.state.hours) && !(reader in this.state.files)) return;
    delete this.state.hours[reader];
    delete this.state.files[reader];
    delete this.state.storeReads[reader];
    this.write();
  }

  /** The moment before which a kind's words are due by a delete: the captain's, or the kind's own, whichever is later. */
  deleteBefore(label?: string): number | null {
    const own = label === undefined ? undefined : this.state.deleteBeforeOf[label];
    if (own === undefined) return this.state.deleteBefore;
    return Math.max(own, this.state.deleteBefore ?? own);
  }

  /** Delete everything read before `at`: of one kind, by its label, or of every kind. */
  setDeleteBefore(at: number, label?: string): void {
    if (label === undefined) this.state.deleteBefore = Math.max(at, this.state.deleteBefore ?? 0);
    else this.state.deleteBeforeOf[label] = Math.max(at, this.state.deleteBeforeOf[label] ?? 0);
    this.write();
  }

  /** Write whole, never readable by anyone else even mid-write. */
  private write(): void {
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    const file = outsideReadsFile(this.root);
    const temp = `${file}.${process.pid}.tmp`;
    writeFileSync(temp, ledgerText(this.state), { mode: 0o600 });
    renameSync(temp, file);
  }
}
