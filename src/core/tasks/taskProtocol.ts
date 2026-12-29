import { boardWithoutClosed } from "@shared/boardWithoutClosed";
import type { Card } from "@shared/cards";
import {
  type CrewPicture,
  type CrewResultText,
  type CrewTranscript,
  type CrewTranscriptRead,
  emptyTranscript,
} from "@shared/crewTranscript";
import type { FmEvent } from "@shared/events";
import type { SecretAsk, ShownSecret } from "@shared/hiddenSecrets";
import { onLanguageChange } from "@shared/i18n/current";
import { foldForSearch } from "@shared/searchText";
import type { TaskMatchView } from "@shared/taskMatch";
import {
  BOARD_RECENT_MS,
  diffTaskBoards,
  type FoundTaskView,
  type ProjectView,
  type TaskBoard,
  type TaskBoardRead,
  type TaskDetail,
  type TaskSearchRead,
  type TaskStatus,
  type TaskView,
} from "@shared/tasks";
import type { WorkPosture } from "@shared/workPosture";
import type { HiddenText } from "../observe/hiddenText";
import type { TaskEvent } from "../storage/taskEventStore";
import { oldestFirst, type TaskRecord } from "../storage/taskRecords";
import type { TaskMatch } from "../storage/taskSearch";
import { atOnce, atOneMoment, type Parts, type TurnOptions } from "../turnParts";
import {
  type BoardCache,
  type BoardReads,
  type CachedView,
  rebuild,
  rebuildParts,
  refresh,
} from "./boardCache";
import { isProvenanceOnly, taskDetailParts } from "./taskDetail";
import { taskFeedLine } from "./taskFeed";
import type { TaskProtocolOptions } from "./taskProtocolOptions";
import { TaskService } from "./taskService";
import {
  factsKey,
  graphFor,
  type LiveFacts,
  projectViews,
  replaced,
  reviewBuilderOf,
  tiersOf,
  viewOf,
} from "./taskView";
import type { TaskChange } from "./taskWriter";

export type { TaskProtocolOptions } from "./taskProtocolOptions";
export { withMoves } from "./taskView";

/**
 * The task protocol's core side (task-system design section 9, P3): the
 * board, one record's detail, the project index, and the emitter that
 * turns TaskService's committed changes into pushes.
 *
 * Every view is built from SQLite and live host facts at read time - flags
 * derived, never stored (principle 4). The emitter listens on
 * `TaskService.onChange`, which fires after the commit: each inserted
 * timeline event becomes a `task_event` FmEvent (its text authored as the
 * feed line, `src/core/tasks/taskFeed.ts`), each touched row a
 * `task_changed`, and the board is pushed once per coalescing window, like
 * `inf:cards`: whole on `inf:tasks` first and after rows vanish, otherwise
 * as what changed on `inf:tasks:delta`. A client that misses a push resyncs
 * from `inf:tasks:board`; `seq` tells it which is newer.
 *
 * The board keeps what its last build read (`BoardCache`; INF-2078, the row
 * cache): one change rebuilds only the rows it reached - the rows the
 * writer touched, the rows at the other ends of their edges, their parents,
 * the active rows whose standing waits name them, and any row whose card
 * facts moved - and every other row keeps the view it had, so a change
 * costs the rows it reached, not the board. A rebuilt row is still derived
 * from SQLite and the live host facts at that read; a kept row's view is
 * the same object, which is how `diffTaskBoards` knows it did not move. A
 * host fact that moved with no row written (`TaskChange.presentation`) has
 * every row's live facts read again, and the rows they moved on rebuilt,
 * except a card's or a computer's load, whose live rows the presentation
 * pass republishes (`presentationForPass`); a purge or an import rebuilds
 * everything. The cached board equals a build from nothing once the pass
 * a change asked for has run (`taskProtocol.cache.test.ts` pins it after
 * every shape of write, `boardPresentationPass.test.ts` after every order
 * of up to three card, load, project and write changes).
 *
 * The board is the LIVE set (open, active, closed within BOARD_RECENT_MS,
 * and the parents of those) plus every pinned task whatever its age, which
 * brings no old parent along (INF-3127); other history stays in the
 * database and is read one task at a time (design section 9.1).
 *
 * After the first push the push is `inf:tasks:delta`, at any board size:
 * the snapshot is still brought up to date after the commit, but only its
 * difference from the last push crosses, on the same `seq`. The delta is
 * a DIFF of two snapshots, never a replay of the writer's bookkeeping, so
 * a derived change (a blocker closing, a card leaving the stack) travels
 * exactly as a written one does and applying it reproduces the fresh
 * snapshot by construction (`taskProtocol.push.test.ts`). The first push after
 * a purge, and the first push ever, are snapshots: a delta needs a base.
 * A push builds its board on one turn of the main thread and writes and
 * sends it on a later one (`push`).
 *
 * Its parts live beside it: what the host hands it (`taskProtocolOptions.ts`),
 * a row's view, the graph it reads and the project index (`taskView.ts`),
 * the row cache (`boardCache.ts`) and one record's detail (`taskDetail.ts`).
 */

/** Coalescing window for the board push, matching the card broadcast. */
export const BOARD_PUSH_COALESCE_MS = 40;

/** Most closed tasks a typed search returns. */
const SEARCH_LIMIT = 50;

/** Most boards from nothing a read waits for, page by page, before it finishes one at once (`boardRead`). */
const BOARD_READ_BUILDS = 3;

export function taskChangeTriggers(change: TaskChange): string[] {
  if (change.republish) return ["presentation-republish"];
  if (change.presentation)
    return change.presentationBy?.length
      ? change.presentationBy.map((by) => `presentation-invalidate:${by}`)
      : ["presentation-invalidate"];
  if (change.reset) return ["task:reset"];
  const triggers: string[] = [];
  if (change.removed.length > 0) triggers.push("task:removed");
  for (const event of change.events) {
    const label = `task:${event.kind}`;
    if (!triggers.includes(label)) triggers.push(label);
  }
  if (triggers.length === 0) triggers.push("task:write");
  return triggers;
}

/**
 * Whether a presentation change leaves the live rows to the presentation
 * pass (`WorkPresentation`) instead of the next board update. A card or a
 * computer's load moves live rows' facts (posture, waits, place, a standing
 * move), and the pass reads every live row's facts and republishes those the
 * board lacks; of the closed rows, only one still holding a computer move has
 * facts these move (its pause blockers, reach and messages), which the update
 * reads again (`BoardReads.recheckMoves`). The board update re-reading every
 * shown row's facts too ran that work twice, and made the update after a
 * card change cost three times one after a task write on a long record
 * (INF-12309). A project's change moves the repository name on closed rows
 * as well, which the pass never reads, a language change moves the words of
 * every row, and an unnamed change may move anything, so those keep the
 * board update's re-read.
 */
export function presentationForPass(change: TaskChange): boolean {
  const by = change.presentationBy;
  return (
    change.presentation === true &&
    by !== undefined &&
    by.length > 0 &&
    by.every((source) => source !== "projects" && source !== "language")
  );
}

function onNextTurn(run: () => void): () => void {
  const handle = setImmediate(run);
  return () => clearImmediate(handle);
}

/**
 * A timer, then an immediate. An immediate set from the push's own timer
 * runs before the next timers do, between the same two of the freeze
 * recorder's heartbeats (`docs/freeze-recorder.md`, "How it notices a
 * freeze"); a build that took longer than a beat leaves the next heartbeat
 * due before the timer. The immediate keeps the send off the timers: sent
 * from one, the send ran just after a heartbeat, and the turn it let a read
 * take (`boardRead`) came before the next, the two one stall of 223 ms on
 * hosted Linux (INF-16804).
 */
export function onTurnAfterTimers(run: () => void): () => void {
  let immediate: ReturnType<typeof setImmediate> | undefined;
  const timer = setTimeout(() => {
    immediate = setImmediate(run);
  }, 0);
  return () => {
    clearTimeout(timer);
    if (immediate) clearImmediate(immediate);
  };
}

/**
 * A match as the captain's own views read it: an unsafe reader's words without
 * the fence an agent's list keeps, as the record shows them, on one line.
 */
function matchView({ marked: _, snippet, ...match }: TaskMatch): TaskMatchView {
  return snippet === undefined ? match : { ...match, snippet: snippet.replace(/\s+/g, " ") };
}

/** The tasks whose cards are minimized: the board shows them however old. */
function minimizedOf(cards: readonly Card[]): Set<string> {
  const minimized = new Set<string>();
  for (const card of cards) if (card.minimized && card.taskId) minimized.add(card.taskId);
  return minimized;
}

export class TaskProtocol {
  private readonly now: () => number;
  private readonly coalesceMs: number;
  private pushTimer: ReturnType<typeof setTimeout> | undefined;
  private pushHolds = 0;
  private pushQueued = false;
  private readonly pushTriggers = new Set<string>();
  private readonly detach: () => void;
  /** The board as last pushed: the base a delta applies to. */
  private lastPushed: TaskBoard | undefined;
  /** Rows vanished since the last push was built: the next push is a snapshot. */
  private rebase = false;
  /**
   * A push's board built and waiting for its turn to be sent (`push`); `sent`
   * settles once it is sent or the protocol is disposed.
   */
  private sending:
    | { send: () => void; cancel: () => void; sent: Promise<void>; settle: () => void }
    | undefined;
  private disposed = false;
  /** Each live row's live facts as the last presentation pass read them (`factsKey`): a move counts the crew again. */
  private readonly postures = new Map<string, string>();
  /** The posture each live row's last `task_changed` carried, as JSON (`carried`). */
  private readonly announced = new Map<string, string | undefined>();
  private publishing:
    | { seq: number; records: readonly TaskRecord[]; facts: ReadonlyMap<string, LiveFacts> }
    | undefined;
  /** Facts this presentation publication just read, for its sequenced board update. */
  private pendingFacts: { seq: number; values: ReadonlyMap<string, LiveFacts> } | undefined;
  private readingFacts: Map<string, LiveFacts> | undefined;
  /** Each record's status as last emitted, so task_changed can say what it moved from. */
  private readonly statuses = new Map<string, TaskStatus>();
  /** What the last board was built from; absent until the first read. */
  private cache: BoardCache | undefined;
  /**
   * The rows written or removed since the cache was last brought up to
   * date, each as its last write left it (a removed row has none): the
   * record `onChange` read to say what changed, kept so the next read can
   * rule out a row closed outside the board's window without reading it.
   */
  private readonly touched = new Map<string, TaskRecord | undefined>();
  /** The next read builds the board from nothing: the first read, or rows vanished wholesale. */
  private rebuildAll = true;
  /** A host fact moved with no row written: the next read reads every row's live facts again. */
  private recheckFacts = false;
  /** A card or load fact moved: the next read reads the closed rows holding a move again (`BoardReads.recheckMoves`). */
  private recheckMoves = false;
  /**
   * A board from nothing on its way to a push, a part per turn (`warm`):
   * its parts and the records the parts so far hold.
   */
  private warming: Warming | undefined;
  private readonly nextTurn: (run: () => void) => () => void;
  private readonly sendTurn: (run: () => void) => () => void;
  /** What the row cache reads from this protocol (`boardCache.ts`). */
  private readonly reads: BoardReads;

  constructor(private readonly options: TaskProtocolOptions) {
    this.now = options.now ?? (() => Date.now());
    this.coalesceMs = options.coalesceMs ?? BOARD_PUSH_COALESCE_MS;
    this.nextTurn = options.nextTurn ?? onNextTurn;
    this.sendTurn = options.sendTurn ?? onTurnAfterTimers;
    this.reads = {
      options,
      touched: this.touched,
      recheckFacts: () => this.recheckFacts,
      recheckMoves: () => this.recheckMoves,
      liveFacts: (record) => this.liveFacts(record),
    };
    // Read without composing a record: every task, at each start.
    for (const [id, status] of options.tasks.statuses()) this.statuses.set(id, status);
    const stopTasks = options.tasks.onChange((change) => this.onChange(change));
    // The core words a row's lines as it views the row (a queued row's wait
    // and its since date), so a language change rewords every shown row
    // (`refresh` compares each kept view's language) and pushes the board
    // under a new sequence, which a client's delta needs to apply.
    const stopLanguage = options.followLanguage
      ? onLanguageChange(() => options.tasks.invalidatePresentation("language"))
      : () => {};
    this.detach = () => {
      stopTasks();
      stopLanguage();
    };
  }

  /**
   * Non-record facts changed: publish one sequenced change only when posture or place
   * changes (a computer going out of reach writes no record), and answer whether any
   * moved. Only live rows are read: a long record is mostly closed rows, and a row's
   * posture moves on closing only with the write that closed it, which publishes it -
   * so a row leaving the live set is a move, not a write. A row is published again
   * only when the board or its last `task_changed` lacks what this pass read
   * (`carried`). `read` sees each live row's posture as this pass read it, so a
   * count can share the pass.
   */
  refreshPresentation(
    read?: (record: TaskRecord, posture: WorkPosture | undefined) => void,
  ): boolean {
    return this.options.tasks.readProjection(() => this.readPresentation(read));
  }

  private readPresentation(
    read?: (record: TaskRecord, posture: WorkPosture | undefined) => void,
  ): boolean {
    if (this.disposed) return false;
    const seq = this.options.tasks.boardSeq();
    const records = this.presentationRecords();
    // A cold or rebuilding board reads from scratch. Defer installing the
    // input watches until the board has a snapshot to keep up to date.
    const project = () => this.readPresentationRows(records, seq, read);
    return this.options.tasks.readProjection(
      () => (this.unbuilt() ? project() : this.options.tasks.presentationReads(project)),
      records,
    );
  }

  /** The board already owns these records; pending changes replace or remove them before a push. */
  private presentationRecords(): TaskRecord[] {
    const cache = this.cache;
    if (!cache || this.rebuildAll) return this.options.tasks.listLive();
    const live = new Map<string, TaskRecord>();
    const keep = (id: string, record: TaskRecord | undefined) => {
      if (record && (record.status === "open" || record.status === "active")) live.set(id, record);
      else live.delete(id);
    };
    for (const id of cache.shown) keep(id, cache.index.records.get(id));
    for (const [id, record] of this.touched) keep(id, record);
    return oldestFirst([...live.values()]);
  }

  private readPresentationRows(
    records: readonly TaskRecord[],
    seq: number,
    read?: (record: TaskRecord, posture: WorkPosture | undefined) => void,
  ): boolean {
    const changed: string[] = [];
    let moved = false;
    const live = new Set<string>();
    const facts = new Map<string, LiveFacts>();
    // With no board built yet, or one being built from nothing, there is nothing to
    // compare with: the rows that moved since the last pass are published.
    const built = this.cache && !this.rebuildAll && !this.warming ? this.cache : undefined;
    for (const record of records) {
      live.add(record.id);
      const current = this.liveFacts(record);
      facts.set(record.id, current);
      read?.(record, current.posture);
      const key = factsKey(current);
      const movedHere = this.postures.get(record.id) !== key;
      if (movedHere) {
        this.postures.set(record.id, key);
        moved = true;
      }
      if (built ? !this.carried(built, record.id, key, current.posture) : movedHere)
        changed.push(record.id);
    }
    for (const id of this.postures.keys()) {
      if (live.has(id)) continue;
      this.postures.delete(id);
      this.announced.delete(id);
      moved = true;
    }
    if (changed.length) {
      // A callback may have written a task. Borrow only the unchanged snapshot.
      const unchanged = this.options.tasks.boardSeq() === seq;
      const previous = this.publishing;
      this.publishing = unchanged ? { seq: seq + 1, records, facts } : undefined;
      try {
        this.options.tasks.refreshPresentation(changed);
      } finally {
        this.publishing = previous;
      }
    }
    return moved;
  }

  /**
   * Whether the board and the row's last `task_changed` already carry these facts
   * (`factsKey`, and the posture alone). A write's own push carries its row, and
   * its `task_changed` its posture, so the pass after it publishes nothing more and
   * sends no second board push. The crew's stage takes posture only from
   * `task_changed`, so the board alone is not enough: a waiter its blocker's push
   * rebuilt is published again. A row written since the board was built takes its
   * facts at the push still to come, unless that push borrows an earlier pass's
   * reading (`pendingFacts`), which must then be this one. Compared with what went
   * out rather than with the last pass's reading, a fact that moved and moved back
   * between two passes after a write is still published.
   */
  private carried(
    built: BoardCache,
    id: string,
    key: string,
    posture: WorkPosture | undefined,
  ): boolean {
    if (this.touched.has(id)) {
      const pending = this.pendingFacts;
      const borrowed =
        pending?.seq === this.options.tasks.boardSeq() ? pending.values.get(id) : undefined;
      if (borrowed && factsKey(borrowed) !== key) return false;
    } else if (built.views.get(id)?.facts !== key) return false;
    return this.announced.has(id) && this.announced.get(id) === JSON.stringify(posture);
  }

  dispose(): void {
    this.disposed = true;
    this.detach();
    this.stopWarming();
    this.sending?.cancel();
    this.sending?.settle();
    this.sending = undefined;
    if (this.pushTimer) {
      clearTimeout(this.pushTimer);
      this.pushTimer = undefined;
    }
  }

  board(read?: TaskBoardRead): TaskBoard {
    if (read?.closed === false) {
      const cardTasks = new Set<string>();
      for (const card of this.options.cards.snapshot()) if (card.taskId) cardTasks.add(card.taskId);
      return boardWithoutClosed(this.board(), cardTasks);
    }
    return this.options.tasks.readProjection(() => {
      const outer = this.readingFacts;
      const pending = this.pendingFacts;
      this.readingFacts = new Map(
        pending?.seq === this.options.tasks.boardSeq() ? pending.values : undefined,
      );
      try {
        return this.buildBoard();
      } finally {
        this.readingFacts = outer;
        if (this.pendingFacts === pending) this.pendingFacts = undefined;
      }
    });
  }

  /**
   * The board a window, a phone or a command reads (`inf:tasks:board`).
   * With no board built, as at the app's start or after rows vanished
   * wholesale, it builds one a page per turn as a push does (`warm`) and
   * answers once the last part is in. `board` finishes those parts at
   * once, and at the start of a long record that one read held the main
   * thread 340 ms on hosted Linux (INF-15928).
   */
  async boardRead(read?: TaskBoardRead): Promise<TaskBoard> {
    const waited = await this.built();
    // The answer is sent whole, so it takes a turn of its own, once any push
    // built is out: the last part's turn also builds the push, and asked for
    // on the same turn as the send's, the two shared one, about 190 ms of the
    // main thread on hosted Linux at a record the captain's size (INF-16804).
    // A read that waited for no part is asked on the turn of whatever ran
    // before it was heard, so its own turn comes past the next due timers:
    // behind a presentation pass while nine crewmates started, the two were
    // one stall of 267 ms on hosted Linux (INF-17207).
    await this.sending?.sent;
    const turn = waited ? this.nextTurn : this.sendTurn;
    await new Promise<void>((resolve) => turn(resolve));
    return this.board(read);
  }

  /**
   * The board for a reader that cannot wait and can go without it: a phone
   * push's widget facts and the stalled batches look. With no board built it
   * answers nothing and starts the build a page per turn, as `boardRead`
   * does, so a later read finds it built; `board` would finish the parts at
   * once, about 0.6 s of the main thread at the start of a long record in
   * memory and about 3 s with a cold file cache (INF-17647).
   */
  builtBoard(): TaskBoard | undefined {
    if (this.disposed) return undefined;
    if (this.unbuilt()) {
      if (!this.warming) this.warm(false);
      return undefined;
    }
    return this.board();
  }

  /**
   * Waits for a board from nothing to be built a page per turn, and answers
   * whether it waited. A purge calls a build off and a failed part ends it,
   * and either can happen again; after a few builds the read behind this wait
   * finishes one at once.
   */
  private async built(): Promise<boolean> {
    let waited = false;
    for (let builds = 0; builds < BOARD_READ_BUILDS && this.unbuilt(); builds += 1) {
      await (this.warming ?? this.warm(false)).ended;
      waited = true;
    }
    return waited;
  }

  private unbuilt(): boolean {
    return !this.disposed && (this.warming !== undefined || !this.cache || this.rebuildAll);
  }

  private stopWarming(): void {
    const warming = this.warming;
    this.warming = undefined;
    warming?.cancel();
    warming?.end();
  }

  private buildBoard(): TaskBoard {
    const now = this.now();
    const cutoff = now - BOARD_RECENT_MS;
    const cards = this.options.cards.snapshot();
    const minimized = minimizedOf(cards);
    const base = this.warming
      ? this.warmed(this.warming)
      : this.rebuildAll
        ? undefined
        : this.cache;
    // An update changes the kept rows as it goes, so after one that throws
    // the next read builds from nothing.
    this.rebuildAll = true;
    const cache = base
      ? refresh(this.reads, base, cutoff, minimized, cards)
      : rebuild(this.reads, cutoff, minimized, cards);
    this.cache = cache;
    this.rebuildAll = false;
    this.recheckFacts = false;
    this.recheckMoves = false;
    this.touched.clear();
    // Canonical order (the shared rule), so a client's applied delta and
    // this snapshot are equal as arrays.
    return {
      seq: this.options.tasks.boardSeq(),
      at: now,
      projects: projectViews(this.options, cache.counts),
      tasks: cache.tasks,
      links: cache.linkViews,
    };
  }

  /**
   * Closed work the panel does not list - dropped work of any age, any work
   * closed before the board's window, and a question, decision or operation
   * closed within it (the panel lists only work as landed) - that the typed
   * words find anywhere in its record (FI3-579 piece 3, INF-8383 part 2),
   * each with its `match`, in the search's own order (`selectClosedTasks`).
   * Empty text finds nothing, so nothing earlier is ever listed unasked. At
   * most `SEARCH_LIMIT`. The record
   * process finds the matches when the host has one (`searchClosed`), so a
   * burst of lookups never walks the closed history on the main thread.
   * With `{ board: true }`, the board's rows whose goal holds the text come
   * first, and the closed matches follow without any task already listed,
   * since a dropped task or a question closed this week is on both.
   */
  async search(text: string, read?: TaskSearchRead): Promise<FoundTaskView[]> {
    if (!foldForSearch(text.trim())) return [];
    const input = { text, recentFrom: this.now() - BOARD_RECENT_MS, limit: SEARCH_LIMIT };
    const { ids, matches } = this.options.searchClosed
      ? await this.options.searchClosed(input)
      : this.options.tasks.searchClosed(input);
    const closed = this.foundViews(ids).map((view): FoundTaskView => {
      const match = matches[view.id];
      return match ? { ...view, match: matchView(match) } : view;
    });
    if (!read?.board) return closed;
    const onBoard = this.boardGoalMatches(text);
    const listed = new Set(onBoard.map((row) => row.id));
    return [...onBoard, ...closed.filter((row) => !listed.has(row.id))];
  }

  /**
   * The board's rows whose goal holds the typed text, in board order: a
   * Tasks row carries no goal (`board-rows-slim`), so a reader that matched
   * goals on the board it holds asks here, where the row cache keeps each
   * shown record whole.
   */
  private boardGoalMatches(text: string): TaskView[] {
    const needle = foldForSearch(text.trim());
    const { tasks } = this.board();
    const records = this.cache?.index.records;
    return tasks.filter((row) => foldForSearch(records?.get(row.id)?.goal ?? "").includes(needle));
  }

  /** The views of the rows a search found, in its order; whole rows are read only for these. */
  private foundViews(ids: readonly string[]): TaskView[] {
    if (ids.length === 0) return [];
    const rows = new Map(this.options.tasks.getMany(ids).map((row) => [row.id, row]));
    const found = ids.flatMap((id) => rows.get(id) ?? []);
    // Closed rows wait on nothing, so the graph around them is all a view reads.
    const graph = graphFor(this.options, found);
    const tiers = tiersOf(this.options, found);
    return found.map((record) =>
      viewOf(this.options, record, graph, tiers, this.liveFacts(record)),
    );
  }

  /** The views of these rows, in their order, as the board would draw them (Your asks' kept work). */
  viewsOf(ids: readonly string[]): TaskView[] {
    return this.foundViews(ids);
  }

  /**
   * The tasks with exactly these keys, live or closed at any age, in one
   * read of the key index: the window's lookup of the keys it draws, never
   * a search of the closed history per key (INF-3896).
   */
  byKeys(keys: readonly string[]): TaskView[] {
    const found = this.options.tasks.getManyByKey(keys);
    if (found.length === 0) return [];
    const graph = graphFor(this.options, found);
    const tiers = tiersOf(this.options, found);
    return found.map((record) =>
      viewOf(this.options, record, graph, tiers, this.liveFacts(record)),
    );
  }

  /** One record in full, for its record card (`taskDetail.ts`), on this turn. */
  detail(id: string): TaskDetail {
    return atOnce(this.detailParts(id));
  }

  /**
   * The same record for a reader that can wait, read over the main thread's
   * turns, so a long one holds none of them for the whole of it, and again
   * when a task changed meanwhile (`atOneMoment`). Its sessions are read
   * ahead of that, once: they take the longest, and what they hold is read
   * from memory after.
   */
  async detailRead(id: string): Promise<TaskDetail> {
    const { step, tasks } = this.options;
    const turns: TurnOptions = {
      nextTurn: this.nextTurn,
      turn: (run) => (step ? step("task-detail", run) : run()),
    };
    const record = tasks.get(id);
    if (record) await this.options.sessionsAhead?.(record, turns);
    return atOneMoment(
      () => this.detailParts(id),
      () => tasks.boardSeq(),
      turns,
    );
  }

  private detailParts(id: string): Parts<TaskDetail> {
    return taskDetailParts(this.options, id, (record) => this.liveFacts(record));
  }

  /**
   * The task's crewmate's session as its Crewmate tab reads it: an empty
   * transcript for a task no crewmate ran, or where nothing reads sessions.
   */
  crewmate(id: string): CrewTranscript {
    const { tasks } = this.options;
    const record = tasks.get(id);
    if (!record) throw new Error(`Unknown task "${id}".`);
    const closed = TaskService.isClosed(record);
    const served = (receipt: TaskEvent) => tasks.servedBrief(receipt);
    return (
      this.options.transcript?.of(record, tasks.timeline(id), closed, served) ?? emptyTranscript(id)
    );
  }

  /**
   * The Crewmate tab's read: the transcript, or, when the reader names the
   * revision it holds and nothing moved since, that it still stands. A
   * reader that `takesTails` and names one of the task's latest few
   * revisions gets only the lines from the first one that moved
   * (`crewmate-transcript-tails.md`).
   */
  crewmateRead(id: string, held?: string, takesTails = false): CrewTranscriptRead {
    const transcript = this.crewmate(id);
    if (held === undefined) return transcript;
    if (held === transcript.revision)
      return { taskId: transcript.taskId, revision: transcript.revision, unchanged: true };
    return (takesTails && this.options.transcript?.tail(transcript, held)) || transcript;
  }

  /** One call's whole result in the task's crewmate's session; null when it is gone. */
  crewmateResult(id: string, ref: string): CrewResultText | null {
    const record = this.options.tasks.get(id);
    if (!record) throw new Error(`Unknown task "${id}".`);
    return this.options.transcript?.result(record, ref) ?? null;
  }

  /** One picture a call's result holds in the task's crewmate's session; null when it is gone. */
  crewmatePicture(id: string, ref: string): CrewPicture | null {
    const record = this.options.tasks.get(id);
    if (!record) throw new Error(`Unknown task "${id}".`);
    return this.options.transcript?.picture(record, ref) ?? null;
  }

  /** The one hidden value a window's press asks for; null when the task's sessions do not say for sure. */
  secret(id: string, ask: SecretAsk, writing: HiddenText): ShownSecret | null {
    const { tasks } = this.options;
    const record = tasks.get(id);
    if (!record) throw new Error(`Unknown task "${id}".`);
    const served = (receipt: TaskEvent) => tasks.servedBrief(receipt);
    return (
      this.options.transcript?.secret(
        record,
        tasks.timeline(id),
        TaskService.isClosed(record),
        served,
        ask,
        writing,
      ) ?? null
    );
  }

  /** `projects` for a window, which may ask while the start's first board is built: it waits as `boardRead` does. */
  async projectsRead(): Promise<ProjectView[]> {
    await this.built();
    return this.projects();
  }

  projects(): ProjectView[] {
    // The board already owns the live/recent rows and their current counts.
    // Reading them here must not rebuild every view for the projects subscriber.
    return this.board().projects;
  }

  private onChange(change: TaskChange): void {
    const publication =
      change.republish &&
      this.publishing?.seq === change.seq &&
      change.seq === this.options.tasks.boardSeq()
        ? this.publishing
        : undefined;
    this.options.tasks.readProjection(
      () => this.readChange(change, publication?.facts),
      publication?.records ?? [],
    );
  }

  private readChange(change: TaskChange, facts?: ReadonlyMap<string, LiveFacts>): void {
    const { tasks, broadcastEvent } = this.options;
    // Reuse only our own sequenced publication, never a nested publication
    // or task write from another owner during the same notification.
    this.pendingFacts = facts ? { seq: change.seq, values: facts } : undefined;
    const records = new Map<string, TaskRecord | undefined>();
    const recordOf = (taskId: string) => {
      if (!records.has(taskId)) records.set(taskId, tasks.get(taskId));
      return records.get(taskId);
    };
    for (const event of change.events) {
      if (isProvenanceOnly(event)) continue;
      const record = recordOf(event.taskId);
      if (!record) continue;
      broadcastEvent(taskEventOf(record, { ...event, text: tasks.capture.eventReceipt(event) }));
    }
    const tiers = tiersOf(
      this.options,
      change.taskIds.flatMap((taskId) => {
        const record = recordOf(taskId);
        return record ? [record] : [];
      }),
    );
    for (const taskId of change.taskIds) {
      const record = recordOf(taskId);
      if (!record) continue;
      const from = this.statuses.get(taskId) ?? null;
      this.statuses.set(taskId, record.status);
      const workPosture = facts?.has(taskId)
        ? facts.get(taskId)?.posture
        : this.options.workPosture?.(record);
      if (record.status === "open" || record.status === "active")
        this.announced.set(taskId, JSON.stringify(workPosture));
      else this.announced.delete(taskId);
      broadcastEvent({
        type: "task_changed",
        taskId,
        key: record.key,
        kind: record.kind,
        status: record.status,
        from,
        activity: record.activity,
        workPosture,
        ...(record.kind === "work"
          ? {
              tier: tiers.get(taskId) ?? null,
              reviewOf: reviewBuilderOf(record),
              executionDeviceId: record.deviceId,
              projectId: record.projectId,
            }
          : {}),
        closedReason: record.closedReason,
        ...(replaced(record)
          ? { replacedBy: this.options.tasks.graph.replacementOf(record.id) }
          : {}),
        seq: change.seq,
      });
    }
    for (const taskId of change.removed) {
      this.statuses.delete(taskId);
      this.postures.delete(taskId);
      this.announced.delete(taskId);
    }
    if (change.reset) {
      this.statuses.clear();
      this.postures.clear();
      this.announced.clear();
    }
    if (change.reset || change.removed.length > 0) this.rebase = true;
    for (const id of change.taskIds) {
      if (change.republish && !this.viewedApart(id, facts)) continue;
      this.touched.set(id, recordOf(id));
    }
    for (const id of change.removed) this.touched.set(id, undefined);
    if (change.reset) {
      this.rebuildAll = true;
      this.stopWarming();
    }
    if (presentationForPass(change)) this.recheckMoves = true;
    else if (change.presentation) this.recheckFacts = true;
    this.schedulePush(taskChangeTriggers(change));
  }

  /** Keep one board update for changes spread over a housekeeping sweep's turns. */
  holdPushes(): () => void {
    this.pushHolds += 1;
    if (this.pushTimer) {
      clearTimeout(this.pushTimer);
      this.pushTimer = undefined;
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.pushHolds -= 1;
      if (this.pushHolds === 0 && this.pushQueued) this.schedulePush();
    };
  }

  private notePushTriggers(triggers?: readonly string[]): void {
    if (!triggers?.length) return;
    const enclosing = this.options.currentStep?.();
    for (const trigger of triggers) {
      this.pushTriggers.add(enclosing ? `${trigger}@${enclosing}` : trigger);
    }
  }

  private schedulePush(triggers?: readonly string[]): void {
    if (this.disposed) return;
    this.notePushTriggers(triggers);
    this.pushQueued = true;
    if (this.pushHolds > 0 || this.pushTimer) return;
    this.pushTimer = setTimeout(() => {
      this.pushTimer = undefined;
      this.pushQueued = false;
      const runTriggers = [...this.pushTriggers];
      this.pushTriggers.clear();
      if (this.options.step)
        this.options.step(
          "board-push",
          () => this.push(),
          runTriggers.length ? { triggers: runTriggers } : undefined,
        );
      else this.push();
    }, this.coalesceMs);
  }

  /**
   * Build the board now and send it on a turn of its own (`sendTurn`). On a
   * record the captain's size, building the start's first push and writing
   * it whole for the connection's journal held the main thread about 180 ms
   * on one turn on hosted Linux, about 70 ms of it the build (INF-16804). A
   * push that comes while a built board waits sends that one first, so each
   * delta applies to the board before it.
   */
  private push(): void {
    // A board from nothing pushes when its last part is in.
    if (this.warming) {
      this.warming.push = true;
      return;
    }
    if (!this.cache || this.rebuildAll) {
      this.warm(true);
      return;
    }
    this.sendBuilt();
    this.options.beforePush?.();
    const board = this.board();
    // Rows that vanish after this build leave the next push whole as well.
    const whole = this.rebase;
    this.rebase = false;
    let settle = () => {};
    const sent = new Promise<void>((resolve) => {
      settle = resolve;
    });
    const send = () => {
      this.sending = undefined;
      try {
        const base = this.lastPushed;
        // What changed, at any size (`taskBoardDeltaSchema`); rows that vanished
        // push the board whole again.
        if (base && !whole) {
          this.options.emit("inf:tasks:delta", diffTaskBoards(base, board));
        } else {
          this.options.emit("inf:tasks", board);
        }
        this.lastPushed = board;
      } finally {
        settle();
      }
    };
    const sending = { send, cancel: () => {}, sent, settle };
    this.sending = sending;
    sending.cancel = this.sendTurn(() => {
      if (this.sending !== sending) return;
      if (this.options.step) this.options.step("board-send", send);
      else send();
    });
  }

  /** The board a push built and has not sent yet, sent now. */
  private sendBuilt(): void {
    const sending = this.sending;
    if (!sending) return;
    sending.cancel();
    sending.send();
  }

  // ---- the row cache (INF-2078; boardCache.ts) ----------------------------

  /**
   * Build the board from nothing a part per turn, then push it (INF-3453).
   * A push from nothing - the first, or the one after rows vanished
   * wholesale - reads every row the board shows, and on a long record's
   * week that one stretch held the main thread past the freeze line; the
   * main thread takes its other work between the parts, and the rows are
   * read and viewed a page per part (`BOARD_PAGE_ROWS`). What is written
   * meanwhile is touched as ever, so the pushed board brings those rows up
   * to date as any later read does, and a read that cannot wait finishes
   * the parts at once (`warmed`). A build a read started (`boardRead`)
   * pushes only once a push was asked for meanwhile.
   */
  private warm(push: boolean): Warming {
    const cards = this.options.cards.snapshot();
    const views = new Map<string, CachedView>();
    const parts = rebuildParts(
      this.reads,
      this.now() - BOARD_RECENT_MS,
      minimizedOf(cards),
      cards,
      this.options.boardPage,
      views,
    );
    let end = () => {};
    const ended = new Promise<void>((resolve) => {
      end = resolve;
    });
    const warming: Warming = { parts, held: new Map(), views, cancel: () => {}, push, ended, end };
    this.warming = warming;
    this.rebuildAll = false;
    this.recheckFacts = false;
    this.recheckMoves = false;
    this.touched.clear();
    const step = () => {
      if (this.warming !== warming) return;
      let part: IteratorResult<ReadonlyMap<string, TaskRecord>, BoardCache>;
      try {
        part = this.options.tasks.readProjection(() => {
          const outer = this.readingFacts;
          this.readingFacts = new Map();
          try {
            return parts.next();
          } finally {
            this.readingFacts = outer;
          }
        }, warming.held);
      } catch (error) {
        this.warming = undefined;
        this.rebuildAll = true;
        warming.end();
        throw error;
      }
      if (!part.done) {
        warming.held = part.value;
        warming.cancel = this.nextTurn(step);
        return;
      }
      this.warming = undefined;
      this.cache = part.value;
      warming.end();
      if (!warming.push) return;
      if (this.pushTimer) {
        clearTimeout(this.pushTimer);
        this.pushTimer = undefined;
      }
      if (this.pushHolds > 0) {
        this.pushQueued = true;
        return;
      }
      this.pushQueued = false;
      this.push();
    };
    const begin = () => {
      if (this.warming === warming) warming.cancel = this.nextTurn(step);
    };
    if (this.options.readAhead) void this.options.readAhead.then(begin);
    else begin();
    return warming;
  }

  /**
   * Whether the board lacks what the presentation pass read of a row it
   * republished, so the next update views the row again. A republish writes no
   * row, so a row the board viewed with the same facts stands; the first pass of
   * a start republishes every live row, since none has had a `task_changed`, and
   * viewing them all again held the main thread past the freeze line on a long
   * record, whether the pass came while the board was built from nothing
   * (INF-15928) or, on a slower computer, just after. A row that build has not
   * viewed yet reads its facts as it is viewed.
   */
  private viewedApart(id: string, facts: ReadonlyMap<string, LiveFacts> | undefined): boolean {
    const viewed = (this.warming ?? this.cache)?.views.get(id);
    if (!viewed) return !this.warming;
    const read = facts?.get(id);
    return !read || viewed.facts !== factsKey(read);
  }

  /** The parts of a board from nothing still to run, run now; its push follows. */
  private warmed(warming: Warming): BoardCache {
    warming.cancel();
    this.warming = undefined;
    warming.end();
    this.rebuildAll = true;
    if (warming.push) this.schedulePush(["warm"]);
    return this.options.tasks.readProjection(() => {
      for (;;) {
        const part = warming.parts.next();
        if (part.done) return part.value;
      }
    }, warming.held);
  }

  /** The host's own facts a view reads, which no write of the row reports. */
  private liveFacts(record: TaskRecord): LiveFacts {
    const known = this.readingFacts?.get(record.id);
    if (known) return known;
    const facts = this.options.tasks.readProjection(
      () => ({
        repo: record.repoId ? this.options.repos.get(record.repoId) : undefined,
        posture: this.options.workPosture?.(record),
        waits: this.options.waitFacts?.(record),
        place: this.options.place?.(record),
        computerMove: record.kind === "work" ? this.options.computerMove?.(record) : undefined,
        startAttempt:
          this.options.startAttempt?.(record.id) ??
          this.options.tasks.starts.startAttemptOf(record.id),
      }),
      [record],
    );
    this.readingFacts?.set(record.id, facts);
    return facts;
  }
}

/** A board from nothing on its way to a push (`TaskProtocol.warm`). */
type Warming = {
  parts: Generator<ReadonlyMap<string, TaskRecord>, BoardCache, void>;
  /** The records the parts so far read. */
  held: ReadonlyMap<string, TaskRecord>;
  /** The rows the parts so far viewed, and the facts each was viewed with. */
  views: ReadonlyMap<string, CachedView>;
  /** Calls off the turn the next part waits for. */
  cancel: () => void;
  /** Whether the board is pushed once built: a push asked for it, or was asked for meanwhile. */
  push: boolean;
  /** Settles once this build stops, built, finished at once, failed or called off (`boardRead`). */
  ended: Promise<void>;
  end: () => void;
};

/**
 * The wire event for one timeline event: `text` is the feed line when the
 * event is feed-worthy (so a client never authors one), else the timeline
 * line as recorded.
 */
export function taskEventOf(record: TaskRecord, event: TaskEvent): FmEvent {
  const line = taskFeedLine(record, event);
  return {
    type: "task_event",
    taskId: record.id,
    key: record.key,
    kind: event.kind,
    text: line?.text ?? event.text,
    at: event.at,
    feed: line !== null,
    ...(line?.said ? { said: line.said } : {}),
  };
}
