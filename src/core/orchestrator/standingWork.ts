import { type BatchRecord, isBatchCheckName } from "@shared/batches";
import {
  failsAllowed,
  isRedCheckState,
  queuedSince,
  runNotStarted,
  waitsInQueue,
} from "@shared/checkSnapshot";
import { standing } from "../batches/line";
import type { TaskRecord } from "../storage/taskRecords";
import { liveFirstmateTask } from "../tasks/firstmateTasks";
import { failedStartOf } from "../tasks/roomRetry";
import { TaskService } from "../tasks/taskService";
import type { AskEnding } from "./askEnding";
import { latestCaptainAnswer } from "./captainAnswers";
import type { HeartbeatWaits } from "./idleLadder";
import { FIRST_LOOK_MS, lastRealStep, type RealStep, type StepHost } from "./standstill";
import type { WorkCapacityHost, WorkComputer } from "./workCapacity";

/**
 * Standing work (docs/automation.md, "The standstill clock"): every begun, unfinished task that
 * stands still, each wait followed to its end, and that end listed once with what waits behind
 * it. The ends are read from typed facts the record holds; a reason in words is carried to the
 * reader and never read here.
 */

export type StandingRepos = {
  /** Each project's id, name and saved batch record, as the project list reads them. */
  list(): readonly { id: string; name: string; batch?: BatchRecord }[];
};

export type StandingWorkHost = StepHost & {
  repos: StandingRepos;
  waits: HeartbeatWaits;
  ending: Pick<AskEnding, "openThreads" | "listedWork" | "state">;
  capacity: WorkCapacityHost;
};

/** A line several tasks share: one row, whoever waits in it. */
export type SharedLine =
  | { kind: "your-captain" }
  | { kind: "batch"; repoId: string }
  | { kind: "account"; accountId: string }
  | { kind: "computer"; computerId: string }
  | { kind: "computer-line"; computerId: string | null }
  | { kind: "check-queue"; repoId: string }
  | { kind: "starts" };

/** Where a wait ends: a task nothing moves, or a shared line. */
type End = { id: string; task?: TaskRecord; line?: SharedLine };
/** `moving` says at least one way out of the wait is work that runs now. */
type Leads = { ends: End[]; moving: boolean };

/** One task's own clock on a row. */
export type Standing = { task: TaskRecord; step: RealStep };

export type StandingRow = {
  /** The end's name, which its look is saved under: a task's id, a shared line's, or a request's. */
  id: string;
  task?: TaskRecord;
  line?: SharedLine;
  /** An open request with no live work and no answer the captain can reach. */
  ask?: { id: string; at: number };
  /**
   * The clocks that bring the row up: the end's own while it is begun, and each task's that waits
   * on it, from the later of the two last steps, since a step of what it waits for moves it too.
   */
  clocks: Standing[];
  /** The standing tasks whose wait ends here, the end left out. */
  behind: Standing[];
  /** Work nobody began, listed once because its last prerequisite closed after it was parked. */
  released?: number;
  /** The open requests its work answers. */
  asks: Set<string>;
};

export type StandingWork = {
  rows: StandingRow[];
  openAsks: number;
  /** Open work on request that is not a row or a saved plan, by how long since it was filed. */
  filedForLater: { under3Days: number; days3To14: number; over14Days: number };
  /** Open work on request built on an answer that closed: a saved plan not built. */
  savedPlans: { count: number; oldest?: number };
};

const DAY_MS = 24 * 60 * 60_000;

function lineId(line: SharedLine): string {
  switch (line.kind) {
    case "your-captain":
    case "starts":
      return `line:${line.kind}`;
    case "batch":
      return `line:batch:${line.repoId}`;
    case "account":
      return `line:account:${line.accountId}`;
    case "computer":
      return `line:computer:${line.computerId}`;
    case "computer-line":
      return `line:runs:${line.computerId ?? "home"}`;
    case "check-queue":
      return `line:checks:${line.repoId}`;
  }
}

/** Whether work on it was begun and is not over: a start was given, and the captain has not stopped it since. */
export function begun(tasks: TaskService, record: TaskRecord): boolean {
  if (record.kind !== "work" || TaskService.isClosed(record)) return false;
  const given =
    record.status === "active" ||
    liveFirstmateTask(record) ||
    record.startPolicy === "when-ready" ||
    failedStartOf(record) !== undefined;
  // Asked last: it reads the task's stop lines, which most work filed for later has no need of.
  return given && !tasks.starts.stoppedByCaptain(record);
}

type BatchPlace = {
  repoId: string;
  formed?: number;
  behind?: string;
  passedOver: boolean;
  /** When the newest batch took it, whether that batch is open or gave it back. */
  takenAt?: number;
};

/** Each change's place in its project's line or open batch, by task. */
export function batchPlaces(tasks: TaskService, repos: StandingRepos): Map<string, BatchPlace> {
  const places = new Map<string, BatchPlace>();
  const closed = (id: string) => {
    const task = tasks.get(id);
    return !task || TaskService.isClosed(task);
  };
  for (const { id: repoId, batch } of repos.list()) {
    if (!batch) continue;
    const { formed } = batch;
    const line = standing(batch, closed);
    for (const change of batch.line) {
      const joined = change.admitted ?? change.at;
      const carried = [
        ...(batch.open && batch.open.since === formed ? batch.open.members : []),
        ...(batch.finished ?? []).filter((one) => one.formed === formed).flatMap((o) => o.members),
      ].some((member) => member.taskId === change.taskId);
      const over =
        formed !== undefined && joined < formed && !carried ? line.passedOver(change) : undefined;
      places.set(change.taskId, {
        repoId,
        ...(formed !== undefined ? { formed } : {}),
        passedOver: over !== undefined,
        ...(over?.behind ? { behind: over.behind.taskId } : {}),
        ...(carried && formed !== undefined ? { takenAt: formed } : {}),
      });
    }
    for (const member of batch.open?.members ?? [])
      places.set(member.taskId, {
        repoId,
        formed: batch.open!.since,
        passedOver: false,
        takenAt: batch.open!.since,
      });
  }
  return places;
}

class Follow {
  private readonly known = new Map<string, Leads>();
  readonly places: Map<string, BatchPlace>;
  readonly computers: readonly WorkComputer[];

  constructor(
    private readonly host: StandingWorkHost,
    private readonly now: number,
  ) {
    this.places = batchPlaces(host.tasks, host.repos);
    this.computers = host.capacity.computers();
  }

  /** The row a task's own standing is listed on: a review is its builder's, which it moves. */
  private rowOf(record: TaskRecord): End {
    const builder =
      TaskService.isDeliveryChild(record) && record.parentId
        ? this.host.tasks.get(record.parentId)
        : undefined;
    const task = builder ?? record;
    return { id: task.id, task };
  }

  /** The ends of a task's waits. A wait already on the path is an end, so a loop is listed. */
  leads(record: TaskRecord, path: ReadonlySet<string> = new Set()): Leads {
    const known = this.known.get(record.id);
    if (known) return known;
    if (path.has(record.id)) return { ends: [this.rowOf(record)], moving: false };
    const read = this.read(record, new Set([...path, record.id]));
    this.known.set(record.id, read);
    return read;
  }

  /** The computer whose line has kept every run of the task waiting past a first look. */
  private heldInLine(record: TaskRecord): string | null | undefined {
    for (const { id, runs } of this.computers) {
      const own = (runs ?? []).filter((run) => run.taskId === record.id);
      if (own.length === 0) continue;
      const stuck = own.every(
        (run) => run.state === "waiting" && (run.ageMs ?? 0) >= FIRST_LOOK_MS,
      );
      return stuck ? id : undefined;
    }
    return undefined;
  }

  /** Whether its change's whole check run has waited past a first look for its CI to start it. */
  private heldInCheckQueue(record: TaskRecord): boolean {
    const items = record.delivery?.checks?.items ?? [];
    const since = runNotStarted(items) ? queuedSince(items) : undefined;
    return since !== undefined && this.now - since >= FIRST_LOOK_MS;
  }

  private read(record: TaskRecord, path: ReadonlySet<string>): Leads {
    const { tasks, waits } = this.host;
    const itself = this.rowOf(record);
    // The captain stopped it: what it waited for before that no longer moves it.
    if (record.status === "active" && !begun(tasks, record))
      return { ends: [itself], moving: false };
    const lines: SharedLine[] = [];
    const next: TaskRecord[] = [];
    let moving = false;
    const inLine = this.heldInLine(record);
    if (inLine !== undefined) lines.push({ kind: "computer-line", computerId: inLine });
    if (record.repoId && this.heldInCheckQueue(record))
      lines.push({ kind: "check-queue", repoId: record.repoId });
    const stuckInLine = lines.length > 0;
    const held = waits.witnesses(record.id, this.now);
    if (record.status === "active") {
      const atWork = record.activity === "running" || record.activity === "starting";
      // A computer out of reach says nothing of the turn it last had, so that turn is no work seen.
      if (held.outOfReach && record.deviceId)
        lines.push({ kind: "computer", computerId: record.deviceId });
      else if (!stuckInLine && (atWork || held.jobsRunning)) return { ends: [], moving: true };
      if (held.finishedCardUp || held.captainAside || held.putOff)
        lines.push({ kind: "your-captain" });
      const account = held.accountHeld ? waits.accountOf(record.id) : undefined;
      if (account) lines.push({ kind: "account", accountId: account });
      const place = held.mergeInLine ? this.places.get(record.id) : undefined;
      const behind = place?.behind ? tasks.get(place.behind) : undefined;
      if (behind) next.push(behind);
      else if (place && !place.passedOver) lines.push({ kind: "batch", repoId: place.repoId });
      next.push(...waits.unstartedWaits(record), ...waits.underwayWaits(record));
    } else
      next.push(...tasks.graph.waitingOn(record.id).filter((task) => !TaskService.isClosed(task)));
    if (held.decisionCardOpen) lines.push({ kind: "your-captain" });
    for (const part of tasks.graph.openChildren(record.id))
      if (TaskService.isDeliveryChild(part) || begun(tasks, part)) next.push(part);
    const ends = new Map<string, End>();
    for (const line of lines) ends.set(lineId(line), { id: lineId(line), line });
    for (const task of new Map(next.map((one) => [one.id, one])).values()) {
      const on = this.leads(task, path);
      moving ||= on.moving;
      for (const end of on.ends) ends.set(end.id, end);
    }
    if (ends.size > 0 || moving) return { ends: [...ends.values()], moving };
    const queued =
      record.status === "open" && !liveFirstmateTask(record) && !tasks.graph.awaitsStart(record);
    if (queued) {
      const line: SharedLine = { kind: "starts" };
      return { ends: [{ id: lineId(line), line }], moving: false };
    }
    // A reviewer that handed its verdict back stays open for the live proof. It holds nothing up,
    // and its builder's other waits say where the builder stands.
    if (
      TaskService.isDeliveryChild(record) &&
      record.status === "active" &&
      record.activity === "idle"
    )
      return { ends: [], moving: false };
    return { ends: [itself], moving: false };
  }
}

function savedPlan(tasks: TaskService, record: TaskRecord): boolean {
  const basis = tasks.graph.basisOf(record);
  const plan = basis ? tasks.resolve(basis.ref) : undefined;
  return plan?.status === "done" && plan.shape?.deliverable === "answer";
}

/** The open requests each live task answers, itself or through what it waits for. */
function coverage(host: StandingWorkHost, now: number) {
  const { tasks, ending } = host;
  const covered = new Map<string, Set<string>>();
  const missing: { id: string; at: number }[] = [];
  const threads = ending.openThreads(true);
  for (const thread of threads) {
    const { ask } = thread;
    if (ask.turnState === "open") continue;
    const pending = ending
      .listedWork(thread)
      .filter((task) => !TaskService.isClosed(task))
      .map((task) => task.id);
    if (pending.length === 0) {
      if (now - ask.at >= FIRST_LOOK_MS && ending.state(thread).kind === "missing")
        missing.push({ id: ask.id, at: ask.at });
      continue;
    }
    const seen = new Set<string>();
    for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
      if (seen.has(id)) continue;
      seen.add(id);
      covered.set(id, (covered.get(id) ?? new Set()).add(ask.id));
      for (const edge of tasks.graph.liveBlocks(id)) pending.push(edge.task.id);
    }
  }
  return { covered, missing, open: threads.length };
}

/**
 * When the last thing parked work waited for closed, if that came after the captain stopped it
 * or it was filed: the new fact that lets it be asked about once.
 */
function releasedAt(
  { tasks, waits }: StandingWorkHost,
  record: TaskRecord,
  covered: boolean,
  now: number,
): number | undefined {
  // Most work filed for later waited for nothing, so its stop lines are not read.
  const closed = tasks.graph.latestBlockerClose(record.id);
  if (closed === undefined) return undefined;
  const stopped = tasks.starts.stoppedByCaptain(record);
  if (!stopped && !covered) return undefined;
  if (tasks.graph.waitingOn(record.id).length > 0) return undefined;
  const parked = (stopped ? tasks.starts.latestStopAt(record.id) : undefined) ?? record.createdAt;
  // A card about it, up or answered since that close, already asked them.
  const asked = Math.max(parked, latestCaptainAnswer(tasks, record.id)?.at ?? 0);
  if (closed <= asked) return undefined;
  return waits.witnesses(record.id, now).decisionCardOpen ? undefined : closed;
}

/**
 * Every row there is now, due or not. A begun task that stands still is behind each end its waits
 * lead to; one whose every wait leads to work that runs now is behind none, since that work's
 * own clock starts when it stops.
 */
export function standingInventory(host: StandingWorkHost, now: number): StandingWork {
  const { tasks } = host;
  const follow = new Follow(host, now);
  const { covered, missing, open } = coverage(host, now);
  const rows = new Map<string, StandingRow>();
  const row = (id: string, end: Partial<StandingRow>) => {
    const held = rows.get(id) ?? { id, clocks: [], behind: [], asks: new Set<string>(), ...end };
    rows.set(id, held);
    return held;
  };
  const steps = new Map<string, RealStep>();
  const stepOf = (record: TaskRecord): RealStep => {
    const known = steps.get(record.id);
    if (known) return known;
    const own = lastRealStep(host, record);
    const taken = follow.places.get(record.id)?.takenAt;
    // The batch that carried its change combined it into a version of its own: a step.
    // i18n-exempt: served to the first mate in English
    const step: RealStep =
      taken !== undefined && taken > own.at ? { what: "taken into a batch", at: taken } : own;
    steps.set(record.id, step);
    return step;
  };
  const parked: TaskRecord[] = [];
  const filed: TaskRecord[] = [];
  for (const record of tasks.listLive()) {
    if (record.kind !== "work" || TaskService.isDeliveryChild(record)) continue;
    if (!begun(tasks, record)) {
      parked.push(record);
      continue;
    }
    const step = stepOf(record);
    if (now - step.at < FIRST_LOOK_MS) continue;
    for (const end of follow.leads(record).ends) {
      const held = row(end.id, end);
      if (end.id !== record.id) held.behind.push({ task: record, step });
      const moved = end.task && begun(tasks, end.task) ? stepOf(end.task) : step;
      held.clocks.push({ task: record, step: moved.at > step.at ? moved : step });
      for (const ask of covered.get(record.id) ?? []) held.asks.add(ask);
    }
  }
  for (const record of parked) {
    const asks = covered.get(record.id);
    const released = rows.has(record.id)
      ? undefined
      : releasedAt(host, record, asks !== undefined, now);
    if (released !== undefined && now - released >= FIRST_LOOK_MS) {
      // i18n-exempt: served to the first mate in English
      const step: RealStep = { what: "blocking task closed", at: released };
      const held = row(record.id, { task: record, released });
      held.clocks.push({ task: record, step });
      for (const ask of asks ?? []) held.asks.add(ask);
      continue;
    }
    if (record.status === "open" && !rows.has(record.id)) filed.push(record);
  }
  for (const ask of missing) row(`ask:${ask.id}`, { ask }).asks.add(ask.id);
  let counted: FiledCounts | undefined;
  const counts = () => (counted ??= filedCounts(tasks, filed, now));
  return {
    rows: [...rows.values()],
    openAsks: open,
    get filedForLater() {
      return counts().filedForLater;
    },
    get savedPlans() {
      return counts().savedPlans;
    },
  };
}

type FiledCounts = Pick<StandingWork, "filedForLater" | "savedPlans">;

/**
 * Read only once a reader asks for a count. While no row is due, the heartbeat reads the rows
 * every minute, and only a beat's text shows the counts, which look up what each filed task was
 * built on: a cost that grows with everything filed for later.
 */
function filedCounts(tasks: TaskService, filed: readonly TaskRecord[], now: number): FiledCounts {
  const filedForLater = { under3Days: 0, days3To14: 0, over14Days: 0 };
  const savedPlans: StandingWork["savedPlans"] = { count: 0 };
  for (const record of filed) {
    if (savedPlan(tasks, record)) {
      savedPlans.count += 1;
      savedPlans.oldest = Math.min(savedPlans.oldest ?? record.createdAt, record.createdAt);
      continue;
    }
    const age = now - record.createdAt;
    if (age < 3 * DAY_MS) filedForLater.under3Days += 1;
    else if (age <= 14 * DAY_MS) filedForLater.days3To14 += 1;
    else filedForLater.over14Days += 1;
  }
  return { filedForLater, savedPlans };
}

/** When a row's oldest clock began. */
export function standingSince(row: StandingRow): number {
  return Math.min(row.ask?.at ?? Infinity, ...row.clocks.map(({ step }) => step.at));
}

/** The change's own red checks, the unfinished ones and those its CI has not started, by the host's reading. */
export function checkFacts(record: TaskRecord) {
  const items = (record.delivery?.checks?.items ?? []).filter(
    ({ name }) => !isBatchCheckName(name),
  );
  return {
    red: items.filter((item) => isRedCheckState(item.state) && !failsAllowed(item)),
    pending: items.filter((item) => item.state === "pending").length,
    queued: items.filter(waitsInQueue).length,
  };
}
