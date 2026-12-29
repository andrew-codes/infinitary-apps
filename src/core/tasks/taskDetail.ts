import { mergeEffectOf } from "@shared/cards";
import { cardWords } from "@shared/cardWords";
import { decisionCardsFor, taskDecisionCards } from "@shared/decisionCards";
import { deliveryFactsOf } from "@shared/deliveryFacts";
import * as m from "@shared/i18n/messages.generated";
import { englishOf, wordSaid } from "@shared/i18n/said";
import { liveValidationSummary } from "@shared/liveValidationSummary";
import { providerLabel, slotSchema } from "@shared/modelSlots";
import { personalReadOf } from "@shared/personalSet";
import { failureProblemSaid } from "@shared/plainProblem";
import { isAllowanceProvider, servedProviderOf } from "@shared/quota";
import { type Reasoning, reasoningSchema } from "@shared/reasoning";
import { type TaskHold, taskHoldWords } from "@shared/taskHold";
import { planOf } from "@shared/taskPlan";
import { effectiveTaskPolicies } from "@shared/taskPolicies";
import { isUnstartedWork, type TaskDetail, type TaskEventView } from "@shared/tasks";
import { renderSavedAppToolMentions } from "../axi/appToolWords";
import { openQuestionsOf } from "../orchestrator/lostQuestions";
import { withoutReaderMarksIn } from "../orchestrator/readerData";
import { sameFilesOf } from "../orchestrator/reviewCarry";
import { withoutFirstmateHint } from "../overflow";
import { askReceipt } from "../storage/askStore";
import { currentChange, taskPullRequestsOf } from "../storage/changeProjection";
import type { TaskEvent } from "../storage/taskEventStore";
import type { TaskRecord } from "../storage/taskRecords";
import type { Parts } from "../turnParts";
import { carriedOnNote, closingNoteOf } from "./closingNote";
import { deliveryViewOf } from "./deliveryView";
import { standingDependencyWaits } from "./dependencyWaits";
import { reportSecretMarks } from "./hiddenSecrets";
import { openWorkUnderFinished, settlePartsStatus } from "./partsStatus";
import { type ConcernedEventView, condenseActivity } from "./recordActivity";
import { gateFacts, liveGate, liveGates } from "./taskHolds";
import type { TaskProtocolOptions } from "./taskProtocolOptions";
import { TaskService } from "./taskService";
import { crewFilingOrigin, graphFor, type LiveFacts, tiersOf, viewOf } from "./taskView";

/**
 * One record's detail as the task protocol reads it (`TaskProtocol.detail`,
 * `taskProtocol.ts`; `inf:tasks:detail`): the row's view and everything the
 * record card shows beside it - its events and the other tasks' events that
 * concern it, its cards, asks, plan, closing, problem and hold. Read from
 * SQLite and the live host facts at each read, from the graph around the
 * record and the rows it names, never the whole history (INF-939).
 *
 * It rests between its parts (`turnParts.ts`): a record weeks old holds
 * thousands of rows, more than one turn of the main thread may take. A task
 * may change at a rest, so a reader that takes them reads again when one did
 * (`TaskProtocol.detailRead`).
 */

export function* taskDetailParts(
  options: TaskProtocolOptions,
  id: string,
  liveFacts: (record: TaskRecord) => LiveFacts,
): Parts<TaskDetail> {
  const { tasks } = options;
  const record = tasks.get(id);
  if (!record) throw new Error(`Unknown task "${id}".`);
  // The graph around the record and the rows it names - those its
  // concerning events were written by or name, those its standing waits
  // name, and the task of the card its gate names - never the whole
  // history (INF-939).
  const concerning = tasks.concerning(id);
  const named = new Set<string>();
  for (const event of concerning) {
    named.add(event.taskId);
    if (event.via) named.add(event.via);
  }
  for (const wait of standingDependencyWaits(tasks, record.delivery)) named.add(wait.task.id);
  const gateRef = liveGates(record).decision?.ref;
  const gateTask = gateRef
    ? options.cards.snapshot().find((card) => card.id === gateRef)?.taskId
    : undefined;
  if (gateTask) named.add(gateTask);
  yield;
  // Its parts, in filing order: the record lists each as its Tasks row
  // reads it (INF-6805's plan, item 1).
  const partRows = tasks.graph.children(id);
  // Its status word, and each part's, follows the open work beneath it as
  // its board row's does (INF-6805's plan, piece 2): every row beneath its
  // parts is read, down to the deepest, since a finished one at any depth
  // passes up the open work under it (INF-13436's plan).
  const deeper: TaskRecord[] = [];
  const seen = new Set([id, ...partRows.map((part) => part.id)]);
  const reach = [...partRows];
  for (let row = reach.pop(); row; row = reach.pop()) {
    for (const part of tasks.graph.children(row.id)) {
      if (seen.has(part.id)) continue;
      seen.add(part.id);
      deeper.push(part);
      reach.push(part);
    }
  }
  // Of those rows, only the open ones and the finished ones on the way to
  // them are viewed: the rest of the finished history moves no word.
  const deeperById = new Map(deeper.map((row) => [row.id, row]));
  const onTheWay = new Set<string>();
  for (const row of deeper) {
    if (TaskService.isClosed(row)) continue;
    for (let up = deeperById.get(row.parentId ?? ""); up; up = deeperById.get(up.parentId ?? "")) {
      if (onTheWay.has(up.id)) break;
      onTheWay.add(up.id);
    }
  }
  const kept = deeper.filter((row) => !TaskService.isClosed(row) || onTheWay.has(row.id));
  yield;
  for (const each of seen) named.delete(each);
  const graph = graphFor(options, [record, ...partRows, ...kept, ...tasks.getMany([...named])]);
  yield;
  const own = viewOf(options, record, graph, tiersOf(options, [record]), liveFacts(record));
  const viewsOf = (rows: TaskRecord[]) => {
    const rowTiers = tiersOf(options, rows);
    return rows.map((row) => viewOf(options, row, graph, rowTiers, liveFacts(row)));
  };
  yield;
  const read = viewsOf(partRows);
  yield;
  const under = new Map([own, ...read, ...viewsOf(kept)].map((each) => [each.id, each] as const));
  const moved = settlePartsStatus(under);
  const view = moved.get(id) ?? own;
  const parts = read.map((part) => moved.get(part.id) ?? part);
  const partsUnderFinished = openWorkUnderFinished(parts, under);
  yield;
  const origin = crewFilingOrigin(record, graph);
  const timeline = yield* tasks.timelineParts(id);
  const why = timeline.find((event) => typeof event.data?.why === "string")?.data?.why;
  const events: TaskEventView[] = [];
  for (const event of timeline) {
    if (isProvenanceOnly(event)) continue;
    events.push({
      id: event.id,
      at: event.at,
      actor: event.actor,
      kind: event.kind,
      // A receipt reads as the brief it served, not its stored references.
      text: event.kind === "briefed" ? tasks.servedBrief(event) : tasks.capture.eventReceipt(event),
      data: viewData(event.data),
      ref: event.ref,
      feed: event.feed,
    });
    yield;
  }
  // One read names each model once: the lookup reads the Settings rows.
  const names = new Map<string, string>();
  const modelLabel = (model: string) => {
    let name = names.get(model);
    if (name === undefined) {
      name = options.modelLabel?.(model) ?? model.slice(model.indexOf("/") + 1);
      names.set(model, name);
    }
    return name;
  };
  const modelReason = options.modelReason?.(record);
  const modelChoice = options.modelChoice?.(record);
  const runsOn = options.runsOn?.(record);
  const decisionCards = decisionCardsFor({
    task: taskDecisionCards(record),
    repo: record.repoId ? options.repos.get(record.repoId) : undefined,
  });
  const personal = personalReadOf(timeline);
  const reasoning = reasoningOf(record, timeline);
  const browser = options.browser?.(id);
  yield;
  const cost = options.cost?.(record);
  yield;
  // One read of the task's card evidence serves its time, timeline and Cards row (#2092).
  const evidence = options.cards.observationsForTask
    ? yield* options.cards.observationsForTask(id)
    : undefined;
  yield;
  const clocks = options.time?.(record, timeline, evidence);
  yield;
  const hold = holdOf(record);
  const cards = options.cards.forTask
    ? yield* options.cards.forTask(id, cardIdsOf(timeline), evidence)
    : [];
  yield;
  const cardTitle = (cardId: string) => cards.find((card) => card.id === cardId)?.title;
  // Other tasks' events that concern this one, each naming the task that
  // wrote it (docs/task-record.md, "Whom an event concerns").
  // A row the graph does not hold, such as a replacement a closing names,
  // is read once on its own.
  const elsewhere = new Map<string, TaskRecord | undefined>();
  const rowOf = (taskId: string) => {
    const row = graph.byId.get(taskId);
    if (row || elsewhere.has(taskId)) return row ?? elsewhere.get(taskId);
    const read = tasks.get(taskId);
    elsewhere.set(taskId, read);
    return read;
  };
  const keyOf = (taskId: string) => {
    const row = rowOf(taskId);
    return row ? row.key || row.id : undefined;
  };
  const concerned = concerning.flatMap((event): ConcernedEventView[] => {
    const from = rowOf(event.taskId);
    if (!from) return [];
    const change =
      from.delivery?.changeLabel ??
      (from.delivery?.prNumber ? `#${from.delivery.prNumber}` : undefined);
    const changeUrl = from.delivery?.prUrl;
    const via = event.via ? keyOf(event.via) : undefined;
    return [
      {
        id: event.id,
        at: event.at,
        actor: event.actor,
        kind: event.kind,
        text: tasks.capture.eventReceipt(event),
        data: viewData(event.data),
        ref: event.ref,
        feed: event.feed,
        from: {
          id: from.id,
          key: from.key || from.id,
          ...(change ? { change } : {}),
          ...(changeUrl ? { changeUrl } : {}),
        },
        relation: event.relation,
        ...(via ? { via } : {}),
      },
    ];
  });
  const proof = liveValidationSummary(
    record.delivery?.liveValidation,
    record.delivery?.headSha ?? record.delivery?.validationHead,
    Boolean(record.delivery?.prUrl || record.delivery?.changeLabel),
    sameFilesOf(record.delivery),
  );
  if (proof && options.validationEvidence) {
    for (const row of proof.rows) {
      yield;
      row.evidence = options.validationEvidence(id, row.evidence);
    }
  }
  yield;
  // Every pull request on the task, from the changes its record keeps,
  // listed only on the record's read (INF-2490).
  const pullRequests = taskPullRequestsOf(tasks.changesFor(id), finishingChange(options, record));
  const openQuestions = TaskService.isClosed(record)
    ? []
    : openQuestionsOf(options.cards, id, tasks).map(({ card }) => ({
        id: card.id,
        title: card.title,
      }));
  // The record keeps a reader's words marked for the agents that read it; the person reads them bare.
  // The row leaves the goal and most of the delivery to this read (`board-rows-slim`).
  const delivery = deliveryViewOf(record.delivery);
  yield;
  const history = options.timeline
    ? yield* options.timeline.historyParts(id, evidence, { own: timeline, concerning })
    : undefined;
  yield;
  const hiddenInReports = reportSecretMarks(timeline);
  yield;
  const activityLog = condenseActivity(events, modelLabel, {
    cardTitle,
    concerned,
    keyOf,
    actions: options.actions?.(record) ?? [],
  });
  yield;
  const said = options.said?.(record) ?? null;
  yield;
  const parentKey = record.parentId ? rowOf(record.parentId)?.key : undefined;
  const detail: TaskDetail = {
    ...view,
    ...(parentKey ? { parentKey } : {}),
    goal: record.goal,
    delivery: delivery && pullRequests.length > 0 ? { ...delivery, pullRequests } : delivery,
    ...(origin
      ? {
          filing: {
            why: typeof why === "string" ? why : "",
            originKey: origin.key || origin.id,
            verdict: record.verdict ?? null,
          },
        }
      : {}),
    ...(cost ? { cost } : {}),
    ...(parts.length > 0 ? { parts } : {}),
    ...(partsUnderFinished.length > 0 ? { partsUnderFinished } : {}),
    intent: record.intent,
    liveValidation: proof,
    // The rigor the host derived at dispatch (delivery rigor phase 2), off
    // the shape it was stamped on; null on a row dispatched before it.
    policies: effectiveTaskPolicies(
      record,
      record.repoId ? options.repos.get(record.repoId) : undefined,
    ),
    ...(runsOn ? { runsOn } : {}),
    ...(decisionCards.value !== "ask" ? { decisionCards } : {}),
    ...(record.placement ? { placement: record.placement.snapshot } : {}),
    ...(personal ? { personal } : {}),
    rigor: record.shape?.rigor ?? null,
    // What the host derived the task DELIVERS (Task B); null on a row
    // shaped before the axis existed, which shipped as a change.
    deliverable: record.shape?.deliverable ?? null,
    // The basis as the record names it, its verdict derived now.
    basis: tasks.graph.basisOf(record),
    skippedPlanBecause: record.shape?.skipped_plan_because ?? null,
    brief: renderSavedAppToolMentions(record.prompt),
    outcome: readableOutcome(record, timeline),
    modelLabel: record.model ? modelLabel(record.model) : null,
    ...(modelReason ? { modelReason } : {}),
    ...(modelChoice ? { modelChoice } : {}),
    ...(reasoning ? { reasoning } : {}),
    cards,
    events,
    ...(hiddenInReports.length > 0 ? { hiddenInReports } : {}),
    ...(history ? { timeline: history } : {}),
    ...clocks,
    activityLog,
    said,
    plan: planOf(timeline),
    closing: closingOf(record, events, tasks.graph.carriedOn(id)),
    problem: problemOf(events, record),
    ...(hold ? { hold: taskHoldWords(hold) } : {}),
    asks: tasks.capture.asksFor(id).flatMap((ask) => {
      const text = askReceipt(ask);
      // Every reader hides the message whose shown text is the task's words. One whose files
      // changed that text is hidden here, as sent or without the app's line about them.
      const words = record.intent?.userWords;
      if (text !== words && (ask.text === words || withoutFirstmateHint(ask.text) === words))
        return [];
      return [
        {
          id: ask.id,
          at: ask.at,
          text,
          images: ask.images.length,
          attachedVia: ask.attachedVia,
          turnState: ask.turnState,
        },
      ];
    }),
    ...(isUnstartedWork(record) ? { dropEffects: tasks.dropEffects(id) } : {}),
    ...(openQuestions.length ? { openQuestions } : {}),
    ...(browser ? { browser } : {}),
    ...(options.browserDisabled?.(id) ? { browserDisabled: true as const } : {}),
  };
  yield;
  return yield* readerMarksOut(detail);
}

/** How many of a list's items lose their marks between two rests. */
const MARKS_BATCH = 100;

/** `withoutReaderMarksIn` over the detail, resting between its fields and within its long lists. */
function* readerMarksOut(detail: TaskDetail): Parts<TaskDetail> {
  const shown: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(detail)) {
    if (Array.isArray(value)) {
      const items: unknown[] = [];
      for (let at = 0; at < value.length; at += MARKS_BATCH) {
        items.push(...withoutReaderMarksIn(value.slice(at, at + MARKS_BATCH)));
        yield;
      }
      shown[field] = items;
    } else shown[field] = withoutReaderMarksIn(value);
  }
  return shown as TaskDetail;
}

/**
 * The change whose merge closes the task (INF-2490, INF-2744): the current
 * change, when the task's open merge card for it declared that its merge
 * closes the task. None otherwise.
 */
function finishingChange(
  options: Pick<TaskProtocolOptions, "cards">,
  record: TaskRecord,
): number | undefined {
  const current = currentChange(record.delivery, record.branch).number;
  if (current === undefined) return undefined;
  const card = options.cards
    .listOpen()
    .filter(
      (open) =>
        open.taskId === record.id &&
        open.actions.some((action) => {
          const merge = mergeEffectOf(action);
          return merge?.after === "close" && merge.review === undefined;
        }),
    )
    .sort((a, b) => b.createdAt - a.createdAt)[0];
  if (!card) return undefined;
  const offer = record.delivery?.completionOffers?.find(
    (entry) => entry.cardId === card.id && entry.offerId === card.offerId,
  );
  return (offer?.shownFor ?? offer?.prNumber) === current ? current : undefined;
}

/**
 * The outcome as the record reads it. An answer given on a card is kept as
 * that card's body - a standalone note's question (`FileQuestionInput`), or
 * the body a revised note recorded (`recordAnswer`) - and the record paints
 * text, so it reads the card's words (FI3-904); its Cards row keeps the card.
 */
function readableOutcome(record: TaskRecord, timeline: readonly TaskEvent[]): string | null {
  const outcome = record.outcome;
  if (!outcome) return outcome;
  const onCard = timeline.some(
    (event) =>
      (event.kind === "answered" && event.data?.body === outcome) ||
      (record.kind === "question" && event.kind === "card_raised"),
  );
  return onCard ? cardWords(outcome) : outcome;
}

/** The ids of the cards a timeline names, raised or resolved: a Firstmate decision's card has no task id of its own. */
function cardIdsOf(timeline: readonly TaskEvent[]): string[] {
  const ids = new Set<string>();
  for (const event of timeline) {
    if ((event.kind === "card_raised" || event.kind === "card_resolved") && event.ref)
      ids.add(event.ref);
  }
  return [...ids];
}

/**
 * The reasoning the crewmate's session opened at (`TaskDetail.reasoning`,
 * FI3-439): what its newest dispatch recorded beside the model, or the
 * newest reopen that carried out a change of effort
 * (`TaskPlacement.setEffortSwitch`), while the record still names that
 * model.
 */
function reasoningOf(record: TaskRecord, timeline: readonly TaskEvent[]): Reasoning | undefined {
  const opened = timeline.findLast(
    (event) =>
      event.kind === "dispatched" ||
      (event.kind === "note" && typeof event.data?.effortOpened === "object"),
  );
  const fact =
    opened?.kind === "dispatched"
      ? opened.data
      : (opened?.data?.effortOpened as Record<string, unknown> | undefined);
  if (!fact || !record.model || fact.model !== record.model) return undefined;
  const reasoning = reasoningSchema.safeParse(fact.reasoning);
  return reasoning.success ? reasoning.data : undefined;
}

/**
 * A `decided` event is capture machinery (R2): it rides the export and the
 * offline readers, never a client surface - the record pane stays the
 * captain's history of the work, not of the agents' bookkeeping.
 */
export function isProvenanceOnly(event: TaskEvent): boolean {
  return event.kind === "decided";
}

/**
 * How a closed row closed: its closing event's time, and the words recorded
 * with it beyond the reason's own word - a drop's reason (`dropped - <why>`,
 * as `dropWithChildren` writes it) or a supersede's line. Work carried on
 * reads where its work stands now (INF-1825): carried on by the task at the
 * end of its replacements while that runs, done through it once it is done.
 * Null while open.
 */
function closingOf(
  record: TaskRecord,
  events: readonly TaskEventView[],
  carried?: ReturnType<TaskService["graph"]["carriedOn"]>,
): TaskDetail["closing"] {
  if (!TaskService.isClosed(record)) return null;
  const close = events.findLast(
    (event) => event.data?.status === record.status && event.data?.reason === record.closedReason,
  );
  const at = close?.at ?? record.closedAt;
  if (at == null) return null;
  // A close as done's facts, and whether the captain's word asked it
  // (INF-3169's plan, piece 3): the record lists them in its Delivered row.
  const facts = deliveryFactsOf(close?.data ?? undefined).map(({ basis, text, said }) => ({
    basis,
    text,
    ...(said ? { said } : {}),
  }));
  const onWord = close?.data?.onWord === true;
  const done = {
    ...(facts.length > 0 ? { facts } : {}),
    ...(onWord ? { onWord: true as const } : {}),
  };
  return { at, ...(carried ? carriedOnNote(carried) : closingNoteOf(record, close)), ...done };
}

/**
 * What a gate holding open work waits on, from the gate and the work's own
 * ask alone (`TaskHold`): a level's gate that is the level the work asked
 * for - a premium ask, or a stronger-model retry's rung - is that ask's
 * wait (`requiresReasoningWait`), with the gate's cause when no allowance
 * reset can end it (`TaskGate.cause`); any other gate on queued work is one
 * Firstmate set with start_after. The captain's own gate says nothing here.
 */
function holdOf(record: TaskRecord): TaskHold | undefined {
  const gate = liveGate(record);
  if (record.status !== "open" || !gate) return undefined;
  if (gateFacts(gate).continuation !== null)
    return gate.until !== undefined ? { kind: "time", until: gate.until } : undefined;
  if (!gateFacts(gate).allowance || !gate.ref) return undefined;
  if (!gate.ref.startsWith("bucket:")) {
    return isAllowanceProvider(gate.ref)
      ? { kind: "plan", provider: providerLabel(servedProviderOf(gate.ref)) }
      : undefined;
  }
  const level = slotSchema.safeParse(gate.ref.slice("bucket:".length));
  if (!level.success) return undefined;
  const shape = record.shape;
  const cause = gate.cause ? { cause: gate.cause } : {};
  if (shape?.premium_ask && level.data === "premium") return { kind: "premium", ...cause };
  if (shape?.escalation?.floor === level.data)
    return { kind: "retry", level: level.data, from: shape.escalation.from, ...cause };
  return { kind: "level", level: level.data };
}

/**
 * The newest failure or interruption, as a sentence: a failed turn in the
 * vocabulary's words for its error (never the raw text), an interruption as
 * the stop it was.
 */
function problemOf(events: readonly TaskEventView[], record: TaskRecord): string | null {
  const last = events.findLast((event) => event.kind === "failed" || event.kind === "interrupted");
  if (!last) return null;
  if (last.kind === "interrupted") return m.recordAttentionTurnStopped();
  // Who heard it, as its Activity line says (`taskFeedLine`): only a crewmate's
  // turn or merge leaves a failure on a task that lives on.
  const crewmate = last.data?.fatal === false || Boolean(record.assignee);
  const line = failureProblemSaid(last.data, last.text, crewmate);
  // The record reads in the language the core speaks; a fact this catalog cannot word keeps its English.
  const words = typeof line === "string" ? line : (wordSaid(line) ?? englishOf(line));
  return m.recordAttentionProblem({
    problem: `${words.charAt(0).toUpperCase()}${words.slice(1)}`,
  });
}

/**
 * An event's data as a view reads it: the kept picture copies a steer sent,
 * and those a card choice carried, stay in the core, which serves each
 * picture through `inf:pictures:sent`; so do the reads a steer's row was
 * noted by, which only the core's transcript reads.
 */
function viewData(data: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!data) return data;
  const { pictures: _kept, prompts: _reads, carried, ...rest } = data;
  if (!carried || typeof carried !== "object")
    return "pictures" in data || "prompts" in data ? rest : data;
  const { pictures: _carriedKept, ...kept } = carried as Record<string, unknown>;
  return { ...rest, carried: kept };
}
