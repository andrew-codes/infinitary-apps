import { z } from "zod";
import type { JobExit } from "../jobs/jobManager";
import type { ClientBackgroundTask, ClientTaskEnd } from "./session";

/**
 * The rules about a crewmate's conversation that hold wherever it runs, on
 * the home or on a computer that runs work (docs/helper.md, "A new
 * feature"): written once here and read by both sides' holders, the home's
 * crew (`CrewSessions`, `CrewToolHooks`, `CrewSupervisor`, boot recovery)
 * and a computer's `SessionHost`. What differs between them is where the
 * rows are kept (`JobRowStore`) and how an owner is told (`JobEnds.tell`).
 *
 * - When a conversation counts as busy or working, and when its client may
 *   be let go.
 * - Every background job's end - its exit, a job a stop or crash of the
 *   computer running it cut off, and a Claude client's background task
 *   that ended with its client - reaches its owner exactly once, across any
 *   restart of either computer: its row stays kept until its owner's home
 *   has kept the end, and the home keeps each job's end once.
 * - The provider's retries a crewmate's turn gets.
 */

/** The provider's retries a crewmate's turn gets when routing named none. */
export const CREWMATE_RETRIES = 2;

/** What a holder knows of one conversation now. */
export type ConversationFacts = {
  /** An opening, or a move, is under way: what it opens is not known yet. */
  opening: boolean;
  /** A prompt's turn its holder started, from its start until its end is written. */
  turn: boolean;
  /** The live session says it works: a prompt's turn, or one its crewmate carries on by itself. */
  streaming: boolean;
  /** Background tasks its own client runs (a Claude conversation's). */
  clientTasks: number;
};

/** In a turn, opening or streaming: nothing else may write its files or end its client now. */
export function conversationBusy(facts: ConversationFacts): boolean {
  return facts.opening || facts.turn || facts.streaming;
}

/** Busy, or its client still runs background work of its own that ends with the client. */
export function conversationWorking(facts: ConversationFacts): boolean {
  return conversationBusy(facts) || facts.clientTasks > 0;
}

/**
 * Whether a conversation keeps its client when asked to let it go
 * (docs/claude-client.md, "A waiting client lets go"). Any let-go waits
 * out a busy conversation; the idle let-go also waits out work its client
 * runs, the task's own background jobs, and messages waiting for it.
 */
export function keepsClient(
  facts: ConversationFacts & { jobs?: number; waiting?: number },
  idle: boolean,
): boolean {
  if (!idle) return conversationBusy(facts);
  return conversationWorking(facts) || (facts.jobs ?? 0) > 0 || (facts.waiting ?? 0) > 0;
}

/**
 * One background job as its computer keeps it: a shell job from its start,
 * or a Claude client's background task from when its client first named
 * it, until its owner's home has kept its end.
 */
export type JobRow = {
  /** A subagent its crewmate resumes runs again under its id, so `id` with `startedAt` names one run. */
  id: string;
  /** The task, or `firstmate`, that started it. */
  ownerId: string;
  command: string;
  /** On the clock of the computer it runs on. */
  startedAt: number;
  /** That computer's stop killed it, at this time on its clock. */
  stoppedAt?: number;
  /** How it ended, kept until its owner's home kept it. */
  exit?: KeptExit;
};

/**
 * How a job ended, as both computers' stores keep it (`JobExit`). A row that
 * also has `stoppedAt` was stopped by its computer's stop, and this holds
 * what it had written: a build that does not read the two together tells it
 * as an exit by signal, or as ended with its client.
 */
export const keptExitSchema = z.object({
  exitCode: z.number().int().nullable(),
  durationMs: z.number().nonnegative(),
  tail: z.string(),
  /** It ended with the Claude client it ran in, while its computer ran on. */
  interrupted: z.literal("client").optional(),
  /** Its owner stopped it by its id (`JobExit.stopped`). */
  stopped: z.literal("owner").optional(),
  output: z.object({ path: z.string(), transcript: z.literal(true).optional() }).optional(),
  outcome: z.enum(["completed", "failed", "stopped"]).optional(),
  unseen: z.literal(true).optional(),
  paused: z.literal(true).optional(),
});
export type KeptExit = z.infer<typeof keptExitSchema>;

/**
 * Where a computer keeps its job rows, which outlive the process: the
 * home's `jobs` table (`JobStore`), or each task's `jobs.json` on a
 * computer that runs work (`PlacedTasks.jobRowStore`).
 */
export type JobRowStore = {
  /** Every row kept now, oldest first. */
  rows(): JobRow[];
  /** Adds the row, or replaces the one of the same run. */
  keep(row: JobRow): void;
  /** Lets a job's row go; with `startedAt`, only that run's. */
  forget(id: string, ownerId: string, startedAt?: number): void;
  /**
   * The stop of the computer it runs on killed it at `at`: its end, told at
   * the next start, says so, with what it had written by then (`left`).
   */
  markStopped(id: string, ownerId: string, at: number, left?: KeptExit): void;
  /**
   * The folder an owner's long command output is written to, where the store
   * keeps one per owner; absent, it goes to the app's own overflow folder.
   */
  outputDir?(ownerId: string): string;
  /** Runs `run` so its row changes and whatever it tells land together or not at all, where the store can. */
  atomically?<T>(run: () => T): T;
};

/** Rows that end with their holder, for a crew whose app keeps none of its own. */
export function memoryJobRows(): JobRowStore {
  const rows = new Map<string, JobRow>();
  return {
    rows: () => [...rows.values()],
    keep: (row) => void rows.set(row.id, row),
    forget: (id, _ownerId, startedAt) => {
      if (startedAt === undefined || rows.get(id)?.startedAt === startedAt) rows.delete(id);
    },
    markStopped: (id, _ownerId, at, left) => {
      const row = rows.get(id);
      if (row) rows.set(id, { ...row, stoppedAt: at, ...(left ? { exit: left } : {}) });
    },
  };
}

/**
 * What a job's row says of its end: its kept exit, or that it never exited
 * where it ran, because that computer's stop killed it (`quit`) or the
 * computer ended without its stop (`crash`), so its command may have run on.
 */
export function jobEnd(row: JobRow): JobExit {
  if (row.exit)
    return {
      jobId: row.id,
      ownerId: row.ownerId,
      command: row.command,
      startedAt: row.startedAt,
      ...row.exit,
      ...(row.stoppedAt === undefined ? {} : { interrupted: "quit" as const }),
    };
  return {
    jobId: row.id,
    ownerId: row.ownerId,
    command: row.command,
    startedAt: row.startedAt,
    exitCode: null,
    durationMs: Math.max(0, (row.stoppedAt ?? row.startedAt) - row.startedAt),
    tail: "",
    interrupted: row.stoppedAt === undefined ? "crash" : "quit",
  };
}

/** A client background task as its holder tracks it: its row, its end once known, and whether that end was told here. */
type ClientTask = { row: JobRow; ended?: ClientTaskEnd; told?: true };

/**
 * A client task's end as its row keeps it, `durationMs` in. A stop is laid
 * on the update's pause or on the client's end only when that is what
 * stopped it (`by`): any other is the crewmate's own, or the client's limit.
 */
function clientExit(end: ClientTaskEnd, durationMs: number, saving: boolean): KeptExit {
  const output = end.output ? { output: end.output } : {};
  if (end.status === "stopped" && !end.by)
    return { exitCode: null, durationMs, tail: "", outcome: "stopped", ...output };
  if (end.status === "completed" || end.status === "failed")
    return {
      exitCode: end.status === "completed" ? 0 : 1,
      durationMs,
      tail: end.summary ?? "",
      outcome: end.status,
      ...output,
    };
  return {
    exitCode: null,
    durationMs,
    tail: "",
    interrupted: "client",
    ...(end.status === "unseen" ? { unseen: true as const } : {}),
    ...(saving && end.by === "interrupt" ? { paused: true as const } : {}),
    ...output,
  };
}

/**
 * How telling an owner a job's end went: its home kept it, or will never
 * take it (nobody waits on it any more, or it was refused), so its row
 * goes; or it went unanswered (this computer is stopping, or the request
 * gave up waiting), so its row stays for the next start. A link that only
 * dropped asks again by itself on each new connection, so it is never
 * unanswered for that alone.
 */
export type Told = "kept" | "refused" | "later";

/**
 * The last run's job ends a start tells on one turn of the main thread. On
 * a large record one end costs the home a few milliseconds of processor
 * time: 69 took 206 to 270 ms together in a lab, and alpha
 * 0.8.21-alpha.263's start told its ends in one 612 ms stretch.
 */
export const JOB_ENDS_PER_TURN = 4;

/**
 * Every background job's end reaches its owner exactly once (the module
 * comment): an end is kept on its row before it is told, and the row goes
 * only once its owner's home kept it or will never take it. A row a
 * restart finds is told at the start, before anything of the new run.
 * Whoever receives an end keeps it once by its job's id and start, so an
 * end told again after a lost answer is kept once, and a resumed
 * subagent's next end is news.
 */
export class JobEnds {
  /** The client background tasks each owner's open conversation runs, by their rows. */
  private readonly client = new Map<string, Map<string, ClientTask>>();
  /** The same for each owner whose client this computer's stop is ending (`clientStopping`). */
  private readonly stopping = new Map<string, Map<string, ClientTask>>();
  private closed = false;

  constructor(
    private readonly options: {
      store: JobRowStore;
      /** Tells the end to its owner. A synchronous answer lands with the row's change. */
      tell: (end: JobExit) => Told | Promise<Told>;
      now: () => number;
      log?: (line: string) => void;
    },
  ) {}

  /**
   * Ends this run kept while a start's recovery still tells the last run's,
   * told once it has (`recoverInTurns`); null outside one.
   */
  private behind: JobRow[] | null = null;

  /** At a start, before anything of this run: each row the last run left, told once. */
  recover(): void {
    for (const row of this.options.store.rows()) this.settle(row);
  }

  /**
   * `recover`, a page of `perTurn` rows on each turn of the main thread, so
   * a start that finds many does not hold the thread for them all
   * (docs/freeze-recorder.md, "At startup"). The rows
   * are told oldest first, and an end this run sees meanwhile is kept on
   * its row at once but told after them, so the order stays the one a
   * single pass gives. A run that stops between pages leaves the rest
   * kept, for the next start to tell.
   */
  async recoverInTurns(nextTurn: () => Promise<void>, perTurn = JOB_ENDS_PER_TURN): Promise<void> {
    const rows = this.options.store.rows();
    this.behind = [];
    try {
      for (let at = 0; at < rows.length; at += perTurn) {
        if (at > 0) await nextTurn();
        for (const row of rows.slice(at, at + perTurn)) this.tell(row);
      }
    } finally {
      const behind = this.behind;
      this.behind = null;
      for (const row of behind) this.tell(row);
    }
  }

  /** A shell job exited on its own: its end is kept on its row, then told. */
  exited(exit: JobExit): void {
    const row: JobRow = {
      id: exit.jobId,
      ownerId: exit.ownerId,
      command: exit.command,
      startedAt: exit.startedAt ?? this.options.now() - exit.durationMs,
      exit: {
        exitCode: exit.exitCode,
        durationMs: exit.durationMs,
        tail: exit.tail,
        ...(exit.interrupted === "client" ? { interrupted: "client" as const } : {}),
        ...(exit.stopped === "owner" ? { stopped: "owner" as const } : {}),
        ...(exit.output ? { output: exit.output } : {}),
        ...(exit.outcome ? { outcome: exit.outcome } : {}),
      },
    };
    this.settle(row, true);
  }

  /**
   * The background tasks an owner's client names now. A new one gets a row,
   * and one that ended keeps its real end on it until the client has told
   * its own model, which is when it is no longer named and its row goes. A
   * source that names none (`undefined`), such as a session whose client
   * runs none, changes nothing.
   *
   * `saving`: this computer's update holds the owner's conversation, which
   * may never hear from this client again, so each end is told here at once,
   * the pause's own stop of a task included.
   */
  clientNamed(
    ownerId: string,
    named: readonly ClientBackgroundTask[] | undefined,
    saving = false,
  ): void {
    if (named === undefined || this.closed) return;
    const stopping = this.stopping.get(ownerId);
    if (stopping) {
      this.namedWhileStopping(stopping, named);
      return;
    }
    const kept = this.client.get(ownerId) ?? new Map<string, ClientTask>();
    const now = new Set(named.map((task) => task.id));
    for (const [id, task] of [...kept]) {
      if (now.has(id)) continue;
      kept.delete(id);
      if (task.told) continue;
      if (saving && task.ended) this.settle(task.row, true);
      else this.letGo(task.row);
    }
    for (const { id, description, ended } of named) {
      let task = kept.get(id);
      // A subagent its model resumed runs again under the id it had.
      if (!task || (task.ended && !ended)) {
        if (task && !task.told) this.letGo(task.row);
        const row = { id, ownerId, command: description, startedAt: this.options.now() };
        task = { row };
        kept.set(id, task);
        if (!ended) this.options.store.keep(row);
      }
      if (!ended || task.told) continue;
      // An end known before the save began is told now, as one known since is.
      const telling = saving && ended.status !== "unseen";
      if (task.ended?.status === ended.status && !telling) continue;
      // An end already known keeps its time and its cause.
      const known = task.ended?.status === ended.status;
      task.ended = ended;
      if (ended.by === "interrupt" && !saving) {
        // Whoever stopped the turn stopped this with it, and its conversation goes on.
        task.told = true;
        this.letGo(task.row);
        continue;
      }
      if (!known) task.row = { ...task.row, exit: this.exitOf(task.row, ended, saving) };
      if (telling) {
        task.told = true;
        this.settle(task.row, true);
      } else this.options.store.keep(task.row);
    }
    if (kept.size > 0) this.client.set(ownerId, kept);
    else this.client.delete(ownerId);
  }

  /**
   * What the client says while this computer's stop ends it: a real end
   * takes the place of the stop's mark. Nothing is told or let go now, since
   * the conversation that would hear it from the client is ending too.
   */
  private namedWhileStopping(
    tasks: Map<string, ClientTask>,
    named: readonly ClientBackgroundTask[],
  ): void {
    for (const { id, ended } of named) {
      const task = tasks.get(id);
      if (!task || !ended || ended.status === "unseen" || task.told) continue;
      task.told = true;
      const { stoppedAt, ...row } = task.row;
      this.options.store.keep({
        ...row,
        ...(ended.status === "stopped" && ended.by ? { stoppedAt } : {}),
        exit: this.exitOf(row, ended, false),
      });
    }
  }

  private exitOf(row: JobRow, ended: ClientTaskEnd, saving: boolean): KeptExit {
    return clientExit(ended, Math.max(0, this.options.now() - row.startedAt), saving);
  }

  private letGo(row: JobRow): void {
    this.options.store.forget(row.id, row.ownerId, row.startedAt);
  }

  /** The client background tasks an owner's open conversation runs now. */
  clientTasks(ownerId: string): ReadonlyMap<string, JobRow> {
    return new Map(
      [...(this.client.get(ownerId) ?? [])].flatMap(([id, task]) =>
        task.ended ? [] : [[id, task.row]],
      ),
    );
  }

  /**
   * The owner's client ended while its computer runs on (it was let go, it
   * moved, or it stopped by itself), and each background task it still ran
   * ended with it: each end is told once, so its crewmate never waits on it.
   * One that ended before, and whose model the client had not told, is told
   * as it really ended. A client this computer's stop ends is told at the
   * next start instead.
   */
  clientEnded(ownerId: string): void {
    const kept = this.client.get(ownerId);
    this.client.delete(ownerId);
    for (const task of kept?.values() ?? []) {
      if (task.told) continue;
      this.settle(
        task.ended
          ? task.row
          : {
              ...task.row,
              exit: {
                exitCode: null,
                durationMs: Math.max(0, this.options.now() - task.row.startedAt),
                tail: "",
                interrupted: "client",
              },
            },
        true,
      );
    }
  }

  /**
   * This computer stops, and the owner's client with it: its rows say so,
   * for the next start to tell. How each task really ended is not known yet,
   * so the mark says that too, until the client says it (`clientNamed`): a
   * stop that is itself cut short leaves the mark, which claims no more than
   * was seen.
   */
  clientStopping(ownerId: string): void {
    const kept = this.client.get(ownerId);
    this.client.delete(ownerId);
    if (!kept) return;
    const at = this.options.now();
    const stopping = new Map<string, ClientTask>();
    for (const [id, task] of kept) {
      if (task.told) continue;
      const known = task.ended && task.ended.status !== "unseen";
      const row: JobRow = known
        ? task.row
        : {
            ...task.row,
            stoppedAt: at,
            exit: this.exitOf(task.row, { status: "unseen" }, false),
          };
      this.options.store.keep(row);
      stopping.set(id, { row, ...(known ? { told: true as const } : {}) });
    }
    if (stopping.size > 0) this.stopping.set(ownerId, stopping);
  }

  /** This computer's stop is ending the owner's client, whose background tasks may still say how they ended. */
  clientEnding(ownerId: string): boolean {
    return this.stopping.has(ownerId);
  }

  /** The owner's conversation closed for good: nobody waits on its client's tasks. */
  clientClosed(ownerId: string): void {
    const kept = this.client.get(ownerId);
    this.client.delete(ownerId);
    for (const { row, told } of kept?.values() ?? []) if (!told) this.letGo(row);
  }

  /** This computer's stop is over and its store closes: a client that outlived it says nothing more here. */
  close(): void {
    this.closed = true;
  }

  /** `tell` now, or, while a start's recovery tells the last run's ends, keeps it and tells it after them. */
  private settle(row: JobRow, keep = false): void {
    if (!this.behind) {
      this.tell(row, keep);
      return;
    }
    if (keep) this.options.store.keep(row);
    this.behind.push(row);
  }

  /** Keeps the row's end when it is news, tells it, and lets the row go once it is kept or refused. */
  private tell(row: JobRow, keep = false): void {
    const { store } = this.options;
    const end = jobEnd(row);
    const run = (): Told | Promise<Told> => {
      if (keep) store.keep(row);
      const told = this.options.tell(end);
      if (told === "kept" || told === "refused") this.letGo(row);
      return told;
    };
    const told = store.atomically ? store.atomically(run) : run();
    if (typeof told === "string") return;
    void told.then(
      (outcome) => {
        if (outcome !== "later") this.letGo(row);
      },
      (error: unknown) => {
        // Its row stays, so the next start tells it again.
        // i18n-exempt: a line in the app's own log, for a developer.
        this.options.log?.(
          `the end of job ${row.id} was not told: ${error instanceof Error ? error.message : String(error)}`,
        );
      },
    );
  }
}
