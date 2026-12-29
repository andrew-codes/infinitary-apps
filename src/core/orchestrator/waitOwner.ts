import { type CardPlace, keepsCaptainTurn } from "@shared/cardPlace";
import { cardWord } from "@shared/cards";
import { assignedToFirstmate } from "@shared/routingPolicy";
import { FIRSTMATE_RECIPIENT, type InboxStore } from "../storage/inboxStore";
import type { TaskRecord } from "../storage/taskRecords";
import type { TaskGraph } from "../tasks/taskGraph";
import { gateFacts, liveGate, liveGates } from "../tasks/taskHolds";
import { TaskService } from "../tasks/taskService";
import type { IdleLadderHost } from "./idleLadder";
import { lastPartCardId } from "./lastPartCard";
import { asksAbout, questionsNaming } from "./reviewCard";

/**
 * Who owns a task's wait (INF-15889's plan, part owner-first;
 * docs/report-sort.md, "Who owns a wait"): a question reaches the captain
 * only when the captain owns the wait. The one reader the next-move check,
 * the idle ladder's third rung and the start path read.
 *
 * - `captain`: they stopped it, a card of it asks them, a first mate question
 *   names it, they put it off, their hands hold its browser, or the plan it
 *   waits on was saved for later, which only their Start on its saved build
 *   files.
 * - `task`: it waits on other work; `head` is the end of that chain, the
 *   task whose own move ends every wait behind it.
 * - `timer`: a time, a quota reset or an app update ends its gate.
 * - `job`: a running job's end, or a check-back inside the bound a job has,
 *   ends it; on started work outside the backlog, a check-back past that
 *   bound with nothing running has no owner, so the ladder's backstop still
 *   reaches it (`checkBackPastBound`).
 * - `outside`: its crew stop said someone outside the captain and crew ends it.
 * - `firstmate`: the first mate's own move ends it - work assigned to it, a
 *   crew stop naming it, or the go a queued task waits for.
 *
 * Undefined is no owner: nothing will move it until the first mate gives it
 * a move, so the first mate is asked first and the captain only after its
 * silence (`NET_WAKES`).
 */
export type WaitOwner =
  | { kind: "captain" }
  | { kind: "task"; head: TaskRecord }
  | { kind: "timer" }
  | { kind: "job" }
  | { kind: "outside" }
  | { kind: "firstmate"; why: "assigned" | "stop" | "go" };

/**
 * The first mate's unanswered wakes about ownerless standing work before the
 * app raises its own card: the captain's safety-net answer on INF-15889's
 * plan card, "A card after two unanswered wakes, saying your first mate was
 * silent".
 */
export const NET_WAKES = 2;

/** What one pass reads once per task, shared by every reading in it. */
export type OwnerPass = {
  stopped: Map<string, boolean>;
  putOff: Map<string, boolean>;
  putOffs?: PutOffIndex;
  captainCards?: Set<string>;
};

/**
 * The captain's put-offs as one pass reads them (`putOffsOnTasks`): the
 * tasks with a put-off of their own, and for each task a close put-off
 * waits for, the tasks waiting and when each put-off was kept.
 */
type PutOffIndex = {
  held: Set<string>;
  awaitedBy: Map<string, { task: string; at: number }[]>;
};

export function ownerPass(): OwnerPass {
  return { stopped: new Map(), putOff: new Map() };
}

/**
 * Whose a task's gate is: the captain's for a parked decision, a timer's for
 * a time, a quota reset or an app update, and a job's for a check-back. A
 * quota reset on started work has no owner, since only open work's start
 * sweep reads one. `kept` says whether the card a captain gate names is
 * still held for the captain; a gate naming a card off their stack is no
 * next move they can take, so it has no owner. The close refusals word a
 * captain gate through it (`gateOwnerWords`); their quota-reset and
 * check-back words keep their own reading.
 */
export function gateOwner(
  record: Pick<TaskRecord, "gate" | "status" | "delivery">,
  kept: (cardId: string) => boolean,
): "captain" | "timer" | "job" | undefined {
  // Only open work's start sweep spends a quota reset, so on started work
  // that gate is no live hold (`liveGate`).
  const gate = liveGate(record);
  if (!gate) return undefined;
  const { decision, allowance } = gateFacts(gate);
  if (decision) return !decision.ref || kept(decision.ref) ? "captain" : undefined;
  if (allowance) return "timer";
  const back = record.delivery?.checkBack;
  return back && back.until === gate.until ? "job" : "timer";
}

/**
 * The end of a task's chain of live waits: each step follows the first
 * unfinished task it waits on, until a task that waits on none. Undefined
 * when it waits on nothing live; a chain that loops back ends at the task
 * where it would repeat.
 */
export function chainHead(graph: TaskGraph, record: TaskRecord): TaskRecord | undefined {
  const seen = new Set([record.id]);
  let head: TaskRecord | undefined;
  let node = record;
  for (;;) {
    const next = graph.waitingOn(node.id).find((waited) => !TaskService.isClosed(waited));
    if (!next || seen.has(next.id)) return head;
    seen.add(next.id);
    head = next;
    node = next;
  }
}

/**
 * The once-name of the first mate's next wake about a wait it owns, when one
 * is due: the first wake is its emitter's own (`once`), and each repeat goes
 * `repeatMs` after the last while no wake about the task waits unhandled.
 */
export function firstmateRepeat(
  inbox: Pick<InboxStore, "wokenTimes" | "holdsUnhandled">,
  ref: string,
  once: string,
  now: number,
  repeatMs: number,
): string | undefined {
  const told = inbox.wokenTimes(ref, once);
  const last = told.at(-1);
  if (!last || now - last.at < repeatMs) return undefined;
  if (inbox.holdsUnhandled(FIRSTMATE_RECIPIENT, ref)) return undefined;
  return `${once}:again:${told.length}`;
}

export class WaitOwners {
  constructor(
    private readonly host: IdleLadderHost,
    /** A job runs for the task inside its bound (`IdleLadder.jobInBound`). */
    private readonly jobRuns: (taskId: string, now: number) => boolean = () => false,
    /** Its crewmate's check-back stood past the bound a job has (`checkBackPastBound`). */
    private readonly checkBackPast: (record: TaskRecord, now: number) => boolean = () => false,
  ) {}

  /** The task's owner, or undefined when nothing but a first mate move will end its wait. */
  ownerOf(record: TaskRecord, pass: OwnerPass, now: number): WaitOwner | undefined {
    if (this.stopped(record, pass) || this.captainHolds(record, pass)) return { kind: "captain" };
    // The go is read before its waits: the waits of work that awaits it
    // closed, or merged apart, so only the go still holds it.
    const go =
      record.status === "open" && record.startPolicy === "when-ready"
        ? this.host.tasks.graph.awaitsFirstmateGo(record)
        : undefined;
    if (go !== undefined)
      return go === "plan-parts" && this.savedForLater(record)
        ? { kind: "captain" }
        : { kind: "firstmate", why: "go" };
    const others = this.othersOwn(record, now);
    if (others) return others;
    const stop = this.host.tasks.starts.crewStopOf(record);
    if (stop?.owner === "firstmate") return { kind: "firstmate", why: "stop" };
    if (stop?.owner === "outside") return { kind: "outside" };
    // A stop naming the captain is not yet theirs: the captain owns a wait
    // only once a card asks them (`captainHolds`), so until the first mate
    // puts the question up the stop has no owner and wakes it.
    if (assignedToFirstmate(record)) return { kind: "firstmate", why: "assigned" };
    return undefined;
  }

  /**
   * Every unfiled plan the work waits on was saved for later: an open build
   * on request names it as its basis, and only the captain's Start on that
   * build files the plan's parts (docs/task-graph.md, "A wait on a later
   * plan"), so the first mate has no move to make there.
   */
  private savedForLater(record: TaskRecord): boolean {
    const graph = this.host.tasks.graph;
    const plans = graph.awaitingPlanParts(record);
    return (
      plans.length > 0 &&
      plans.every(
        (plan) =>
          !plan.delivery?.requiredActionOffer?.chain?.filed &&
          graph
            .builtOn(plan.id)
            .some((build) => build.status === "open" && build.startPolicy === "on-request"),
      )
    );
  }

  /**
   * An owner other than the captain and the first mate moves it: a wait on
   * other work, a gate with its own end, or a running job. Read the same for
   * open work and started work in the backlog, except that in the backlog
   * only a wait on live work has an owner: a wait on dropped work never
   * clears, and on open work it has its own wake (`wakeDeadGate`).
   */
  othersOwn(record: TaskRecord, now: number): WaitOwner | undefined {
    const graph = this.host.tasks.graph;
    const waits = graph.waitingOn(record.id);
    const live = waits.filter((waited) => !TaskService.isClosed(waited));
    const first = waits[0];
    if (first && (record.status === "open" || live.length > 0))
      return { kind: "task", head: chainHead(graph, record) ?? first };
    // The ladder gates started work on every decision card about it
    // (`IdleLadder.syncCaptainGate`), the host's own cards included (`keptFor`).
    // A check-back past a job's bound loses its owner only on the ladder's
    // own work, started and outside the backlog, where INF-1244's backstop
    // lives; in the backlog any timed gate keeps the work quiet, as before.
    const gate = this.ladderPastBound(record, now)
      ? undefined
      : gateOwner(
          record,
          keptFor(record.id, (id) => this.host.place?.(id)),
        );
    if (gate) return gate === "captain" ? { kind: "captain" } : { kind: gate };
    return this.jobRuns(record.id, now) ? { kind: "job" } : undefined;
  }

  private ladderPastBound(record: TaskRecord, now: number): boolean {
    return (
      record.status === "active" && record.backlogSince == null && this.checkBackPast(record, now)
    );
  }

  /**
   * The captain stopped this work, or a parent above it
   * (`TaskStarts.stoppedByCaptain`): each task's own stop is read once a pass.
   */
  stopped(record: TaskRecord, pass: OwnerPass): boolean {
    const known = pass.stopped.get(record.id);
    if (known !== undefined) return known;
    // A broken chain that loops back reads as not stopped, never forever.
    pass.stopped.set(record.id, false);
    const parent = record.parentId ? this.host.tasks.get(record.parentId) : undefined;
    const stopped =
      this.host.tasks.starts.stoppedByCaptain(record) ||
      (parent !== undefined && this.stopped(parent, pass));
    pass.stopped.set(record.id, stopped);
    return stopped;
  }

  /**
   * The captain holds it: a card about it asks them something (its
   * reviewer's question card included, INF-5004), a first mate's
   * question names it, they put off a card of it or of a parent above it,
   * or their hands hold its browser. The host's own next-move and last-part
   * cards are not counted: they are the question this reading decides.
   */
  captainHolds(record: TaskRecord, pass: OwnerPass): boolean {
    if (this.putOff(record, pass)) return true;
    if (this.namedByQuestion(record, pass)) return true;
    const own = ownCards(record.id);
    let anyCard = false;
    for (const card of this.host.openCards()) {
      if (!asksAbout(card, record.id, this.host.tasks) || own.has(card.id)) continue;
      if (!keepsCaptainTurn(this.host.place?.(card.id))) continue;
      anyCard = true;
      if (cardWord(card) === "decision") return true;
    }
    if (this.host.answerNoteForTask?.(record.id) !== undefined) return true;
    if (record.delivery?.captainWait && anyCard) return true;
    return this.host.browserWithCaptain?.(record.id) === true;
  }

  /**
   * A first mate's decision that belongs to no task names this work in
   * `related` (INF-4165 finding 3): its record, open while its card is up,
   * links to the work, and that card asks the captain the work's question
   * for it, so the work is held as a card of its own would hold it.
   */
  private namedByQuestion(record: TaskRecord, pass: OwnerPass): boolean {
    return questionsNaming(record.id, this.host.tasks).some((asking) => {
      const ref = liveGates(asking).decision?.ref;
      return asking.status === "open" && ref !== undefined && this.captainCardIds(pass).has(ref);
    });
  }

  private captainCardIds(pass: OwnerPass): Set<string> {
    if (!pass.captainCards)
      pass.captainCards = new Set(
        [...this.host.openCards()]
          .filter((card) => keepsCaptainTurn(this.host.place?.(card.id)))
          .map((card) => card.id),
      );
    return pass.captainCards;
  }

  /**
   * The captain put off a card of this work, or of a parent above it, with a
   * Not until choice (INF-3846 piece 3, docs/card-authoring.md "Not until"):
   * the host raises the same card again at its moment, so nothing asks
   * about the work before then. Each task is read once a pass.
   */
  putOff(record: TaskRecord, pass: OwnerPass): boolean {
    const known = pass.putOff.get(record.id);
    if (known !== undefined) return known;
    // A broken chain that loops back reads as not put off, never forever.
    pass.putOff.set(record.id, false);
    const parent = record.parentId ? this.host.tasks.get(record.parentId) : undefined;
    const held =
      this.putOffIndex(pass).held.has(record.id) ||
      (parent !== undefined && this.putOff(parent, pass));
    pass.putOff.set(record.id, held);
    return held;
  }

  /** The live tasks a close put-off of the captain's keeps waiting for this one, with when each was kept. */
  putOffWaiters(taskId: string, pass: OwnerPass): { waiter: TaskRecord; kept: number }[] {
    return (this.putOffIndex(pass).awaitedBy.get(taskId) ?? []).flatMap(({ task, at }) => {
      const waiter = this.host.tasks.get(task);
      return waiter && !TaskService.isClosed(waiter) ? [{ waiter, kept: at }] : [];
    });
  }

  private putOffIndex(pass: OwnerPass): PutOffIndex {
    if (pass.putOffs) return pass.putOffs;
    const index: PutOffIndex = { held: new Set(), awaitedBy: new Map() };
    for (const putOff of this.host.putOffsOnTasks?.() ?? []) {
      index.held.add(putOff.task);
      if (putOff.until.kind !== "close") continue;
      const awaited = this.host.tasks.resolve(putOff.until.task);
      if (!awaited) continue;
      const waiting = index.awaitedBy.get(awaited.id) ?? [];
      waiting.push({ task: putOff.task, at: putOff.at });
      index.awaitedBy.set(awaited.id, waiting);
    }
    pass.putOffs = index;
    return index;
  }
}

/**
 * Whether a captain gate's card still holds the captain's turn: the host's
 * own next-move and last-part cards are the question the owner reading
 * decides, so a gate naming one has no owner, or the card would withdraw
 * itself.
 */
export function keptFor(
  taskId: string,
  place: ((cardId: string) => CardPlace | undefined) | undefined,
): (cardId: string) => boolean {
  const own = ownCards(taskId);
  return (ref) => !own.has(ref) && keepsCaptainTurn(place?.(ref));
}

function ownCards(taskId: string): Set<string> {
  return new Set([nextMoveCardId(taskId), lastPartCardId(taskId)]);
}

/** The host's card about a part of begun work with no next move (`NextMove`). */
export function nextMoveCardId(taskId: string): string {
  return `card-next-move-${taskId}`;
}
