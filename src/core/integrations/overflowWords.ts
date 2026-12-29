import { extname, join } from "node:path";
import { entriesOf } from "../files/noFollow";
import type { RunningOutput } from "../jobs/jobManager";
import { PASTED_TEXT_TAG } from "../overflow";
import { lstat } from "../plainFs";
import type { ScrubRule } from "../storage/outsideDataScrub";
import { dueAmong, dueRule, writeDue } from "./outsideDataFiles";
import { type OutsideReads, type OverflowRead, READ_HOUR_MS } from "./outsideReads";
import type { OutsideDue } from "./savedOutsideData";

/**
 * How far before a pass began a file's change still counts as after it: a
 * disk may date a write by a clock up to two seconds behind this one's.
 */
const CLOCK_GRAIN_MS = 2_000;

/**
 * The words from outside in the long texts the first mate's computer saved
 * in `overflow/` (docs/task-retention.md, "Long texts in the overflow
 * folder"). No file there says whose conversation it is of and nothing but a
 * purge clears the folder, so the ledger's visits cannot find them: the
 * first pass reads every file and keeps when what it left there is due, and
 * a later one reads only a file with something due, or one written since.
 *
 * A text the captain pasted is left as they sent it: it is their own
 * message, handed on by its sha256.
 */
export class OverflowWords {
  private next = Number.NEGATIVE_INFINITY;
  private pass: Promise<void> = Promise.resolve();

  constructor(
    private readonly options: {
      dir: string;
      reads: Pick<OutsideReads, "overflow" | "keepOverflow">;
      /** What the commands running now have printed, whoever's they are. */
      running: () => readonly RunningOutput[];
      now: () => number;
      log: (line: string) => void;
    },
  ) {}

  /** What is due, once an hour, or at the next sweep while a running command still writes some. */
  async sweep(due: OutsideDue): Promise<void> {
    if (this.options.now() >= this.next) await this.delete(due);
  }

  /** What is due, now. */
  delete(due: OutsideDue): Promise<void> {
    this.next = this.options.now() + READ_HOUR_MS;
    this.pass = this.pass.then(() =>
      this.read(due).catch((error: unknown) => this.fault(this.options.dir, error)),
    );
    return this.pass;
  }

  private async read(due: OutsideDue): Promise<void> {
    const { dir, reads } = this.options;
    const until = new Map(due.kinds.map((kind) => [kind.label, kind.until]));
    const kinds = [...until.keys()].sort();
    const kept = reads.overflow();
    // Another kind of words was not looked for.
    const last = kept && kept.kinds.join() === kinds.join() ? kept : undefined;
    // The disk's own clock dates the files, so this one's is read, never the app's.
    const since = Date.now() - CLOCK_GRAIN_MS;
    const left: OverflowRead["left"] = {};
    for (const { name, kind } of await entriesOf(dir)) {
      if (kind !== "file" || extname(name) !== ".txt" || name.startsWith(`${PASTED_TEXT_TAG}-`))
        continue;
      const file = join(dir, name);
      const had = last?.left[name];
      const comesDue = Object.entries(had ?? {}).some(
        ([label, at]) => at <= (until.get(label) ?? Number.NEGATIVE_INFINITY),
      );
      if (last && !comesDue && (await changedAt(file)) < last.since) {
        if (had) left[name] = had;
        continue;
      }
      const stays: Record<string, number> = {};
      if (!(await this.replace(file, due, stays)))
        for (const label of kinds) stays[label] = Number.MIN_SAFE_INTEGER;
      if (Object.keys(stays).length > 0) left[name] = stays;
    }
    reads.keepOverflow({ kinds, since, left });
  }

  /**
   * Replaces what is due in one file, noting in `stays` when the earliest
   * words of each kind it leaves were read; false when it could not finish,
   * so the next pass reads the file again.
   */
  private async replace(
    file: string,
    due: OutsideDue,
    stays: Record<string, number>,
  ): Promise<boolean> {
    const rule = dueRule(due.kinds);
    const noting: ScrubRule = {
      ...rule,
      due: (label, at) => {
        if (rule.due(label, at)) return true;
        if (rule.labels?.includes(label)) stays[label] = Math.min(at, stays[label] ?? at);
        return false;
      },
    };
    const found = await dueAmong([file], noting, due.legacy);
    if (found.unread.length > 0) {
      this.fault(file, found.unread.join("; "));
      return false;
    }
    if (found.due.length === 0) return true;
    try {
      const written = await writeDue(found.due, rule, due.legacy, () => this.isWritten(file));
      // Its command ends soon enough to look again at the next sweep.
      if (!written.finished) this.next = Number.NEGATIVE_INFINITY;
      return written.finished;
    } catch (error) {
      this.fault(file, error);
      return false;
    }
  }

  /** Whether a running command still writes the file: its last words may be the rest of a passage in it. */
  private isWritten(file: string): boolean {
    return this.options.running().some((output) => output.file === file);
  }

  private fault(file: string, error: unknown): void {
    this.options.log(
      `[outside-data] ${file}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/**
 * When a file last changed or came here, which a rewrite that keeps a file's
 * own times, or a copy from another computer, moves on too; one whose facts
 * do not read is read itself.
 */
async function changedAt(file: string): Promise<number> {
  const facts = await lstat(file).catch(() => undefined);
  return facts ? Math.max(facts.ctimeMs, facts.mtimeMs) : Number.POSITIVE_INFINITY;
}
