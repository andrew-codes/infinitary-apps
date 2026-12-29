import { AsyncLocalStorage } from "node:async_hooks";
import { formatDurationShort } from "@shared/quotaSignals";
import { BATCH_TURN_WORDS, type TurnBehind } from "./words";

/**
 * How long a write a crewmate's request asked for may wait for its turn before it leaves the
 * queue unrun (INF-17002): well inside the home's five-minute limit on the request, so the
 * crewmate hears that nothing was recorded rather than that it may have been.
 */
export const CREW_WRITE_TURN_MS = 2 * 60_000;

/**
 * The work that takes a turn at a project's batch record (docs/forge.md, "Batches of your
 * own"). Writes go ahead of every waiting pass and job, in the order they were asked.
 */
export type TurnKind =
  /** One step of the line and batch: at most one waits per project. */
  | "pass"
  /** Work the app started beside the passes, such as an early run with a held batch's fix. */
  | "job"
  /** A change to the record someone waits on, such as the captain's approval joining the line. */
  | "write"
  /**
   * A write a crewmate's request asked for: inside that request it leaves the queue unrun once
   * it has waited `CREW_WRITE_TURN_MS`, or once the home gave up on the request.
   */
  | "crew";

/** The crewmate request a turn is asked inside (`currentRequest`, src/core/session/requestLimit.ts). */
export type TurnRequest = {
  /** Names the request's step; naming one is progress on it. */
  step: (step: string) => void;
  /** Aborts once the home gave up on the request. */
  signal: AbortSignal;
};

export type BatchTurnsOptions = {
  now: () => number;
  /** A project's name, as a waiting step names it. */
  name: (repoId: string) => string;
  /** Runs first in the turn of every write and job. A pass settles what it needs in its own step. */
  begins?: (repoId: string) => void;
  /** The crewmate request running now, if any. Absent, no turn is inside one. */
  request?: () => TurnRequest | undefined;
  /** A cancellable timer for deterministic checks; absent, `setTimeout`. */
  schedule?: (ms: number, run: () => void) => () => void;
};

type Turn = {
  kind: TurnKind;
  taskId?: string | undefined;
  start: (run: Run) => Promise<void>;
  /**
   * What a turn that can start over read so far, by what it asked, in the order it asked;
   * absent on a turn that cannot, which never steps aside. `at`: the line's effects then.
   */
  kept?: { at: number; answers: Map<string, unknown[]> };
};

/** One run of a turn's work: a turn that starts over has a new one each time. */
type Run = {
  turn: Turn;
  line: Line;
  since: number;
  /** An effect was sent, and what it answered is not on the record yet. */
  holds: boolean;
  /** How many pieces of work asked to keep the turn throughout (`keepTurn`). */
  keeps: number;
  /** How many times this run asked for each kept answer. */
  asked: Map<string, number>;
  /** Its turn started over: nothing of this run goes on. */
  over: boolean;
};

/** A run that reads git or the host while the writes have its turn. */
type Aside = {
  run: Run;
  /** Settles once the git command it runs ended; absent while it reads the host. */
  git?: Promise<unknown>;
  /** Settles once the run went on or started over. */
  ended: Promise<void>;
  /** Its read ended while a write ran: that write's end calls this, the turn given back. */
  back?: () => void;
};

type Line = {
  running?: Run | undefined;
  aside?: Aside | undefined;
  writes: Turn[];
  /** Passes and jobs, in the order they were asked; the waiting pass moves to the back when asked again. */
  others: Turn[];
  pass?: { turn: Turn; done: Promise<void> } | undefined;
  /** Moves with everything a run may carry from before a read: the record, and each effect. */
  version: number;
  /** Moves with each effect, after which an earlier reading of the host is out of date. */
  effects: number;
  /** Starts the next turn, if none runs. */
  next: () => void;
};

/** The run that the code running now is part of. */
const inRun = new AsyncLocalStorage<Run | undefined>();

const never = () => new Promise<never>(() => {});

/**
 * Work that is no part of the turn it is started in: what a pass starts and does not wait
 * for, and whatever the owner's callbacks do. Its reads and effects leave the turn alone.
 */
export function outsideTurn<T>(work: () => T): T {
  return inRun.run(undefined, work);
}

/**
 * A read of the host inside a turn, or other work that changes nothing the record says. A
 * pass offers its turn to the writes while it reads (docs/forge.md, "Batches of your own"),
 * then goes on once no write runs. When one changed the record meanwhile, what the pass
 * carries is out of date, so it starts over from the record as it is now. It starts over by
 * never answering here: a throw would reach the steps that take a failed read as an answer.
 *
 * `key` names everything the answer comes from, so a pass that started over takes the answer
 * it read before: writes that keep coming cannot keep a long pass from its end. Leave it out
 * where a write can change the answer and not the key.
 */
export function turnRead<T>(read: () => Promise<T>, key?: () => string): Promise<T> {
  return stepAside(read, key, false);
}

/**
 * The same for git work that fetches into the refs every batch combine shares
 * (`refs/infinitary/batch/`). In a write's turn it waits for the one a pass aside still runs,
 * since two at once would read each other's branches.
 */
export function turnGitRead<T>(read: () => Promise<T>, key?: () => string): Promise<T> {
  return stepAside(read, key, true);
}

/**
 * Work others can see, such as a push or a merge: its turn is kept until what it answered is
 * on the record (`BatchTurns.changed`, `BatchTurns.settled`), or a pass that started over
 * would send it again.
 */
export async function turnEffect<T>(effect: () => Promise<T>): Promise<T> {
  const run = inRun.getStore();
  while (run && run.line.aside?.run === run) await run.line.aside.ended;
  if (run?.over) return never();
  if (!run || run.line.running !== run) return effect();
  run.holds = true;
  run.line.effects += 1;
  run.line.version += 1;
  return outsideTurn(effect);
}

/**
 * What a pass answers once and goes by when it starts over, such as when its combine began.
 * Like a kept reading, it is answered anew after an effect.
 */
export function turnOnce<T>(key: string, answer: () => T): T {
  const run = inRun.getStore();
  const answers = run && keptAnswers(run);
  if (!answers) return answer();
  const [first] = answers.get(key) ?? [answer()];
  answers.set(key, [first]);
  return first as T;
}

/** What the run's turn read since the line's last effect, if it can start over. */
function keptAnswers({ line, turn }: Run): Map<string, unknown[]> | undefined {
  if (turn.kept && turn.kept.at !== line.effects)
    turn.kept = { at: line.effects, answers: new Map() };
  return turn.kept?.answers;
}

/** Work a turn cannot start over from in the middle: its reads keep the turn. */
export async function keepTurn<T>(work: () => Promise<T>): Promise<T> {
  const run = inRun.getStore();
  if (!run) return work();
  run.keeps += 1;
  try {
    return await work();
  } finally {
    run.keeps -= 1;
  }
}

async function stepAside<T>(
  read: () => Promise<T>,
  key: (() => string) | undefined,
  git: boolean,
): Promise<T> {
  const run = inRun.getStore();
  // Nothing awaits between this wait and the turn's offer, so one run is never aside twice at once.
  while (run && run.line.aside?.run === run) await run.line.aside.ended;
  if (run?.over) return never();
  if (!run || run.line.running !== run) return read();
  const { line, turn } = run;
  if (git && line.aside) await line.aside.git;
  const answers = keptAnswers(run);
  if (!answers || run.holds || run.keeps > 0) return outsideTurn(read);

  const asked = key?.();
  if (asked !== undefined) {
    const at = run.asked.get(asked) ?? 0;
    run.asked.set(asked, at + 1);
    const before = answers.get(asked);
    if (before && at < before.length) return before[at] as T;
  }

  const { version } = line;
  const reading = outsideTurn(read);
  const answered = reading.then(
    (value) => ({ value }),
    (caught: unknown) => ({ caught }),
  );
  let end = () => {};
  const aside: Aside = {
    run,
    ...(git ? { git: answered } : {}),
    ended: new Promise((resolve) => {
      end = resolve;
    }),
  };
  line.aside = aside;
  line.running = undefined;
  line.next();
  const answer = await answered;
  if (asked !== undefined && "value" in answer)
    answers.set(asked, [...(answers.get(asked) ?? []), answer.value]);
  if (line.running)
    await new Promise<void>((resolve) => {
      aside.back = resolve;
    });
  line.running = run;
  line.aside = undefined;
  run.over = line.version !== version;
  end();
  if (run.over) {
    line.running = undefined;
    line.others.unshift(turn);
    line.next();
    return never();
  }
  if ("caught" in answer) throw answer.caught;
  return answer.value;
}

/** A pass at least this long writes each of its phases' times to the app's log (INF-17002). */
export const SLOW_PASS_MS = 60_000;

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

/**
 * Times the phases of one pass: `lap` closes the phase running since the last lap, and `end`
 * writes one line naming every phase's time once the whole pass took `SLOW_PASS_MS` or more.
 * A pass that starts over for a write goes on with the same times (`start` again): each
 * phase's are added up, and the phase it left counts as `restarted`.
 */
export function passPhases(repoId: string, now: () => number) {
  let started: number | undefined;
  let at = 0;
  const times = new Map<string, number>();
  const lap = (phase: string): void => {
    const time = now();
    times.set(phase, (times.get(phase) ?? 0) + time - at);
    at = time;
  };
  return {
    start(): void {
      if (started !== undefined) lap("restarted");
      else started = at = now();
    },
    lap,
    end(): void {
      if (started === undefined) return;
      const took = now() - started;
      if (took < SLOW_PASS_MS) return;
      const each = [...times].map(([phase, ms]) => `${phase} ${seconds(ms)}`);
      console.warn(`[batches] ${repoId}: a pass took ${seconds(took)}: ${each.join(", ")}`);
    },
  };
}

/** A crewmate's write that left the line unrun; its words say nothing of it was recorded. */
export class BatchTurnDropped extends Error {}

function scheduleTimeout(ms: number, run: () => void): () => void {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
}

/**
 * Each project's batch record has one turn at a time: a pass carries the record it read
 * through its work where the project lives and saves what it derived, so a change written
 * beside it would be lost at that save. A pass on a large held batch can run for minutes, so
 * a write never waits behind passes asked for meanwhile, and the pass running now offers it
 * the turn while it only reads git or the host (`turnRead`, INF-19761). A write then waits
 * for another write, or for an effect of the pass and the save of what that effect answered.
 *
 * A waiting turn starts from the end of the turn before it, so each one's work runs in the
 * async context of its own ask (`inAsk`): otherwise it would run in the context of whoever
 * began the busy stretch, inside that crewmate request's limit, whose signal the host's calls
 * join (`requestAbort`), and whose `currentRequest` a later write would read.
 */
export class BatchTurns {
  private readonly lines = new Map<string, Line>();

  constructor(private readonly options: BatchTurnsOptions) {}

  /** Whether a turn at the project's record runs or waits now. */
  busy(repoId: string): boolean {
    return this.lines.has(repoId);
  }

  /**
   * A turn for `work` of `kind`; answers what it answered, or why a crew write left unrun.
   * `taskId` is the task a write may put in the record: a write that can add one always names
   * it, since `writing` answers a later ask for that task from it.
   */
  take<T>(
    repoId: string,
    kind: Exclude<TurnKind, "pass">,
    work: () => Promise<T>,
    taskId?: string,
    kept?: Turn["kept"],
  ): Promise<T> {
    const line = this.line(repoId);
    const request = this.options.request?.();
    const inAsk = AsyncLocalStorage.snapshot();
    const begun = () => {
      this.options.begins?.(repoId);
      return work();
    };
    return new Promise<T>((resolve, reject) => {
      let release = () => {};
      const turn: Turn = {
        kind,
        taskId,
        ...(kept ? { kept } : {}),
        start: (run) => {
          release();
          if (kind !== "job") request?.step(BATCH_TURN_WORDS.recording(this.options.name(repoId)));
          return Promise.resolve()
            .then(() => inAsk(() => inRun.run(run, begun)))
            .then(resolve, reject);
        },
      };
      const queue = kind === "job" ? line.others : line.writes;
      queue.push(turn);
      const running = line.running;
      if (running && request && kind !== "job") {
        const behind = this.behind(repoId, running, line.writes.length - 1);
        request.step(BATCH_TURN_WORDS.waiting(behind));
        if (kind === "crew") {
          const drop = () => {
            const at = queue.indexOf(turn);
            if (at < 0) return;
            queue.splice(at, 1);
            release();
            reject(new BatchTurnDropped(BATCH_TURN_WORDS.dropped(behind, CREW_WRITE_TURN_MS)));
          };
          const cancel = (this.options.schedule ?? scheduleTimeout)(CREW_WRITE_TURN_MS, drop);
          request.signal.addEventListener("abort", drop, { once: true });
          release = () => {
            cancel();
            request.signal.removeEventListener("abort", drop);
          };
          if (request.signal.aborted) drop();
        }
      }
      this.next(repoId);
    });
  }

  /**
   * A job that reads the record from its beginning, so it can start over: it offers its turn
   * while it reads, as a pass does.
   */
  job(repoId: string, work: () => Promise<void>): Promise<void> {
    return this.take(repoId, "job", work, undefined, { at: 0, answers: new Map() });
  }

  /**
   * A pass of `work`, the project's one step. A pass asked for while one waits joins it,
   * and that one moves behind every job asked for since, so it still starts after the latest
   * ask; a pass asked for while one runs waits to run after it. One that started over is still
   * the pass that was running, with what it read before: it goes first, and no later ask joins it.
   */
  pass(repoId: string, work: () => Promise<void>): Promise<void> {
    const line = this.line(repoId);
    const waiting = line.pass;
    if (waiting) {
      line.others.splice(line.others.indexOf(waiting.turn), 1);
      line.others.push(waiting.turn);
      return waiting.done;
    }
    const inAsk = AsyncLocalStorage.snapshot();
    let start: Turn["start"] = () => Promise.resolve();
    const done = new Promise<void>((resolve, reject) => {
      start = (run) =>
        Promise.resolve()
          .then(() => inAsk(() => inRun.run(run, work)))
          .then(resolve, reject);
    });
    const turn: Turn = {
      kind: "pass",
      kept: { at: 0, answers: new Map() },
      start: (run) => {
        if (line.pass?.turn === turn) line.pass = undefined;
        return start(run);
      },
    };
    line.others.push(turn);
    line.pass = { turn, done };
    this.next(repoId);
    return done;
  }

  /** Whether a write that may put `taskId` in the project's record waits its turn or runs now. */
  writing(repoId: string, taskId: string): boolean {
    const line = this.lines.get(repoId);
    return (
      line?.running?.turn.taskId === taskId ||
      (line?.writes.some((turn) => turn.taskId === taskId) ?? false)
    );
  }

  /**
   * The project's record changed, or something else a pass carries from it: a pass that reads
   * meanwhile starts over. In a pass's own turn, what its effect answered is kept now.
   */
  changed(repoId: string): void {
    const line = this.lines.get(repoId);
    if (line) line.version += 1;
    this.settled(repoId);
  }

  /** Nothing the running turn sent waits to be recorded, so its reads offer the turn again. */
  settled(repoId: string): void {
    const running = this.lines.get(repoId)?.running;
    if (running) running.holds = false;
  }

  private line(repoId: string): Line {
    const known = this.lines.get(repoId);
    if (known) return known;
    const line: Line = {
      writes: [],
      others: [],
      version: 0,
      effects: 0,
      next: () => this.next(repoId),
    };
    this.lines.set(repoId, line);
    return line;
  }

  private next(repoId: string): void {
    const line = this.lines.get(repoId);
    if (!line || line.running) return;
    const { aside } = line;
    if (aside?.back) {
      // Given back at once, so no other turn starts before the run goes on.
      line.running = aside.run;
      aside.back();
      return;
    }
    const turn = line.writes.shift() ?? (aside ? undefined : line.others.shift());
    if (!turn) {
      if (!aside) this.lines.delete(repoId);
      return;
    }
    const run: Run = {
      turn,
      line,
      since: this.options.now(),
      holds: false,
      keeps: 0,
      asked: new Map(),
      over: false,
    };
    line.running = run;
    void turn.start(run).then(() => {
      line.running = undefined;
      line.next();
    });
  }

  /** What a write waits behind, as its step and a dropped write's answer name it. */
  private behind(repoId: string, running: Run, ahead: number): TurnBehind {
    const ms = Math.max(0, this.options.now() - running.since);
    return {
      project: this.options.name(repoId),
      kind: running.turn.kind,
      ran: ms < 60_000 ? `${Math.floor(ms / 1000)}s` : formatDurationShort(ms),
      ahead,
    };
  }
}
