import type { LoadDemand, LoadRun } from "@shared/load";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import type { ComputerResourcesView } from "@shared/resources";
import type { TypedWake } from "../orchestrator/wakes";
import { pressureBlocksAdmission, resourceCapacity } from "./resourceCapacity";

export const LINE_WAIT_BOUND_MS = 30 * 60_000;
const ONCE_PREFIX = "line-wait:";
/** The member a line's told choices carry for a run its low disk holds (`LineWaitFacts.disk`). */
const DISK_MEMBER = "disk";

export type Computer = { computerId: string | null; label: string };
/** A computer a move may go to, `moveTo` the value move_task's computer takes for it. */
type MoveDestination = Computer & { moveTo: string };
/** A computer that takes work now, with an empty line and the room its line gives. */
export type LineDestination = Computer & { room: LoadDemand };
type TaskRun = LoadRun & { key: string; taskState: "open" | "finished" | "unknown" };
/**
 * The room the waiting computer's line last compared its first waiting run's ask
 * against: the sampled room less what running runs reserve, or installed memory
 * when nothing runs. A sampled reading alone can show far more than the line gives.
 */
export type LineRoom = { id: string; key: string; ask: LoadDemand; free: LoadDemand };
/**
 * A task with a run past the bound in this computer's line that could move
 * now: the oldest wait of its runs, where it could go, its priority when not
 * normal, and what its move would still wait for once its waiting run left the line.
 */
export type LineMoveOffer = {
  taskId: string;
  key: string;
  ageMs: number;
  to: MoveDestination[];
  priority?: number;
  waitsFor?: string[];
};
/** A run past the bound that its line holds for its disk's low free space. */
export type LineDiskHold = { key: string; ageMs: number; freeBytes: number };
/**
 * One computer's line with a choice for the first mate: tasks that can move
 * and are neither kept nor moved by the app itself, or a run its low disk
 * holds. What runs there and what is left out the first mate reads on demand.
 */
export type LineWaitFacts = Computer & {
  kind: "line-wait";
  /** The one move card this computer's line keeps (`lineMoveCard`). */
  card?: string;
  /** Every task in this computer's line that could move and is neither kept nor moved by the app itself. */
  movable?: LineMoveOffer[];
  lineRoom?: LineRoom;
  disk?: LineDiskHold;
  /** A wake saved before one wake per line: the run it was about. */
  run?: TaskRun & { ageMs: number };
  /** A wake saved before one wake per line: the line's running runs. */
  running?: TaskRun[];
  /** A wake saved before one wake per line: other computers with room for its run. */
  destinations?: (Computer & { room: LoadDemand })[];
  /** A wake saved before one wake per line: the tasks the captain kept there. */
  kept?: string[];
  /** A wake saved before `movable`: this run's own destinations, without `moveTo`. */
  moveDestinations?: Computer[];
};

/** One run past the bound in a computer's line, with the computers whose room fits it. */
type Wait = Computer & {
  run: TaskRun & { ageMs: number };
  destinations: (Computer & { room: LoadDemand })[];
};

/**
 * The id of the one card offering moves out of a computer's line, so each
 * later wait revises that card instead of raising another beside it.
 */
export function lineMoveCard(computerId: string | null): string {
  return `line-move-${(computerId ?? "home").toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
}

/** The value move_task's computer takes for a computer the line names. */
function moveTo({ computerId, label }: Computer): MoveDestination {
  return { computerId, label, moveTo: computerId ?? RUNS_ON_THIS_MAC };
}

/** What a wake offers, reading a wake saved before `movable` as an offer for its own run. */
export function lineMoveOffers(facts: LineWaitFacts): LineMoveOffer[] {
  if (facts.movable) return facts.movable;
  const to = (facts.moveDestinations ?? []).map(moveTo);
  return to.length && facts.run
    ? [{ taskId: facts.run.taskId, key: facts.run.key, ageMs: facts.run.ageMs, to }]
    : [];
}

/** What decides where a waiting run may go, one rule for the line's notice and the app's own moves. */
export type LineReach = {
  snapshot: () => ComputerResourcesView;
  /** Asks one computer for a new reading, which nothing else does while no crew work goes on, and waits for it. */
  readNext?: (computerId: string | null) => Promise<unknown>;
  takesWork: (computerId: string) => boolean;
  /** Whether a computer's own work hours are open now; none means always (docs/devices.md, "Work hours"). */
  inHours?: (computerId: string | null) => boolean;
  /** Those of `computers` whose move checks pass for the task now. */
  moveDestinations: (taskId: string, computers: Computer[]) => Promise<Computer[]>;
};

/**
 * The computers a waiting run could go to now, read by the line's notice and
 * by the app's own moves (`WaitingMoves`): each takes work, is inside its work
 * hours, and has a fresh empty line, no pressure that blocks admission and
 * fresh room.
 */
export function lineDestinations(
  view: ComputerResourcesView,
  options: Pick<LineReach, "takesWork" | "inHours">,
): LineDestination[] {
  return view.computers.flatMap(({ computerId, label, load, reading }) => {
    if (load?.status !== "fresh" || load.runs.length > 0) return [];
    if (computerId !== null && !options.takesWork(computerId)) return [];
    if (options.inHours && !options.inHours(computerId)) return [];
    if (reading.status !== "fresh" || pressureBlocksAdmission(reading.observation.memory))
      return [];
    const room = resourceCapacity(reading);
    return room ? [{ computerId, label, room }] : [];
  });
}

const lineName = (computerId: string | null) => computerId ?? "home";

/**
 * What a line's last wake offered: its card, when, and its members (task ids,
 * and `disk` for a disk hold). The once name carries them, so a restart reads
 * them back from the inbox: `line-wait:<computer>:<card>:<at>:<members>`.
 */
type Told = { card: string; at: number; members: Set<string> };

function toldOnce(computer: string, told: Told): string {
  return `${ONCE_PREFIX}${computer}:${told.card}:${told.at}:${[...told.members].sort().join("+")}`;
}

/** The last told choices per line; once names saved before one wake per line name a run and are skipped. */
function readTold(names: string[]): Map<string, Told> {
  const told = new Map<string, Told>();
  for (const name of names) {
    const parts = name.slice(ONCE_PREFIX.length).split(":");
    if (parts.length < 4) continue;
    const [members = "", at = "", card = ""] = parts.splice(-3).reverse();
    const when = Number(at);
    if (!card || !Number.isFinite(when)) continue;
    const computer = parts.join(":");
    const earlier = told.get(computer);
    if (earlier && earlier.at > when) continue;
    told.set(computer, { card, at: when, members: new Set(members ? members.split("+") : []) });
  }
  return told;
}

/**
 * One wake per computer's line, and only for a choice the first mate has not
 * heard (docs/heavy-runs.md, "Capacity and pressure"): a task past the bound that
 * another computer with room takes, whose move checks pass and that the
 * captain did not keep there, or a run its low disk holds. A line whose
 * waiting tasks cannot move or are all kept wakes nobody; a run holding the
 * line too long is the job bound's to tell (`jobWakes.ts`). At most one wake
 * per line per bound, and none while every choice it would name was already
 * on the line's current card.
 */
export class LineWait {
  private readonly told: Map<string, Told>;
  private readonly pending = new Set<string>();
  /** The candidates each line last checked and when, so a reading every few seconds checks them once per bound. */
  private readonly checked = new Map<string, { key: string; at: number }>();
  private readonly cards = new Map<string, { id: string; at: number }>();
  private readonly now: () => number;

  constructor(
    private readonly options: LineReach & {
      task: (taskId: string) => Pick<TaskRun, "key" | "taskState"> | undefined;
      /** Whether the task stays off the offer: kept on this computer (`WorkShape.line_kept`), or moved by the app itself. */
      kept?: (taskId: string, computerId: string | null) => boolean;
      /** What a move of the task asked now would wait for once its waiting runs left the line. */
      waitsFor?: (taskId: string) => string[];
      /**
       * The id the line's card goes up under: emit_card refuses a card with
       * actions under an id the captain already answered with a choice, so
       * after a choice the next wait offers the next id in the series.
       */
      cardId?: (stableId: string) => string;
      notify: (wake: TypedWake) => unknown;
      heard: (prefix: string) => string[];
      now?: () => number;
    },
  ) {
    this.now = options.now ?? Date.now;
    this.told = readTold(options.heard(ONCE_PREFIX));
  }

  observe(view: ComputerResourcesView): void {
    const lines = new Map<string | null, Wait[]>();
    for (const wait of this.waits(view)) {
      const line = lines.get(wait.computerId) ?? [];
      line.push(wait);
      lines.set(wait.computerId, line);
    }
    for (const [computerId, waits] of lines) this.consider(computerId, waits);
  }

  private card(computerId: string | null): string {
    const stable = lineMoveCard(computerId);
    return this.options.cardId?.(stable) ?? stable;
  }

  private isKept(wait: Wait): boolean {
    return this.options.kept?.(wait.run.taskId, wait.computerId) === true;
  }

  /**
   * Whether a wake for these members now would tell the line something new,
   * inside no earlier wake's bound. The card is read last: it reads the card
   * store, and every resource reading asks this.
   */
  private news(computerId: string | null, card: () => string, members: Set<string>): boolean {
    if (members.size === 0) return false;
    const told = this.told.get(lineName(computerId));
    if (!told) return true;
    if (this.now() - told.at < LINE_WAIT_BOUND_MS) return false;
    if ([...members].some((member) => !told.members.has(member))) return true;
    return told.card !== card();
  }

  /**
   * The line's card id as a reading compares it, read from the card store at
   * most once per bound per line: a busy line asks on every resource reading,
   * and a card answered since waits at most that bound to be heard, as a new
   * wake would. The offer itself reads the card fresh (`publish`).
   */
  private readCard(computerId: string | null): string {
    const computer = lineName(computerId);
    const last = this.cards.get(computer);
    if (last && this.now() - last.at < LINE_WAIT_BOUND_MS) return last.id;
    const id = this.card(computerId);
    this.cards.set(computer, { id, at: this.now() });
    return id;
  }

  private consider(computerId: string | null, waits: Wait[]): void {
    const computer = lineName(computerId);
    if (this.pending.has(computer)) return;
    const candidates = waits.filter((wait) => wait.destinations.length > 0 && !this.isKept(wait));
    const disk = waits.some((wait) => wait.run.diskFreeBytes !== undefined);
    const hoped = new Set([
      ...candidates.map((wait) => wait.run.taskId),
      ...(disk ? [DISK_MEMBER] : []),
    ]);
    // Before any move check: a line with nothing new it could name stays quiet.
    if (!this.news(computerId, () => this.readCard(computerId), hoped)) return;
    const key = [...hoped].sort().join("+");
    const last = this.checked.get(computer);
    if (last?.key === key && this.now() - last.at < LINE_WAIT_BOUND_MS) return;
    this.checked.set(computer, { key, at: this.now() });
    this.pending.add(computer);
    void Promise.all(
      candidates.map((wait) =>
        this.options.moveDestinations(wait.run.taskId, wait.destinations).then(
          (eligible) => [wait.run.id, eligible] as const,
          () => [wait.run.id, [] as Computer[]] as const,
        ),
      ),
    ).then((checked) => {
      this.pending.delete(computer);
      this.publish(computerId, new Map(checked));
    });
  }

  /** The offer from the line as it reads once the move checks answered: a run must still wait, and room must still be there. */
  private publish(computerId: string | null, eligible: Map<string, Computer[]>): void {
    const current = [...this.waits(this.options.snapshot())].filter(
      (wait) => wait.computerId === computerId,
    );
    const offered = new Map<string, LineMoveOffer>();
    for (const wait of current.sort((a, b) => b.run.ageMs - a.run.ageMs)) {
      if (offered.has(wait.run.taskId) || this.isKept(wait)) continue;
      const checked = eligible.get(wait.run.id) ?? [];
      const to = wait.destinations
        .filter(({ computerId: id }) => checked.some((each) => each.computerId === id))
        .map(moveTo);
      if (!to.length) continue;
      const waitsFor = this.options.waitsFor?.(wait.run.taskId) ?? [];
      offered.set(wait.run.taskId, {
        taskId: wait.run.taskId,
        key: wait.run.key,
        ageMs: wait.run.ageMs,
        to,
        ...(wait.run.priority !== undefined ? { priority: wait.run.priority } : {}),
        ...(waitsFor.length ? { waitsFor } : {}),
      });
    }
    const held = current.find((wait) => wait.run.diskFreeBytes !== undefined);
    const movable = [...offered.values()];
    const members = new Set([
      ...movable.map(({ taskId }) => taskId),
      ...(held ? [DISK_MEMBER] : []),
    ]);
    const card = this.card(computerId);
    if (!this.news(computerId, () => card, members)) return;
    const first = current[0];
    if (!first) return;
    const room = this.lineRoom(computerId, this.options.snapshot());
    const told: Told = { card, at: this.now(), members };
    this.told.set(lineName(computerId), told);
    const facts: LineWaitFacts = {
      kind: "line-wait",
      computerId,
      label: first.label,
      ...(movable.length ? { card, movable } : {}),
      ...(room ? { lineRoom: room } : {}),
      ...(held?.run.diskFreeBytes !== undefined
        ? {
            disk: {
              key: held.run.key,
              ageMs: held.run.ageMs,
              freeBytes: held.run.diskFreeBytes,
            },
          }
        : {}),
    };
    this.options.notify({ facts, once: toldOnce(lineName(computerId), told) });
  }

  private keyed(run: LoadRun): TaskRun {
    return {
      ...run,
      ...(this.options.task(run.taskId) ?? { key: run.taskId, taskState: "unknown" }),
    };
  }

  private lineRoom(computerId: string | null, view: ComputerResourcesView): LineRoom | undefined {
    const load = view.computers.find((each) => each.computerId === computerId)?.load;
    if (load?.status !== "fresh") return undefined;
    const first = load.runs.find((run) => run.state === "waiting" && run.free);
    return first?.free
      ? { id: first.id, key: this.keyed(first).key, ask: first.demand, free: first.free }
      : undefined;
  }

  private *waits(view: ComputerResourcesView): Generator<Wait> {
    const ready = lineDestinations(view, this.options);
    for (const { computerId, label, load } of view.computers) {
      if (load?.status !== "fresh") continue;
      for (const run of load.runs) {
        const { ageMs } = run;
        if (run.state !== "waiting" || ageMs === undefined || ageMs < LINE_WAIT_BOUND_MS) continue;
        const destinations = ready.filter(
          (other) =>
            other.computerId !== computerId &&
            other.room.cpu >= run.demand.cpu &&
            other.room.memoryBytes >= run.demand.memoryBytes,
        );
        yield { computerId, label, run: { ...this.keyed(run), ageMs }, destinations };
      }
    }
  }
}
