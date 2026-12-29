import type { Card, CardObservation } from "@shared/cards";
import type { TaskCostView } from "@shared/costLimit";
import type {
  CrewPicture,
  CrewResultText,
  CrewTranscript,
  CrewTranscriptTail,
} from "@shared/crewTranscript";
import type { FmEvent } from "@shared/events";
import type { SecretAsk, ShownSecret } from "@shared/hiddenSecrets";
import type { ValidationEvidence } from "@shared/liveValidation";
import type { ModelChoice } from "@shared/modelChoice";
import type { ModelReason } from "@shared/modelReason";
import type { Slot } from "@shared/modelSlots";
import type { KeptPutOff } from "@shared/putOff";
import type { RepoDelivery } from "@shared/repos";
import type { TaskBrowserFact } from "@shared/taskBrowser";
import type { PolicyRepo, TaskRunsOn } from "@shared/taskPolicies";
import type { TaskActionLine, TaskCardRow, TaskDetail, TaskPlace, TaskView } from "@shared/tasks";
import type { WorkPosture } from "@shared/workPosture";
import type { CoreEventSink } from "../events";
import type { HiddenText } from "../observe/hiddenText";
import type { TaskEvent } from "../storage/taskEventStore";
import type { TaskRecord } from "../storage/taskRecords";
import type { ClosedTaskSearch, ClosedTaskSearchInput } from "../storage/taskSelection";
import type { Parts, TurnOptions } from "../turnParts";
import type { TaskService } from "./taskService";
import type { TaskTimeline } from "./taskTimeline";
import type { TaskWaitFacts } from "./taskWaits";

/**
 * What the host hands the task protocol (`TaskProtocol`, `taskProtocol.ts`):
 * the task service it reads and listens on, the live host facts its views
 * read at each read, and the seams its pushes and events cross.
 */
export type TaskProtocolOptions = {
  tasks: TaskService;
  timeline?: Pick<TaskTimeline, "historyParts">;
  validationEvidence?: (taskId: string, evidence: ValidationEvidence[]) => ValidationEvidence[];
  /** Repo facts the views denormalize; absent repos read as none. */
  repos: {
    get(
      id: string,
    ): ({ name: string; delivery: RepoDelivery; autonomy: boolean } & PolicyRepo) | undefined;
  };
  /** The open card stack: which decision card a task waits on. */
  cards: {
    listOpen(): Card[];
    /** The cards put off and still kept, which a drop lets go. */
    listPutOff?(): { card: Card; putOff: KeptPutOff }[];
    answerNoteForTask?(taskId: string): Card | undefined;
    /** The card the views draw in this one's place, a run card listing it (`CardService.shownAs`). */
    shownAs?(cardId: string): string;
    snapshot(): Card[];
    /**
     * Every card a task showed, newest first (the record's Cards row); `extraIds` are ones its timeline names,
     * `evidence` the task's card observations the read already holds.
     */
    forTask?(
      taskId: string,
      extraIds: readonly string[],
      evidence?: readonly CardObservation[],
    ): Parts<TaskCardRow[]>;
    /**
     * The task's card observations, oldest first: a record's read takes them once and hands
     * them to its time, timeline and Cards row, which would each read them again (#2092).
     */
    observationsForTask?(taskId: string): Parts<readonly CardObservation[]>;
  };
  /** Live host presentation, independent of the persisted turn activity. */
  workPosture?: (record: TaskRecord) => WorkPosture;
  /** Shared posture-owner facts, not another per-row owner lookup. */
  waitFacts?: (record: TaskRecord) => TaskWaitFacts;
  /** The task's own browser on this Mac, as the captain reads it (docs/task-browser.md). */
  browserDisabled?: (taskId: string) => boolean;
  browser?: (taskId: string) => TaskBrowserFact | undefined;
  /**
   * Reads the task's kept sessions as far as they go, a slice per turn,
   * before the record's read asks what they hold (`actions`, `said`, `time`
   * and the timeline's), so a long session is never read whole on one turn.
   */
  sessionsAhead?: (record: TaskRecord, turns: TurnOptions) => Promise<void>;
  /**
   * What the task's crewmate did, oldest first, read from its kept session
   * at each read (`CrewActions`; docs/task-record.md, "A crewmate's actions").
   */
  actions?: (record: TaskRecord) => readonly TaskActionLine[];
  /** The last sentence the task's crewmate wrote, read the same way (`CrewActions.said`). */
  said?: (record: TaskRecord) => TaskActionLine | null;
  /**
   * The crewmate's sessions as its Crewmate tab reads them, at each read
   * (`CrewTranscripts`; docs/task-card-tabs.md, "The Crewmate tab").
   */
  transcript?: {
    of(
      record: TaskRecord,
      events: readonly TaskEvent[],
      closed: boolean,
      servedBrief: (receipt: TaskEvent) => string,
    ): CrewTranscript;
    /** `transcript`, which `of` just answered, as a tail to a reader holding `base`; null when it cannot be. */
    tail(transcript: CrewTranscript, base: string): CrewTranscriptTail | null;
    result(record: TaskRecord, ref: string): CrewResultText | null;
    picture(record: TaskRecord, ref: string): CrewPicture | null;
    /** The one hidden value a press asks for, read again and kept nowhere (docs/private-details.md). */
    secret(
      record: TaskRecord,
      events: readonly TaskEvent[],
      closed: boolean,
      servedBrief: (receipt: TaskEvent) => string,
      ask: SecretAsk,
      writing: HiddenText,
    ): ShownSecret | null;
  };
  /** Deliver the focusable stack before any board shortcuts to it. */
  beforePush?: () => void;
  /** Mark and time each board push for the freeze recorder (`PassSteps.run`). */
  step?: <T>(name: string, run: () => T, options?: { triggers?: readonly string[] }) => T;
  /** The step synchronously running right now, to name what set off a board push (`PassSteps.current`). */
  currentStep?: () => string | null;
  /**
   * The slot each work task's crewmate is served on (`TaskView.tier`),
   * read for the rows a view shows; absent means every tier reads null.
   */
  tiers?: (taskIds: readonly string[]) => ReadonlyMap<string, Slot>;
  /**
   * Find the closed work a typed search names (`search`) in the read-only
   * record process, off the main thread (docs/task-record.md); absent, the
   * task service reads the same selection in this process.
   */
  searchClosed?: (input: ClosedTaskSearchInput) => Promise<ClosedTaskSearch>;
  /**
   * A model (`provider/id`) by the name the captain knows it ("GPT-6 Sol"),
   * through the one model-name lookup (`ModelSlots.nameOf`); the record
   * falls back to the bare id.
   */
  modelLabel?: (model: string) => string | undefined;
  /** Why a task's crewmate runs on its model (`TaskDetail.modelReason`); absent when unknown. */
  modelReason?: (record: TaskRecord) => ModelReason | undefined;
  /** How it got that model (`TaskDetail.modelChoice`); absent when the decision saved no comparison. */
  modelChoice?: (record: TaskRecord) => ModelChoice | undefined;
  /**
   * Where the task's time went, read from its kept records now (docs/task-record.md, "Where a task's time went");
   * `evidence` is its card observations when the read already holds them. Both clocks are of one read.
   */
  time?: (
    record: TaskRecord,
    events: readonly TaskEvent[],
    evidence?: readonly CardObservation[],
  ) => Required<Pick<TaskDetail, "time" | "splitTime">> | undefined;
  /** Live family spend through the cost-limit owner. */
  cost?: (record: TaskRecord) => TaskCostView | undefined;
  /** Where a task runs (`TaskDetail.runsOn`); absent when no other computer could run it. */
  runsOn?: (record: TaskRecord) => TaskRunsOn | undefined;
  /**
   * Where a task runs in words, and whether that computer is out of reach
   * (`TaskView.place`); absent for a task this Mac runs.
   */
  place?: (record: TaskRecord) => TaskPlace | undefined;
  /**
   * Whether started work may move to another computer, and the move that
   * stands (`TaskView.movable`, `TaskView.computerMove`; docs/helper.md,
   * "Moving a started task"), and a switch to another model that waits or
   * runs (`TaskView.modelSwitch`), whether the record's model menu may
   * switch it (`TaskView.modelSwitchable`), and a change of its effort that
   * waits or runs (`TaskView.effortSwitch`).
   */
  computerMove?: (
    record: TaskRecord,
  ) => Pick<
    TaskView,
    "movable" | "computerMove" | "modelSwitch" | "modelSwitchable" | "effortSwitch"
  >;
  /** An accepted start the board should show before the row is claimed. */
  startAttempt?: (taskId: string) => { phase: "preparing" | "checking"; since: number } | undefined;
  /** The event seam every FmEvent crosses (feed persistence, Observe, clients). */
  broadcastEvent: (event: FmEvent) => void;
  /** The push seam for the board snapshot. */
  emit: CoreEventSink;
  now?: () => number;
  coalesceMs?: number;
  /**
   * Rewords and pushes the board when the process's language changes. The
   * language is the process's own, so only a protocol whose owner disposes
   * it with its record listens: one left undisposed over a closed record
   * would throw inside every later language change.
   */
  followLanguage?: boolean;
  /**
   * Runs a part of a board pushed from nothing on the main thread's next
   * turn (`setImmediate` by default) and answers how to call it off.
   */
  nextTurn?: (run: () => void) => () => void;
  /**
   * Sends a board a push built, or answers a read of a built board, on a
   * later turn of the main thread, one past the next due timers
   * (`onTurnAfterTimers` by default), and answers how to call it off
   * (`TaskProtocol.push`, `TaskProtocol.boardRead`).
   */
  sendTurn?: (run: () => void) => () => void;
  /**
   * Settles once the rows the start's first board reads are in memory
   * (`startReadsAhead`): a board built from nothing waits for it, so none of
   * its parts waits for the disk.
   */
  readAhead?: Promise<void>;
  /** How many rows a board from nothing reads or views on one turn (`BOARD_PAGE_ROWS` by default). */
  boardPage?: number;
};
