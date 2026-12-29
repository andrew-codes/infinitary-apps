import { rmSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { PlacedTasks } from "../helper/placedTasks";
import { crewmateJobEndWake, type JobExit } from "../jobs/jobManager";
import type { WakeFacts } from "../orchestrator/wakes";
import { type AppDatabase, openInMemoryDatabase } from "../storage/db";
import { InboxStore } from "../storage/inboxStore";
import { JobStore } from "../storage/jobStore";
import { JobEnds, type JobRowStore, type Told } from "./conversationRules";
import type { ClientBackgroundTask, ClientTaskEnd } from "./session";

/**
 * The rule INF-8738 states (INF-8661's plan, part 9): a background job's
 * end reaches its crewmate exactly once across any restart of either
 * computer. Checked by a seeded property test over the real stores - the
 * home's `jobs` table and inbox, a computer's `jobs.json` - through the
 * real `JobEnds` on both sides, with the link between them, the clocks and
 * the stops and crashes generated. The link behaves as `HomeLink` does: a
 * request waits while the home is out of reach and is asked again on each
 * new connection until the home answers it, so an answer lost on the way
 * back means the home hears the request again; only this computer's own
 * stop, or a request's deadline, leaves it unanswered.
 *
 * INF-19201 (#2320) adds that the end told is the one that happened: a
 * Claude client's task ends in its client's sight, which its model may
 * never hear once an update holds the conversation, and a computer's stop
 * hears how each task ended only while its client goes. So a task its
 * crewmate stopped is never laid on the update, and a subagent its crewmate
 * resumed, which runs again under the id it had, has each run's end told.
 */

const SEED = 0x8738;
const CASES = 300;
const STEPS = 60;

/** mulberry32: the same seed gives the same cases. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const HOME_TASKS = ["h1", "h2"];
const WORK_TASKS = ["t1", "t2"];

/**
 * A job's end as the home keeps it on its crewmate's lane, by the wake the
 * home's crew delivers (`CrewWatch.deliverJobEnd`; its own test,
 * crewSteer.inbox.test.ts, shows a live task's lane keeps it once).
 */
function hear(inbox: InboxStore, end: JobExit): Told {
  inbox.enqueueOnce(end.ownerId, crewmateJobEndWake(end));
  return "kept";
}

/** How a job really ended, or that nobody can know. */
type Truth =
  | "exited"
  | "completed"
  | "failed"
  | "stopped"
  | "stopped-by-itself"
  | "unseen"
  | "crashed"
  | "client-gone";

/** What one end told its crewmate, in the same words; a cut-off is read first, as its wake's words are. */
function said(facts: Extract<WakeFacts, { kind: "job-exit" }>): Truth {
  if (facts.unseen) return "unseen";
  if (facts.interrupted === "crash") return "crashed";
  if (facts.interrupted === "quit" || facts.paused) return "stopped";
  if (facts.interrupted === "client") return "client-gone";
  if (facts.outcome === "stopped") return "stopped-by-itself";
  return facts.outcome ?? "exited";
}

/** What each lane was told of each job, by its id. */
function heard(db: AppDatabase): Map<string, Truth[]> {
  const inbox = new InboxStore(db);
  const ends = new Map<string, Truth[]>();
  for (const owner of [...HOME_TASKS, ...WORK_TASKS])
    for (const row of inbox.allFor(owner))
      if (row.facts?.kind === "job-exit")
        ends.set(row.facts.jobId, [...(ends.get(row.facts.jobId) ?? []), said(row.facts)]);
  return ends;
}

/** Ends in one order, since an earlier run's may cross after a later one's. */
const spoken = (ends: readonly Truth[]): string => [...ends].sort().join(" and ") || "nothing";

type Call = {
  end: JobExit;
  answer: (told: Told) => void;
};

/** One generated history of both computers, and what each job's end must come to. */
class World {
  readonly dir = scratchDir("infinitary-job-ends-");
  clock = 1_000;
  /** What each job's crewmate is owed of its last run: how it ended, or nothing, since its client's model was told. */
  readonly owed = new Map<string, Truth | "nothing">();
  /** The same for the runs before a resumed subagent's last. */
  readonly owedBefore = new Map<string, Truth[]>();
  private readonly startOf = new Map<string, number>();
  /** Every client task that has run, by its id, with its owner. */
  private readonly ran = new Map<string, string>();
  /** What each open client names now: its running tasks, and ended ones its model has not heard of. */
  private readonly clients = new Map<string, Map<string, ClientBackgroundTask>>();
  /** The computers whose own update holds their conversations now. */
  private readonly saving = new Set<boolean>();
  private serial = 0;
  /** What happened, for a failing case's message. */
  readonly trace: string[] = [];

  homeUp = true;
  home: ReturnType<World["startHome"]>;
  /** Lets the home's start tell its next page of the last run's ends, while one waits. */
  homeTurn: (() => void) | undefined;
  /** Each run of the home: the rows its start found, and every end it told, in order. */
  readonly homeRuns: { found: string[]; told: string[] }[] = [];
  homeRunning = new Map<string, string>();

  workUp = true;
  work: ReturnType<World["startWork"]>;
  workRunning = new Map<string, string>();
  /** Requests waiting on the home's answer, each asked again on every new connection. */
  wire: Call[] = [];
  /** Requests a stopped run had already sent: the home may still hear each, and its answer goes nowhere. */
  inFlight: JobExit[] = [];

  constructor(
    readonly db: AppDatabase,
    private readonly random: () => number,
  ) {
    this.home = this.startHome();
    this.work = this.startWork();
  }

  private pick<T>(items: readonly T[]): T | undefined {
    return items.length === 0 ? undefined : items[Math.floor(this.random() * items.length)];
  }

  /**
   * The home's start tells the last run's ends as the app's does
   * (`recoverAtBoot`), a page per turn, here one end a page, with the
   * generated steps between pages; a stop between them abandons the rest.
   */
  private startHome(): { ends: JobEnds; store: JobStore; inbox: InboxStore } {
    const store = new JobStore(this.db);
    const inbox = new InboxStore(this.db);
    const run = { found: store.rows().map((row) => row.id), told: [] as string[] };
    this.homeRuns.push(run);
    const ends = new JobEnds({
      store,
      tell: (end) => {
        run.told.push(end.jobId);
        return hear(inbox, end);
      },
      now: () => this.clock,
    });
    this.homeTurn = undefined;
    void ends.recoverInTurns(
      () =>
        new Promise<void>((go) => {
          this.homeTurn = go;
        }),
      1,
    );
    return { ends, store, inbox };
  }

  /** The home's start tells its next page, if one waits. */
  homeNextTurn(): void {
    const go = this.homeTurn;
    if (!this.homeUp || !go) return;
    this.trace.push("home's next turn");
    this.homeTurn = undefined;
    go();
  }

  private startWork(): { ends: JobEnds; store: JobRowStore } {
    const tasks = new PlacedTasks(this.dir);
    // A task's folder exists while it is held there.
    for (const task of WORK_TASKS) tasks.writeState(task, tasks.state(task));
    const ends = new JobEnds({
      store: tasks.jobRowStore,
      tell: (end) =>
        new Promise<Told>((answer) => {
          this.wire.push({ end, answer });
        }),
      now: () => this.clock,
    });
    ends.recover();
    return { ends, store: tasks.jobRowStore };
  }

  private side(work: boolean) {
    return work
      ? { up: this.workUp, ends: this.work.ends, store: this.work.store, running: this.workRunning }
      : {
          up: this.homeUp,
          ends: this.home.ends,
          store: this.home.store,
          running: this.homeRunning,
        };
  }

  step(): void {
    this.clock += 1 + Math.floor(this.random() * 5_000);
    const work = this.random() < 0.5;
    const side = this.side(work);
    const owners = work ? WORK_TASKS : HOME_TASKS;
    const roll = this.random();
    if (roll < 0.16) {
      if (!side.up) return;
      // A shell job starts: `JobManager` keeps its row.
      const owner = this.pick(owners) as string;
      const id = `j${++this.serial}`;
      side.store.keep({ id, ownerId: owner, command: `pnpm job ${id}`, startedAt: this.clock });
      this.trace.push(`start ${id} for ${owner}`);
      side.running.set(id, owner);
      this.startOf.set(id, this.clock);
      this.owed.set(id, "crashed");
    } else if (roll < 0.3) {
      const id = this.pick([...side.running.keys()]);
      if (!side.up || !id) return;
      const owner = side.running.get(id) as string;
      side.running.delete(id);
      this.owed.set(id, "exited");
      this.trace.push(`exit ${id}`);
      side.ends.exited({
        jobId: id,
        ownerId: owner,
        command: `pnpm job ${id}`,
        exitCode: this.random() < 0.8 ? 0 : 1,
        startedAt: this.startOf.get(id),
        durationMs: 10,
        tail: "done",
      });
    } else if (roll < 0.44) {
      if (!side.up) return;
      this.clientSays(work, this.pick(owners) as string);
    } else if (roll < 0.47) {
      const owner = this.pick(owners) as string;
      if (!side.up) return;
      this.clientEnds(work, owner);
    } else if (roll < 0.5) {
      if (!side.up) return;
      if (this.saving.delete(work)) this.trace.push("the update is let go");
      else {
        this.trace.push(`${work ? "work" : "home"} saves for its update`);
        this.saving.add(work);
      }
    } else if (roll < 0.66) {
      this.deliver();
    } else if (roll < 0.74) {
      this.homeNextTurn();
    } else if (roll < 0.76) {
      this.expire();
    } else if (roll < 0.86) {
      this.stop(work, this.random() < 0.5);
    } else {
      this.start(work);
    }
  }

  /**
   * The owner's Claude client has news, as `ClaudeBackgroundWork` names it:
   * tasks start, end by themselves or by an interrupt, and are named no more
   * once the client told its model.
   */
  private clientSays(work: boolean, owner: string): void {
    const { ends } = this.side(work);
    const saving = this.saving.has(work);
    const tasks = this.clients.get(owner) ?? new Map<string, ClientBackgroundTask>();
    this.clients.set(owner, tasks);
    const roll = this.random();
    const live = [...tasks.values()].filter((task) => !task.ended);
    const over = [...tasks.values()].filter((task) => task.ended);
    if (roll < 0.1) {
      // A source that names none changes nothing.
      ends.clientNamed(owner, undefined, saving);
      return;
    }
    if (roll < 0.45) {
      const again = this.random() < 0.4 ? this.resumable(owner, tasks) : undefined;
      const id = again ?? `c${++this.serial}`;
      if (again) {
        const before = this.owed.get(again) as Truth | "nothing";
        // Its model resumed it, so it knew the end unless the update told it.
        const told = !tasks.has(again) || this.heldTold.delete(again);
        if (told && before !== "nothing")
          this.owedBefore.set(again, [...(this.owedBefore.get(again) ?? []), before]);
        this.heldTold.delete(again);
      }
      this.ran.set(id, owner);
      tasks.set(id, { id, description: `task ${id}` });
      this.owed.set(id, "crashed");
      this.trace.push(`${owner}'s client starts ${id}`);
    } else if (roll < 0.75) {
      const task = this.pick(live);
      if (!task) return;
      // The client first lists its tasks without one that ended, then says how it ended.
      tasks.set(task.id, { ...task, ended: { status: "unseen" } });
      ends.clientNamed(owner, [...tasks.values()], saving);
      const ended = this.taskEnd();
      tasks.set(task.id, { ...task, ended });
      // An interrupt's own cut is news only while an update holds the conversation.
      this.owed.set(task.id, ended.by && !saving ? "nothing" : this.truthOf(ended));
      this.trace.push(`${task.id} ${ended.status}${ended.by ? " by an interrupt" : ""}`);
    } else {
      const task = this.pick(over);
      if (!task) return;
      tasks.delete(task.id);
      // What the update already told stays told; it tells what a client told while held too.
      if (!saving && !this.toldHere(task.id)) this.owed.set(task.id, "nothing");
      this.trace.push(`${owner}'s client told its model of ${task.id}`);
    }
    ends.clientNamed(owner, [...tasks.values()], saving);
    if (saving)
      for (const task of tasks.values())
        if (task.ended && task.ended.status !== "unseen") this.heldTold.add(task.id);
  }

  /**
   * A task of the owner's its crewmate may resume: one it knows ended, from
   * its client in this conversation or from its lane.
   */
  private resumable(
    owner: string,
    tasks: ReadonlyMap<string, ClientBackgroundTask>,
  ): string | undefined {
    const lane = heard(this.db);
    return this.pick(
      [...this.ran].flatMap(([id, by]) => {
        if (by !== owner) return [];
        const here = tasks.get(id);
        if (here) return here.ended && here.ended.status !== "unseen" ? [id] : [];
        const runs = (this.owedBefore.get(id)?.length ?? 0) + 1;
        const known = this.owed.get(id) === "nothing" || (lane.get(id)?.length ?? 0) >= runs;
        return known ? [id] : [];
      }),
    );
  }

  private truthOf(ended: ClientTaskEnd): Truth {
    return ended.status === "stopped" && !ended.by ? "stopped-by-itself" : ended.status;
  }

  /** Ends an update's hold told, which its client's own telling no longer changes. */
  private readonly heldTold = new Set<string>();
  private toldHere(id: string): boolean {
    return this.heldTold.has(id);
  }

  private taskEnd(): ClientTaskEnd {
    const roll = this.random();
    const output = { path: `/tmp/tasks/${this.serial}.output` };
    if (roll < 0.4) return { status: "completed", summary: "found it", output };
    if (roll < 0.55) return { status: "failed", output };
    if (roll < 0.7) return { status: "stopped", output };
    return { status: "stopped", by: "interrupt", output };
  }

  /** The owner's client ends while its computer runs on: what still ran in it went with it. */
  private clientEnds(work: boolean, owner: string): void {
    this.trace.push(`${owner}'s client ends`);
    for (const task of this.clients.get(owner)?.values() ?? [])
      if (!task.ended) this.owed.set(task.id, "client-gone");
    this.clients.delete(owner);
    this.side(work).ends.clientEnded(owner);
  }

  /**
   * The computer's own stop ends the owner's client, which says how some of
   * its tasks ended before it is gone; what it says of its own model then
   * changes nothing, since that conversation ends too.
   */
  private clientStops(work: boolean, owner: string): void {
    const { ends } = this.side(work);
    const tasks = this.clients.get(owner) ?? new Map<string, ClientBackgroundTask>();
    ends.clientStopping(owner);
    for (const task of [...tasks.values()].filter((each) => !each.ended)) {
      const ended = this.random() < 0.8 ? { ...this.taskEnd() } : undefined;
      this.owed.set(task.id, ended ? this.truthOf(ended) : "unseen");
      if (ended) tasks.set(task.id, { ...task, ended });
      ends.clientNamed(owner, [...tasks.values()]);
      if (this.random() < 0.3) ends.clientNamed(owner, []);
      this.trace.push(`${task.id} ${ended?.status ?? "says nothing"} at the stop`);
    }
    ends.clientEnded(owner);
  }

  /**
   * The home hears one waiting request, if it runs. Its answer may be lost
   * as the connection drops: the request stays waiting, and the link asks
   * it again on the next connection.
   */
  deliver(lose = this.random() < 0.3): void {
    if (this.homeUp && this.inFlight.length > 0 && this.random() < 0.3) {
      const end = this.inFlight.shift() as JobExit;
      this.trace.push(`home hears ${end.jobId}, sent before a stop`);
      hear(this.home.inbox, end);
      return;
    }
    const call = this.pick(this.wire);
    if (!this.homeUp || !this.workUp || !call) return;
    this.trace.push(`home hears ${call.end.jobId}${lose ? ", answer lost" : ""}`);
    const told = hear(this.home.inbox, call.end);
    if (lose) return;
    this.wire.splice(this.wire.indexOf(call), 1);
    call.answer(told);
  }

  /** A request's deadline withdraws it unanswered (`SessionHostAsks.withDeadline`). */
  expire(): void {
    const call = this.pick(this.wire);
    if (!this.workUp || !call) return;
    this.trace.push(`${call.end.jobId} withdrawn by its deadline`);
    this.wire.splice(this.wire.indexOf(call), 1);
    call.answer("later");
  }

  /** A computer stops: by its own stop (`clean`), which marks what it kills, or by a crash. */
  stop(work: boolean, clean: boolean): void {
    const side = this.side(work);
    if (!side.up) return;
    this.trace.push(`${work ? "work" : "home"} ${clean ? "stops" : "crashes"}`);
    if (clean) {
      for (const owner of work ? WORK_TASKS : HOME_TASKS) this.clientStops(work, owner);
      side.ends.close();
      for (const [id, owner] of side.running) {
        side.store.markStopped(id, owner, this.clock);
        this.owed.set(id, "stopped");
      }
    }
    for (const owner of work ? WORK_TASKS : HOME_TASKS) this.clients.delete(owner);
    this.saving.delete(work);
    side.running.clear();
    if (work) {
      this.workUp = false;
      // Every waiting request ends with its run: its own stop answers each
      // as unanswered, and a crash answers nothing. One already sent may
      // still reach the home.
      for (const call of this.wire.splice(0)) {
        if (this.random() < 0.5) this.inFlight.push(call.end);
        if (clean) call.answer("later");
      }
    } else {
      this.homeUp = false;
      this.homeTurn = undefined;
    }
  }

  start(work: boolean): void {
    if (work) {
      if (this.workUp) return;
      this.trace.push("work starts");
      this.workUp = true;
      this.work = this.startWork();
    } else {
      if (this.homeUp) return;
      this.trace.push("home starts");
      this.homeUp = true;
      this.home = this.startHome();
    }
  }

  /** Every job ends and both computers settle: what was owed is now heard. */
  async drain(): Promise<void> {
    this.start(false);
    this.start(true);
    for (const work of [false, true]) {
      const side = this.side(work);
      for (const id of [...side.running.keys()]) {
        const owner = side.running.get(id) as string;
        side.running.delete(id);
        this.owed.set(id, "exited");
        side.ends.exited({
          jobId: id,
          ownerId: owner,
          command: `pnpm job ${id}`,
          exitCode: 0,
          startedAt: this.startOf.get(id),
          durationMs: 1,
          tail: "",
        });
      }
      for (const owner of work ? WORK_TASKS : HOME_TASKS) this.clientEnds(work, owner);
    }
    for (let round = 0; round < 50 && this.homeTurn; round++) {
      this.homeNextTurn();
      await new Promise((go) => setImmediate(go));
    }
    // What its deadline left unanswered goes at the work computer's next start.
    for (let round = 0; round < 50 && (this.wire.length > 0 || this.workRows() > 0); round++) {
      for (const end of this.inFlight.splice(0)) hear(this.home.inbox, end);
      while (this.wire.length > 0) this.deliver(false);
      await new Promise((go) => setImmediate(go));
      if (this.wire.length === 0 && this.workRows() > 0) {
        this.stop(true, false);
        this.start(true);
      }
    }
  }

  workRows(): number {
    return this.work.store.rows().length;
  }

  /** The next case starts from nothing kept on either computer. */
  close(): void {
    this.db.exec("DELETE FROM jobs; DELETE FROM inbox; DELETE FROM inbox_once;");
    rmSync(this.dir, { recursive: true, force: true });
  }
}

describe("a background job's end", () => {
  const worlds: World[] = [];
  afterEach(() => {
    for (const world of worlds.splice(0)) world.close();
  });

  it(`reaches its crewmate exactly once, as it really ended, across any restart or update of either computer (seed ${SEED}, ${CASES} cases)`, async () => {
    const random = seeded(SEED);
    // One database for every case (opening one runs every migration), emptied between them.
    const db = openInMemoryDatabase();
    for (let at = 0; at < CASES; at++) {
      const world = new World(db, random);
      worlds.push(world);
      for (let step = 0; step < STEPS; step++) {
        world.step();
        // Answers land between steps, as the event loop lands them.
        await new Promise((go) => setImmediate(go));
      }
      await world.drain();
      const ends = heard(world.db);
      const wrong = [...world.owed]
        .map(([id, last]) => ({
          id,
          owed: spoken([
            ...(world.owedBefore.get(id) ?? []),
            ...(last === "nothing" ? [] : [last]),
          ]),
          told: spoken(ends.get(id) ?? []),
        }))
        .filter(({ owed, told }) => told !== owed)
        .map(({ id, owed, told }) => `${id}: owed ${owed}, heard ${told}`);
      expect(wrong, `case ${at}: ${world.trace.join("; ")}`).toEqual([]);
      // Each run of the home told the rows its start found first, oldest
      // first, whatever this run saw meanwhile (INF-17511's ask).
      for (const run of world.homeRuns) {
        const found = run.told.slice(0, run.found.length);
        expect(found, `case ${at}: ${world.trace.join("; ")}`).toEqual(
          run.found.slice(0, found.length),
        );
      }
      // Nothing is left to tell on either computer.
      expect(world.home.store.rows(), `case ${at}`).toEqual([]);
      expect(world.work.store.rows(), `case ${at}: ${world.trace.join("; ")}`).toEqual([]);
      world.close();
      worlds.pop();
    }
  }, 60_000);

  // INF-19201 (#2320): the generated orders above reach this one too rarely
  // to rely on: the home's answer to a first run's end lands late.
  it("keeps a resumed subagent's run when the home's answer to its earlier run lands late", async () => {
    const tasks = new PlacedTasks(scratchDir("job-ends-late-"));
    tasks.writeState("t1", tasks.state("t1"));
    const store = tasks.jobRowStore;
    const survey = { id: "a9e93eac", ownerId: "t1", command: "Survey the rivets" };
    store.keep({
      ...survey,
      startedAt: 1_000,
      exit: { exitCode: 0, durationMs: 37_000, tail: "Forty rivets.", outcome: "completed" },
    });
    let answer: (told: Told) => void = () => {};
    const ends = new JobEnds({
      store,
      tell: () =>
        new Promise<Told>((go) => {
          answer = go;
        }),
      now: () => 90_000,
    });
    ends.recover();
    ends.clientNamed("t1", [{ id: survey.id, description: survey.command }]);
    answer("kept");
    await new Promise((go) => setImmediate(go));
    expect(store.rows()).toEqual([{ ...survey, startedAt: 90_000 }]);
  });
});
