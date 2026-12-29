import type {
  UsageQuery,
  UsageSummary,
  UsageTaskCosts,
  UsageTaskCostsQuery,
  UsageTasks,
  UsageTasksQuery,
} from "@shared/usage";
import type { PlacedWorkAnswer, PlacedWorkRead } from "../routing/placedWork";
import type { CardSearchSlice, CardSearchSliceAnswer } from "../storage/cardSearch";
import type { RecentFamilies } from "../storage/costLimitStore";
import type { WarmableTable } from "../storage/queryIndexes";
import type { RetentionHold } from "../storage/retentionHolds";
import type { LostSave, SavedWorkPage } from "../storage/savedWork";
import type { SessionTurnsRead } from "../storage/sessionTurns";
import type { TaskEventKind } from "../storage/taskEventStore";
import type { TaskMatch } from "../storage/taskSearch";
import type {
  ClosedTaskSearch,
  ClosedTaskSearchInput,
  TaskSelection,
  TaskSelectionInput,
} from "../storage/taskSelection";
import type { WrappedStep, WrappedStepAnswer } from "../storage/usageWrapped";
import type { WindowUsage, WindowUsageInput } from "../storage/windowUsage";
import type { STARTED_RUN_KEY } from "../tasks/taskOrigin";

export type WarmTableInput = {
  table: WarmableTable;
  afterRowid: number;
  limit: number;
};

/** That a task's rows were read; the caller reads them again itself (`warmTaskRows`). */
export type WarmTaskAnswer = { warmed: true };

export type WarmTableAnswer = {
  nextRowid: number | null;
};

/** The cost limit row's count (`CostLimitStore.recent`): the limit in dollars, or null for none. */
export type CostLimitRecentInput = { limitUsd: number | null; since: number };

/**
 * What the merge question reads of these tasks (`MergeDirections.current`): the ledger's answer
 * for each target, the notes holding an object under `runKey` or saving an automation run, and
 * the events of `kinds`. The answer is how many it read, never the rows: main reads them itself,
 * from the system's file cache this read filled.
 */
export type MergeQuestionInput = {
  tasks: { taskId: string; targets: string[] }[];
  runKey: typeof STARTED_RUN_KEY;
  kinds: readonly TaskEventKind[];
};
export type MergeQuestionAnswer = { rows: number };

/** The paths of live work that hold these closed tasks (`retentionHolds`). */
export type RetentionHoldsAnswer = { paths: RetentionHold[] };

export type RecordRead =
  | { kind: "tasks"; input: TaskSelectionInput }
  | { kind: "closed"; input: ClosedTaskSearchInput }
  | { kind: "cards"; input: CardSearchSlice }
  | { kind: "taskMatches"; input: { ids: string[]; text: string } }
  | { kind: "placed"; input: PlacedWorkRead }
  | { kind: "usageSummary"; input: { query: UsageQuery; now: number } }
  | { kind: "usageTasks"; input: { query: UsageTasksQuery; now: number } }
  | { kind: "usageTaskCosts"; input: { query: UsageTaskCostsQuery; now: number } }
  | { kind: "usageWrapped"; input: WrappedStep }
  | { kind: "costLimitRecent"; input: CostLimitRecentInput }
  | { kind: "windowUsage"; input: WindowUsageInput }
  | { kind: "mergeQuestion"; input: MergeQuestionInput }
  | { kind: "retentionHolds"; input: { candidates: string[] } }
  | { kind: "savedWork"; input: { after: number; limit: number } }
  | { kind: "lostSaves"; input: Record<string, never> }
  | { kind: "sessionTurns"; input: { path: string } }
  | { kind: "warmTask"; input: { taskId: string } }
  | { kind: "warmTable"; input: WarmTableInput }
  | { kind: "indexStep"; input: Record<string, never> };
export type RecordAnswer =
  | TaskSelection
  | ClosedTaskSearch
  | CardSearchSliceAnswer
  | { matches: Record<string, TaskMatch> }
  | PlacedWorkAnswer
  | UsageSummary
  | UsageTasks
  | UsageTaskCosts
  | WrappedStepAnswer
  | RecentFamilies
  | WindowUsage
  | MergeQuestionAnswer
  | RetentionHoldsAnswer
  | SavedWorkPage
  | LostSave[]
  | SessionTurnsRead
  | WarmTaskAnswer
  | WarmTableAnswer
  | { more: boolean };
export type RecordParent =
  | { type: "open"; path: string }
  | { type: "batch"; reads: { id: number; request: RecordRead }[] };
export type RecordChild =
  | { type: "ready" }
  | { type: "failed"; message: string }
  | { type: "answer"; id: number; answer: RecordAnswer }
  | { type: "error"; id: number; message: string };
