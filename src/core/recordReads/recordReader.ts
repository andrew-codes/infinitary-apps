import type {
  UsageQuery,
  UsageSummary,
  UsageTaskCosts,
  UsageTaskCostsQuery,
  UsageTasks,
  UsageTasksQuery,
} from "@shared/usage";
import type { RecordRefusal } from "@shared/usageWrapped";
import type { HostChildProcess, HostChildSpawner } from "../host";
import type { PlacedWorkAnswer, PlacedWorkRead } from "../routing/placedWork";
import type { CardSearchSlice, CardSearchSliceAnswer } from "../storage/cardSearch";
import type { RecentFamilies } from "../storage/costLimitStore";
import type { WarmableTable } from "../storage/queryIndexes";
import type { RetentionHold } from "../storage/retentionHolds";
import type { LostSave, SavedWorkPage } from "../storage/savedWork";
import type { SessionTurnsRead } from "../storage/sessionTurns";
import type { TaskMatch } from "../storage/taskSearch";
import type {
  ClosedTaskSearch,
  ClosedTaskSearchInput,
  TaskSelection,
  TaskSelectionInput,
} from "../storage/taskSelection";
import type { WrappedStep, WrappedStepAnswer } from "../storage/usageWrapped";
import type { WindowUsage, WindowUsageInput } from "../storage/windowUsage";
import type {
  CostLimitRecentInput,
  MergeQuestionAnswer,
  MergeQuestionInput,
  RecordAnswer,
  RecordChild,
  RecordParent,
  RecordRead,
  RetentionHoldsAnswer,
  WarmTableAnswer,
} from "./protocol";

// Keep reader failure recoverable at attachment points. Opening uses the SQL
// process startup allowance; each read then gets the same bounded wait, from
// when the process starts on it, before optional placement charges are
// dropped and task searches report the failure.
// The process goes after a minute with nothing to read, since most of its
// memory is the code it loads and a process at rest held 40 to 55 MB; the
// next read waits for a new one to open. A minute outlasts the gaps inside a
// burst of reads (a filter typed, a turn's commands) and is shorter than the
// five minutes between allowance readings.
export const RECORD_READER_TIMEOUTS = { openMs: 10_000, answerMs: 10_000, idleMs: 60_000 };

type Pending = {
  request: RecordRead;
  resolve: (answer: RecordAnswer) => void;
  refuse: (refused: RecordReadError) => void;
};

/** A read the reader refused: its message is for logs and agents, `reason` for a caller that must tell causes apart. */
export class RecordReadError extends Error {
  constructor(
    readonly reason: RecordRefusal,
    message: string,
  ) {
    super(message);
  }
}

/**
 * The reads a window asks for. A window shows a refusal at most as words that
 * leave with it, so each writes a log line; the starts' and agents' reads and
 * the cost limit's count reach a caller that records its own.
 */
const WINDOW_READS: ReadonlySet<RecordRead["kind"]> = new Set([
  "closed",
  "sessionTurns",
  "usageSummary",
  "usageTasks",
  "usageTaskCosts",
  "usageWrapped",
]);

/**
 * One process that reads the record and writes only its word index, shared
 * by concurrent starts and the agents' and window's searches; never a
 * synchronous fallback. It starts on the first
 * read and goes once it has had nothing to answer for `idleMs`.
 *
 * SQLite runs a read to its end, so a slow one is stopped only by ending the
 * process. The process is therefore handed one read at a time (the starts
 * waiting together count as one, since they share a snapshot): what it was
 * reading when it is ended or stops is known and refused alone, and the
 * reads still waiting go to a new process (INF-17287).
 */
export class RecordReader {
  private child: HostChildProcess | undefined;
  private ready = false;
  private disposed = false;
  private nextId = 0;
  private readonly waiting: Pending[] = [];
  private reading:
    | { reads: Map<number, Pending>; limit: ReturnType<typeof setTimeout> }
    | undefined;
  private placedLast = false;
  private scheduled: ReturnType<typeof setImmediate> | undefined;
  private opening: ReturnType<typeof setTimeout> | undefined;
  private idle: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly spawner: HostChildSpawner | undefined,
    private readonly path: string,
    private readonly timeouts = RECORD_READER_TIMEOUTS,
  ) {}

  placed(input: PlacedWorkRead): Promise<PlacedWorkAnswer> {
    return this.read({ kind: "placed", input }) as Promise<PlacedWorkAnswer>;
  }

  tasks(input: TaskSelectionInput): Promise<TaskSelection> {
    return this.read({ kind: "tasks", input }) as Promise<TaskSelection>;
  }

  /** Where a later page of a kept text search's rows matched (`matchTasks`). */
  taskMatches(input: { ids: string[]; text: string }): Promise<Record<string, TaskMatch>> {
    return (
      this.read({ kind: "taskMatches", input }) as Promise<{ matches: Record<string, TaskMatch> }>
    ).then((answer) => answer.matches);
  }

  /** The window's search of earlier work (`TaskProtocol.search`). */
  closed(input: ClosedTaskSearchInput): Promise<ClosedTaskSearch> {
    return this.read({ kind: "closed", input }) as Promise<ClosedTaskSearch>;
  }

  /** One slice of the first mate's card search (`searchCards`). */
  cards(input: CardSearchSlice): Promise<CardSearchSliceAnswer> {
    return this.read({ kind: "cards", input }) as Promise<CardSearchSliceAnswer>;
  }

  /**
   * Settings → Usage's reads (docs/usage.md), over the daily totals as the
   * core last folded them: the caller folds first, since these reads run on
   * the process's read-only connection. The summary's models carry their
   * recorded ids as names.
   */
  usageSummary(input: { query: UsageQuery; now: number }): Promise<UsageSummary> {
    return this.read({ kind: "usageSummary", input }) as Promise<UsageSummary>;
  }

  usageTasks(input: { query: UsageTasksQuery; now: number }): Promise<UsageTasks> {
    return this.read({ kind: "usageTasks", input }) as Promise<UsageTasks>;
  }

  usageTaskCosts(input: { query: UsageTaskCostsQuery; now: number }): Promise<UsageTaskCosts> {
    return this.read({ kind: "usageTaskCosts", input }) as Promise<UsageTaskCosts>;
  }

  /** One step of Usage's Wrapped numbers (`usageWrapped`). */
  wrappedStep(input: WrappedStep): Promise<WrappedStepAnswer> {
    return this.read({ kind: "usageWrapped", input }) as Promise<WrappedStepAnswer>;
  }

  /**
   * The cost limit row's count of recent task families (docs/usage.md,
   * "The cost limit"), over the ledger as the core last wrote it.
   */
  costLimitRecent(input: CostLimitRecentInput): Promise<RecentFamilies> {
    return this.read({ kind: "costLimitRecent", input }) as Promise<RecentFamilies>;
  }

  /** A review window's token use: a page's tasks by model, and the window's totals when asked (`windowUsage`). */
  windowUsage(input: WindowUsageInput): Promise<WindowUsage> {
    return this.read({ kind: "windowUsage", input }) as Promise<WindowUsage>;
  }

  /** Reads what the merge question reads of these tasks, so main's own read waits on no disk (`MergeQuestionReads`). */
  mergeQuestion(input: MergeQuestionInput): Promise<MergeQuestionAnswer> {
    return this.read({ kind: "mergeQuestion", input }) as Promise<MergeQuestionAnswer>;
  }

  /**
   * The paths of live work that hold these closed tasks, as
   * `TaskStore.retentionHolds` reads them: the walk from every live task
   * costs 26 to 47 ms of processor time on a record of 25,000 tasks, too
   * long for the main thread at each close (INF-18707).
   */
  async retentionHolds(candidates: readonly string[]): Promise<RetentionHold[]> {
    const answer = (await this.read({
      kind: "retentionHolds",
      input: { candidates: [...candidates] },
    })) as RetentionHoldsAnswer;
    return answer.paths;
  }

  /** The commits the record says closed tasks' work was saved as, a page at a time (`savedWorkPage`). */
  savedWork(after: number, limit: number): Promise<SavedWorkPage> {
    return this.read({ kind: "savedWork", input: { after, limit } }) as Promise<SavedWorkPage>;
  }

  /** The closed tasks whose history may have lost where their work was saved (`lostSaves`). */
  lostSaves(): Promise<LostSave[]> {
    return this.read({ kind: "lostSaves", input: {} }) as Promise<LostSave[]>;
  }

  /**
   * The next step of a session file's turns (`SessionTurnsReader`), read
   * from the file itself, so a long session is parsed in this process.
   */
  sessionTurns(path: string): Promise<SessionTurnsRead> {
    return this.read({ kind: "sessionTurns", input: { path } }) as Promise<SessionTurnsRead>;
  }

  /** Reads a task's own rows so a by-key read of it finds them in memory (`warmTaskRows`). */
  async warmTask(taskId: string): Promise<void> {
    await this.read({ kind: "warmTask", input: { taskId } });
  }

  /** One step of the word index's writer (`TaskSearchIndex.step`); answers whether more is left. */
  indexStep(): Promise<boolean> {
    return (this.read({ kind: "indexStep", input: {} }) as Promise<{ more: boolean }>).then(
      (answer) => answer.more,
    );
  }

  /** Reads one rowid-bounded slice of a table so deferred index creation hits warm pages. */
  warmTable(table: WarmableTable, afterRowid: number, limit: number): Promise<number | null> {
    return (
      this.read({
        kind: "warmTable",
        input: { table, afterRowid, limit },
      }) as Promise<WarmTableAnswer>
    ).then((answer) => answer.nextRowid);
  }

  /** Whether this host has the process to read in; without it every read is refused. */
  get available(): boolean {
    return this.spawner !== undefined && !this.disposed;
  }

  get pid(): number | undefined {
    return this.child?.pid;
  }

  dispose(): Promise<void> {
    this.disposed = true;
    const child = this.child;
    const stopped = child
      ? new Promise<void>((resolve) => child.onExit(() => resolve()))
      : Promise.resolve();
    this.fail(new RecordReadError("stopped", "the record reader is shut down"));
    return stopped;
  }

  /** Refuses every read: the reader is shut down, or no process can open the record. */
  private fail(refusal: RecordReadError): void {
    const refused = [...(this.reading?.reads.values() ?? []), ...this.waiting.splice(0)];
    this.letGo();
    for (const read of refused) read.refuse(refusal);
  }

  /**
   * Refuses what the process was reading and opens another for the reads
   * still waiting. Every process opened this way follows a read refused, so
   * a record that ends each process still ends the line.
   */
  private lose(refusal: RecordReadError): void {
    if (!this.reading) {
      this.fail(refusal);
      return;
    }
    const refused = [...this.reading.reads.values()];
    this.letGo();
    for (const read of refused) read.refuse(refusal);
    this.open();
  }

  /** Detaches the process before ending it, so its exit is never read as a failure. */
  private letGo(): void {
    this.stopIdle();
    if (this.scheduled) clearImmediate(this.scheduled);
    this.scheduled = undefined;
    if (this.opening) clearTimeout(this.opening);
    this.opening = undefined;
    if (this.reading) clearTimeout(this.reading.limit);
    this.reading = undefined;
    this.ready = false;
    const child = this.child;
    this.child = undefined;
    child?.kill();
  }

  private read(request: RecordRead): Promise<RecordAnswer> {
    return new Promise((resolve, reject) => {
      const refuse = (refused: RecordReadError) => {
        if (WINDOW_READS.has(request.kind))
          console.warn(`[record reader] refused ${request.kind} (${refused.reason})`);
        reject(refused);
      };
      if (!this.available) {
        refuse(new RecordReadError("stopped", "the record reader is unavailable"));
        return;
      }
      this.stopIdle();
      this.waiting.push({ request, resolve, refuse });
      this.open();
      this.schedule();
    });
  }

  private open(): void {
    if (this.child || !this.spawner || !this.waiting.length) return;
    try {
      const child = this.spawner.spawn();
      this.child = child;
      child.onMessage((message) => {
        if (this.child === child) this.receive(message as RecordChild);
      });
      child.onExit(() => {
        if (this.child === child)
          this.lose(
            new RecordReadError(this.ready ? "stopped" : "unopened", "the record reader stopped"),
          );
      });
      this.opening = setTimeout(
        () => this.fail(new RecordReadError("unopened", "the record reader did not open in time")),
        this.timeouts.openMs,
      );
      const open: RecordParent = { type: "open", path: this.path };
      child.postMessage(open);
    } catch (error) {
      this.fail(new RecordReadError("unopened", messageOf(error)));
    }
  }

  private receive(message: RecordChild): void {
    if (message.type === "ready") {
      if (this.opening) clearTimeout(this.opening);
      this.opening = undefined;
      this.ready = true;
      this.schedule();
      return;
    }
    if (message.type === "failed") {
      this.fail(new RecordReadError("unopened", message.message));
      return;
    }
    const read = this.reading?.reads.get(message.id);
    if (!this.reading || !read) return;
    this.reading.reads.delete(message.id);
    if (message.type === "answer") read.resolve(message.answer);
    else read.refuse(new RecordReadError("failed", message.message));
    if (this.reading.reads.size) return;
    clearTimeout(this.reading.limit);
    this.reading = undefined;
    if (this.waiting.length) this.schedule();
    else this.startIdle();
  }

  private stopIdle(): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = undefined;
  }

  private startIdle(): void {
    this.stopIdle();
    this.idle = setTimeout(() => this.letGo(), this.timeouts.idleMs);
    // A headless host's idle reader never keeps it running.
    this.idle.unref?.();
  }

  private schedule(): void {
    if (!this.ready || this.reading || this.scheduled || !this.waiting.length) return;
    // One event-loop batch of starts shares the expensive work snapshot.
    this.scheduled = setImmediate(() => {
      this.scheduled = undefined;
      this.send(this.takeNext());
    });
  }

  /**
   * The starts waiting go first, together, since a crewmate waits on them;
   * after them one other read has its turn, so neither kind waits for more
   * than one of the other's.
   */
  private takeNext(): Pending[] {
    const placed = this.waiting.filter((read) => read.request.kind === "placed");
    const other = this.waiting.find((read) => read.request.kind !== "placed");
    this.placedLast = placed.length > 0 && !(this.placedLast && other);
    const next = this.placedLast ? placed : other ? [other] : [];
    for (const read of next) this.waiting.splice(this.waiting.indexOf(read), 1);
    return next;
  }

  private send(next: Pending[]): void {
    const reads = new Map(next.map((read) => [this.nextId++, read]));
    this.reading = {
      reads,
      limit: setTimeout(
        () => this.lose(tooSlow(next, this.timeouts.answerMs)),
        this.timeouts.answerMs,
      ),
    };
    const message: RecordParent = {
      type: "batch",
      reads: [...reads].map(([id, { request }]) => ({ id, request })),
    };
    try {
      this.child?.postMessage(message);
    } catch (error) {
      this.lose(new RecordReadError("stopped", messageOf(error)));
    }
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A review window's refusal reaches the agent that asked, so it says what passes. */
function tooSlow([read]: Pending[], limitMs: number): RecordReadError {
  const request = read?.request;
  const window =
    request?.kind === "windowUsage" ||
    (request?.kind === "tasks" && request.input.since !== undefined);
  if (!window) return new RecordReadError("slow", "the record reader did not answer in time");
  return new RecordReadError(
    "slow",
    `the record reader did not answer in time: reading this window took over ${limitMs / 1000} seconds, so it was stopped. A shorter window passes, such as one day at a time.`,
  );
}
