import { type Card, cardPresentation } from "@shared/cards";
import { taskKeysIn } from "@shared/taskKeys";
import { formatServedLocalTime } from "../prompts/timeZone";
import type { StartMove } from "../storage/taskEventStore";
import type { TaskRecord } from "../storage/taskRecords";
import type { KindWords, TypedWake } from "./wakes";

/**
 * A task an open decision card names changed after the card's latest
 * revision (INF-16227, part card-facts-wake): its author hears it once and
 * judges whether the card still holds. The host reads only typed facts - the
 * exact keys in what the card's author wrote (`taskKeysIn`, past the regions
 * the host draws on the card), the task record's times, the typed start
 * moves on the task's timeline and the card's revisions - and draws, judges and refuses nothing.
 */

/** The recorded status changes a card's author hears about. */
export type NamedTaskChange =
  | "started"
  | "paused"
  | "queued"
  | "unqueued"
  | "merged"
  | "done"
  | "dropped";

export type NamedTaskFacts = {
  kind: "named-task-changed";
  card: { id: string; title: string; revisedAt: number };
  task: { key: string; title: string };
  change: NamedTaskChange;
  at: number;
};

// i18n-exempt: served only to the card author's model, which reads English
const CHANGE_WORDS: Record<NamedTaskChange, string> = {
  started: "started",
  paused: "was paused: it went back to the backlog",
  queued: "was queued: it starts by itself when it is ready",
  unqueued: "was moved to the backlog: it waits for the captain's Start",
  merged: "merged",
  done: "closed as done",
  dropped: "was dropped",
};

/** How a named task's wake opens, which a journey's stand-in model reads to answer it. */
export function namedTaskLead(cardTitle: string): string {
  // i18n-exempt: served only to the card author's model, which reads English
  return `Your open card "${cardTitle}"`;
}

export const NAMED_TASK_WORDS: KindWords<NamedTaskFacts> = {
  "named-task-changed": (facts, _wake, options) => {
    const when = (at: number) => formatServedLocalTime(at, options?.timeZone);
    const { key, title } = facts.task;
    // i18n-exempt: served only to the card author's model, which reads English
    return `[fm-op] ${namedTaskLead(facts.card.title)} (${facts.card.id}) names ${key} "${title}". At ${when(facts.at)}, ${key} ${CHANGE_WORDS[facts.change]}. You last revised the card before that, at ${when(facts.card.revisedAt)}. Re-read the card and revise it under the same id if what it says about ${key} no longer holds; if it still holds, leave the card as it is.`;
  },
};

const MOVE_CHANGE: Record<StartMove["move"], NamedTaskChange> = {
  entered: "paused",
  left: "started",
  queued: "queued",
  unqueued: "unqueued",
};

/**
 * Each status change the record holds for a task, with its time: its first
 * start (`startedAt`, which a later dispatch keeps), each of its typed start
 * moves (`moves`: a started task paused into the backlog or started out of
 * it, a task queued to start by itself or moved to wait for a Start), and
 * its close by status and reason. Oldest first: a task queued and moved
 * back before its first start is told in that order, so its author never
 * reads an older move as the newest.
 */
export function recordedChanges(
  record: Pick<TaskRecord, "status" | "closedReason" | "startedAt" | "closedAt">,
  moves: readonly StartMove[],
): { change: NamedTaskChange; at: number }[] {
  const changes: { change: NamedTaskChange; at: number }[] = [];
  if (record.startedAt != null) changes.push({ change: "started", at: record.startedAt });
  for (const { move, at } of moves) changes.push({ change: MOVE_CHANGE[move], at });
  if (record.closedAt != null && (record.status === "done" || record.status === "dropped")) {
    const change =
      record.status === "dropped"
        ? "dropped"
        : record.closedReason === "merged" || record.closedReason === "landed"
          ? "merged"
          : "done";
    changes.push({ change, at: record.closedAt });
  }
  return changes.sort((a, b) => a.at - b.at);
}

/** The lane a card's author hears on: its crewmate's task, or the first mate. */
export type CardAuthorLane = { lane: "crewmate"; taskId: string } | { lane: "firstmate" };

export type NamedTaskWakesHost = {
  /** Every open card, as the host holds it. */
  openCards(): Iterable<Card>;
  /** The card's body as its author wrote it, without the regions the host draws on it. */
  writtenBody(card: Card): string;
  /** When the card's author last wrote a version of it that changed what it shows. */
  revisedAt(card: Card): number;
  tasksById(ids: readonly string[]): TaskRecord[];
  tasksByKey(keys: readonly string[]): TaskRecord[];
  /** The task's typed start moves after `after`, oldest first (`TaskEventStore.startMoves`). */
  startMoves(taskId: string, after: number): StartMove[];
  /** Whether the wake named `once` about `ref` already went out (`InboxStore.woken`). */
  woken(ref: string, once: string): boolean;
  /** Queue the wake on the author's lane; it records `once` with the row. */
  wake(to: CardAuthorLane, wake: TypedWake & { once: string }, ref: string): void;
};

/** The name one change goes out once for: the card, the task, the change and its time. */
export function namedTaskOnce(cardId: string, taskId: string, change: NamedTaskChange, at: number) {
  return `named-task-changed:${cardId}:${taskId}:${change}:${at}`;
}

function authorLane(card: Card): CardAuthorLane | undefined {
  if (card.author === "firstmate") return { lane: "firstmate" };
  if (card.author === "crewmate" && card.taskId) return { lane: "crewmate", taskId: card.taskId };
  return undefined;
}

export class NamedTaskWakes {
  /** The keys each card version names; a revision or a host redraw is a new card object. */
  private readonly keys = new WeakMap<Card, string[]>();

  constructor(private readonly host: NamedTaskWakesHost) {}

  /**
   * One look: every open decision card whose author's text names a task by
   * its exact recorded key, limited to the tasks in `changed` when given. A
   * crewmate's own task is left out of its card, since that card is about
   * the work it is doing.
   */
  look(changed?: readonly string[]): void {
    const changedKeys = changed
      ? new Set(this.host.tasksById(changed).map((record) => record.key))
      : undefined;
    if (changedKeys?.size === 0) return;
    for (const card of this.host.openCards()) {
      if (cardPresentation(card) !== "decision") continue;
      const to = authorLane(card);
      if (!to) continue;
      const keys = this.keysOf(card).filter((key) => !changedKeys || changedKeys.has(key));
      if (keys.length === 0) continue;
      const named = this.host
        .tasksByKey(keys)
        .filter((record) => keys.includes(record.key) && record.id !== card.taskId);
      let revisedAt: number | undefined;
      for (const record of named) {
        // A crewmate's row is about its own task. The first mate's is about
        // the card: the named task's close purges every once-name under its
        // own id (`InboxStore.purgeTask`), which would tell its changes again.
        const ref = to.lane === "crewmate" ? to.taskId : card.id;
        const moves = this.host.startMoves(record.id, card.createdAt);
        for (const { change, at } of recordedChanges(record, moves)) {
          if (at <= card.createdAt) continue;
          const once = namedTaskOnce(card.id, record.id, change, at);
          if (this.host.woken(ref, once)) continue;
          revisedAt ??= this.host.revisedAt(card);
          if (at <= revisedAt) continue;
          this.host.wake(
            to,
            {
              facts: {
                kind: "named-task-changed",
                card: { id: card.id, title: card.title, revisedAt },
                task: { key: record.key, title: record.title },
                change,
                at,
              },
              once,
            },
            ref,
          );
        }
      }
    }
  }

  private keysOf(card: Card): string[] {
    let keys = this.keys.get(card);
    if (!keys) {
      keys = taskKeysIn(`${card.title}\n${this.host.writtenBody(card)}`);
      this.keys.set(card, keys);
    }
    return keys;
  }
}
