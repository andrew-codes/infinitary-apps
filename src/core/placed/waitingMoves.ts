import { englishOf, type Said, said } from "@shared/i18n/said";
import type { LoadDemand, LoadRun } from "@shared/load";
import type { ComputerMove } from "@shared/placement";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import type { ComputerResourcesView } from "@shared/resources";
import type { TaskRecord } from "../storage/taskRecords";
import type { ComputerSaid } from "./hoursEnd";
import {
  LINE_WAIT_BOUND_MS,
  type LineDestination,
  type LineReach,
  lineDestinations,
} from "./lineWait";
import { MOVED_PLACE_MS } from "./loadLine";

/**
 * Work waiting in a full heavy-run line moves to a computer that may take it
 * now (docs/heavy-runs.md, "Waiting work that moves"). It decides which task
 * is asked to move, where and when; the move path itself takes the run out of
 * the line, waits for the crewmate's turn to end and gives the run its place
 * back (docs/heavy-runs.md, "A task that moves").
 */

/** The least time between two moves the app asks of one task for a wait. */
export const WAIT_MOVE_GAP_MS = 15 * 60_000;
/** How often the lines are looked over: a reading comes every two seconds, a wait lasts half an hour. */
const LOOK_MS = 15_000;
/** How long a task no destination took is left before the same destinations are read for it again. */
const RECHECK_MS = 5 * 60_000;

/** One task whose run waits in one computer's line, as the rule reads it. */
export type WaitMoveFacts = {
  /** That computer's System resource scheduler is on, so its line makes runs wait. */
  lineOn: boolean;
  /** How long its run has waited in this computer's line, never counting a wait it brought from another. */
  waitedMs: number;
  /** Its place follows Automatic: no computer named for it, its parent or its project. */
  automatic: boolean;
  /** The captain kept it in this computer's line (`WorkShape.line_kept`). */
  kept: boolean;
  /** The captain moved it to this computer, or a move the app asked off it was cancelled (`WaitMove.stays`). */
  stays: boolean;
  /** Infinitary may move it now (no `moveBlocker`). */
  movable: boolean;
  /**
   * Nothing would hold its move past its turn: no run of it going in the line,
   * and no merge, open page or open review. Its waiting run would otherwise
   * leave the line for a move that cannot start.
   */
  clear: boolean;
  /** Time since the app last asked to move it for a wait; undefined when it never did. */
  sinceAskedMs: number | undefined;
};

/** Whether a task may be asked to move for its wait, wherever it would go. */
export function waitMoveDue(facts: WaitMoveFacts): boolean {
  return (
    facts.lineOn &&
    facts.waitedMs >= LINE_WAIT_BOUND_MS &&
    facts.automatic &&
    !facts.kept &&
    !facts.stays &&
    facts.movable &&
    facts.clear &&
    (facts.sinceAskedMs === undefined || facts.sinceAskedMs >= WAIT_MOVE_GAP_MS)
  );
}

/** What the sweep reaches outside this module. */
export type WaitingMovesHost = LineReach & {
  now(): number;
  task(taskId: string): TaskRecord | undefined;
  /** Every active task, whose moves under way hold room where they go. */
  active(): readonly TaskRecord[];
  automatic(record: TaskRecord): boolean;
  kept(record: TaskRecord): boolean;
  movable(record: TaskRecord): boolean;
  /** Nothing but its turn and its waiting run would hold a move of it (`ComputerMoveEligibility.moveWouldWaitFor`). */
  clear(record: TaskRecord): boolean;
  /**
   * Where Automatic sends it among `to`, reading the standing directions as a
   * start does: `stays` keeps it where it is, `unsure` settles nothing.
   */
  choose(
    record: TaskRecord,
    to: readonly (LineDestination & { roomFor: number })[],
  ): Promise<{ computerId: string | null } | "stays" | "unsure">;
  /** Writes when, and with what declaration, a move was asked, before it is asked. */
  asked(taskId: string, demand: LoadDemand): void;
  move(
    taskId: string,
    to: string | null,
    waitedMinutes: number,
  ): Promise<{ ok: boolean; text: string }>;
};

/** A task due to move, with the largest processors and memory any of its waiting runs declares. */
type Due = {
  record: TaskRecord;
  on: string | null;
  waitedMs: number;
  demand: LoadDemand;
};

/** A computer as a move names it: its device id, or `this-mac`. */
const lineId = (computerId: string | null) => computerId ?? RUNS_ON_THIS_MAC;
/** The sweep as the resource notices drive it, and what the line's own card then leaves to it. */
export type WaitingMovesFeed = {
  observe(view: ComputerResourcesView): Promise<void>;
  /**
   * The app moves this task for a wait by itself, has yet to try, or was
   * plainly told to leave it, so no card offers it. One it tried and could
   * not move is offered.
   */
  movesItself(taskId: string): boolean;
};

/** Why a move may not land, `unread` with no current reading to tell by; undefined when it may. */
type LandingAnswer = "kept" | "destination" | "unread" | undefined;
const lineIds = (to: readonly LineDestination[]) =>
  to.map(({ computerId }) => lineId(computerId)).join("\n");
const placeKey = (computerId: string | null, id: string) => `${computerId ?? ""}\n${id}`;

/**
 * The sweep, on the home's resource feed. One look at a time: each task is
 * read, checked and asked before the next is chosen, so the room one move
 * takes is counted before another goes to the same computer.
 */
export class WaitingMoves implements WaitingMovesFeed {
  /** When each waiting run was first seen in the line it is in, by computer and run. */
  private readonly firstSeen = new Map<string, number>();
  /** When each task last had a run in a computer's line, by computer and task. */
  private readonly lastIn = new Map<string, number>();
  private readonly checked = new Map<string, { to: string; at: number }>();
  /** Tasks whose last try settled nothing: no move check passed, the answer was unsure, or the ask was refused. */
  private readonly unmoved = new Set<string>();
  private looked: number | undefined;
  private looking: Promise<void> | undefined;

  constructor(private readonly host: WaitingMovesHost) {}

  observe(view: ComputerResourcesView): Promise<void> {
    const now = this.host.now();
    this.note(view, now);
    if (this.looking) return this.looking;
    if (this.looked !== undefined && now - this.looked < LOOK_MS && now >= this.looked)
      return Promise.resolve();
    this.looked = now;
    const look = this.look().finally(() => {
      this.looking = undefined;
    });
    this.looking = look;
    return look;
  }

  movesItself(taskId: string): boolean {
    const record = this.host.task(taskId);
    return (
      record !== undefined &&
      !this.unmoved.has(taskId) &&
      this.host.automatic(record) &&
      !staysPut(record)
    );
  }

  /**
   * Whether a move the app asked itself may still land, by the rule that
   * asked it, once its crewmate's turn is over: hours may have closed, a keep
   * been recorded or the room gone since. One asked for the hours ignores
   * that computer's line and room, as its ask did. For a wait, its own held
   * room is not counted against it, nor do runs the app moved there before
   * it fill the line. A computer with no current reading is asked for one
   * first: with the turn over, nothing else may be asking.
   */
  async landing(
    record: TaskRecord,
    move: Pick<ComputerMove, "to" | "waited">,
  ): Promise<LandingAnswer> {
    const answer = this.mayLand(record, move);
    if (answer !== "unread") return answer;
    const there = this.host
      .snapshot()
      .computers.find(({ computerId }) => lineId(computerId) === move.to);
    if (!there) return answer;
    await this.host.readNext?.(there.computerId);
    return this.mayLand(this.host.task(record.id) ?? record, move);
  }

  private mayLand(record: TaskRecord, move: Pick<ComputerMove, "to" | "waited">): LandingAnswer {
    if (!this.host.automatic(record) || this.host.kept(record)) return "kept";
    const { computers } = this.host.snapshot();
    const there = computers.find(({ computerId }) => lineId(computerId) === move.to);
    if (!there) return "unread";
    const to = there.computerId;
    if (this.host.inHours?.(to) === false) return "destination";
    if (move.waited === undefined) return undefined;
    if (there.load?.status !== "fresh" || there.reading.status !== "fresh") return "unread";
    const runs = there.load.runs;
    const sent = runs.filter((run) => sentForWait(this.host.task(run.taskId), to));
    const line = { ...there.load, runs: runs.filter((run) => !sent.includes(run)) };
    const ready = lineDestinations({ computers: [{ ...there, load: line }] }, this.host);
    const [left] = this.unheld(ready, new Set([record.id, ...sent.map((run) => run.taskId)]));
    if (!left) return "destination";
    const demand = record.shape?.wait_move?.demand ?? { cpu: 0, memoryBytes: 0 };
    // A running one already shows in the reading; one still waiting does not.
    const queued = sent.filter((run) => run.state === "waiting");
    const free = (key: keyof LoadDemand) =>
      left.room[key] - queued.reduce((sum, run) => sum + run.demand[key], 0);
    return free("cpu") >= demand.cpu && free("memoryBytes") >= demand.memoryBytes
      ? undefined
      : "destination";
  }

  private note(view: ComputerResourcesView, now: number): void {
    for (const { computerId, load } of view.computers) {
      if (load?.status !== "fresh") continue;
      const here = new Set(load.runs.map((run) => placeKey(computerId, run.id)));
      const prefix = placeKey(computerId, "");
      for (const key of this.firstSeen.keys())
        if (key.startsWith(prefix) && !here.has(key)) this.firstSeen.delete(key);
      for (const run of load.runs) {
        const key = placeKey(computerId, run.id);
        if (!this.firstSeen.has(key)) this.firstSeen.set(key, now);
        this.lastIn.set(placeKey(computerId, run.taskId), now);
      }
    }
    for (const [key, at] of this.lastIn)
      if (now - at > MOVED_PLACE_MS) {
        const taskId = key.slice(key.indexOf("\n") + 1);
        this.lastIn.delete(key);
        this.checked.delete(taskId);
        this.unmoved.delete(taskId);
      }
  }

  private async look(): Promise<void> {
    const tried = new Set<string>();
    for (;;) {
      const next = this.next(tried);
      if (!next) return;
      tried.add(next.due.record.id);
      await this.consider(next.due, next.to);
    }
  }

  /**
   * The most urgent task due to move that some computer has room for, longest
   * waiting first. One still held by its last check is passed over here, so a
   * line of tasks that stay put is read once a look, never once per task.
   */
  private next(tried: ReadonlySet<string>): { due: Due; to: LineDestination[] } | undefined {
    const view = this.host.snapshot();
    const ready = lineDestinations(view, this.host);
    if (ready.length === 0) return undefined;
    const due = this.due(view).filter(({ record }) => !tried.has(record.id));
    if (due.length === 0) return undefined;
    const room = this.unheld(ready);
    for (const each of due) {
      const to = roomFor(room, each);
      if (to.length > 0 && !this.held(each, to)) return { due: each, to };
    }
    return undefined;
  }

  private held({ record }: Due, to: readonly LineDestination[]): boolean {
    const last = this.checked.get(record.id);
    return last?.to === lineIds(to) && this.host.now() - last.at < RECHECK_MS;
  }

  private due(view: ComputerResourcesView): Due[] {
    const now = this.host.now();
    const due: Due[] = [];
    for (const { computerId, load } of view.computers) {
      if (load?.status !== "fresh") continue;
      const byTask = new Map<string, LoadRun[]>();
      for (const run of load.runs) byTask.set(run.taskId, [...(byTask.get(run.taskId) ?? []), run]);
      for (const [taskId, runs] of byTask) {
        // Read from the line first: a line can hold a hundred runs, and most are younger.
        if (!runs.some((run) => (run.ageMs ?? 0) >= LINE_WAIT_BOUND_MS)) continue;
        const record = this.host.task(taskId);
        if (!record || (record.deviceId ?? null) !== computerId) continue;
        const waiting = runs.filter((run) => run.state === "waiting");
        const waitedMs = Math.max(
          0,
          ...waiting.map((run) => this.waitedHere(computerId, run, record, now)),
        );
        const memory = record.shape?.wait_move;
        const facts: WaitMoveFacts = {
          lineOn: load.scheduler !== "off",
          waitedMs,
          automatic: this.host.automatic(record),
          kept: this.host.kept(record),
          stays: staysPut(record),
          movable: this.host.movable(record),
          clear: waiting.length === runs.length && this.host.clear(record),
          sinceAskedMs: memory?.asked === undefined ? undefined : now - memory.asked,
        };
        if (!waitMoveDue(facts)) continue;
        due.push({
          record,
          on: computerId,
          waitedMs,
          demand: {
            cpu: Math.max(...waiting.map((run) => run.demand.cpu)),
            memoryBytes: Math.max(...waiting.map((run) => run.demand.memoryBytes)),
          },
        });
      }
    }
    return due.sort((a, b) => a.record.priority - b.record.priority || b.waitedMs - a.waitedMs);
  }

  /**
   * How long a run has waited in this line. A run that kept its place through
   * a move carries its first join time, so one that joined before its task
   * landed here counts from when it was first seen here; a restart counts it
   * from the restart, which only makes the wait longer.
   */
  private waitedHere(
    computerId: string | null,
    run: LoadRun,
    record: TaskRecord,
    now: number,
  ): number {
    const age = run.ageMs ?? 0;
    const landed = record.shape?.wait_move?.landed;
    if (landed === undefined || now - age >= landed) return age;
    return Math.min(age, now - (this.firstSeen.get(placeKey(computerId, run.id)) ?? now));
  }

  /**
   * The room left on each destination once every task the app already sent
   * there for a wait has its own: one still moving, and one that landed whose
   * run has not joined the line yet, for as long as that line keeps its place.
   * `besides` names tasks a landing counts itself.
   */
  private unheld(
    ready: readonly LineDestination[],
    besides: ReadonlySet<string> = new Set(),
  ): LineDestination[] {
    const now = this.host.now();
    const room = ready.map((each) => ({ ...each, room: { ...each.room } }));
    for (const record of this.host.active()) {
      const memory = record.shape?.wait_move;
      if (!memory?.demand || besides.has(record.id)) continue;
      const move = record.shape?.computer_move;
      const on = record.deviceId ?? null;
      const going =
        move?.waited !== undefined && (move.phase === "waiting" || move.phase === "moving");
      const landed =
        memory.landed !== undefined &&
        now - memory.landed < MOVED_PLACE_MS &&
        (this.lastIn.get(placeKey(on, record.id)) ?? Number.NEGATIVE_INFINITY) < memory.landed;
      for (const each of room) {
        const there = going
          ? move.to === lineId(each.computerId)
          : landed && on === each.computerId;
        if (!there) continue;
        each.room.cpu -= memory.demand.cpu;
        each.room.memoryBytes -= memory.demand.memoryBytes;
      }
    }
    return room;
  }

  private async consider(due: Due, to: LineDestination[]): Promise<void> {
    const { record, on } = due;
    this.checked.set(record.id, { to: lineIds(to), at: this.host.now() });
    const passed = await this.host.moveDestinations(
      record.id,
      to.map(({ computerId, label }) => ({ computerId, label })),
    );
    const able = to.filter((each) => passed.some((one) => one.computerId === each.computerId));
    if (able.length === 0) {
      this.unmoved.add(record.id);
      return;
    }
    const chosen = await this.host.choose(
      record,
      able.map((each) => ({ ...each, roomFor: tasksLike(each.room, due.demand) })),
    );
    if (chosen === "unsure") {
      this.unmoved.add(record.id);
      return;
    }
    this.unmoved.delete(record.id);
    if (chosen === "stays") return;
    // Those reads took time: the run may have started, or the room gone.
    const view = this.host.snapshot();
    const still = this.due(view).find((each) => each.record.id === record.id && each.on === on);
    if (!still) return;
    const room = roomFor(this.unheld(lineDestinations(view, this.host)), still);
    if (!room.some(({ computerId }) => computerId === chosen.computerId)) return;
    this.host.asked(record.id, still.demand);
    this.checked.delete(record.id);
    const minutes = Math.floor(still.waitedMs / 60_000);
    const answer = await this.host.move(record.id, chosen.computerId, minutes);
    if (answer.ok) return;
    this.unmoved.add(record.id);
    console.warn(`[load] ${record.key || record.id} was not moved for its wait: ${answer.text}`);
  }
}

/** The captain moved it to the computer it is on, or cancelled a move the app asked off it. */
function staysPut(record: TaskRecord): boolean {
  const stays = record.shape?.wait_move?.stays;
  return stays !== undefined && stays === (record.deviceId ?? null);
}

/** Whether the app moved the task to this computer for a wait. */
function sentForWait(record: TaskRecord | undefined, on: string | null): boolean {
  const memory = record?.shape?.wait_move;
  return (
    record !== undefined &&
    (record.deviceId ?? null) === on &&
    memory?.asked !== undefined &&
    memory.landed !== undefined &&
    memory.landed >= memory.asked &&
    memory.stays === undefined
  );
}

/** The destinations with room for a task's waiting runs, never the computer it waits on. */
function roomFor(ready: readonly LineDestination[], { on, demand }: Due): LineDestination[] {
  return ready.filter(
    ({ computerId, room }) =>
      computerId !== on && room.cpu >= demand.cpu && room.memoryBytes >= demand.memoryBytes,
  );
}

function tasksLike(room: LoadDemand, demand: LoadDemand): number {
  return Math.floor(Math.min(room.cpu / demand.cpu, room.memoryBytes / demand.memoryBytes));
}

/**
 * A move the app asked for a wait, as Activity and the feed say it: how long
 * the run waited, the computer it waited on and the one it goes to.
 */
export function waitMoveLine(
  minutes: number,
  from: ComputerSaid,
  to: ComputerSaid,
  when: "asked" | "moved",
): { text: string; said: Said } {
  const fills = { from, to, minutes: String(minutes) };
  const fact = when === "asked" ? said("placeWaitMoveAsked", fills) : said("placeWaitMoved", fills);
  return { text: englishOf(fact), said: fact };
}
