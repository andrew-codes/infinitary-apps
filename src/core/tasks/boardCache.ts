import type { Card } from "@shared/cards";
import { currentLanguage } from "@shared/i18n/current";
import type { Slot } from "@shared/modelSlots";
import { pinnedPastWeek } from "@shared/taskPin";
import {
  BOARD_RECENT_MS,
  sortBoardLinks,
  sortBoardTasks,
  type TaskLinkView,
  type TaskView,
} from "@shared/tasks";
import type { ClosedBlocker, TaskLink } from "../storage/taskLinkStore";
import type { PartCounts, TaskRecord } from "../storage/taskRecords";
import { boardRecordOf } from "./boardRecords";
import { GraphIndex } from "./graphIndex";
import { settlePartsAmong } from "./partsStatus";
import type { TaskProtocolOptions } from "./taskProtocolOptions";
import { TaskService } from "./taskService";
import {
  cardFactsOf,
  factsKey,
  type Graph,
  graphOf,
  type LiveFacts,
  ProjectCounts,
  replaced,
  rowsWithCards,
  tiersOf,
  viewOf,
  waitChainIn,
} from "./taskView";

/**
 * The board's row cache (INF-2078): what the task protocol's last board
 * read, kept between reads so one change rebuilds only the rows it reached
 * (`TaskProtocol`, `taskProtocol.ts`, says which rows those are). The board
 * from nothing (`rebuild`, `rebuildParts`) and the board brought up to date
 * (`refresh`) both build here; the protocol keeps when each runs.
 */

/**
 * What the row cache reads beside the records: the protocol's options, the
 * rows written since the cache was last brought up to date, whether a host
 * fact moved with no row written, and each row's live facts as the
 * protocol's current read holds them.
 */
export type BoardReads = {
  options: Pick<TaskProtocolOptions, "tasks" | "cards" | "tiers">;
  /**
   * The rows written or removed since the cache was last brought up to
   * date, each as its last write left it (a removed row has none).
   */
  touched: ReadonlyMap<string, TaskRecord | undefined>;
  /** A host fact moved with no row written: every kept row's live facts are read again. */
  recheckFacts(): boolean;
  /**
   * A card or a computer's load moved with no row written. The presentation
   * pass republishes the live rows; of the closed rows it never reads, only
   * one still holding a computer move has a fact those can move: its move's
   * pause blockers read the task's runs in the load line, until the move
   * sweep clears a closed task's move. Those rows' live facts are read again.
   */
  recheckMoves(): boolean;
  /** The host's own facts a view reads, which no write of the row reports. */
  liveFacts(record: TaskRecord): LiveFacts;
};

/**
 * A shown row's view, with the live facts and card facts it was built from,
 * and the language the core spoke as it worded the row's lines (a queued
 * row's wait and since date among them).
 */
export type CachedView = { view: TaskView; facts: string; cards: string; language: string };

/**
 * What the last board was built from, kept between reads so one change
 * rebuilds only the rows it reached (INF-2078, the row cache).
 */
export type BoardCache = {
  /**
   * The shown rows, the tasks at the other ends of their edges, and the
   * edges touching a shown row. A closed task held only as a blocker never
   * enters its records.
   */
  index: GraphIndex;
  shown: ReadonlySet<string>;
  window: ShownWindow;
  /** Each shown parent's child counts (`TaskService.childCounts`). */
  childCounts: Map<string, PartCounts>;
  /** What replaced each shown dropped or superseded row (`TaskService.graph.replacementsOf`). */
  replacedBy: Map<string, string>;
  views: Map<string, CachedView>;
  /** The rows a card said something of at the last read (`rowsWithCards`). */
  carded: ReadonlySet<string>;
  counts: ProjectCounts;
  /** The rows in canonical order, as the last board carried them, and where each stands. */
  tasks: TaskView[];
  places: ReadonlyMap<string, number>;
  /** The edges across shown rows in canonical order, and their keys. */
  linkViews: TaskLinkView[];
  linkKeys: Set<string>;
};

/**
 * What decided which rows are shown: with the same minimized tasks, a
 * cutoff from `cutoff` to `until`, the close of the oldest row the week
 * still shows, shows the same rows, unless a write moved one (`movesShown`).
 */
type ShownWindow = { cutoff: number; until: number; minimized: ReadonlySet<string> };

/**
 * The board from nothing: the first read, and the read after rows
 * vanished wholesale. Only the rows the board shows are read: the live
 * set, the last week's closed work, any minimized card's task and the
 * pinned tasks, through their partial index (INF-3127). A long
 * record is mostly closed rows from before that, and a crew event pushes
 * the board, so reading them all stalled the main process (INF-703).
 */
export function rebuild(
  reads: BoardReads,
  cutoff: number,
  minimized: ReadonlySet<string>,
  cards: readonly Card[],
): BoardCache {
  const parts = rebuildParts(reads, cutoff, minimized, cards);
  for (;;) {
    const part = parts.next();
    if (part.done) return part.value;
  }
}

/**
 * How many rows a board from nothing reads, or builds views for, between
 * two pauses (`rebuildParts`). A long record's week is thousands of rows,
 * and reading or viewing them all at once held the main thread past the
 * freeze line on a slow Mac; a page of this many costs a few milliseconds
 * on a fast one.
 */
export const BOARD_PAGE_ROWS = 50;

/**
 * `rebuild` in its parts: the records the board shows, a page of rows at
 * a time, their edges, the tasks at the other end of those, a page at a time
 * too, what else joins them (their counts, replacements and graph), and the
 * rows' views in order, a page at a time. Each pause answers the
 * records in hand, so a part run on a later turn reads them as the parts
 * before it did. `views` fills as the rows are viewed, so the caller can
 * tell which rows the parts so far have viewed.
 */
export function* rebuildParts(
  reads: BoardReads,
  cutoff: number,
  minimized: ReadonlySet<string>,
  cards: readonly Card[],
  page = BOARD_PAGE_ROWS,
  views = new Map<string, CachedView>(),
): Generator<ReadonlyMap<string, TaskRecord>, BoardCache, void> {
  const { tasks } = reads.options;
  const index = new GraphIndex();
  const { records } = index;
  // The ids come oldest first and each page reads its rows oldest first,
  // so the records keep the order one read of them all gave.
  const live = tasks.liveOrClosedSinceIds(cutoff);
  for (let at = 0; at < live.length; at += page) {
    if (at > 0) yield records;
    for (const record of tasks.getMany(live.slice(at, at + page))) keep(reads, index, record);
  }
  for (const record of tasks.getMany([...minimized].filter((id) => !records.has(id))))
    keep(reads, index, record);
  // A pinned task lists whatever its state or age (INF-3127).
  for (const record of tasks.listPinned()) if (!records.has(record.id)) keep(reads, index, record);
  yield records;
  const { shown, window } = shownOf(reads, index, cutoff, minimized);
  const ids = [...shown];
  const blockers = new Map<string, ClosedBlocker>();
  const ends = new Set<string>(records.keys());
  for (const link of tasks.graph.linksTouching(ids, blockers)) {
    index.link(link);
    ends.add(link.fromId).add(link.toId);
  }
  for (const blocker of blockers.values()) index.keepClosed(blocker);
  const { missing } = settleEnds(index, shown, ends);
  for (let at = 0; at < missing.length; at += page) {
    yield records;
    for (const record of tasks.getMany(missing.slice(at, at + page))) keep(reads, index, record);
  }
  if (missing.length > 0) yield records;
  const childCounts = partCountsOf(tasks, ids);
  const rows = ids.map((id) => records.get(id) as TaskRecord);
  // What replaced each dropped row, read for all of them at once; one at
  // a time, each read its task's whole timeline (INF-2070).
  const replacedBy = tasks.graph.replacementsOf(rows.filter(replaced).map((record) => record.id));
  const graph = boardGraph(reads, index, replacedBy, childCounts, cards);
  const tiers = tiersOf(reads.options, rows);
  yield records;
  for (let at = 0; at < rows.length; at += page) {
    if (at > 0) yield records;
    for (const record of rows.slice(at, at + page))
      views.set(record.id, cachedView(reads, record, graph, tiers));
  }
  settleParents(index, views, views.keys());
  return {
    index,
    shown,
    window,
    childCounts,
    replacedBy,
    views,
    carded: rowsWithCards(graph, index),
    counts: countsOf(index, views, cutoff),
    ...inOrder(views),
    ...linkViewsOf(index.links(), shown),
  };
}

/**
 * The board brought up to date with the rows written since the last
 * read. It rebuilds the rows a change reached: the touched rows, the rows
 * that entered the board, the shown rows at the other ends of a touched
 * row's edges (its blockers, what it blocks, its origin, its
 * replacement), a touched row's parents (their counts and parts), the
 * active rows whose standing waits name a touched row, and any row whose card
 * facts moved or that was worded in another language. After a host fact moved
 * with no row written, every row's live facts are read again and the rows
 * they moved on are rebuilt too; after a card or load change, only the closed
 * rows holding a move are (`recheckMoves`). Then each parent above a rebuilt
 * row reads its parts' views again, and a parent whose parts' status word
 * moved takes a new view with no rebuild. Every other row keeps its view, and
 * a touched row closed before the board's window that no shown row holds is
 * ruled out from the record its write left, with no read.
 *
 * It reads every shown row's record only when a write, the clock or a
 * minimized card can have moved which rows those are (`ShownWindow`), or when
 * every row's facts are read again; any other update costs what it reached,
 * beside one comparison of each kept row's language. It changes the cache it
 * is given, so one that throws part way leaves nothing to refresh again.
 */
export function refresh(
  reads: BoardReads,
  cache: BoardCache,
  cutoff: number,
  minimized: ReadonlySet<string>,
  cards: readonly Card[],
): BoardCache {
  const { tasks } = reads.options;
  const { index } = cache;
  const { records, closed } = index;
  // The touched rows the board can reach: those in hand (shown, or at the
  // other end of a shown row's edge) and those their last write left
  // live, closed within the window or minimized. A row closed before the
  // window that no shown row holds stays off the board whatever was
  // written to it, so the record its write left rules it out and it is
  // never read: closed history written since the last read costs the
  // update nothing (the scale check, INF-2061). An edge can also run to a
  // task no longer there: a board built in parts reads its edges a turn
  // before the tasks at their other end, and one can be removed between.
  const reaches = (record: TaskRecord) =>
    !TaskService.isClosed(record) ||
    (record.closedAt ?? 0) >= cutoff ||
    minimized.has(record.id) ||
    record.pinnedAt != null;
  const touched = [...reads.touched]
    .filter(
      ([id, written]) =>
        records.has(id) ||
        closed.has(id) ||
        index.linksInto(id).length > 0 ||
        index.linksOutOf(id).length > 0 ||
        (written !== undefined && reaches(written)),
    )
    .map(([id]) => id);
  // The touched rows as they stand now; a row the writer deleted leaves.
  const parentBefore = new Map<string, string | null | undefined>();
  // An off-board blocker still outside the window comes back with its edge.
  const needed = touched.filter((id) => {
    const written = reads.touched.get(id);
    return !closed.has(id) || (written !== undefined && reaches(written));
  });
  const fresh = new Map(tasks.getMany(needed).map((record) => [record.id, record]));
  let moved = !standsFor(cache.window, cutoff, minimized);
  let { until } = cache.window;
  for (const id of touched) {
    const was = records.get(id);
    parentBefore.set(id, (was ?? closed.get(id))?.parentId);
    index.dropClosed(id);
    const read = fresh.get(id);
    const is = read && keep(reads, index, read);
    if (!is) index.drop(id);
    moved ||= movesShown(cache.shown.has(id), was, is, cutoff, minimized);
    if (is && TaskService.isClosed(is) && (is.closedAt ?? 0) >= cutoff)
      until = Math.min(until, is.closedAt ?? 0);
  }
  for (const record of tasks.getMany([...minimized].filter((id) => !records.has(id)))) {
    keep(reads, index, record);
    moved = true;
  }
  const { shown, window } = moved
    ? shownOf(reads, index, cutoff, minimized)
    : { shown: cache.shown, window: { cutoff, until, minimized } };
  const entered = moved ? [...shown].filter((id) => !cache.shown.has(id)) : [];
  const left = moved ? [...cache.shown].filter((id) => !shown.has(id)) : [];
  // The parents to count and rebuild: the parents a touched row had or
  // has (a row ruled out above included: its parent counts it), the
  // entered rows, and the parents of the rows that entered or left,
  // since a parent's start wait reads the parts in hand.
  const parents = new Set<string>(entered);
  for (const id of [...entered, ...left]) {
    const parentId = records.get(id)?.parentId;
    if (parentId) parents.add(parentId);
  }
  for (const [id, written] of reads.touched) {
    const was = parentBefore.get(id);
    const is = (records.get(id) ?? written)?.parentId;
    if (was) parents.add(was);
    if (is) parents.add(is);
  }
  // The edges around the touched and entered rows, read again, and the
  // rows at the other ends of a touched row's edges, before and after.
  const reread = new Set([...touched, ...entered]);
  const neighbors = new Set<string>();
  const around = (link: TaskLink) => {
    if (!reads.touched.has(link.fromId) && !reads.touched.has(link.toId)) return;
    neighbors.add(link.fromId);
    neighbors.add(link.toId);
  };
  const ends = new Set<string>([...reread, ...left]);
  const across = { before: new Set<string>(), after: new Set<string>() };
  for (const id of reread)
    for (const link of index.unlink(id)) {
      around(link);
      ends.add(link.fromId).add(link.toId);
      across.before.add(edgeKey(link));
    }
  const blockers = new Map<string, ClosedBlocker>();
  for (const link of tasks.graph.linksTouching([...reread], blockers)) {
    around(link);
    if (!shown.has(link.fromId) && !shown.has(link.toId)) continue;
    index.link(link);
    ends.add(link.fromId).add(link.toId);
    across.after.add(edgeKey(link));
  }
  for (const id of left)
    for (const link of index.unlink(id)) {
      ends.add(link.fromId).add(link.toId);
      if (shown.has(link.fromId) || shown.has(link.toId)) index.link(link);
    }
  for (const blocker of blockers.values()) {
    if (blocker.parentId && !closed.has(blocker.id)) parents.add(blocker.parentId);
    index.keepClosed(blocker);
    ends.add(blocker.id);
  }
  // A task off the board held for an edge can be a shown parent's closed
  // part, and the parent's wait dates from the parts in hand.
  for (const id of readEnds(reads, index, shown, ends)) parents.add(id);
  // A parent's tree counts every task under it, so each parent's own
  // parents count again; a shown row's parents are always in hand (`shownOf`).
  for (const id of [...parents]) {
    let parentId = records.get(id)?.parentId;
    for (let depth = 0; parentId && !parents.has(parentId) && depth < 64; depth += 1) {
      parents.add(parentId);
      parentId = records.get(parentId)?.parentId;
    }
  }
  const counted = [...parents].filter((id) => shown.has(id));
  const counts = partCountsOf(tasks, counted);
  for (const id of counted) {
    const count = counts.get(id);
    if (count) cache.childCounts.set(id, count);
    else cache.childCounts.delete(id);
  }
  for (const id of left) cache.childCounts.delete(id);
  const rebuild = new Set<string>(counted);
  for (const id of touched) if (shown.has(id)) rebuild.add(id);
  for (const id of neighbors) if (shown.has(id)) rebuild.add(id);
  if (touched.length > 0) {
    // Only an active row waits so, and a closed one is lean and would read its
    // check repair record back from the saved record (`boardRecords.ts`).
    for (const id of index.active) {
      const diagnoses = records.get(id)?.delivery?.ciRepair?.diagnoses;
      if (diagnoses?.some((d) => d.dependencyTask && reads.touched.has(d.dependencyTask)))
        rebuild.add(id);
    }
  }
  const replacedIds = [...rebuild].filter((id) => replaced(records.get(id) as TaskRecord));
  const replacements = tasks.graph.replacementsOf(replacedIds);
  for (const id of replacedIds) {
    const replacement = replacements.get(id);
    if (replacement) cache.replacedBy.set(id, replacement);
    else cache.replacedBy.delete(id);
  }
  for (const id of left) cache.replacedBy.delete(id);
  const graph = boardGraph(reads, index, cache.replacedBy, cache.childCounts, cards);
  const kept = (id: string) => shown.has(id) && !rebuild.has(id);
  // The kept rows worded in another language.
  const language = currentLanguage();
  for (const id of shown)
    if (kept(id) && cache.views.get(id)?.language !== language) rebuild.add(id);
  // The kept rows whose card facts moved.
  const carded = rowsWithCards(graph, index);
  for (const id of [...cache.carded, ...carded])
    if (
      kept(id) &&
      cache.views.get(id)?.cards !== cardFactsOf(records.get(id) as TaskRecord, graph)
    )
      rebuild.add(id);
  // Those whose wait now stops elsewhere: a hold or a wait several links away (INF-5578).
  if (touched.length > 0)
    for (const id of index.active)
      if (
        kept(id) &&
        !sameWaitChain(
          cache.views.get(id)?.view.waitChain,
          waitChainIn(reads.options, records.get(id) as TaskRecord, graph),
        )
      )
        rebuild.add(id);
  // Those whose live facts moved after a host fact did.
  for (const id of reads.recheckFacts() ? shown : reads.recheckMoves() ? index.movers : [])
    if (
      kept(id) &&
      cache.views.get(id)?.facts !==
        factsKey(boardFacts(reads, records.get(id) as TaskRecord, graph))
    )
      rebuild.add(id);
  for (const id of left) cache.views.delete(id);
  const rebuilt = [...rebuild].map((id) => records.get(id) as TaskRecord);
  const tiers = tiersOf(reads.options, rebuilt);
  for (const record of rebuilt) cache.views.set(record.id, cachedView(reads, record, graph, tiers));
  // A part's word can move with no write of its parent (its card raised or
  // answered, its crewmate starting), so every parent above a rebuilt row
  // reads its parts again; what any other parent reads stands.
  const unsettled = new Set<string>();
  for (const id of rebuild) {
    let above: string | null | undefined = id;
    while (above && cache.views.has(above) && !unsettled.has(above)) {
      unsettled.add(above);
      above = records.get(above)?.parentId;
    }
  }
  const changed = [...rebuild, ...settleParents(index, cache.views, unsettled)];
  if (!moved)
    for (const record of rebuilt)
      cache.counts.count(record, viewIn(cache.views, record.id), cutoff);
  // The rows in order: a changed membership sorts again; otherwise each
  // changed view takes its row's place, and a board nothing reached
  // keeps its array.
  let ordered: Pick<BoardCache, "tasks" | "places"> = cache;
  if (entered.length > 0 || left.length > 0) ordered = inOrder(cache.views);
  else if (changed.length > 0) {
    const rows = [...cache.tasks];
    for (const id of changed) rows[cache.places.get(id) as number] = viewIn(cache.views, id);
    ordered = { tasks: rows, places: cache.places };
  }
  return {
    ...cache,
    shown,
    window,
    carded,
    counts: moved ? countsOf(index, cache.views, cutoff) : cache.counts,
    tasks: ordered.tasks,
    places: ordered.places,
    ...(moved || !sameSet(across.before, across.after)
      ? linkViewsOf(index.links(), shown, cache)
      : {}),
  };
}

/** The graph the board's views read, and the records it holds shared with the reads below it. */
function boardGraph(
  reads: BoardReads,
  index: GraphIndex,
  replacedBy: ReadonlyMap<string, string>,
  childCounts: ReadonlyMap<string, PartCounts>,
  cards: readonly Card[],
): Graph {
  // A posture reads other tasks too, and the board holds their current records.
  reads.options.tasks.readProjection(() => undefined, index.records);
  return graphOf(reads.options, index, replacedBy, childCounts, cards);
}

/** Each parent's part counts, with its whole tree's on a parent whose parts have parts. */
function partCountsOf(tasks: TaskService, ids: readonly string[]): Map<string, PartCounts> {
  const counts = tasks.childCounts(ids);
  for (const [id, tree] of tasks.treeCounts([...counts.keys()])) {
    const count = counts.get(id);
    if (count) counts.set(id, { ...count, tree });
  }
  return counts;
}

/**
 * Why a row in hand is on the board by itself: live, closed this week or
 * minimized, which brings its parents too, or only pinned, which does not.
 */
function standingOf(
  record: TaskRecord,
  cutoff: number,
  minimized: ReadonlySet<string>,
): "reached" | "pinned" | undefined {
  if (!TaskService.isClosed(record) || (record.closedAt ?? 0) >= cutoff || minimized.has(record.id))
    return "reached";
  return pinnedPastWeek(record, cutoff + BOARD_RECENT_MS) ? "pinned" : undefined;
}

/** Whether the rows shown for `window` are still the ones to show, no row written. */
function standsFor(window: ShownWindow, cutoff: number, minimized: ReadonlySet<string>): boolean {
  return cutoff >= window.cutoff && cutoff <= window.until && sameSet(window.minimized, minimized);
}

/** Whether one row's write can have moved which rows are shown: itself, or the parents it brings. */
function movesShown(
  wasShown: boolean,
  was: TaskRecord | undefined,
  is: TaskRecord | undefined,
  cutoff: number,
  minimized: ReadonlySet<string>,
): boolean {
  const standing = is && standingOf(is, cutoff, minimized);
  if (!wasShown) return standing !== undefined;
  return (
    !was || !is || was.parentId !== is.parentId || standingOf(was, cutoff, minimized) !== standing
  );
}

/**
 * The rows the board shows, from the records in hand: the live set, the
 * week's closed work and any minimized card's task, and the parents of
 * each of those, however old, so a child is never orphaned on the board;
 * and every pinned task, whose parents come only by those rules.
 * A parent not in hand is read; the walk is bounded by the hierarchy cap.
 */
function shownOf(
  reads: BoardReads,
  index: GraphIndex,
  cutoff: number,
  minimized: ReadonlySet<string>,
): Pick<BoardCache, "shown" | "window"> {
  const shown = new Set<string>();
  // The rows whose parents come with them: pinned work closed before the
  // week lists in Pinned alone and pulls no old closed parent along.
  const reached = new Set<string>();
  let until = Number.POSITIVE_INFINITY;
  for (const record of index.records.values()) {
    const standing = standingOf(record, cutoff, minimized);
    if (standing) shown.add(record.id);
    if (standing === "reached") reached.add(record.id);
    if (TaskService.isClosed(record) && (record.closedAt ?? 0) >= cutoff)
      until = Math.min(until, record.closedAt ?? 0);
  }
  for (const id of [...reached]) {
    let parentId = index.records.get(id)?.parentId;
    let depth = 0;
    while (parentId && !reached.has(parentId) && depth < 64) {
      let parent = index.records.get(parentId);
      if (!parent) {
        const read = reads.options.tasks.get(parentId);
        if (!read) break;
        parent = keep(reads, index, read);
      }
      shown.add(parent.id);
      reached.add(parent.id);
      parentId = parent.parentId;
      depth += 1;
    }
  }
  return { shown, window: { cutoff, until, minimized } };
}

/**
 * Settles what the index holds of each of these tasks once the shown rows
 * or their edges moved: a task at the other end of a shown row's edge is
 * read when not in hand (a view reads its blockers and its origin), and one
 * no edge or shown row needs leaves. Answers the parents of the tasks that
 * came or left.
 */
function readEnds(
  reads: BoardReads,
  index: GraphIndex,
  shown: ReadonlySet<string>,
  ids: Iterable<string>,
): Set<string> {
  const { missing, parents } = settleEnds(index, shown, ids);
  for (const record of reads.options.tasks.getMany(missing)) {
    const { parentId } = keep(reads, index, record);
    if (parentId) parents.add(parentId);
  }
  return parents;
}

/** `readEnds` but for its read: answers the tasks to read, and the parents of those that left. */
function settleEnds(
  index: GraphIndex,
  shown: ReadonlySet<string>,
  ids: Iterable<string>,
): { missing: string[]; parents: Set<string> } {
  const missing: string[] = [];
  const parents = new Set<string>();
  const moved = (task: { parentId: string | null } | undefined) => {
    if (task?.parentId) parents.add(task.parentId);
  };
  for (const id of ids) {
    const into = index.linksInto(id).length > 0;
    const end = !shown.has(id) && (into || index.linksOutOf(id).length > 0);
    if (!end && !shown.has(id)) {
      moved(index.records.get(id));
      index.drop(id);
    }
    // The same blocker may also be a filing origin or a blocked task.
    if (!end || into || index.records.has(id)) {
      moved(index.closed.get(id));
      index.dropClosed(id);
    }
    if (end && !index.records.has(id) && !index.closed.has(id)) missing.push(id);
  }
  return { missing, parents };
}

/**
 * Keeps a row read for the board, a closed one lean (`boardRecords.ts`):
 * the board's records hold the week's closed work, and its saved words are
 * most of what they would hold.
 */
function keep(reads: BoardReads, index: GraphIndex, record: TaskRecord): TaskRecord {
  const kept = boardRecordOf(record, (id) => reads.options.tasks.get(id));
  index.keep(kept);
  return kept;
}

function viewIn(views: ReadonlyMap<string, CachedView>, id: string): TaskView {
  return (views.get(id) as CachedView).view;
}

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  return a.size === b.size && [...a].every((each) => b.has(each));
}

/** The views in canonical order, and where each row stands in it. */
function inOrder(views: ReadonlyMap<string, CachedView>): Pick<BoardCache, "tasks" | "places"> {
  const tasks = sortBoardTasks([...views.values()].map((cached) => cached.view));
  return { tasks, places: new Map(tasks.map((view, at) => [view.id, at])) };
}

function countsOf(
  index: GraphIndex,
  views: ReadonlyMap<string, CachedView>,
  cutoff: number,
): ProjectCounts {
  const counts = new ProjectCounts();
  for (const [id, { view }] of views)
    counts.count(index.records.get(id) as TaskRecord, view, cutoff);
  return counts;
}

function sameWaitChain(a: TaskView["waitChain"], b: TaskView["waitChain"]): boolean {
  return a?.on === b?.on && a?.end === b?.end && a?.until === b?.until && a?.update === b?.update;
}

/**
 * The `partsStatus` of each of these rows that is a parent, from its shown
 * parts' views (INF-6805's plan, piece 2): every live part is shown, so a
 * parent reads them all. Answers the rows whose view moved.
 */
function settleParents(
  index: GraphIndex,
  views: Map<string, CachedView>,
  ids: Iterable<string>,
): string[] {
  const moved = settlePartsAmong(ids, { get: (id) => views.get(id)?.view }, (id) =>
    index.partRecords(id).flatMap((part) => (views.has(part.id) ? part.id : [])),
  );
  for (const [id, view] of moved) views.set(id, { ...(views.get(id) as CachedView), view });
  return [...moved.keys()];
}

// Each page can run in a new synchronous projection after the graph was built.
function boardFacts(reads: BoardReads, record: TaskRecord, graph: Graph): LiveFacts {
  reads.options.tasks.graph.shareIncoming(record.id, graph.linksInto.get(record.id));
  return reads.liveFacts(record);
}

function cachedView(
  reads: BoardReads,
  record: TaskRecord,
  graph: Graph,
  tiers: ReadonlyMap<string, Slot>,
): CachedView {
  const facts = boardFacts(reads, record, graph);
  return {
    view: viewOf(reads.options, record, graph, tiers, facts),
    facts: factsKey(facts),
    cards: cardFactsOf(record, graph),
    language: currentLanguage(),
  };
}

/** The edges across shown rows in canonical order; the last array while the set is the same. */
function linkViewsOf(
  links: Iterable<TaskLink>,
  shown: ReadonlySet<string>,
  previous?: Pick<BoardCache, "linkViews" | "linkKeys">,
): Pick<BoardCache, "linkViews" | "linkKeys"> {
  const linkKeys = new Set<string>();
  const views: TaskLinkView[] = [];
  for (const link of links) {
    if (!shown.has(link.fromId) || !shown.has(link.toId)) continue;
    linkKeys.add(edgeKey(link));
    views.push({ fromId: link.fromId, toId: link.toId, type: link.type });
  }
  if (previous && sameSet(previous.linkKeys, linkKeys))
    return { linkViews: previous.linkViews, linkKeys: previous.linkKeys };
  return { linkViews: sortBoardLinks(views), linkKeys };
}

function edgeKey(link: TaskLink): string {
  return `${link.fromId} ${link.toId} ${link.type}`;
}
