import { KeyedTurns } from "../keyedTurns";
import type { TaskRecord } from "../storage/taskRecords";
import type { ContextRow } from "./contextDelivery";

/** The open messages a context lists, with its words about them. */
export type OpenAskRows = { note?: string; unlisted?: string; rows: ContextRow[] };
type ReadAhead = { rows: ContextRow[]; asks: OpenAskRows | undefined };

/**
 * Crew rows read together: enough to share a read's statements, and few
 * enough that rows whose pages come off the disk stay inside a turn (32 of
 * them held one for 53 ms).
 */
const ROWS_AT_ONCE = 8;
/** How long one turn reads rows before the rest wait for the next, well inside a stall's 50 ms. */
const SLICE_MS = 15;
/** Readings one context waits for while other work keeps writing; past them it reads its own. */
const READINGS = 3;
/**
 * How old kept rows may be, in milliseconds. A row also says what no write
 * marks, such as the tool a crewmate is inside, so an unmoved stamp alone
 * does not keep it true.
 */
const KEPT_MS = 1_000;

/**
 * The crew rows of the first mate's next context, read on main-thread turns
 * of their own before the turn that builds and serves it (INF-17270): on a
 * record the captain's size they are half of a context's time, and the start
 * of a turn follows it on the same thread. A context built on a fold's lists
 * every open message, so those are read ahead with them.
 *
 * A context is of one moment, so rows are served only while nothing has been
 * written since their first read; otherwise the context reads them itself.
 */
export class ContextReadAhead {
  /** One reading at a time, so two messages' turns keep the order they came in. */
  private readonly line = new KeyedTurns();
  private kept: ({ stamp: string; at: number } & ReadAhead) | undefined;
  private warmed = false;

  constructor(
    private readonly host: {
      /** Settles on a main-thread turn of its own. */
      mainThreadTurn: (() => Promise<void>) | undefined;
      /** Moves with every write to the saved record. */
      stamp: () => string;
      together<T>(read: () => T): T;
      roster: () => TaskRecord[];
      rows: (records: TaskRecord[]) => ContextRow[];
      /** The open messages, or undefined while the context lists too few to need a turn. */
      asks: () => OpenAskRows | undefined;
      /**
       * The context's other long reads. The first of each in a process loads
       * its pages and compiles its statements, together a fifth of a second
       * in one stretch, so each is made once on a turn of its own.
       */
      others: readonly (() => unknown)[];
    },
  ) {}

  /** Settles once the next context's rows are read, or `stopped` says no turn will serve them. */
  read(stopped: () => boolean): Promise<void> {
    const { mainThreadTurn } = this.host;
    if (!mainThreadTurn) return Promise.resolve();
    return this.line.run("context", async () => {
      await mainThreadTurn();
      for (const read of this.warmed ? [] : this.host.others) {
        if (stopped()) return;
        this.host.together(read);
        await mainThreadTurn();
      }
      this.warmed = true;
      for (let reading = 0; reading < READINGS; reading += 1)
        if (stopped() || (await this.readRows(mainThreadTurn, stopped))) return;
    });
  }

  /** What was read ahead, once, while it still says what a reading now would. */
  take(): ReadAhead | undefined {
    const kept = this.kept;
    this.kept = undefined;
    if (!kept || performance.now() - kept.at > KEPT_MS) return undefined;
    return kept.stamp === this.host.stamp() ? kept : undefined;
  }

  /** False when something was written while the rows were read. */
  private async readRows(
    mainThreadTurn: () => Promise<void>,
    stopped: () => boolean,
  ): Promise<boolean> {
    const at = performance.now();
    const stamp = this.host.stamp();
    const records = this.host.roster();
    const rows: ContextRow[] = [];
    while (rows.length < records.length) {
      const since = performance.now();
      this.host.together(() => {
        do rows.push(...this.host.rows(records.slice(rows.length, rows.length + ROWS_AT_ONCE)));
        while (rows.length < records.length && performance.now() - since < SLICE_MS);
      });
      await mainThreadTurn();
      // A stopped app has closed its database: nothing is read past here.
      if (stopped()) return true;
      if (this.host.stamp() !== stamp) return false;
    }
    const asks = this.host.together(this.host.asks);
    if (asks) {
      await mainThreadTurn();
      if (stopped()) return true;
      if (this.host.stamp() !== stamp) return false;
    }
    this.kept = { stamp, at, rows, asks };
    return true;
  }
}
