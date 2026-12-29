import { nowGroupOf } from "@shared/nowPanel";
import {
  ASK_KEEP_MS,
  ASK_WORDS,
  ASKS_LISTED,
  inEffect,
  type ReleaseFact,
  type TaskAsk,
  type TaskAsks,
} from "@shared/taskAsks";
import { closedPastWeek, type TaskBoard, type TaskView } from "@shared/tasks";
import { cutText } from "@shared/textCut";
import { currentReceipt } from "../storage/changeProjection";
import type { TaskRecord } from "../storage/taskRecords";
import type { TaskCoverageFields } from "../storage/taskRecordTypes";
import type { ReadFact, ReleaseFacts, ReleaseWant } from "../tasks/releaseFacts";
import type { TaskService } from "../tasks/taskService";
import type { AskEnding } from "./askEnding";

/**
 * The least time between two builds of the answer: the board moves many
 * times a second while the crew works, and every board push re-reads Your
 * asks. A read inside it gets the last answer, and one build after it
 * catches up, announced with `task_asks` when it says something new.
 */
export const ASKS_BUILD_MS = 2_000;

/**
 * How long after its close merged work the board no longer lists is read
 * for a release fact: past it the change counts as in effect, so a read
 * never asks git about every merge of the record.
 */
export const ASK_RELEASE_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;

export type AskBoardHost = {
  tasks: TaskService;
  ending: Pick<AskEnding, "ownWorkOf">;
  /** The board, built a page a turn when none is (`TaskProtocol.boardRead`). */
  board: () => Promise<TaskBoard>;
  /** The board's views of rows it no longer lists (`TaskProtocol.viewsOf`). */
  views: (ids: readonly string[]) => TaskView[];
  facts: Pick<ReleaseFacts, "read">;
  /** A project's folder, while it is on disk. */
  folder: (repoId: string) => string | undefined;
  now: () => number;
  /** Tells every reader the answer moved (`task_asks`). */
  moved: (seq: number) => void;
  /** Runs `run` after `ms`; answers its cancel. */
  later?: (run: () => void, ms: number) => () => void;
  /** Waits for the next turn of the event loop; `setImmediate` unless given. */
  turn?: () => Promise<void>;
};

/** How many followed messages one turn of a build walks. */
export const ASK_SLICE = 20;

/**
 * How many whole merged records one turn of a build reads: composing one
 * reads several tables, and on a long record a cold page of 20 held the
 * core thread 59 ms, mostly waiting on the disk.
 */
export const ASK_RECORD_SLICE = 5;

/** A build the home stopped (`AskBoard.dispose`) while it walked. */
class BuildStopped extends Error {}

const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

const isMerge = (record: Pick<TaskRecord, "closedReason">) =>
  record.closedReason === "merged" || record.closedReason === "landed";

/**
 * Your asks (docs/task-board.md, "Your asks"): each followed message of the
 * captain's, newest first, whose own work - the open work list's rule
 * (`AskEnding.ownWork`), tied tasks left out - holds a task the board
 * lists, at most `ASKS_LISTED`. A message stays until `ASK_KEEP_MS` after
 * all of that work is closed and in effect, so merged work whose change is
 * not in the home's build yet keeps its message after the board's seven
 * days, and its row rides the answer (`TaskAsks.tasks`).
 */
export class AskBoard {
  // Counts on from the clock, so a home that restarted, updated or moved
  // answers with a seq no window holds from before.
  private seq: number;
  private last: { signature: string; value: TaskAsks; builtAt: number } | undefined;
  private trailing: (() => void) | undefined;
  private building: Promise<TaskAsks> | undefined;
  /** A read or refresh came while a build walked, so a change it brought may be missing. */
  private joined = false;
  private disposed = false;

  constructor(private readonly host: AskBoardHost) {
    this.seq = host.now();
  }

  /**
   * The answer: the last one inside `ASKS_BUILD_MS` of its build, otherwise
   * a new build. A read while a build walks shares it, and one more build
   * follows, since the walk may have passed what that read came for.
   */
  read(): Promise<TaskAsks> {
    const last = this.last;
    if (last && this.host.now() - last.builtAt < ASKS_BUILD_MS) {
      this.catchUpLater(last.builtAt);
      return Promise.resolve(last.value);
    }
    return this.build();
  }

  /** Builds the answer again now, as a release fact moving does, and announces it when it moved. */
  async refresh(): Promise<void> {
    const before = this.seq;
    try {
      await this.build();
    } catch (error) {
      if (error instanceof BuildStopped) return;
      throw error;
    }
    if (this.seq !== before) this.host.moved(this.seq);
  }

  /** Stops a build at its next turn, before it reads a record that may be closed. */
  dispose(): void {
    this.disposed = true;
    this.trailing?.();
    this.trailing = undefined;
  }

  private catchUpLater(builtAt: number): void {
    if (this.trailing || !this.host.later) return;
    const wait = Math.max(0, ASKS_BUILD_MS - (this.host.now() - builtAt));
    this.trailing = this.host.later(() => {
      this.trailing = undefined;
      void this.refresh();
    }, wait);
  }

  private build(): Promise<TaskAsks> {
    if (this.building) {
      this.joined = true;
      return this.building;
    }
    this.building = this.buildInTurns().finally(() => {
      this.building = undefined;
      if (this.joined && this.last && !this.disposed) this.catchUpLater(this.last.builtAt);
      this.joined = false;
    });
    return this.building;
  }

  /** The board; a home that stops while the read waits may close the record under it. */
  private async boardRead(): Promise<TaskBoard> {
    try {
      const board = await this.host.board();
      if (!this.disposed) return board;
    } catch (error) {
      if (!this.disposed) throw error;
    }
    throw new BuildStopped();
  }

  /**
   * Walks the followed messages newest first, `ASK_SLICE` a turn: on a long
   * record the whole walk held the core thread 0.3 s, and over a second
   * after a start, where the freeze line is 50 ms.
   */
  private async buildInTurns(): Promise<TaskAsks> {
    const yieldTurn = this.host.turn ?? nextTurn;
    const turn = async () => {
      await yieldTurn();
      if (this.disposed) throw new BuildStopped();
    };
    const now = this.host.now();
    const board = await this.boardRead();
    // The turn that answered the board also built its answer.
    await turn();
    const listed = new Set(
      board.tasks
        .filter(
          (task) =>
            nowGroupOf(task) !== null &&
            !(task.status === "done" && closedPastWeek(task, board.at)),
        )
        .map((task) => task.id),
    );
    // A message whose own work holds no listed task may still keep merged
    // work closed before the board's week, until its change is in effect.
    const keepFrom = now - ASK_KEEP_MS;
    const messages: Pick<TaskAsk, "id" | "at">[] = [];
    const ownByAsk = new Map<string, TaskCoverageFields[]>();
    let holding = 0;
    while (holding < ASKS_LISTED) {
      await turn();
      const page = this.host.tasks.capture.followedAsksPage(messages.at(-1) ?? null, ASK_SLICE);
      messages.push(...page);
      for (const [id, own] of this.host.ending.ownWorkOf(page.map((message) => message.id))) {
        ownByAsk.set(id, own);
        if (own.some((task) => listed.has(task.id))) holding += 1;
      }
      if (page.length < ASK_SLICE) break;
    }
    const merged = new Set<string>();
    for (const task of [...ownByAsk.values()].flat())
      if (task.status === "done" && isMerge(task)) merged.add(task.id);
    const mergedIds = [...merged];
    // Only work merged inside the look-back needs its whole record: its
    // receipt names the commit a release fact reads, and its close when it
    // leaves.
    const mergedOwn: string[] = [];
    for (let from = 0; from < mergedIds.length; from += ASK_SLICE) {
      await turn();
      for (const task of this.host.tasks.retentionFields(mergedIds.slice(from, from + ASK_SLICE)))
        if ((task.closedAt ?? 0) >= now - ASK_RELEASE_LOOKBACK_MS) mergedOwn.push(task.id);
    }
    const records = new Map<string, TaskRecord>();
    for (let from = 0; from < mergedOwn.length; from += ASK_RECORD_SLICE) {
      await turn();
      for (const record of this.host.tasks.getMany(mergedOwn.slice(from, from + ASK_RECORD_SLICE)))
        records.set(record.id, record);
    }
    await turn();
    const wants: ReleaseWant[] = [];
    for (const record of records.values()) {
      if (record.status !== "done" || !isMerge(record) || !record.repoId) continue;
      const offBoard = !listed.has(record.id);
      const commit = currentReceipt(record)?.sha;
      const folder = this.host.folder(record.repoId);
      if (commit && folder)
        wants.push({
          taskId: record.id,
          folder,
          commit,
          ...(offBoard ? { since: true as const } : {}),
        });
    }
    const facts = this.host.facts.read(wants);
    const asks: TaskAsk[] = [];
    const kept = new Set<string>();
    for (const message of messages) {
      if (asks.length >= ASKS_LISTED) break;
      const own = ownByAsk.get(message.id);
      if (!own) continue;
      const taskIds: string[] = [];
      for (const task of own) {
        if (task.status === "dropped") continue;
        if (listed.has(task.id)) {
          taskIds.push(task.id);
          continue;
        }
        const record = records.get(task.id);
        if (record && keptAfterWeek(record, facts.get(task.id), keepFrom)) {
          taskIds.push(task.id);
          kept.add(task.id);
        }
      }
      if (taskIds.length === 0) continue;
      // A message's words are a read of their own, cold after a start.
      if (asks.length % ASK_SLICE === 0) await turn();
      const text = this.host.tasks.capture.askTextOf(message.id) ?? "";
      const words = cutText(text, ASK_WORDS);
      asks.push({
        id: message.id,
        at: message.at,
        words,
        ...(words.length < text.length ? { cut: true as const } : {}),
        taskIds,
      });
    }
    const releases: Record<string, ReleaseFact> = {};
    for (const ask of asks) {
      for (const id of ask.taskIds) {
        const fact = facts.get(id)?.fact;
        if (fact) releases[id] = fact;
      }
    }
    await turn();
    const tasks = this.host.views([...kept]);
    const signature = JSON.stringify([asks, tasks, releases]);
    if (signature !== this.last?.signature) this.seq += 1;
    const value: TaskAsks = { seq: this.seq, at: now, asks, tasks, releases };
    this.last = { signature, value, builtAt: now };
    return value;
  }
}

/**
 * Whether merged work the board no longer lists still keeps its message:
 * its change is not in effect yet, or took effect within the keep. Without
 * a fact, or a time it took effect, it took effect at its close, as the
 * board's week says.
 */
function keptAfterWeek(record: TaskRecord, read: ReadFact | undefined, keepFrom: number): boolean {
  if (record.status !== "done" || !isMerge(record)) return false;
  if (!read) return false;
  if (!inEffect(read.fact)) return true;
  return Math.max(record.closedAt ?? 0, read.effectSince ?? 0) >= keepFrom;
}
