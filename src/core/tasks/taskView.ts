import { type Card, isReadyDecision, mergeHeldOn } from "@shared/cards";
import type { Slot } from "@shared/modelSlots";
import { waitsOnCaptain } from "@shared/nowPanel";
import { captainActionResult } from "@shared/requiredActions";
import { assignedToFirstmate } from "@shared/routingPolicy";
import type { ProjectTagView } from "@shared/tags";
import { cardMerges, taskMovesOf } from "@shared/taskMoves";
import type {
  CrewStop,
  CrewStopView,
  ProjectView,
  StartNotice,
  TaskPlace,
  TaskView,
} from "@shared/tasks";
import { goesIntoOwnBranch } from "@shared/workingBranch";
import type { WorkPosture } from "@shared/workPosture";
import { secondReadHolds } from "../orchestrator/critiqueHold";
import { withoutReaderMarksIn } from "../orchestrator/readerData";
import { reviewedTaskOf } from "../orchestrator/reviewCard";
import type { ProjectRecord } from "../storage/projectStore";
import type { ClosedBlocker, TaskLink } from "../storage/taskLinkStore";
import type { PartCounts, TaskRecord } from "../storage/taskRecords";
import { outcomeHeadline } from "./boardRecords";
import { boardDeliveryOf } from "./deliveryView";
import { standingDependencyWaits } from "./dependencyWaits";
import { GraphIndex, type Lookup } from "./graphIndex";
import { holdingWaits, waitsSince } from "./holdingWaits";
import { crewFilingStateOf, queueWaitOf } from "./queueWait";
import { savedStartNotice } from "./roomRetry";
import { stepWayBack } from "./stepWaits";
import { askingDecision, liveGate, liveGates, taskHolds } from "./taskHolds";
import type { TaskProtocolOptions } from "./taskProtocolOptions";
import { TaskService } from "./taskService";
import { type TaskWaitFacts, taskWaitsOf } from "./taskWaits";
import { waitChainOf } from "./waitChain";

/**
 * One row's view as the task protocol reads it (`TaskProtocol`,
 * `taskProtocol.ts`): the graph around the rows a read shows, each row's
 * view from that graph and the live host facts, and each project's counts.
 * Every view is derived at read time from the records and the facts, never
 * stored (principle 4).
 */

/** The host's own facts a view reads, which no write of the row reports. */
export type LiveFacts = {
  waits: TaskWaitFacts | undefined;
  repo: ReturnType<TaskProtocolOptions["repos"]["get"]>;
  posture: WorkPosture | undefined;
  place: TaskPlace | undefined;
  computerMove:
    | Pick<
        TaskView,
        "movable" | "computerMove" | "modelSwitch" | "modelSwitchable" | "effortSwitch"
      >
    | undefined;
  startAttempt: { phase: "preparing" | "checking"; since: number } | undefined;
};

export type Graph = {
  byId: ReadonlyMap<string, TaskRecord>;
  /** A start wait reads its parts’ dates, including an off-board blocker that is also a part. */
  parts: Lookup<readonly (TaskRecord | ClosedBlocker)[]>;
  /** Row-local edges: wait dates and queue waits never walk the whole board. */
  linksInto: Lookup<readonly TaskLink[]>;
  blockersOf: Lookup<readonly (TaskRecord | ClosedBlocker)[]>;
  blockingOf: Lookup<readonly TaskRecord[]>;
  children: ReadonlyMap<string, PartCounts>;
  /** Each task's first crewmate-filed discovered-from edge. */
  filedFrom: Lookup<TaskLink | undefined>;
  decisionCards: Map<string, Card>;
  openCardIds: Set<string>;
  /** Plan and Review finding cards away for their critique or advice (`secondReadHolds`). */
  awayCardIds: Set<string>;
  /** Each task's card away for its critique or advice, by task id; a Review finding card's under its builder too. */
  awayCards: Map<string, string>;
  durableDecisions: Set<string>;
  /** What carries each dropped or superseded row's work on (`TaskService.graph.replacementsOf`). */
  replacedBy: ReadonlyMap<string, string>;
  /**
   * The rows whose every edge the graph holds, when it was read around a
   * few rows (`graphFor`); absent, every row's edges are held (the board).
   * A wait chain reads any other task's waits from the store.
   */
  edgesOf?: ReadonlySet<string>;
};

export function factsKey(facts: LiveFacts): string {
  return JSON.stringify([
    facts.repo?.name,
    facts.posture,
    facts.waits,
    facts.place,
    facts.computerMove,
    facts.startAttempt,
  ]);
}

/**
 * The card facts a view reads: the decision card it waits on and whether
 * that card merges, a durable decision on it, and whether its gate's card
 * is up. Read from the cards at each read, so a card raised or resolved
 * with no write of the row still rebuilds it.
 */
export function cardFactsOf(record: TaskRecord, graph: Graph): string {
  const card = TaskService.isClosed(record) ? undefined : graph.decisionCards.get(record.id);
  const ref = liveGates(record).decision?.ref;
  const gateUp = ref ? graph.openCardIds.has(ref) : false;
  return `${card?.id ?? ""}\0${card ? cardMerges(card) : false}\0${graph.durableDecisions.has(record.id)}\0${gateUp}`;
}

/**
 * Every row a card says something of (`cardFactsOf`): a kept row in neither
 * this read's set nor the last one's has the card facts it was built with.
 */
export function rowsWithCards(graph: Graph, index: GraphIndex): Set<string> {
  const rows = new Set([...graph.decisionCards.keys(), ...graph.durableDecisions]);
  for (const card of graph.openCardIds) for (const { id } of index.gatedBy(card)) rows.add(id);
  return rows;
}

/**
 * The graph around these rows, read from them alone: the edges touching
 * them, the rows at those edges' other ends, and each row's child counts.
 * Holds every fact `viewOf` reads for these rows while they include the
 * whole live set (a gate, a ready decision and a standing wait name live
 * work), or the rows' own standing waits (`detail`) or none (closed rows).
 */
export function graphFor(
  options: Pick<TaskProtocolOptions, "tasks" | "cards" | "now">,
  rows: readonly TaskRecord[],
  cards: readonly Card[] = options.cards.snapshot(),
): Graph {
  const { tasks } = options;
  const ids = rows.map((record) => record.id);
  const known = new Set(ids);
  const links = tasks.graph.linksTouching(ids);
  const ends = new Set<string>();
  for (const link of links) {
    if (!known.has(link.fromId)) ends.add(link.fromId);
    if (!known.has(link.toId)) ends.add(link.toId);
  }
  const all = [...rows, ...tasks.getMany([...ends])];
  // What replaced each dropped row, read for all of them at once; one at
  // a time, each read its task's whole timeline (INF-2070).
  const replacedBy = tasks.graph.replacementsOf(rows.filter(replaced).map((record) => record.id));
  tasks.readProjection(() => undefined, all);
  const index = new GraphIndex(all, links);
  const graph = graphOf(options, index, replacedBy, tasks.childCounts(ids), cards);
  graph.edgesOf = known;
  return graph;
}

/**
 * The graph an index holds, with what the open cards say of its rows. The
 * index answers as it stands when asked, so a graph is read only until the
 * index next changes.
 */
export function graphOf(
  options: Pick<TaskProtocolOptions, "tasks" | "cards" | "now">,
  index: GraphIndex,
  replacedBy: ReadonlyMap<string, string>,
  children: ReadonlyMap<string, PartCounts>,
  cards: readonly Card[],
): Graph {
  const byId = index.records;
  const decisionCards = new Map<string, Card>();
  const durableDecisions = new Set<string>();
  const openCardIds = new Set<string>();
  const awayCardIds = new Set<string>();
  const awayCards = new Map<string, string>();
  // A Review finding card outlives its review, so its closed reviewer may be off this index.
  const records = { get: (id: string) => byId.get(id) ?? options.tasks.get(id) };
  for (const card of options.cards.listOpen()) {
    // A card away for its critique or advice is not the captain's turn - as
    // its task, a gate or a captain wait naming it - until it returns.
    if (card.taskId && secondReadHolds(records, card, false, (options.now ?? Date.now)())) {
      awayCardIds.add(card.id);
      awayCards.set(card.taskId, card.id);
      const reviewed = reviewedTaskOf(card, records);
      if (reviewed) awayCards.set(reviewed, card.id);
      continue;
    }
    // A merge card whose Merge is held waits on its crewmate's next card, so
    // it neither asks the captain nor stands for the gate's card (`mergeHeldOn`).
    if (mergeHeldOn(card)) continue;
    openCardIds.add(card.id);
    if (card.actions.length > 0 && card.taskId) durableDecisions.add(card.taskId);
  }
  // Snapshot is already in stage priority/newest order. Hidden siblings
  // never mask a reachable ready choice.
  for (const card of cards) {
    if (!isReadyDecision(card)) continue;
    const direct = card.taskId ? byId.get(card.taskId) : undefined;
    if (card.taskId && (!direct || TaskService.isClosed(direct))) continue;
    for (const task of [...(direct ? [direct] : []), ...index.gatedBy(card.id)]) {
      if (!decisionCards.has(task.id)) decisionCards.set(task.id, card);
    }
  }
  return {
    byId,
    parts: { get: (id) => index.partsOf(id) },
    linksInto: { get: (id) => index.linksInto(id) },
    blockersOf: { get: (id) => index.blockersOf(id) },
    blockingOf: { get: (id) => index.blockedBy(id) },
    children,
    filedFrom: {
      get: (id) =>
        index
          .linksOutOf(id)
          .find((link) => link.type === "discovered-from" && link.actor === "crewmate"),
    },
    decisionCards,
    durableDecisions,
    openCardIds,
    awayCardIds,
    awayCards,
    replacedBy,
  };
}

/** The served slot of each work row among these (a crewmate only exists for work). */
export function tiersOf(
  options: Pick<TaskProtocolOptions, "tiers">,
  records: readonly TaskRecord[],
): ReadonlyMap<string, Slot> {
  const ids = records.filter((record) => record.kind === "work").map((record) => record.id);
  return ids.length > 0 && options.tiers ? options.tiers(ids) : new Map();
}

/**
 * A task as its Tasks row reads it (`board-rows-slim`): a null goal and
 * only the delivery summary rows draw. `taskDetailOf` adds both whole for
 * the record's own read.
 */
export function viewOf(
  options: Pick<TaskProtocolOptions, "tasks" | "cards">,
  record: TaskRecord,
  graph: Graph,
  tiers: ReadonlyMap<string, Slot>,
  facts: LiveFacts,
): TaskView {
  const blockers = graph.blockersOf.get(record.id);
  const untagged = options.tasks.graph.awaitingTag(record);
  const start =
    record.status === "open"
      ? options.tasks.graph.requestedStartHolds(record, "tool", blockers)
      : undefined;
  const waiting = [...(start?.blockers ?? []), ...untagged];
  const liveBlockers = blockers.filter(TaskService.blockerHoldsClose);
  const { repo, posture, place, startAttempt, computerMove } = facts;
  const baseline = TaskService.isClosed(record)
    ? []
    : standingDependencyWaits(graph.byId, record.delivery, options.tasks);
  // Blocked by names only the waits that hold the task now, by the one
  // rule the tasks reader shares (./holdingWaits.ts, INF-999). Dropped
  // edges remain in the graph and still gate STARTING, but closed work is
  // never presented as something still underway.
  const holding = holdingWaits({
    record,
    blockers: start?.blockers ?? blockers,
    tasks: graph.byId,
    baseline,
  });
  const blockedSince = waitsSince({
    record,
    holding,
    links: graph.linksInto.get(record.id),
    tasks: graph.byId,
    baseline,
  });
  const startHolding =
    record.status === "open" && waiting.length !== holding.length ? waiting : holding;
  const reviewOf = record.kind === "work" ? reviewBuilderOf(record) : null;
  const waitChain = waitChainIn(options, record, graph, holding);
  const waitSince =
    startHolding === holding
      ? blockedSince
      : waitsSince({
          record,
          holding: startHolding,
          links: graph.linksInto.get(record.id),
          tasks: graph.byId,
          baseline,
        });
  const open = record.status === "open";
  // An active row shows the blockers that still hold its CLOSE: every live
  // blocker, since a recorded wait holds the merge until that work closes
  // (INF-3167; TaskService.graph.flagsOf), unless the captain's recorded
  // override passed that hold (`overridePasses`, as Blocked by reads it).
  // A dropped blocker holds no close, so it is no dead wait there either.
  const blocked = open
    ? waiting.length > 0
    : record.status === "active" &&
      liveBlockers.length > 0 &&
      !taskHolds(record, "close").waitsPassed;
  const held = liveGate(record) !== null;
  const deadBlocker = open && waiting.some((blocker) => blocker.status === "dropped");
  const awaitsGo = open && options.tasks.graph.awaitsFirstmateGo(record);
  // The decision card the captain must answer: one raised on this task,
  // or the card its captain gate names - a decision row's own card, a
  // host card's operation row, or the card holding a crewmate's task.
  const decision = liveGates(record).decision;
  const gateCard = decision?.ref && graph.openCardIds.has(decision.ref) ? decision.ref : null;
  const waitingCard = TaskService.isClosed(record) ? undefined : graph.decisionCards.get(record.id);
  // A row on a run card is reached through that card, which the views draw in its place.
  const waitingCardId = waitingCard
    ? (options.cards.shownAs?.(waitingCard.id) ?? waitingCard.id)
    : null;
  const answerNote = options.cards.answerNoteForTask?.(record.id);
  const awayCard = graph.awayCards.get(record.id);
  const crewStop =
    record.status === "active" && record.backlogSince != null
      ? options.tasks.starts.crewStopOf(record)
      : undefined;
  // A declaration remains an operational hold, not proof that a ready
  // decision is available to the captain (FI3-702).
  const wait = record.delivery?.captainWait;
  const captainWait =
    record.status === "active" &&
    wait !== undefined &&
    !(wait.cardId !== undefined && graph.awayCardIds.has(wait.cardId));
  const needsYou =
    !TaskService.isClosed(record) &&
    (answerNote !== undefined ||
      waitingCardId !== null ||
      captainWait ||
      graph.durableDecisions.has(record.id) ||
      gateCard !== null ||
      (open && askingDecision(record) !== null) ||
      deadBlocker);
  const filing = crewFilingStateOf(record, crewFilingOrigin(record, graph), () =>
    options.tasks.starts.stoppedByCaptain(record),
  );
  const view = withMoves({
    id: record.id,
    key: record.key,
    projectId: record.projectId,
    parentId: record.parentId,
    ...(record.kind === "work" ? { reviewOf, executionDeviceId: record.deviceId } : {}),
    ...(record.shape?.program ? { program: true as const } : {}),
    ...(assignedToFirstmate(record)
      ? {
          firstmate: options.tasks.starts.handedToFirstmate(record.id)
            ? ("handed" as const)
            : ("assigned" as const),
        }
      : {}),
    ...(place ? { place } : {}),
    ...computerMove,
    kind: record.kind,
    title: record.title,
    ...(record.shortTitle ? { shortTitle: record.shortTitle } : {}),
    goal: null,
    priority: record.priority,
    status: record.status,
    activity: record.activity,
    workPosture: posture,
    waits: taskWaitsOf({
      record,
      holding: startHolding,
      since: waitSince,
      posture,
      facts: facts.waits,
      decision:
        waitingCardId !== null || gateCard !== null || graph.durableDecisions.has(record.id),
      parts: (graph.children.get(record.id)?.total ?? 0) > 0,
      handed: assignedToFirstmate(record) && options.tasks.starts.handedToFirstmate(record.id),
      ...(filing ? { filing } : {}),
      ...(crewStop ? { stop: crewStop } : {}),
    }),
    closedReason: record.closedReason,
    ...(replaced(record) ? { replacedBy: graph.replacedBy.get(record.id) } : {}),
    startPolicy: record.startPolicy,
    queueWait: startAttempt
      ? undefined
      : queueWaitOf(
          record,
          start?.queueWaits ?? [],
          graph.linksInto.get(record.id),
          graph.parts.get(record.id),
          awaitsGo,
          untagged,
          filing,
        ),
    flags: {
      blocked,
      held,
      needsYou,
      ready: open && record.kind === "work" && !blocked && !held && !awaitsGo,
    },
    blockedBy: holding.map((blocker) => blocker.key || blocker.id),
    ...(Object.keys(blockedSince).length > 0 ? { blockedSince } : {}),
    ...(waitChain ? { waitChain } : {}),
    blocks: graph.blockingOf.get(record.id).map((blocked) => blocked.key || blocked.id),
    children: graph.children.get(record.id) ?? { total: 0, closed: 0 },
    assignee: record.assignee,
    model: record.model,
    tier: tiers.get(record.id) ?? null,
    repo: repo
      ? {
          name: repo.name,
          branch: record.branch,
          ...(goesIntoOwnBranch(record, repo) ? { into: record.shape?.into?.trim() } : {}),
        }
      : null,
    delivery: boardDeliveryOf(
      record.delivery,
      record.status === "done" || record.status === "dropped",
    ),
    outcomeSummary: outcomeHeadline(record),
    waitingCardId,
    ...(awayCard && !TaskService.isClosed(record) ? { awayCardId: awayCard } : {}),
    ...(answerNote ? { answerNoteId: answerNote.id, answerSince: answerNote.createdAt } : {}),
    ...(record.delivery?.captainAction
      ? {
          requiredAction: {
            cardId: record.delivery.captainAction.cardId,
            state: record.delivery.captainAction.state,
            result: captainActionResult(record.delivery.captainAction),
            ...(open ? { wayBack: stepWayBack(options.tasks.graph, record) } : {}),
          },
        }
      : {}),
    ...(cardMerges(waitingCard) ? { waitingCardMerges: true as const } : {}),
    ...(captainWait ? { captainWait } : {}),
    ...startMarksOf(record, startAttempt),
    ...(record.status === "active" && record.backlogSince != null
      ? {
          backlogSince: record.backlogSince,
          ...backlogStopOf(crewStop),
        }
      : {}),
    ...(record.pinnedAt != null ? { pinnedAt: record.pinnedAt } : {}),
    ...tagsOf(options.tasks.tagsOf(record.id)),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    startedAt: record.startedAt,
    closedAt: record.closedAt,
    ...filingMarks(record, graph),
    ...(filing
      ? { crewFiling: { state: filing, ...(record.verdict ? { verdict: record.verdict } : {}) } }
      : {}),
  });
  // The record keeps a reader's words marked for the agents that read it; the person reads them bare.
  return withoutReaderMarksIn(view);
}

type Counts = ProjectView["counts"];

const NO_COUNTS: Counts = { needsYou: 0, waitingOnYou: 0, open: 0, active: 0, doneRecent: 0 };

/** Which of its project's counts a shown row adds one to. */
function countedAs(record: TaskRecord, view: TaskView, cutoff: number): (keyof Counts)[] {
  if (TaskService.isClosed(record))
    return record.status === "done" && (record.closedAt ?? 0) >= cutoff ? ["doneRecent"] : [];
  const as: (keyof Counts)[] = [record.status === "open" ? "open" : "active"];
  if (view.flags.needsYou) as.push("needsYou");
  if (waitsOnCaptain(view)) as.push("waitingOnYou");
  return as;
}

/**
 * Each project's counts over the shown rows, kept by what each row adds
 * (`countedAs`), so a push counts again only the rows it rebuilt. A
 * project's counts are a new object whenever they move: a board already
 * built, and perhaps not yet sent, holds the ones before.
 */
export class ProjectCounts {
  private readonly shares = new Map<string, { projectId: string; as: (keyof Counts)[] }>();
  private readonly totals = new Map<string, Counts>();

  of(projectId: string): Counts {
    return this.totals.get(projectId) ?? NO_COUNTS;
  }

  count(record: TaskRecord, view: TaskView, cutoff: number): void {
    this.forget(record.id);
    const share = { projectId: record.projectId, as: countedAs(record, view, cutoff) };
    this.shares.set(record.id, share);
    this.move(share, 1);
  }

  private forget(id: string): void {
    const share = this.shares.get(id);
    if (!share) return;
    this.shares.delete(id);
    this.move(share, -1);
  }

  private move(share: { projectId: string; as: (keyof Counts)[] }, by: 1 | -1): void {
    if (share.as.length === 0) return;
    const counts = { ...this.of(share.projectId) };
    for (const name of share.as) counts[name] += by;
    this.totals.set(share.projectId, counts);
  }
}

/** Each project with its counts (the project index). */
export function projectViews(
  options: Pick<TaskProtocolOptions, "tasks" | "repos">,
  counts: ProjectCounts,
): ProjectView[] {
  const tags = options.tasks.projects.tags.views();
  // Scratch first, then repo projects oldest first: a stable order a
  // panel can rely on (the store orders by creation, where Scratch and a
  // repo registered in the same millisecond would tie).
  return options.tasks.projects
    .list()
    .sort(
      (a, b) =>
        Number(b.kind === "scratch") - Number(a.kind === "scratch") ||
        a.createdAt - b.createdAt ||
        a.id.localeCompare(b.id),
    )
    .map((project) =>
      projectView(options, project, counts.of(project.id), tags.get(project.id) ?? []),
    );
}

function tagsOf<T>(tags: readonly T[]): { tags?: T[] } {
  return tags.length > 0 ? { tags: [...tags] } : {};
}

function projectView(
  options: Pick<TaskProtocolOptions, "tasks" | "repos">,
  project: ProjectRecord,
  counts: Counts,
  tags: readonly ProjectTagView[],
): ProjectView {
  const repos = options.tasks.projects.repositoriesOf(project.id).flatMap((member) => {
    const repo = options.repos.get(member.id);
    return repo
      ? [
          {
            id: member.id,
            name: repo.name,
            delivery: repo.delivery,
            autonomy: repo.autonomy,
            kind: repo.kind,
          },
        ]
      : [];
  });
  return {
    id: project.id,
    key: project.key,
    name: project.name,
    repo: repos[0] ?? null,
    ...(repos.length > 0 ? { repos } : {}),
    archived: project.archivedAt !== null,
    ...tagsOf(tags),
    counts,
  };
}

/**
 * Where the row's wait on other work stops (`waitChainOf`), read from the
 * graph in hand: the board's row cache asks it of every kept row, since a
 * hold or a wait several links away moves it with no write to the row.
 */
export function waitChainIn(
  options: Pick<TaskProtocolOptions, "tasks">,
  record: TaskRecord,
  graph: Pick<Graph, "byId" | "blockersOf" | "edgesOf">,
  holding?: readonly TaskRecord[],
): TaskView["waitChain"] {
  if (record.status !== "active") return undefined;
  // A graph read around a few rows holds only their own edges, so a task
  // further along the line is read from the store, as the board holds it.
  const held = (task: TaskRecord) => !graph.edgesOf || graph.edgesOf.has(task.id);
  const blockersOf = (task: TaskRecord) => {
    if (held(task)) return graph.blockersOf.get(task.id);
    const from = options.tasks.graph
      .linksTouching([task.id])
      .filter((link) => link.type === "blocks" && link.toId === task.id)
      .map((link) => link.fromId);
    return from.length > 0 ? options.tasks.getMany(from) : [];
  };
  const holdingOf = (task: TaskRecord) =>
    holdingWaits({
      record: task,
      blockers: blockersOf(task),
      tasks: held(task) ? graph.byId : options.tasks,
      baseline: standingDependencyWaits(
        held(task) ? graph.byId : options.tasks,
        task.delivery,
        options.tasks,
      ),
    });
  const reviewOf = record.kind === "work" ? reviewBuilderOf(record) : null;
  return waitChainOf({
    record,
    holding: holding ?? holdingOf(record),
    holdingOf,
    reviewed: reviewOf ? (graph.byId.get(reviewOf) ?? options.tasks.get(reviewOf)) : undefined,
  });
}

export function reviewBuilderOf(record: Pick<TaskRecord, "shape" | "parentId">): string | null {
  return record.shape?.kind === "review" && record.shape.kind_source === "host:review"
    ? record.parentId
    : null;
}

/**
 * A live work row with the moves it allows now, by the task record's own
 * rule (src/shared/taskMoves.ts); any other row carries none.
 */
export function withMoves(view: TaskView): TaskView {
  const moves = taskMovesOf(view);
  return moves ? { ...view, moves } : view;
}

/** A row whose view names what replaced it: dropped work, or work superseded. */
export function replaced(record: TaskRecord): boolean {
  return record.status === "dropped" || record.closedReason === "superseded";
}

/** A crewmate-authored discovered-from edge, and the origin it names. */
export function crewFilingOrigin(record: TaskRecord, graph: Graph): TaskRecord | undefined {
  const link = graph.filedFrom.get(record.id);
  return link ? graph.byId.get(link.toId) : undefined;
}

function filingMarks(
  record: TaskRecord,
  graph: Graph,
): { foundOn: string; filingNew: boolean } | undefined {
  const origin = crewFilingOrigin(record, graph);
  if (!origin) return undefined;
  return {
    foundOn: origin.key || origin.id,
    filingNew: record.captainOpenedAt == null && !TaskService.isClosed(record),
  };
}

function backlogStopOf(stop: CrewStop | undefined): { backlogStop?: CrewStopView } {
  if (!stop) return {};
  const { owner: _owner, ...view } = stop;
  return { backlogStop: view };
}

function startMarksOf(
  record: TaskRecord,
  attempt: { phase: "preparing" | "checking"; since: number } | undefined,
): Pick<TaskView, "startAttempt" | "startNotice"> {
  const notice = parseStartNotice(record.startNotice);
  return {
    ...(attempt ? { startAttempt: attempt } : {}),
    ...(notice && record.status === "open" ? { startNotice: notice } : {}),
  };
}

function parseStartNotice(raw: string | null | undefined): StartNotice | undefined {
  const saved = savedStartNotice(raw);
  if (!saved) return undefined;
  return { reason: saved.reason, ...(saved.room ? { retries: true as const } : {}) };
}
