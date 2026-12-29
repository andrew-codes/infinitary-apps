import {
  constants,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { type FileHandle, open } from "node:fs/promises";
import { join } from "node:path";
import { HOME } from "@shared/deviceNames";
import { type InvokeRequest, invokeContract, type WorkInvokeChannel } from "@shared/ipc";
import { requestRepeatsSafely } from "@shared/work";
import { z } from "zod";
import { CHANGE_RECOVERY, changeRecoveryCheck } from "../session/workRecovery";
import { AppendLog, type LineSpot, lineAt } from "../storage/appendLog";
import { AwayFile } from "../storage/awayFile";

/**
 * What the home keeps of one task's conversation on a computer that runs
 * work, in `crewmates/<task>/placed/` (docs/helper.md, "Work requests"):
 *
 * - `calls.jsonl`, each callback's answer or refusal, kept before it is
 *   returned, so a callback asked again after a drop is answered from here,
 *   read back from the file: memory holds only where each one sits;
 * - `begun.jsonl`, each non-repeatable change's call id, synced to disk
 *   before the change, so a cut answer never repeats its effect;
 * - `state.json`, the newest event kept for good and the newest turn's end,
 *   saved at every model turn's end and synced, after what it covers.
 *
 * A line a quit cut short in either log was never answered or begun: it is
 * read as absent (`AppendLog`). All three are written and synced off the main
 * thread, so a change waits for its mark, an answer for its line and what a
 * computer is told is kept for its place, and the window waits for none of them.
 */

/** One callback answered, as `calls.jsonl` keeps it. */
export type CallLine = {
  callId: string;
  channel: string;
  /** The newest event the home had taken in when it answered. */
  after: number;
  answer?: unknown;
  error?: string;
  /**
   * A report's words, which a restart here gives its turn again, and the review verdict its
   * crewmate knew when it made it (`TaskRuntime.explicitHeard`): null for none. A line kept
   * before `heard` was kept has none, and is replayed as knowing none.
   */
  report?: { text: string; summary?: string; declared?: unknown; heard?: number | null };
};

const keptStateSchema = z.object({
  kept: z.number().int().nonnegative(),
  ended: z.number().int().nonnegative(),
});
type Place = z.infer<typeof keptStateSchema>;

/** The place `read` finds; none kept before the first, or where the file holds no whole one. */
function placeOf(read: () => string): Place {
  try {
    return keptStateSchema.parse(JSON.parse(read()));
  } catch {
    return { kept: 0, ended: 0 };
  }
}

/** Longer than any place two whole numbers make, and shorter than a disk's sector. */
const PLACE_BYTES = 64;

/**
 * `state.json`, saved by one write over the whole place before it. A stop
 * leaves one place or the other, never part of each, since a disk writes a
 * sector whole. The file grows no longer, so the save seldom waits for a sync
 * under way on that disk; making a new file and renaming it waits for each
 * one, and a crash during that wait finds the older place.
 *
 * What a place covers is on the disk before the place is written: one that
 * outlived a power cut its events did not would have them skipped for good.
 */
class PlaceFile extends AwayFile {
  /** The place asked last, which every save waiting for its turn then writes. */
  private asked: Place | undefined;
  /** The `kept` of the newest place on the disk; undefined until this run has synced one. */
  private kept: number | undefined;

  constructor(
    file: string,
    mode: number,
    /** Resolves once everything taken in before it is asked is on the disk. */
    private readonly covered: () => Promise<void>,
  ) {
    super(file, mode);
  }

  /** Resolves once this place, or one asked after it, is on the disk. */
  save(place: Place): Promise<void> {
    this.asked = place;
    return this.inTurn(async () => {
      const { asked } = this;
      // A save whose turn came before this one's wrote it.
      if (!asked) return;
      await this.covered();
      const { kept, ended } = asked;
      const handle = await this.openAway(constants.O_WRONLY | constants.O_CREAT);
      try {
        await handle.writeFile(`${JSON.stringify({ kept, ended }).padEnd(PLACE_BYTES - 1)}\n`);
        await handle.sync();
      } finally {
        await handle.close();
      }
      this.kept = kept;
      if (this.asked === asked) this.asked = undefined;
    });
  }

  /**
   * The `kept` of the newest place on the disk. The one an earlier run left is
   * synced first, after what it covers: that run may have crashed with either
   * only written.
   */
  keptOnDisk(): Promise<number> {
    return this.inTurn(async () => {
      if (this.kept !== undefined) return this.kept;
      let handle: FileHandle;
      try {
        handle = await open(this.file, "r+");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
        throw error;
      }
      try {
        await this.covered();
        await handle.sync();
        const place = await handle.readFile("utf8");
        this.kept = placeOf(() => place).kept;
        return this.kept;
      } finally {
        await handle.close();
      }
    });
  }
}

const callLineSchema = z.object({
  callId: z.string(),
  channel: z.string(),
  after: z.number().int().nonnegative(),
  answer: z.unknown().optional(),
  error: z.string().optional(),
  report: z
    .object({
      text: z.string(),
      summary: z.string().optional(),
      declared: z.unknown().optional(),
      heard: z.number().nullable().optional(),
    })
    .optional(),
});

export type BrowserRevocation = { device: string; token: string; pageUnknown?: true };

/**
 * Where a kept answer's line sits, and the event it was answered after. A
 * task's answers hold what its crewmate's commands read, whole - folder
 * listings, task records, files - so one long conversation's run to tens of
 * megabytes. Held parsed, they take about 1.6 times their size in the script
 * heap, for every task the home loads until it restarts. A report's line is
 * held whole, since a load replays its words (`reports`) and its answer is a
 * line of text.
 */
type KeptCall = LineSpot & {
  /** The task's own `calls.jsonl`, or the one an earlier conversation set aside. */
  in: AppendLog;
  after: number;
  report?: CallLine;
};

/**
 * What the log thread answers of each kept answer's line (`indexed`): the
 * answer itself is left out, since only a callback asked again reads it, and
 * a report's line comes whole, since a load replays it (`reports`).
 */
const INDEX_OMITS = ["answer"] as const;
const INDEX_WHOLE = "report";

/** The files that count one conversation's events (`setAside`). */
const COUNTED_FILES = ["state.json", "calls.jsonl", "begun.jsonl"] as const;

export class PlacedLedger {
  /**
   * Where each answer kept sits, by call id, those of a conversation set
   * aside first; an answer whose sync is not done yet holds its place as
   * `undefined`. Read through `read`.
   */
  private readonly calls = new Map<string, KeptCall | undefined>();
  /** The files whose answers `read` reads next: the task's own at first use, and each whose lines moved since. */
  private readonly unread = new Set<AppendLog>();
  /** The files in `unread` being read on the log thread (`indexed`). */
  private indexing: Promise<void> | undefined;
  /** Counts each file whose lines moved, so one the log thread read before that is not taken. */
  private moves = 0;
  /** The calls whose answers are being kept, in keep order: not synced yet, or not even in the file. */
  private readonly keeping = new Set<string>();
  /** `begun.jsonl`, read once at the first change. */
  private begun: Set<string> | undefined;
  /** The files this ledger writes now, which `setAside` moves away. */
  private callLog: AppendLog;
  private begunLog: AppendLog;
  private placeFile: PlaceFile;
  /** Every request asked to begin so far, which the next begins after (`begin`). */
  private beginning: Promise<unknown> = Promise.resolve();

  constructor(
    /** The task's `crewmates/<task>/placed/` folder. */
    private readonly dir: string,
    /**
     * Resolves once everything the home took in before it is asked is on the
     * disk (`OnDisk`), which a place waits for; absent, nothing is waited for.
     */
    private readonly onDisk: () => Promise<void> = async () => {},
  ) {
    this.callLog = logIn(dir, "calls.jsonl");
    this.begunLog = logIn(dir, "begun.jsonl");
    this.placeFile = placeIn(dir, onDisk);
    this.unread.add(this.callLog);
  }

  /**
   * Has retention rewrite the answers' file in place (`rewriteOutsideData`),
   * with every answer kept before it in the file and none written meanwhile:
   * one written between its last look and its rename would be lost. Answers
   * how many it replaced.
   */
  rewriteCalls(rewrite: (file: string) => Promise<number>): Promise<number> {
    const log = this.callLog;
    return log.inTurn(async () => {
      const replaced = await rewrite(log.file);
      if (replaced > 0) this.linesMoved(log);
      return replaced;
    });
  }

  /** The newest event kept for good and the newest turn's end kept; none before the first. */
  place(): Place {
    return placeOf(() => readFileSync(join(this.dir, "state.json"), "utf8"));
  }

  /**
   * Saves the place at a model turn's end, whole or not at all, after every
   * place asked before it. It resolves once the place, or a newer one asked
   * while it waited, is on the disk after everything it covers. Rejects when
   * the place cannot be saved.
   */
  keepPlace(kept: number, ended: number): Promise<void> {
    return this.placeFile.save({ kept, ended });
  }

  /**
   * The newest event whose place is on the disk, once every place asked before
   * is saved or failed: what that computer can be told is kept, since it lets
   * go of those events then. Rejects when the disk does not say.
   */
  keptOnDisk(): Promise<number> {
    return this.placeFile.keptOnDisk();
  }

  /**
   * Sets what it counted of an earlier conversation aside into `to` - its
   * place, and the answers and changes kept under it, whose `after` numbers
   * that conversation's events - so a restart here reads none of it. The
   * answers and changes already kept are still answered from where they
   * went, so a callback asked again in this run is still answered once. The
   * marks about the conversation held there now, such as `refused`, stay.
   */
  setAside(to: string): void {
    this.read();
    this.readBegun();
    mkdirSync(to, { recursive: true });
    const { callLog, placeFile } = this;
    for (const name of COUNTED_FILES) {
      const from = join(this.dir, name);
      if (existsSync(from)) renameSync(from, join(to, name));
      this.follow(name, to);
    }
    this.callLog = logIn(this.dir, "calls.jsonl");
    this.begunLog = logIn(this.dir, "begun.jsonl");
    this.placeFile = placeIn(this.dir, this.onDisk);
    // A rewrite of the earlier answers under way may still look at this place,
    // and a quit asks only the files written now (`written`).
    void this.callLog.inTurn(() => callLog.written());
    void this.placeFile.inTurn(() => placeFile.written());
  }

  /**
   * The ledger's folder went to `to` (`leave`): an answer, mark or place
   * asked of this ledger before, and one still to come from a call it began,
   * is written there, never into what is kept at the old place next.
   */
  left(to: string): void {
    for (const name of COUNTED_FILES) this.follow(name, to);
  }

  /** The file named `name`, if it is still in the ledger's folder, goes on in `to`. */
  private follow(name: string, to: string): void {
    for (const written of [this.callLog, this.begunLog, this.placeFile])
      if (written.file === join(this.dir, name)) written.file = join(to, name);
  }

  /**
   * Marks, or clears, that the conversation held there was refused words
   * here (`PlacedSessions.refuseHeld`): kept across this Mac's restarts, so
   * the next open there opens anew instead of reattaching to it.
   */
  keepRefused(refused: boolean): void {
    this.keepMark("refused", refused ? "" : undefined);
  }

  /**
   * The task's stay this ledger counts (docs/helper.md, "A task's stay"):
   * a ledger kept before stays were numbered counts the stay a record from
   * then reads as, the first.
   */
  stay(): number {
    try {
      const stay = Number.parseInt(readFileSync(join(this.dir, "stay"), "utf8"), 10);
      return Number.isSafeInteger(stay) && stay > 0 ? stay : 1;
    } catch {
      return 1;
    }
  }

  /** Marks the ledger as `stay`'s, before anything of that stay is kept in it. */
  keepStay(stay: number): void {
    this.keepMark("stay", `${stay}\n`);
  }

  /**
   * Moves the whole ledger to `to`, or, when that fails, empties it in
   * place; answers whether the ledger's folder is gone, with what failed
   * logged.
   */
  leave(to: string, log: (problem: unknown) => void): boolean {
    try {
      if (existsSync(this.dir)) renameSync(this.dir, to);
      return true;
    } catch (caught) {
      log(caught);
    }
    try {
      rmSync(this.dir, { recursive: true, force: true });
      return true;
    } catch (caught) {
      log(caught);
      return false;
    }
  }

  /** Writes a marker file holding `content`, or removes it when `content` is undefined. */
  private keepMark(name: string, content: string | undefined): void {
    const file = join(this.dir, name);
    if (content === undefined) {
      rmSync(file, { force: true });
      return;
    }
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(file, content);
  }

  private hasMark(name: string): boolean {
    return existsSync(join(this.dir, name));
  }

  /** Whether the conversation held there was refused words here (`keepRefused`). */
  refused(): boolean {
    return this.hasMark("refused");
  }

  /**
   * Marks, or clears, that the place was taken up from that computer's count
   * and no event was taken since (`PlacedSessions.takeCount`): kept across
   * this Mac's restarts, so a batch sent again then is taken, not skipped.
   */
  keepCounted(counted: boolean): void {
    this.keepMark("counted", counted ? "" : undefined);
  }

  /** Whether the place was taken up from that computer's count, with nothing taken since (`keepCounted`). */
  counted(): boolean {
    return this.hasMark("counted");
  }

  /** A confirmed fresh shell sent without a browser; invalidated before dispatch can replace its grant. */
  keepBrowserlessGrant(device: string | undefined): void {
    const file = join(this.dir, "browserless-grant");
    if (device === undefined) {
      rmSync(file, { force: true });
      return;
    }
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(`${file}.next`, device);
    renameSync(`${file}.next`, file);
  }

  browserlessGrant(): string | undefined {
    const file = join(this.dir, "browserless-grant");
    return existsSync(file) ? readFileSync(file, "utf8") : undefined;
  }

  /** Kept before asking for a legacy close: a lost reply does not tell whether it revoked the key. */
  keepBrowserRevocation(revocation: BrowserRevocation | undefined): void {
    const file = join(this.dir, "browser-revocation");
    if (revocation === undefined) {
      rmSync(file, { force: true });
      return;
    }
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(`${file}.next`, JSON.stringify(revocation));
    renameSync(`${file}.next`, file);
  }

  browserRevocation(): BrowserRevocation | undefined {
    const file = join(this.dir, "browser-revocation");
    return existsSync(file)
      ? z
          .object({
            device: z.string(),
            token: z.string(),
            pageUnknown: z.literal(true).optional(),
          })
          .parse(JSON.parse(readFileSync(file, "utf8")))
      : undefined;
  }

  /**
   * Reads where each answer sits on the log thread (`AppendLog.outlines`),
   * once, so the reads after it parse nothing on the main thread. A home's
   * restart loads every task it hears of, and each task's kept answers run
   * to megabytes: parsed on the main thread, the first message from a
   * computer that runs work held it for up to a second. A read that cannot
   * be done rejects, and the next call reads again.
   *
   * One asked while a read is under way waits for that read, even once a
   * caller that could not wait has read the files itself, so callbacks go on
   * in the order they were asked.
   */
  indexed(): Promise<void> {
    if (this.indexing) return this.indexing;
    if (this.unread.size === 0) return Promise.resolve();
    this.indexing = this.index().finally(() => {
      this.indexing = undefined;
    });
    return this.indexing;
  }

  /** The end of the read under way (`indexed`), if any, whether or not it could be done; starts none. */
  async indexUnderWay(): Promise<void> {
    await this.indexing?.catch(() => undefined);
  }

  private async index(): Promise<void> {
    for (;;) {
      const [log] = this.unread;
      if (!log) return;
      const { file } = log;
      const { moves } = this;
      const lines = await log.outlines(INDEX_OMITS, INDEX_WHOLE);
      // Read on this thread meanwhile, by a caller that could not wait: that read is newer.
      if (!this.unread.has(log)) continue;
      // Written again whole, or its folder moved, while the thread read it: read it again.
      if (moves !== this.moves || file !== log.file) continue;
      this.take(log, (visit) => {
        for (const { value, spot } of lines) {
          const call = callLineOf(value);
          if (call) visit(call, spot);
        }
      });
    }
  }

  /**
   * The answer kept under `callId`, read back from its file off the main
   * thread; undefined at once while none is kept, so its caller knows in the
   * same step whether to do the callback. Before `indexed` resolves, this
   * reads the whole file on the calling thread. A line that can no longer be
   * read rejects, so nothing is done again over an answer the file held.
   */
  answered(callId: string): Promise<CallLine> | undefined {
    const kept = this.read().get(callId);
    if (!kept) return undefined;
    return kept.report ? Promise.resolve(kept.report) : this.readBack(callId, kept);
  }

  /** Every answer kept, in the order they were first kept. */
  lines(): Promise<CallLine[]> {
    const kept = [...this.read()].flatMap(([callId, call]) => (call ? [callId] : []));
    return (async () => {
      const lines: CallLine[] = [];
      for (const callId of kept) {
        const line = await this.answered(callId);
        if (line) lines.push(line);
      }
      return lines;
    })();
  }

  /** The reports kept with answers given after the event `since` or at it, in the order they were first kept. */
  reports(since: number): CallLine[] {
    return [...this.read().values()].flatMap((kept) =>
      kept?.report && kept.after >= since ? [kept.report] : [],
    );
  }

  private async readBack(callId: string, kept: KeptCall): Promise<CallLine> {
    const line = await callLineAt(kept);
    if (line?.callId === callId) return line;
    // Written again whole meanwhile, or set aside while it was read: where
    // its line sits now is read again once.
    this.linesMoved(kept.in);
    await this.indexed();
    const again = this.read().get(callId);
    const reread = again && (await callLineAt(again));
    if (reread?.callId === callId) return reread;
    throw new Error(
      "This call's answer was kept but can no longer be read, so it is not done again.",
    );
  }

  /**
   * Kept before it is returned, so a callback asked again is answered from
   * here: its place in the order is taken before this returns, and it is
   * answered from here once the promise resolves, when its line is written
   * and synced. A read that fails throws here; a write or sync that fails
   * rejects.
   */
  keep(line: CallLine): Promise<void> {
    const calls = this.read();
    // A later answer's sync can finish first: this one takes its place in
    // keep order now, as its line does in the file, and is answered once synced.
    if (!calls.has(line.callId)) calls.set(line.callId, undefined);
    this.keeping.add(line.callId);
    const log = this.callLog;
    return log
      .appendAway([line])
      .finally(() => this.keeping.delete(line.callId))
      .then(([spot]) => {
        if (spot) this.calls.set(line.callId, keptCall(log, spot, line));
      });
  }

  /** Resolves once every answer and place asked to be kept is in its file, for a quit. */
  async written(): Promise<void> {
    await Promise.all([this.callLog.written(), this.placeFile.written()]);
  }

  /**
   * Resolves once a non-repeatable change is marked begun and the mark is
   * synced, which the change waits for: a cut answer must never repeat its
   * effect. Every request resolves in the order it was asked, one that needs
   * no mark too, so none starts ahead of a change asked before it.
   */
  begin(channel: WorkInvokeChannel, request: Record<string, unknown>): Promise<void> {
    const before = this.beginning;
    const begun = Promise.all([this.mark(channel, request), before]).then(() => undefined);
    // A refused one ends at once, and the next still waits for those before it.
    this.beginning = Promise.allSettled([before, begun]);
    return begun;
  }

  /** Resolves once every change asked so far has begun, or was refused. */
  async allBegun(): Promise<void> {
    await this.beginning;
  }

  private async mark(channel: WorkInvokeChannel, request: Record<string, unknown>): Promise<void> {
    if (invokeContract[channel].effect !== "change" || requestRepeatsSafely(channel)) return;
    const begun = this.readBegun();
    const callId = request.callId as string;
    if (begun.has(callId)) {
      const [action, result] = CHANGE_RECOVERY[channel] ?? [
        "updating this task",
        "the change may already be recorded",
      ];
      throw new Error(
        `${HOME.The} stopped while ${action}, so ${result}. ${changeRecoveryCheck(channel)}`,
      );
    }
    // Synced before the change: a mark a crash cut short was never synced, so no effect followed it.
    await this.begunLog.appendAway([callId]);
    begun.add(callId);
  }

  private readBegun(): Set<string> {
    this.begun ??= new Set(
      this.begunLog.read((value) => {
        const parsed = z.string().safeParse(value);
        return parsed.success ? parsed.data : undefined;
      }),
    );
    return this.begun;
  }

  private read(): Map<string, KeptCall | undefined> {
    for (const log of this.unread) this.take(log, (visit) => log.scan(callLineOf, visit));
    return this.calls;
  }

  /** Takes in where each of `log`'s answers sits, as `lines` hands them over. */
  private take(
    log: AppendLog,
    lines: (visit: (call: CallLine, spot: LineSpot) => void) => void,
  ): void {
    lines((call, spot) => {
      this.calls.set(call.callId, keptCall(log, spot, call));
    });
    // Not before: a file that could not be read is tried again at the next use.
    this.unread.delete(log);
    // A line in the file whose sync is not done is not answered yet.
    for (const callId of this.keeping) this.calls.set(callId, undefined);
  }

  /** `log`'s lines may sit elsewhere in its file now: it is read again at its next use. */
  private linesMoved(log: AppendLog): void {
    this.unread.add(log);
    this.moves += 1;
  }
}

function callLineOf(value: unknown): CallLine | undefined {
  const parsed = callLineSchema.safeParse(value);
  return parsed.success ? (parsed.data as CallLine) : undefined;
}

function logIn(dir: string, name: "calls.jsonl" | "begun.jsonl"): AppendLog {
  return new AppendLog(join(dir, name), 0o644);
}

function placeIn(dir: string, onDisk: () => Promise<void>): PlaceFile {
  return new PlaceFile(join(dir, "state.json"), 0o644, onDisk);
}

function keptCall(log: AppendLog, spot: LineSpot, line: CallLine): KeptCall {
  return { ...spot, in: log, after: line.after, ...(line.report ? { report: line } : {}) };
}

/** The answer a kept call's line holds now, read from its file; undefined when it no longer holds one. */
async function callLineAt(kept: KeptCall): Promise<CallLine | undefined> {
  return callLineOf(await lineAt(kept.in.file, kept));
}

/**
 * The words of a report, kept with its answer so a restart here gives its turn them again, with
 * the verdict its crewmate knew as it made them (`heard`, read once the report was taken).
 */
export function reportOf(
  channel: WorkInvokeChannel,
  request: unknown,
  heard: () => number | undefined,
): Pick<CallLine, "report"> | Record<string, never> {
  if (channel !== "inf:work:report") return {};
  const { text, summary, declared } = request as InvokeRequest<"inf:work:report">[0];
  return {
    report: {
      text,
      ...(summary !== undefined ? { summary } : {}),
      ...(declared !== undefined ? { declared } : {}),
      heard: heard() ?? null,
    },
  };
}
