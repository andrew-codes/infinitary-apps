import { fixedHoldWords } from "@shared/holds";
import { englishOf, type Said, said } from "@shared/i18n/said";
import type { TaskEventActor } from "../storage/taskEventStore";
import type { TaskLink, TaskLinkType } from "../storage/taskLinkStore";
import type { TaskRecord } from "../storage/taskRecords";
import { baselineStands } from "./dependencyWaits";
import { TaskService } from "./taskService";
import { keyOrId, type TaskWriter, withShapeKey } from "./taskWriter";
import { liveWaitCycle, waitCycleWords } from "./waitCycles";

/** A graph rule refused the write; the message is meant for the agent. */
export class TaskGraphRefusal extends Error {
  override readonly name = "TaskGraphRefusal";
}

/**
 * The `linked` line a new link writes on the task it points to
 * (`TaskGraph.insertLink`), naming the task it runs from by title and key.
 * An agent's read writes it again with that title marked when an unsafe
 * data reader wrote it (`servedLinkEvent`), so the line has this one writer.
 */
export function linkedLine(type: TaskLinkType, title: string, key: string): string {
  return englishOf(linkedSaid(type, title, key));
}

/** `linkedLine` as the fact the line saves, which the record words in the reader's language. */
export function linkedSaid(type: TaskLinkType, title: string, key: string): Said {
  switch (type) {
    case "blocks":
      return said("recordLinkedWaitsFor", { title, key });
    case "related":
      return said("recordLinkedRelated", { title, key });
    case "replaced-by":
      return said("recordLinkedReplaces", { title, key });
    case "discovered-from":
      return said("recordLinkedFollowUp", { title, key });
  }
}

/** The `unlinked` line a removed link writes on the task it pointed to, as `linkedLine`. */
export function unlinkedLine(type: TaskLinkType, title: string): string {
  return englishOf(unlinkedSaid(type, title));
}

/** `unlinkedLine` as the fact the line saves, naming the edge that went, read from its `to`. */
export function unlinkedSaid(type: TaskLinkType, title: string): Said {
  switch (type) {
    case "blocks":
      return said("recordUnlinkedBlockedBy", { title });
    case "discovered-from":
      return said("recordUnlinkedDiscoveredFrom", { title });
    case "replaced-by":
      return said("recordUnlinkedReplacing", { title });
    case "related":
      return said("recordUnlinkedRelated", { title });
  }
}

/** Whether a saved link line's `type` is one a link has. */
export function isLinkType(type: unknown): type is TaskLinkType {
  return typeof type === "string" && Object.hasOwn(LINK_TYPES, type);
}

const LINK_TYPES: Record<TaskLinkType, true> = {
  blocks: true,
  "discovered-from": true,
  "replaced-by": true,
  related: true,
};

/**
 * The writes to the typed links between tasks (docs/task-graph.md): a new
 * link, which refuses a `blocks` edge that would close a cycle, a removed one,
 * and the waits a replacement or a carrier moves. `TaskGraph` builds it and
 * keeps each of its public methods, so callers reach it as `tasks.graph`.
 */
export class TaskLinkWrites {
  constructor(
    private readonly writer: TaskWriter,
    private readonly tasks: TaskService,
  ) {}

  /**
   * A typed edge. A `blocks` edge holds the waiter's start until the
   * blocker is done and its close until the blocker closes, whoever writes
   * it (INF-3167). `holdsMerge` records that the caller promised the hold,
   * as a `blocks_me` filing does; it is kept as history and no reader
   * branches on it. Idempotent; a repeat that promises the hold sets the
   * mark and never clears one.
   */
  link(
    fromId: string,
    toId: string,
    type: TaskLinkType,
    actor: TaskEventActor,
    holdsMerge = false,
  ): boolean {
    const at = this.writer.now();
    const run = this.writer.write(() => this.insertLink(fromId, toId, type, actor, at, holdsMerge));
    return run();
  }

  /**
   * The waits a crewmate's report names (INF-1428): one `blocks` link from
   * each task to the waiting one, holding its start and its merge until
   * that work closes (INF-3167), all in one write - a cycle any of them
   * would close refuses them all. Returns the tasks newly linked.
   */
  linkWaits(waiterId: string, blockerIds: readonly string[], actor: TaskEventActor): string[] {
    const at = this.writer.now();
    const run = this.writer.write(() =>
      blockerIds.filter((fromId) => this.insertLink(fromId, waiterId, "blocks", actor, at)),
    );
    return run();
  }

  unlink(fromId: string, toId: string, type: TaskLinkType, actor: TaskEventActor): boolean {
    const at = this.writer.now();
    const run = this.writer.write(() => {
      const edgeRemoved = this.writer.links.delete(fromId, toId, type);
      // INF-1137: baseline waits live on the delivery record, not in links.
      // Remove the standing reference too, keeping the diagnosis and failed
      // readings intact. One removal clears both representations of a wait.
      const record = this.writer.mustGet(toId);
      const repair = record.delivery?.ciRepair;
      let baselineRemoved = false;
      if (type === "blocks" && repair) {
        const diagnoses = repair.diagnoses.map((diagnosis) => {
          if (
            diagnosis.classification !== "baseline-blocked" ||
            diagnosis.dependencyTask !== fromId ||
            !baselineStands(record.delivery, diagnosis)
          )
            return diagnosis;
          baselineRemoved = true;
          const { dependencyTask: _dependency, ...kept } = diagnosis;
          return kept;
        });
        if (baselineRemoved)
          this.writer.writeDeliveryRecords(toId, { ciRepair: { ...repair, diagnoses } });
      }
      const removed = edgeRemoved || baselineRemoved;
      if (edgeRemoved && type === "blocks" && record.status === "open") {
        const shape = record.shape ?? { kind: "unclear" as const };
        this.writer.patch(toId, {
          shape: {
            ...shape,
            start_wait_since: {
              ...shape.start_wait_since,
              dependencies: at,
            },
          },
          updatedAt: at,
        });
      }
      if (edgeRemoved && type === "blocks") this.dropNeedsMerge(toId, fromId);
      if (removed) {
        this.writer.touch(fromId);
        const line = unlinkedSaid(type, this.writer.store.get(fromId)?.title ?? fromId);
        this.writer.addEvent({
          taskId: toId,
          at,
          actor,
          kind: "unlinked",
          text: englishOf(line),
          data: { fromId, type, said: line },
          ref: fromId,
          feed: false,
        });
      }
      return removed;
    });
    return run();
  }

  /**
   * Whether following `blocks` edges outward from `start` (the tasks it
   * blocks, the tasks they block, ...) reaches `target`. Used to refuse a
   * new edge that would close a cycle: from -> to is a cycle exactly when
   * `to` already blocks `from`, transitively.
   */
  blocksReaches(start: string, target: string): string[] | undefined {
    const seen = new Set<string>([start]);
    const stack = [[start]];
    while (stack.length > 0) {
      const path = stack.pop() as string[];
      const current = path[path.length - 1] as string;
      for (const link of this.writer.links.listFrom(current, "blocks")) {
        if (link.toId === target) return [...path, target];
        if (!seen.has(link.toId)) {
          seen.add(link.toId);
          stack.push([...path, link.toId]);
        }
      }
    }
    return undefined;
  }

  /**
   * A replaced-by link carries the live waits with the work (INF-1826): each
   * live task waiting on `fromId` now waits on `toId`, and each wait of
   * `fromId`'s own on live work becomes `toId`'s, keeping its merge mark and
   * when it began. A link between the two ends and the host's own delivery
   * machinery (a review) stay where they are, and so does a wait whose move
   * would close a cycle. Baseline waits on a delivery record are not links
   * and do not move.
   */
  private moveWaits(fromId: string, toId: string, actor: TaskEventActor, at: number): void {
    const moves = (other: TaskRecord | undefined): other is TaskRecord =>
      !!other && other.id !== fromId && other.id !== toId && !TaskService.isDeliveryChild(other);
    const from = this.writer.store.get(fromId);
    const to = this.writer.store.get(toId);
    if (from && TaskService.isDeliveryChild(from)) return;
    if (to && TaskService.isDeliveryChild(to)) return;
    const move = (link: TaskLink, next: { fromId: string; toId: string }) =>
      this.moveWait(link, next, toId, actor, at);
    for (const link of this.writer.links.listFrom(fromId, "blocks")) {
      const waiter = this.writer.store.get(link.toId);
      if (!moves(waiter) || TaskService.isClosed(waiter)) continue;
      move(link, { fromId: toId, toId: waiter.id });
    }
    for (const link of this.writer.links.listTo(fromId, "blocks")) {
      const blocker = this.writer.store.get(link.fromId);
      if (!moves(blocker) || !TaskService.blockerHoldsClose(blocker)) continue;
      move(link, { fromId: blocker.id, toId });
    }
  }

  /**
   * A shipped slice's after-merge step carries one wait on (INF-3846 piece
   * 4): `waiterId`'s wait on `fromId` becomes a wait on `carrierId`, the task
   * that does the rest of the work, keeping its merge mark and when it began,
   * and the waiter's timeline records the move as `moveWaits` does. False,
   * with nothing changed, when there is no such wait or the move would close
   * a cycle; the caller says why.
   */
  carryWait(
    fromId: string,
    waiterId: string,
    carrierId: string,
    actor: TaskEventActor,
    at: number,
  ): boolean {
    const link = this.writer.links
      .listFrom(fromId, "blocks")
      .find((candidate) => candidate.toId === waiterId);
    if (!link) return false;
    return this.moveWait(link, { fromId: carrierId, toId: waiterId }, carrierId, actor, at);
  }

  private moveWait(
    link: TaskLink,
    next: { fromId: string; toId: string },
    movedTo: string,
    actor: TaskEventActor,
    at: number,
  ): boolean {
    try {
      this.insertLink(next.fromId, next.toId, "blocks", actor, at, link.holdsMerge, link.createdAt);
    } catch (caught) {
      if (caught instanceof TaskGraphRefusal) return false;
      throw caught;
    }
    this.moveNeedsMerge(link, next);
    this.writer.links.delete(link.fromId, link.toId, "blocks");
    this.writer.touch(link.fromId);
    const line = unlinkedSaid("blocks", this.writer.store.get(link.fromId)?.title ?? link.fromId);
    this.writer.addEvent({
      taskId: link.toId,
      at,
      actor,
      kind: "unlinked",
      text: englishOf(line),
      data: { fromId: link.fromId, type: "blocks", movedTo, said: line },
      ref: link.fromId,
      feed: false,
    });
    return true;
  }

  /**
   * A wait the waiter declared it needs merged (`shape.needs_merge`) stays a
   * merge wait where the wait moves: off the old pair, onto the new one, in
   * the same write as the link, so a moved wait never starts its waiter at
   * an approval the filer ruled out.
   */
  private moveNeedsMerge(link: TaskLink, next: { fromId: string; toId: string }): void {
    if (!this.dropNeedsMerge(link.toId, link.fromId)) return;
    const target = this.writer.store.get(next.toId);
    const blocker = this.writer.store.get(next.fromId);
    if (!target || !blocker || this.namedInNeedsMerge(target, blocker.id).length > 0) return;
    this.writer.patch(target.id, {
      shape: withShapeKey(target.shape, "needs_merge", [
        ...(target.shape?.needs_merge ?? []),
        keyOrId(blocker),
      ]),
    });
  }

  namedInNeedsMerge(record: TaskRecord | undefined, id: string): string[] {
    return (record?.shape?.needs_merge ?? []).filter((ref) => this.tasks.resolve(ref)?.id === id);
  }

  /**
   * Takes `blockerId` out of the waiter's needs_merge, in the write that
   * removes or moves that wait, so a merge requirement never outlives its
   * wait. Says whether the waiter had named it.
   */
  private dropNeedsMerge(waiterId: string, blockerId: string): boolean {
    const waiter = this.writer.store.get(waiterId);
    const declared = this.namedInNeedsMerge(waiter, blockerId);
    if (!waiter || declared.length === 0) return false;
    const rest = (waiter.shape?.needs_merge ?? []).filter((ref) => !declared.includes(ref));
    this.writer.patch(waiter.id, {
      shape: withShapeKey(waiter.shape, "needs_merge", rest.length ? rest : undefined),
    });
    return true;
  }

  insertLink(
    fromId: string,
    toId: string,
    type: TaskLinkType,
    actor: TaskEventActor,
    at: number,
    holdsMerge = false,
    createdAt = at,
    /** Facts the link's writer saves on its `linked` line, such as `linkMergeStep`'s `filed`. */
    saved: { filed?: boolean } = {},
  ): boolean {
    const from = this.writer.mustGet(fromId);
    const to = this.writer.mustGet(toId);
    if (fromId === toId) {
      throw new TaskGraphRefusal(`Refused: a task cannot be linked to itself (${type}).`);
    }
    if (type === "blocks") {
      // Keep structural refusal even for historical ordinary links.
      const structural = this.blocksReaches(toId, fromId);
      if (structural) {
        throw new TaskGraphRefusal(
          `Refused: ${keyOrId(to)} already blocks ${keyOrId(from)} (directly or through other tasks); "${keyOrId(from)} blocks ${keyOrId(to)}" would close a cycle and nothing could ever start. ${waitCycleWords(this.tasks, [toId, ...structural.toReversed()])} ${fixedHoldWords("recorded-path")}`,
        );
      }
      const cycle = liveWaitCycle(this.tasks, toId, fromId, TaskService.blockerHoldsClose);
      if (cycle) throw new TaskGraphRefusal(`Refused: ${waitCycleWords(this.tasks, cycle)}`);
    }
    const created = this.writer.links.insert({
      fromId,
      toId,
      type,
      actor,
      createdAt,
      holdsMerge: type === "blocks" && holdsMerge,
    });
    if (created && type === "replaced-by") this.moveWaits(fromId, toId, actor, at);
    if (created) {
      // Both ends' views change (blockedBy on one, blocks on the other).
      this.writer.touch(fromId);
      const line = linkedSaid(type, from.title, keyOrId(from));
      this.writer.addEvent({
        taskId: toId,
        at,
        actor,
        kind: "linked",
        text: englishOf(line),
        data: { fromId, type, ...saved, said: line },
        ref: fromId,
        feed: false,
      });
    }
    return created;
  }
}
