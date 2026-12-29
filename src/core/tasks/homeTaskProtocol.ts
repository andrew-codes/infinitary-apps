import type { CardObservation } from "@shared/cards";
import type { LoadRun } from "@shared/load";
import type { TaskTime, TaskTimeSpan } from "@shared/taskTime";
import type { CrewSupervisor } from "../orchestrator/crewSupervisor";
import { takeOwnTurn } from "../ownTurns";
import { type AppPaths, crewmateCardPicturesDir } from "../paths";
import { readKeptValidationEvidence } from "../pi/validationEvidence";
import type { ComputerLoads } from "../placed/computerLoads";
import type { RecordReader } from "../recordReads/recordReader";
import { modelChoiceOf } from "../routing/modelChoice";
import { modelReasonOf } from "../routing/modelReason";
import { servedSlots } from "../routing/router";
import { taskCardRowsWithHolds } from "../storage/cardHolds";
import type { CardStore } from "../storage/cardStore";
import type { DecisionStore } from "../storage/decisionStore";
import type { SettingsStore } from "../storage/settingsStore";
import type { TaskEvent } from "../storage/taskEventStore";
import type { TaskRecord } from "../storage/taskRecords";
import { inTurns } from "../turnParts";
import type { RepoRegistry } from "../workspace/repoRegistry";
import { CrewTurnSpans } from "./crewTurnSpans";
import type { startHomeCrewRecords } from "./homeCrewRecords";
import { startHoldsOf } from "./startWaits";
import { TaskProtocol } from "./taskProtocol";
import type { TaskProtocolOptions } from "./taskProtocolOptions";
import type { TaskReadAhead, TaskTimeRead } from "./taskQuery";
import type { TaskService } from "./taskService";
import {
  type TaskTimeSources,
  TIME_EVENT_KINDS,
  taskTimeFrom,
  unsplitTimeFrom,
} from "./taskTimeRead";

/**
 * What the task protocol reads from work built after it: each is filled in
 * once its owner exists, and reads as unknown or absent until then.
 */
export type LateTaskFacts = Partial<
  Pick<
    TaskProtocolOptions,
    | "workPosture"
    | "waitFacts"
    | "browserDisabled"
    | "browser"
    | "cost"
    | "runsOn"
    | "place"
    | "computerMove"
  >
> & {
  /** The task's runs in its computer's heavy-run line, from a fresh reading. */
  loadRuns?: (record: TaskRecord) => LoadRun[];
  /** When the crewmate's running turn began, from the supervisor's turn clock; null with no turn running here. */
  turnStartedAt?: (record: TaskRecord) => number | null;
  /** Task readers can run during async boot, before the supervisor restores the stack. */
  cardStack?: Pick<CrewSupervisor, "cards" | "cardActions">;
};

/**
 * The task protocol's emitter (P3): every committed TaskService write
 * becomes task_changed / task_event FmEvents through the event seam and
 * one coalesced inf:tasks board push, rebuilt from SQLite after the commit.
 */
export function startHomeTaskProtocol({
  tasks,
  paths,
  repos,
  cardStore,
  crewRecords,
  ledger,
  settings,
  recordReader,
  modelLabel,
  step,
  currentStep,
  readAhead,
  ownTurn = takeOwnTurn,
  broadcastEvent,
  emit,
}: {
  tasks: TaskService;
  paths: AppPaths;
  repos: RepoRegistry;
  cardStore: CardStore;
  crewRecords: ReturnType<typeof startHomeCrewRecords>;
  ledger: DecisionStore;
  settings: Pick<SettingsStore, "getRoutingSettings">;
  /**
   * The record process, when the host has one: the window's search of earlier
   * work and an agent's by-key read ahead run in it, off this thread.
   */
  recordReader: Pick<RecordReader, "closed" | "sessionTurns" | "warmTask"> | undefined;
  modelLabel: (model: string) => string | undefined;
  step: NonNullable<TaskProtocolOptions["step"]>;
  currentStep?: TaskProtocolOptions["currentStep"];
  readAhead?: TaskProtocolOptions["readAhead"];
  /** Settles on an event-loop turn of its own. */
  ownTurn?: () => Promise<void>;
  broadcastEvent: TaskProtocolOptions["broadcastEvent"];
  emit: TaskProtocolOptions["emit"];
}): {
  taskProtocol: TaskProtocol;
  late: LateTaskFacts;
  /** What an agent's by-key `tasks` read takes from here (`TaskQueryReach.time` and `ahead`). */
  taskReads: {
    taskTime: (record: TaskRecord, read?: TaskTimeRead) => TaskTime;
    taskAhead: (record: TaskRecord) => Promise<TaskReadAhead>;
  };
} {
  const late: LateTaskFacts = {};
  const { timeline, crewActions, crewTranscripts } = crewRecords;
  const crewTurns = new CrewTurnSpans(
    (record) => crewTranscripts.sessions(record),
    recordReader && ((path) => recordReader.sessionTurns(path)),
  );
  // Where a task's time went, from what each owner keeps, read now; the
  // record's Timeline tab and the crew's tasks key read share it, and only a
  // close keeps its totals (docs/task-record.md, "A finished task's time, kept").
  const timeSources = (
    record: TaskRecord,
    events: readonly TaskEvent[] = tasks.eventsOfKinds(record.id, TIME_EVENT_KINDS),
    observations: readonly CardObservation[] = cardStore.observationsForTask(record.id),
    turns: readonly TaskTimeSpan[] = crewTurns.of(record),
  ): TaskTimeSources => ({
    record,
    events,
    children: tasks.graph.children(record.id),
    startHolds: startHoldsOf(tasks, record, events),
    observations,
    turns,
    runs: late.loadRuns?.(record) ?? [],
    runningTurnFrom: late.turnStartedAt?.(record) ?? null,
    now: Date.now(),
  });
  const timeOf = (...read: Parameters<typeof timeSources>) => taskTimeFrom(timeSources(...read));
  // Each close keeps the totals of the same read, once, in its own commit.
  // Its crewmate's sessions, the long part of it, can be read ahead, and then
  // the whole read once: its totals are dropped, but the task's events and
  // cards are then in memory for the close's own read. Sessions still as they
  // were last read mean this whole read has already run.
  tasks.keepTimeAtClose(
    (record) => timeOf(record),
    (record) =>
      crewTurns.readAhead(record)?.then(async () => {
        await ownTurn();
        step("close-ahead", () => timeOf(record));
        await ownTurn();
      }),
  );
  const taskProtocol = new TaskProtocol({
    tasks,
    timeline: {
      historyParts: (id, evidence, events) => timeline.historyParts(id, evidence, events),
    },
    validationEvidence: (taskId, evidence) =>
      readKeptValidationEvidence(evidence, crewmateCardPicturesDir(paths, taskId), taskId),
    repos,
    cards: {
      listOpen: () => (late.cardStack ? [...late.cardStack.cards.values()] : cardStore.listOpen()),
      listPutOff: () => cardStore.listPutOff(),
      answerNoteForTask: (taskId) => late.cardStack?.cards.answerNoteForTask(taskId),
      shownAs: (cardId) => late.cardStack?.cards.shownAs(cardId) ?? cardId,
      snapshot: () => late.cardStack?.cards.taskSnapshot() ?? [],
      forTask: (taskId, extraIds, evidence) =>
        taskCardRowsWithHolds(cardStore, taskId, extraIds, evidence),
      observationsForTask: (taskId) => cardStore.observationsForTaskParts(taskId),
    },
    beforePush: () => late.cardStack?.cards.flushBroadcast(),
    step,
    ...(currentStep ? { currentStep } : {}),
    ...(readAhead ? { readAhead } : {}),
    workPosture: (record) =>
      late.workPosture?.(record) ?? { state: "unknown", reason: "unobserved" },
    waitFacts: (record) => late.waitFacts?.(record) ?? { job: false, timerOwned: false },
    // Each task's own browser, on a host with one.
    browser: (taskId) => late.browser?.(taskId),
    browserDisabled: (taskId) => late.browserDisabled?.(taskId) === true,
    sessionsAhead: async (record, turns) => {
      await inTurns(crewActions.ahead(record), turns);
      // Never `ahead`, which leaves the followers unread: a live session that grew before the
      // page's `of` would then be parsed whole on one turn.
      await crewTurns.readAhead(record);
    },
    // What a crewmate did, from its kept session.
    actions: (record) => crewActions.of(record),
    said: (record) => crewActions.said(record),
    transcript: crewTranscripts,
    // And where a task runs, which the crew supervisor decides.
    cost: (record) => late.cost?.(record),
    time: (record, events, evidence) => {
      const sources = timeSources(record, events, evidence);
      return { time: unsplitTimeFrom(sources), splitTime: taskTimeFrom(sources) };
    },
    runsOn: (record) => late.runsOn?.(record),
    place: (record) => late.place?.(record),
    computerMove: (record) => late.computerMove?.(record) ?? {},
    startAttempt: (taskId) => tasks.starts.startAttemptOf(taskId),
    // The crewmate's solid on the orbit: the slot its newest routing chose.
    tiers: (taskIds) => servedSlots(ledger, taskIds),
    // The window's search of earlier work reads in the record process, off this thread.
    searchClosed: recordReader ? (input) => recordReader.closed(input) : undefined,
    // The summary's line under the model: the same decision, its typed columns.
    modelReason: (record) =>
      modelReasonOf(record, {
        decisions: ledger,
        pins: () => settings.getRoutingSettings().pins,
        keyOf: (ref) => tasks.resolve(ref)?.key || undefined,
      }),
    // The record's Why this model: the comparison that same decision saved (INF-1714).
    modelChoice: (record) => modelChoiceOf(record, ledger),
    // The one model-name lookup the renderer applies too (FI3-565 piece 2).
    modelLabel,
    followLanguage: true,
    broadcastEvent,
    emit,
  });
  return {
    taskProtocol,
    late,
    taskReads: {
      taskTime: (record, read) => timeOf(record, read?.events, undefined, read?.turns),
      taskAhead: async (record) => {
        const [turns] = await Promise.all([
          crewTurns.ahead(record),
          // The row reads the same rows itself, so a failure costs only its disk waits.
          recordReader?.warmTask(record.id).catch(() => undefined),
        ]);
        return { turns };
      },
    },
  };
}

/** The late facts the crew supervisor and its computers' loads answer, once the crew is built. */
export function attachCrewFacts(
  late: LateTaskFacts,
  supervisor: Pick<CrewSupervisor, "placement" | "moves" | "facts" | "cards" | "cardActions">,
  computerLoads: Pick<ComputerLoads, "read">,
): void {
  late.runsOn = (record) => supervisor.placement.runsOnFact(record);
  late.place = (record) => supervisor.placement.taskPlace(record);
  late.computerMove = (record) => ({
    ...supervisor.moves.computerMoveFacts(record),
    ...supervisor.moves.modelSwitchFacts(record),
  });
  late.turnStartedAt = (record) => supervisor.facts.turnStartedAt(record.id);
  late.loadRuns = (record) => {
    const reading = computerLoads.read(record.deviceId ?? null);
    return reading?.status === "fresh"
      ? reading.runs.filter((run) => run.taskId === record.id)
      : [];
  };
  late.cardStack = supervisor;
}
