import { z } from "zod";
import type { Card, CardThread, taskLifecycleOpSchema } from "./cards";
import { checkSnapshotSchema } from "./checkSnapshot";
import { taskCostViewSchema } from "./costLimit";
import { CREW_STOP_OWNERS } from "./crewStopOwners";
import { decisionCardsSchema } from "./decisionCards";
import { recordDeliveryFactSchema } from "./deliveryFacts";
import { computerReachSchema } from "./devices";
import { reportSecretMarkSchema } from "./hiddenSecrets";
import { saidPartSchema, saidSchema } from "./i18n/said";
import { liveValidationSummarySchema } from "./liveValidationSummary";
import { modelChoiceSchema } from "./modelChoice";
import { modelReasonSchema } from "./modelReason";
import { slotSchema } from "./modelSlots";
import { effortSwitchViewSchema, modelSwitchViewSchema } from "./modelSwitch";
import { personalReadSchema } from "./personalSet";
import { placementSnapshotSchema } from "./placement";
import { reasoningSchema } from "./reasoning";
import { repoDeliverySchema, repoKindSchema } from "./repos";
import { captainActionSchema, requiredActionStatusSchema } from "./requiredActions";
import { reviewRiskSchema, reviewVerdictSchema, rigorSchema } from "./rigor";
import { riskAssessmentSchema } from "./risk";
import { deliverableSchema } from "./routingPolicy";
import { projectTagViewSchema, taskTagViewSchema } from "./tags";
import { taskBrowserFactSchema } from "./taskBrowser";
import { taskCardHoldsShape } from "./taskFiles";
import { taskMatchSchema } from "./taskMatch";
import { taskPlanSchema } from "./taskPlan";
import { effectiveTaskPoliciesSchema, taskRunsOnSchema } from "./taskPolicies";
import { taskTimeSchema, unsplitTimeSchema } from "./taskTime";
import { taskWaitSchema } from "./taskWaits";
import { timelineReadingSchema } from "./timeline";
import { workPostureSchema } from "./workPosture";

/**
 * The task protocol's wire surface (task-system design section 9, P3).
 *
 * Everything a client learns about tasks crosses in these shapes: the
 * board (`inf:tasks` push, `inf:tasks:board` invoke) is the bounded LIVE set
 * rebuilt from SQLite after every commit and pushed, coalesced, as what
 * changed (`inf:tasks:delta`) after its first push;
 * `inf:tasks:detail` is one record in full; `inf:projects:list` is the
 * project index with counts. Two FmEvents ride beside them
 * (`src/shared/events.ts`): `task_changed` for per-task invalidation and
 * `task_event` as the feed's source.
 *
 * The enums mirror the record's own vocabulary in
 * `src/core/storage/taskRecords.ts` and `taskEventStore.ts`; the core's view
 * builder (`src/core/tasks/taskView.ts`) assigns record fields into
 * these types, so a value added on one side without the other fails
 * typecheck rather than a client's parse.
 */

export const taskStatusSchema = z.enum(["open", "active", "done", "dropped"]);
export type TaskStatus = z.infer<typeof taskStatusSchema>;

export const taskActivitySchema = z.enum(["starting", "running", "idle", "interrupted"]);
export type TaskActivity = z.infer<typeof taskActivitySchema>;

export const taskKindSchema = z.enum(["work", "question", "decision", "operation"]);
export type TaskKind = z.infer<typeof taskKindSchema>;

export const taskClosedReasonSchema = z.enum([
  "landed",
  "merged",
  "released",
  "answered",
  "settled",
  "finished",
  "cancelled",
  "discarded",
  "failed",
  "superseded",
]);
export type TaskClosedReason = z.infer<typeof taskClosedReasonSchema>;

export const taskLinkTypeSchema = z.enum(["blocks", "related", "discovered-from", "replaced-by"]);
export type TaskLinkType = z.infer<typeof taskLinkTypeSchema>;

export const taskEventActorSchema = z.enum([
  "captain",
  "firstmate",
  "crewmate",
  "supervisor",
  "host",
]);
export type TaskEventActor = z.infer<typeof taskEventActorSchema>;

/**
 * Whether what this writer says is in the first mate's computer's own words:
 * the host's, its own steering's and the first mate's, so its this computer
 * is that computer (docs/view.md, "The first mate's own words"). The
 * captain's words, and a crewmate's, whose this computer is wherever it ran,
 * are not.
 */
export function speaksAsFirstMatesComputer(actor: string | null | undefined): boolean {
  return actor === "host" || actor === "firstmate" || actor === "supervisor";
}

export const taskEventKindSchema = z.enum([
  "created",
  "ask",
  "answered",
  "briefed",
  "dispatched",
  "steered",
  "progress",
  "report",
  "failed",
  "card_raised",
  "card_resolved",
  "status",
  "linked",
  "unlinked",
  "moved",
  "pr_opened",
  "ci",
  "landed",
  "merged",
  "triaged",
  "note",
  "compacted",
  "interrupted",
  "decided",
  "escalated",
  "review",
  "cap_reset",
  "replied",
]);
export type TaskEventKind = z.infer<typeof taskEventKindSchema>;

/**
 * How a task's work reached its destination: one of the repository's
 * delivery postures, or `in-place` - the personal workspace's commit at the
 * end of each turn, which is its KIND's business rather than a posture
 * (Task A of the posture rationalization; it read `live` before).
 */
export const taskDeliveryModeSchema = z.enum([...repoDeliverySchema.options, "in-place"]);
export type TaskDeliveryMode = z.infer<typeof taskDeliveryModeSchema>;

/**
 * The newest watched workflow run a task started outside a pull request
 * (INF-594), as the app last read it: its state, and when the host says it
 * started and finished. It outlives the run's watch, so a finished run
 * still says how long it took.
 */
export const runChecksSchema = z.object({
  runId: z.number(),
  name: z.string(),
  state: z.enum(["running", "passed", "failed", "cancelled"]),
  startedAt: z.number().optional(),
  finishedAt: z.number().optional(),
  /** When the app read it. */
  at: z.number(),
});
export type RunChecks = z.infer<typeof runChecksSchema>;

/**
 * One pull request on a task (INF-2490): its number, its page where the app
 * holds it, the checks last read for it, whether it merged, and whether its
 * merge closes the task - true only for the change the open finishing card
 * was shown for.
 */
export const taskPullRequestSchema = z.object({
  number: z.number(),
  url: z.string().optional(),
  ci: z.enum(["green", "red", "pending", "no-pr", "merged"]).optional(),
  merged: z.literal(true).optional(),
  closes: z.literal(true).optional(),
});
export type TaskPullRequest = z.infer<typeof taskPullRequestSchema>;

/**
 * The earlier task whose passed review a takeover carries, at the very
 * commit that review read (INF-6536 finding 3), and whether the proof
 * accepted there came with it.
 */
export const reviewFromSchema = z.object({
  taskId: z.string(),
  key: z.string(),
  title: z.string(),
  proof: z.boolean(),
});
export type ReviewFrom = z.infer<typeof reviewFromSchema>;

/** Delivery facts as they become known (check_pr_ci, land, merge-pr, review). */
export const taskDeliveryViewSchema = z.object({
  captainAction: captainActionSchema.optional(),
  mode: taskDeliveryModeSchema,
  /** `prUrl`, `prNumber` and `changeLabel` name the task's current pull request. */
  prUrl: z.string().optional(),
  prNumber: z.number().optional(),
  /**
   * Every pull request on the task, in number order (INF-2490). Only the
   * record's read carries it, from the changes the record keeps; absent on
   * a task with none, and on an older home.
   */
  pullRequests: z.array(taskPullRequestSchema).optional(),
  /** The change's name where the project lives: `#N`, or the sent-up branch. */
  changeLabel: z.string().optional(),
  /** The PR head the last CI read saw. */
  headSha: z.string().optional(),
  ci: z.enum(["green", "red", "pending", "no-pr", "merged"]).optional(),
  ciAt: z.number().optional(),
  /** Reported checks; a merge offer itself expresses the crew's judgment. */
  checks: checkSnapshotSchema.optional(),
  /**
   * When the host says the first check on that head started (INF-587):
   * the checks cell counts from it. Absent until a check has started.
   */
  ciStartedAt: z.number().optional(),
  /**
   * When finished checks finished: the last check's finish when they
   * passed, the first failure's when they failed. Absent while running.
   */
  ciFinishedAt: z.number().optional(),
  /** A hand-started run's checks; the checks cell shows them while the task has no change. */
  runChecks: runChecksSchema.optional(),
  landedMode: z.enum(["fast-forward", "merge", "pr"]).optional(),
  /** The independent review's latest verdict on a reviewed task (delivery rigor phase 2). */
  reviewVerdict: reviewVerdictSchema.optional(),
  /** The head the reviewer read. */
  reviewSha: z.string().optional(),
  /** The change reading taken when that review was assigned. */
  reviewChange: z.string().optional(),
  /**
   * A later head a pass covered, because the change lines matched.
   * No longer written. An older record's value still covers its head.
   */
  reviewCarrySha: z.string().optional(),
  /**
   * Whether a passed review covers `headSha`, the version on offer, by the
   * home's coverage rule (exact version or the same change reading). Set
   * only when the review passed and both versions are known; absent from
   * an older home (INF-3141).
   */
  reviewCovers: z.boolean().optional(),
  /**
   * Whether that pass covers `headSha` because it read another version with
   * the same files (INF-7520). Absent from an older home.
   */
  reviewSameFiles: z.boolean().optional(),
  reviewRisk: reviewRiskSchema.optional(),
  reviewRiskNote: z.string().optional(),
  reviewedAt: z.number().optional(),
  /** The earlier task that earned the pass above, when this task carries it. */
  reviewFrom: reviewFromSchema.optional(),
  /**
   * Legacy count history remains readable; it no longer places holds or changes readiness.
   */
  ciRounds: z.number().optional(),
  ciRedHead: z.string().optional(),
  ciCapAt: z.number().optional(),
  reviewRounds: z.number().optional(),
  /** The head the last COUNTED findings round read: a round is one per head. */
  reviewRoundSha: z.string().optional(),
  reviewCapAt: z.number().optional(),
  reviewCapOwner: z.enum(["firstmate", "captain"]).optional(),
  /** The captain answered a Firstmate decision card on the task since the cap. */
  capAnsweredAt: z.number().optional(),
  /**
   * The risk assessment on the task's newest completion card: the levels and
   * lines its crewmate declared
   * (docs/card-authoring.md "The risk chart"). No overall level exists.
   */
  risk: riskAssessmentSchema.optional(),
});
export type TaskDeliveryView = z.infer<typeof taskDeliveryViewSchema>;

/**
 * What a Tasks row's delivery keeps from a home with `board-rows-slim`
 * (INF-15578's plan, part slim-board): the facts the crew summary, the peek
 * and a phone's record draw from a row before the record's own read
 * answers - the change, its checks and its review. Evidence, captain
 * actions, review lines and check records stay on the record's read: on a
 * copy of a real record they were 8.4 MB of a 22.0 MB board.
 */
export const BOARD_DELIVERY_FIELDS = [
  "mode",
  "prUrl",
  "prNumber",
  "changeLabel",
  "headSha",
  "ci",
  "ciAt",
  "checks",
  "ciStartedAt",
  "ciFinishedAt",
  "runChecks",
  "landedMode",
  "reviewVerdict",
  "reviewSha",
  "reviewCovers",
  "reviewSameFiles",
  "reviewRisk",
  "reviewFrom",
] as const satisfies readonly (keyof TaskDeliveryView)[];

/**
 * The `BOARD_DELIVERY_FIELDS` a row of done or dropped work leaves off: the
 * check readings, which every view draws only while the work is live
 * (`deliveryOf` in `src/shared/taskFacts.ts`, `PhoneTaskFacts.delivery`). On
 * a copy of a real record, done rows' readings were 2.6 MB of the 9.1 MB
 * board left once goals and evidence went.
 */
export const LIVE_ONLY_DELIVERY_FIELDS = [
  "checks",
  "runChecks",
] as const satisfies readonly (typeof BOARD_DELIVERY_FIELDS)[number][];

/** Derived on read, never stored (design principle 4). */
export const taskFlagsSchema = z.object({
  /** An uncleared `blocks` edge points at it. */
  blocked: z.boolean(),
  /** A gate (quota-reset, at-time, captain) holds it. */
  held: z.boolean(),
  /** An open decision card on it, a captain hold, or a dead blocker. */
  needsYou: z.boolean(),
  /** Open, unblocked, unheld work: dispatches when its start policy is when-ready. */
  ready: z.boolean(),
});
export type TaskFlags = z.infer<typeof taskFlagsSchema>;

/**
 * A start the captain asked for, before the crewmate begins. Published on
 * the board so both task surfaces leave Backlog at once. Absent once the
 * attempt is claimed, refused, or known to have failed.
 */
export const startAttemptSchema = z.object({
  phase: z.enum(["preparing", "checking"]),
  /** When the attempt was accepted, for the record's slow-start line. */
  since: z.number(),
});
export type StartAttempt = z.infer<typeof startAttemptSchema>;

/**
 * A confirmed manual start that did not begin. The task is back where its
 * start policy puts it; the reason stays until retry or another resolution.
 */
export const startNoticeSchema = z.object({
  reason: z.string(),
  /**
   * The start failed for want of room where the task runs, so the app starts
   * it again by itself once a subscription there has room
   * (docs/task-graph.md, "A start that found no room").
   */
  retries: z.literal(true).optional(),
});
export type StartNotice = z.infer<typeof startNoticeSchema>;

/** Whether a move is open to a task now, or why not (src/shared/taskMoves.ts). */
const taskMoveAllowanceSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true) }),
  z.object({ ok: z.literal(false), text: z.string() }),
]);

/**
 * Where a task runs when that is a computer other than this Mac
 * (docs/helper.md, "Runs on"): where it started, or where it would start
 * now. `name` is that computer as the feed names it ("Mac mini", "Running
 * as Builder"), `where` as the Tasks row reads it after the project ("on
 * Mac mini", "as Builder"), both in English. `said` carries the same two as
 * facts (docs/i18n.md, "Saved facts"), which the window and the phone word in
 * the reader's language; an older home sends none. `reach` names whether open
 * or underway work's computer is ready, connecting, or out of reach.
 */
export const taskPlaceSchema = z.object({
  name: z.string(),
  where: z.string(),
  said: z
    .object({
      /** A computer's own name stays as it is; another user of this one is a message. */
      name: z.union([z.string(), saidPartSchema]),
      where: saidPartSchema,
    })
    .optional(),
  /** The core's one reach reading; absent on a historical task place. */
  reach: computerReachSchema.optional(),
  /** Connected on an older app, so it takes no new work until updated. */
  noNewWork: z.literal(true).optional(),
  /**
   * Its computer is being updated (`DeviceView.updating`): the task reads
   * updating, with its mark as it was, whatever its reach.
   */
  updating: z.literal(true).optional(),
  /** That update is a restart (`DeviceView.restarting`): the task reads restarting instead. */
  restarting: z.literal(true).optional(),
  /**
   * In reach and still catching up with this task, since this time (epoch
   * ms): its computer came back, or its conversation is opening on this Mac.
   * Absent once caught up, and while the computer is out of reach.
   */
  catchingUpSince: z.number().optional(),
});
export type TaskPlace = z.infer<typeof taskPlaceSchema>;

/**
 * A started task's move to another computer (docs/helper.md, "Moving a
 * started task"): where it moves from and to, by name, and where the move
 * stands - `waiting` for a safe pause, `moving` while its work crosses and
 * the new computer takes it, `retiring` while the old working copy is
 * removed. `waitingFor` says, in words, what still stops a safe pause, and
 * `problem` why the last try did not finish. Absent when no move stands.
 */
export const computerMoveViewSchema = z.object({
  from: z.string(),
  to: z.string(),
  state: z.enum(["waiting", "moving", "retiring"]),
  waitingFor: z.array(z.string()),
  /** `waitingFor`'s facts in the same order, for a window to word in its own language. */
  waitingForSaid: z.array(saidSchema).optional(),
  problem: z.string().optional(),
  /** The fact `problem` was worded from; absent for one saved before it kept its fact. */
  problemSaid: saidSchema.optional(),
  /**
   * A waiting move whose computer went out of reach: what stays behind if
   * it moves without that computer now, in one line, and the destination
   * by device id or `this-mac` for that move. Absent otherwise.
   */
  leftBehind: z.string().optional(),
  leftBehindSaid: saidSchema.optional(),
  toId: z.string().optional(),
  /**
   * What happens to messages to the task now: `wait` while the move holds
   * its lane, from its work crossing until it is open there; `reach` while
   * it waits on a computer in reach and keeps working. Absent when neither
   * holds, such as a move off a computer out of reach.
   */
  messages: z.enum(["wait", "reach"]).optional(),
  /**
   * The move was cancelled and the computer it stays on (`from`) has not
   * confirmed the cancel yet; messages to it wait until it has. Absent
   * otherwise.
   */
  cancelling: z.literal(true).optional(),
});
export type ComputerMoveView = z.infer<typeof computerMoveViewSchema>;

/** One computer a started task could move to, and why it cannot now. */
export const moveDestinationSchema = z.object({
  /** A computer that runs work by its device id, or `this-mac`. */
  id: z.string(),
  name: z.string(),
  /** Absent when it can take the task now. */
  unavailable: z.string().optional(),
  /** The fact `unavailable` was worded from; absent from a home before it sent one for each reason. */
  unavailableSaid: saidSchema.optional(),
});
export type MoveDestination = z.infer<typeof moveDestinationSchema>;

/** A move refused, in the words an agent reads, and the fact a window words in its own language. */
const moveRefusedSchema = z.object({
  ok: z.literal(false),
  text: z.string().min(1),
  said: saidSchema.optional(),
});

/** Where a started task could move: where it runs now, and every other computer. */
export const moveOptionsSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    from: z.string(),
    destinations: z.array(moveDestinationSchema),
    /**
     * The computer it runs on is out of reach: what stays behind there if
     * it moves now, in one line, which the move must leave behind. Absent
     * when that computer is in reach.
     */
    leftBehind: z.string().optional(),
    leftBehindSaid: saidSchema.optional(),
  }),
  moveRefusedSchema,
]);
export type MoveOptions = z.infer<typeof moveOptionsSchema>;

/** What a task's move, or its cancel, answers. */
export const moveAnswerSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), text: z.string() }),
  moveRefusedSchema,
]);
export type MoveAnswer = z.infer<typeof moveAnswerSchema>;

/**
 * A stop the crew declared (INF-10347's plan, part crew-stop): the task's
 * own crewmate, or the review of its change (by that review's key), moved
 * it to the backlog with why it stopped and what it waits until. The host
 * keeps the words as written and acts on neither: only a recorded start
 * ends the stop.
 *
 * This is the stop as a task view carries it. It stays without `owner`: the view's
 * schema is strict, so an older phone or window would refuse a view whose
 * stop held a field it does not know, and no view reads the owner.
 */
export const crewStopViewSchema = z.strictObject({
  by: z.enum(["crewmate", "review"]),
  /** The review's key, when the review stopped the change it reads. */
  review: z.string().optional(),
  why: z.string(),
  until: z.string(),
});
export type CrewStopView = z.infer<typeof crewStopViewSchema>;

/**
 * What only the captain gives (INF-15889's plan, part owner-first): the one
 * reason the first mate may leave standing work to the captain.
 */
export const CAPTAIN_GIVES = ["choice", "consent", "sign-in", "money", "device"] as const;
export type CaptainGives = (typeof CAPTAIN_GIVES)[number];

/** A captain outcome on standing work: what only the captain gives, and the card asking it. */
export const captainPartSchema = z.strictObject({
  gives: z.enum(CAPTAIN_GIVES),
  card: z.string(),
});
export type CaptainPart = z.infer<typeof captainPartSchema>;

/** The timeline ref of a captain outcome's line (`TaskStarts.declareCaptainPart`). */
export const CAPTAIN_PART_REF = "captain-part";

/** The stop as its saved line holds it. */
export const crewStopSchema = crewStopViewSchema.extend({
  /** A stop saved before owners were typed has none. */
  owner: z.enum(CREW_STOP_OWNERS).optional(),
});
export type CrewStop = z.infer<typeof crewStopSchema>;

const taskViewShape = {
  id: z.string(),
  /** `<PROJECT_KEY>-<seq>`, the conversational handle (D6). */
  key: z.string(),
  projectId: z.string(),
  parentId: z.string().nullable(),
  /** Builder whose change this active host-commissioned review reads; absent for other work. */
  reviewOf: z.string().nullable().optional(),
  /** Actual execution device; null is the home Mac, absent on an older home. */
  executionDeviceId: z.string().nullable().optional(),
  /**
   * The task runs a program the host runs (`shape.program`, docs/programs.md):
   * its parts are its children. Absent on every other task, and on an older
   * home, so the stage draws a constellation only for a program.
   */
  program: z.literal(true).optional(),
  /**
   * The task is assigned to the first mate (`WorkShape.doer`): `handed` once
   * a start or its filing handed it over (docs/task-graph.md, "A task
   * assigned to the first mate"), `assigned` before. Absent on every other
   * task, and on an older home, so the board draws such a task as any other.
   */
  firstmate: z.enum(["assigned", "handed"]).optional(),
  /** Where it runs, in words, when another computer runs it; absent on this Mac. */
  place: taskPlaceSchema.optional(),
  /**
   * Started work that may move to another computer now: the record offers
   * Move to a computer. Absent otherwise, and on an older home.
   */
  movable: z.literal(true).optional(),
  computerMove: computerMoveViewSchema.optional(),
  /**
   * A switch of started work to another model that waits for its
   * crewmate's turn to end or runs now (docs/task-record.md, "Switching a
   * started task to another model"). Absent otherwise, and on an older home.
   */
  modelSwitch: modelSwitchViewSchema.optional(),
  /**
   * Started work the record's model menu may switch (docs/task-record.md,
   * "The model menu"): it runs on a model, and where it runs is in reach.
   */
  modelSwitchable: z.literal(true).optional(),
  /**
   * A change of started work's reasoning effort that waits for its
   * crewmate's turn to end or reopens the conversation now
   * (docs/task-record.md, "Changing a started task's effort"). Absent
   * otherwise, and on an older home.
   */
  effortSwitch: effortSwitchViewSchema.optional(),
  kind: taskKindSchema,
  title: z.string(),
  /**
   * Its name in at most three words, as its title's author wrote it
   * (docs/task-record.md, "A task's short title"). Absent when none was
   * written, and on an older home: a reader uses `taskShortTitle`.
   */
  shortTitle: z.string().optional(),
  /**
   * The task's goal text. A home with `board-rows-slim` sends null on every
   * row it sends as a Tasks row (the board, its pushes, search and key
   * lookups, a record's parts), which keeps the published row shape, and the
   * whole text on the record's own read (`inf:tasks:detail`); an older home
   * sends it on every row.
   */
  goal: z.string().nullable(),
  /** 0 urgent .. 3 low. */
  priority: z.number(),
  status: taskStatusSchema,
  activity: taskActivitySchema.nullable(),
  workPosture: workPostureSchema.optional(),
  /** Standing owner facts for permitted desktop wait presentations; absent on older homes. */
  waits: z.array(taskWaitSchema).optional(),
  closedReason: taskClosedReasonSchema.nullable(),
  startPolicy: z.enum(["when-ready", "on-request"]),
  flags: taskFlagsSchema,
  /** Keys of live (open/active) blockers; closed edges remain graph history. */
  blockedBy: z.array(z.string()),
  /**
   * When each wait in `blockedBy` was recorded, by blocker key (INF-38): a
   * key with no known time is absent, and so is the whole field on an older
   * home. A recorded wait's time, never when the crewmate stopped working.
   */
  blockedSince: z.record(z.string(), z.number()).optional(),
  /**
   * Where a started task's wait on other work stops (INF-5578 finding 4):
   * the one task it waits on (`on`) - a lone wait in `blockedBy`, or the
   * change a review waits for - and, following each task's own lone wait,
   * the last task in that line (`end`, absent when it is `on` itself), with
   * that task's hold: when it ends (`until`), and whether it waits for an
   * app update (`update`). Absent with no lone wait, and on an older home.
   */
  waitChain: z
    .object({
      on: z.string(),
      end: z.string().optional(),
      until: z.number().optional(),
      update: z.literal(true).optional(),
    })
    .optional(),
  /** Keys of the tasks waiting on this one. */
  blocks: z.array(z.string()),
  /**
   * Its parts: how many, how many closed, and the closed ones' ids in the
   * order they closed, oldest first. `closedIds` is absent on an older home.
   * `tree` counts every task under it at any depth the same way, on a board
   * row one of whose parts has parts of its own (the Tasks panel's count and
   * bar, INF-13436's plan, the captain's choice "Count and bar read the
   * whole tree"); absent on every other row, and from an older home.
   */
  children: z.object({
    total: z.number(),
    closed: z.number(),
    closedIds: z.array(z.string()).optional(),
    tree: z
      .object({ total: z.number(), closed: z.number(), closedIds: z.array(z.string()) })
      .optional(),
  }),
  /**
   * The most pressing status among its open parts, on a backlog parent that
   * runs no program and nothing blocks (INF-6805's plan, piece 2): its parts
   * do its work, so its status word follows them. Absent on every other
   * task, on a row read without its parts, and from an older home.
   */
  partsStatus: z
    .enum(["waiting", "interrupted", "working", "starting", "idle", "queued", "backlog"])
    .optional(),
  assignee: z.string().nullable(),
  model: z.string().nullable(),
  /**
   * The intelligence slot the task's crewmate is served on: its newest
   * routing decision's served slot - the weaker one when the ladder fell
   * back - or, on a row routed before `served` was recorded, the slot it
   * asked for. Null when the task never routed. The crew orbit paints it
   * as the crewmate's solid.
   */
  tier: slotSchema.nullable(),
  repo: z
    .object({
      name: z.string(),
      branch: z.string(),
      /**
       * The branch this task's work goes into when it is not the project's
       * own (docs/forge.md, "A task's own branch"); absent while the task
       * follows its project.
       */
      into: z.string().optional(),
    })
    .nullable(),
  /**
   * On a Tasks row from a home with `board-rows-slim`, only the summary its
   * rows draw (`BOARD_DELIVERY_FIELDS`): the change, its checks and its
   * review. The record's own read carries the whole delivery.
   */
  delivery: taskDeliveryViewSchema.nullable(),
  /**
   * The latest report's one-line headline: the summary its crewmate gave,
   * else its first sentence past any Intent section.
   */
  outcomeSummary: z.string().nullable(),
  /** Reachable shown ready decision on a live task; not durable attention/holds. */
  waitingCardId: z.string().nullable(),
  /**
   * Its plan card away for its critique, or its reviewer's Review finding
   * card away for advice (docs/delivery-rigor.md, "Critiquing a plan" and
   * "Advising on review findings"): off the stack and not the captain's turn, though opening it
   * brings it forward now (`inf:cards:show`). Absent otherwise.
   */
  awayCardId: z.string().optional(),
  /** A saved answer note ready for the captain’s explicit Done, even after reading it. */
  answerNoteId: z.string().optional(),
  answerSince: z.number().optional(),
  /** Desktop presentation only; not a decision, gate or task status. */
  minimizedCardId: z.string().optional(),
  /** Its waiting card settles with a merge: only that card's own button merges. Absent otherwise. */
  waitingCardMerges: z.literal(true).optional(),
  /**
   * Open, underway or dropped work: which lifecycle moves (`TASK_LIFECYCLE_OPS`)
   * it allows now, and why not, by the task record's own rule
   * (`taskMovesOf`, src/shared/taskMoves.ts). `inf:task:run` checks again.
   */
  moves: z
    .object({
      "start-task": taskMoveAllowanceSchema,
      "start-again": taskMoveAllowanceSchema.optional(),
      "stop-task": taskMoveAllowanceSchema,
      "continue-task": taskMoveAllowanceSchema,
      "drop-task": taskMoveAllowanceSchema,
      "queue-task": taskMoveAllowanceSchema,
      "unqueue-task": taskMoveAllowanceSchema,
      "show-card": taskMoveAllowanceSchema.optional(),
      "answer-done": taskMoveAllowanceSchema.optional(),
      "dismiss-question": taskMoveAllowanceSchema.optional(),
    } satisfies Record<z.infer<typeof taskLifecycleOpSchema>, z.ZodType>)
    .optional(),
  /**
   * Its crewmate's last report declared that it waits on the captain
   * (FI3-435), with or without a card up. Present only while that stands.
   */
  captainWait: z.boolean().optional(),
  requiredAction: requiredActionStatusSchema.optional(),
  /** Replacement key, including a stronger-model retry; absent when none replaced it. */
  replacedBy: z.string().optional(),
  /** Origin key when a crewmate filed this row. Absent otherwise. */
  foundOn: z.string().optional(),
  /** Crew-filed, and the captain has not opened the record yet. */
  filingNew: z.boolean().optional(),
  /**
   * A crew filing waiting in the backlog (docs/task-graph.md, "The quiet
   * ledger"), derived at read: `unread` while the first mate owes it a
   * reading, `yours` once it waits for the captain's Start, with the first
   * mate's verdict when they gave one. Absent on any other row, and from
   * an older home.
   */
  crewFiling: z
    .object({ state: z.enum(["unread", "yours"]), verdict: z.string().optional() })
    .optional(),
  /** Accepted start, not yet a running crewmate. Absent otherwise. */
  startAttempt: startAttemptSchema.optional(),
  /** Confirmed manual start failure. Absent once cleared. */
  startNotice: startNoticeSchema.optional(),
  /** One dated start wait, shared with the first mate. Absent after starting. */
  queueWait: z
    .object({
      line: z.string(),
      since: z.number().optional(),
      /** When it starts, while a set start time is all it waits for; `line` says that time. */
      starts: z.number().optional(),
      /** The wait's saved fact, which a display in another language words with `since`. Absent on older waits. */
      said: saidPartSchema.optional(),
    })
    .optional(),
  /**
   * Started work that went back to the backlog (INF-2062): when it went.
   * It waits there for Start with its work kept. Absent otherwise, and on an older home.
   */
  backlogSince: z.number().optional(),
  /**
   * Who stopped it, when the crew did (INF-10347's plan, part crew-stop):
   * its crewmate, or the review of its change, with why and what it waits
   * until, as they wrote them. Absent when the captain or the first mate
   * moved it, and on an older home.
   */
  backlogStop: crewStopViewSchema.optional(),
  /**
   * When the captain pinned it to the top of Tasks (INF-3127): it lists in
   * Pinned whatever its state. Absent while it is not pinned, and on an older home.
   */
  pinnedAt: z.number().optional(),
  /**
   * The tags it carries, alphabetical, each with who set it
   * (docs/task-tags.md). Absent while it carries none, and on an older home.
   */
  tags: z.array(taskTagViewSchema).optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
  startedAt: z.number().nullable(),
  closedAt: z.number().nullable(),
};
// An interface, unlike a type alias, makes the IPC contracts' inferred types
// print this shape by name; inlined, they pass the compiler's serialization
// limit (TS7056).
type TaskViewFields = typeof taskViewShape;
export interface TaskViewShape extends TaskViewFields {}
/**
 * How many keys one exact-key lookup carries (`inf:tasks:keys`): a bound on
 * the request's size, well above the keys a window draws at once; a window
 * with more sends several.
 */
export const TASK_KEYS_PER_READ = 500;

export const taskViewSchema: z.ZodObject<TaskViewShape> = z.object(taskViewShape);
export type TaskView = z.infer<typeof taskViewSchema>;

/** A row a search of earlier work found (`inf:tasks:search`), with why; an older home sends no `match`. */
export const foundTaskViewSchema = taskViewSchema.extend({ match: taskMatchSchema.optional() });
export type FoundTaskView = z.infer<typeof foundTaskViewSchema>;

/**
 * Open work that has never started. The record's Drop task is offered only
 * here, and the host refuses a drop that no longer matches.
 */
export function isUnstartedWork(
  task: Pick<TaskView, "kind" | "status" | "startedAt" | "activity">,
): boolean {
  return (
    task.kind === "work" &&
    task.status === "open" &&
    task.startedAt == null &&
    task.activity == null
  );
}

/** One task a drop would name: a part, or a task waiting on this one. */
export const dropEffectTaskSchema = z.object({
  key: z.string(),
  title: z.string(),
});

/**
 * What Drop task would affect, computed with the record. Absent once the
 * row is no longer unstarted work. Open parts are refused, not dropped.
 */
export const dropEffectsSchema = z.object({
  parts: z.array(dropEffectTaskSchema.extend({ started: z.boolean() })),
  waiting: z.array(dropEffectTaskSchema),
  underway: z.array(dropEffectTaskSchema),
});
export type DropEffects = z.infer<typeof dropEffectsSchema>;

export const taskLinkViewSchema = z.object({
  fromId: z.string(),
  toId: z.string(),
  type: taskLinkTypeSchema,
});
export type TaskLinkView = z.infer<typeof taskLinkViewSchema>;

const projectRepoViewSchema = z.object({
  /** The repository's id, as `project-move` names it (INF-5005); an older home sends none. */
  id: z.string().optional(),
  name: z.string(),
  delivery: repoDeliverySchema,
  autonomy: z.boolean(),
  /**
   * The repository's kind: `personal` for the app's own workspace
   * (major 15). An older home sends none, read as `project`.
   */
  kind: repoKindSchema.optional(),
});

export const projectViewSchema = z.object({
  id: z.string(),
  key: z.string(),
  name: z.string(),
  /** The project's first repository, for a reader of one; null for Scratch. */
  repo: projectRepoViewSchema.nullable(),
  /**
   * Every repository the project holds, first first (INF-4220); an older
   * home sends none, read as `repo` alone.
   */
  repos: z.array(projectRepoViewSchema).optional(),
  archived: z.boolean(),
  /**
   * The project's own tags, alphabetical (docs/task-tags.md). Absent while
   * it has none, and on an older home.
   */
  tags: z.array(projectTagViewSchema).optional(),
  counts: z.object({
    /** Broader durable attention, including holds and dead dependencies. */
    needsYou: z.number(),
    /** Live tasks with a reachable shown ready decision, each counted once. */
    waitingOnYou: z.number(),
    open: z.number(),
    active: z.number(),
    /** Done within the board's recent window. */
    doneRecent: z.number(),
  }),
});
export type ProjectView = z.infer<typeof projectViewSchema>;

/**
 * The live board: open and active rows, rows closed within
 * `BOARD_RECENT_MS`, and the parents of every row shown, plus every pinned
 * row whatever its age (INF-3127), which brings no old parent along. Other
 * history never rides the push (design section 9.1); it is read one task at a time.
 */
export const taskBoardSchema = z.object({
  /** Monotonic per mutation; a later push with a lower seq is stale. */
  seq: z.number(),
  at: z.number(),
  projects: z.array(projectViewSchema),
  tasks: z.array(taskViewSchema),
  /** Edges whose both ends are on the board. */
  links: z.array(taskLinkViewSchema),
  /**
   * Present when this board was read without the closed rows
   * (`inf:tasks:board` with `{ closed: false }`, `boardWithoutClosed`): it
   * left out every closed row that is not pinned, not a parent of a row it
   * keeps, not a part of live work and not the task of a card on the stack.
   * `done` lists the ids of the rows it left out that Tasks shows under Done,
   * by project id, so a client counts them before it reads them. A delta
   * that brings one back, or takes one off the whole board, takes its id
   * out. A snapshot push carries the whole board and none of this.
   */
  closedLeftOut: z.object({ done: z.record(z.string(), z.array(z.string())) }).optional(),
});
export type TaskBoard = z.infer<typeof taskBoardSchema>;

/**
 * How a client asks for the board (`inf:tasks:board`): `closed: false` reads it
 * without the closed rows, the first read a view makes when it comes back, so
 * a week of closed work never holds up its catch-up; no argument reads it whole.
 */
export const taskBoardReadSchema = z.object({ closed: z.boolean() });
export type TaskBoardRead = z.infer<typeof taskBoardReadSchema>;

/**
 * How a reader asks `inf:tasks:search` (`board-rows-slim`): `board: true`
 * also lists, first, the board's rows whose goal holds the text, for a
 * reader that matched goals on board rows before they left the goal off.
 */
export const taskSearchReadSchema = z.strictObject({ board: z.literal(true).optional() });
export type TaskSearchRead = z.infer<typeof taskSearchReadSchema>;

/** Closed rows stay on the board this long after closing. */
export const BOARD_RECENT_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Whether a closed task closed before the board's seven days, `at` being
 * when the board was read. The board still holds such a task as the parent
 * of open or recently closed work, for a put-aside card, or as a pin; it lists
 * in no Done or Dropped lane and no "done · 7d" group or count (the captain's
 * answer on INF-11309's review: "Take closed plans out of Done after seven
 * days unless pinned"), while a put-aside card keeps it in Waiting on you.
 */
export function closedPastWeek(
  task: { status: string; closedAt: number | null },
  at: number,
): boolean {
  return (
    (task.status === "done" || task.status === "dropped") &&
    (task.closedAt ?? 0) < at - BOARD_RECENT_MS
  );
}

export const taskEventViewSchema = z.object({
  id: z.number(),
  at: z.number(),
  actor: taskEventActorSchema,
  kind: taskEventKindSchema,
  /** The captain-facing event line; the saved event remains the exact source record. */
  text: z.string(),
  data: z.record(z.string(), z.unknown()).nullable(),
  ref: z.string().nullable(),
  feed: z.boolean(),
});
export type TaskEventView = z.infer<typeof taskEventViewSchema>;

/** One event of a record's Activity (`condenseActivity`), in plain words. */
export const taskActivityLineSchema = z.object({
  /** The event it reads, so a client can key it. */
  id: z.number(),
  at: z.number(),
  kind: taskEventKindSchema,
  text: z.string(),
  /**
   * The other task that wrote it, when the event is a linked task's that
   * concerns this one (docs/task-record.md, "Whom an event concerns"), so
   * a client can name it and open its record. Absent on the task's own.
   */
  from: z.object({ id: z.string(), key: z.string() }).optional(),
  /**
   * The words of `text` that name a pull request with a page - `[from, to)`,
   * such as "pull request #612" - and that page, so a client links them
   * (the design skill's TaskRecord, "Pull request links"). Absent when the
   * line names none, or the host has no page for it.
   */
  change: z.object({ url: z.string(), from: z.number(), to: z.number() }).optional(),
  /**
   * The line is in the first mate's computer's own words (what the host, its
   * own steering or the first mate wrote), so a computer that controls the
   * first mate names that computer where it says this computer (docs/view.md,
   * "The first mate's own words"). Absent on the captain's and a crewmate's
   * words, and from an older home.
   */
  saidHere: z.literal(true).optional(),
  /**
   * The app's own words of `text` saved as a fact (docs/i18n.md, "Saved
   * facts"), so the window and the phone (`PhoneWords.line`) word the line
   * in their own language; `text` keeps the English for a reader that words
   * nothing itself. Absent on every other line, and from an older home.
   */
  said: saidSchema.optional(),
});
export type TaskActivityLine = z.infer<typeof taskActivityLineSchema>;

/**
 * One thing a crewmate did, read from the session the app keeps for its
 * task, never from the task table (docs/task-record.md, "A crewmate's
 * actions"): the line the crewmate wrote to say what a call does, or a
 * plain reading of the call when it wrote none.
 */
export const taskActionLineSchema = z.object({
  at: z.number(),
  text: z.string(),
});
export type TaskActionLine = z.infer<typeof taskActionLineSchema>;

/**
 * One row of a record's Activity, with the minor events folded under it
 * (docs/task-record.md, "What Activity holds"): the ones that led to it,
 * oldest first, and for the newest row the ones since. Absent when none.
 * `actions` folds what the crewmate did the same way.
 */
export const taskActivityRowSchema = taskActivityLineSchema.extend({
  folded: z.array(taskActivityLineSchema).optional(),
  actions: z.array(taskActionLineSchema).optional(),
});
export type TaskActivityRow = z.infer<typeof taskActivityRowSchema>;

export const taskAskViewSchema = z.object({
  id: z.string(),
  at: z.number(),
  text: z.string(),
  /** How many images rode the ask; never the bytes. */
  images: z.number(),
  attachedVia: z.string().nullable(),
  turnState: z.enum(["open", "closed", "failed"]),
});
export type TaskAskView = z.infer<typeof taskAskViewSchema>;

/** The structured spawn intent (src/core/orchestrator/intentBrief.ts). */
export const taskIntentViewSchema = z.object({
  goal: z.string(),
  userWords: z.string(),
  constraints: z
    .array(
      z.object({
        kind: z.enum([
          // Retired at contract 4.6 (a plan is its own step now); a stored
          // intent may still name it.
          "plan-first",
          "read-only",
          "operation",
          "tests-required",
          "no-new-deps",
          "minimal-diff",
          "free",
        ]),
        text: z.string().optional(),
      }),
    )
    .optional(),
  deliveryNote: z.string().optional(),
});

/**
 * One card a task showed, for the record's Cards row (FI3-579 piece 1): the
 * kind the captain knows it by, its title (the version last seen once it has
 * closed), and how it ended in the captain's words. An `open` card is still on
 * the stage (a folded seen note included), so the row points at the live card;
 * a `closed` one opens as the read-only past card.
 */
export const taskCardRowSchema = z.strictObject({
  id: z.string(),
  kind: z.enum(["decision", "note"]),
  title: z.string(),
  state: z.enum(["open", "closed"]),
  /** Open but taken off the Mac stack by the captain. */
  minimized: z.literal(true).optional(),
  /** How a closed card ended, in English (`endingSaid`'s); absent while it is open. */
  ending: z.string().optional(),
  /**
   * The fact `ending` was worded from (`pastCardEndingSaid`), which a window
   * and the phone word in their own language; absent while it is open, and
   * from an older home.
   */
  endingSaid: saidSchema.optional(),
  /** When it ended, or when an open card was raised. */
  at: z.number(),
  /**
   * What its latest version holds for the task's Files tab (`./taskFiles`,
   * `task-card-files`): absent from an older home, and on a card holding none.
   */
  ...taskCardHoldsShape,
});
export type TaskCardRow = z.infer<typeof taskCardRowSchema>;

/** One record in full: the view plus what the board leaves out. */
const taskDetailObject = taskViewSchema.extend({
  cost: taskCostViewSchema.optional(),
  /**
   * The key of the task it is part of (`parentId`), so its page names that
   * task without reading its whole record. Absent on a task that is part of
   * none, and from an older home.
   */
  parentKey: z.string().optional(),
  /**
   * Its parts, each as its Tasks row reads it, in the order they were filed
   * (INF-6805's plan, item 1). Absent on a task with none, and from an
   * older home.
   */
  parts: z.array(taskViewSchema).optional(),
  /**
   * The open work under its finished parts, each as its Tasks row reads it:
   * down each line from a finished part, the nearest open task. Its parts
   * sentence counts these beside its open parts, as its status word reads
   * them (INF-13436's plan). Absent when there is none, and from an older
   * home.
   */
  partsUnderFinished: z.array(taskViewSchema).optional(),
  liveValidation: liveValidationSummarySchema.optional(),
  /** Current policies, separate from dispatch and published delivery history. */
  policies: effectiveTaskPoliciesSchema.nullable().optional(),
  /**
   * Who answers its crewmate's decision cards, when it is not Ask me
   * (docs/fleet.md, "Decision cards"), and whether the task or its project
   * set it. Absent on Ask me, and from an older home.
   */
  decisionCards: z
    .object({ value: decisionCardsSchema, source: z.enum(["task", "project"]) })
    .optional(),
  /**
   * Where the task runs, once a computer that runs work is on the list:
   * where it started, or where it would start now. Absent otherwise, and
   * for a task that only ever runs on this Mac.
   */
  runsOn: taskRunsOnSchema.optional(),
  placement: placementSnapshotSchema.optional(),
  /**
   * The version of the home's personal instructions and skills the task's
   * newest conversation read, and the computer it read it on
   * (docs/personal-resources.md). Absent while none read them.
   */
  personal: personalReadSchema.optional(),
  intent: taskIntentViewSchema.nullable(),
  /** Dispatch-time care; current care lives in policies. */
  rigor: rigorSchema.nullable(),
  /**
   * What the host derived this task DELIVERS (Task B of the crew-posture
   * rationalization); null on a row shaped before the axis existed, which
   * shipped as a change.
   */
  deliverable: deliverableSchema.nullable(),
  /**
   * The task this work builds on, as the record names it (a key or an id),
   * and whether it holds - done or reported - derived at read, never
   * stored. Null when no basis was named.
   */
  basis: z.object({ ref: z.string(), verified: z.boolean() }).nullable(),
  /** Firstmate's declared reason for building without a plan, if any. */
  skippedPlanBecause: z.string().nullable(),
  /** The rendered brief the crewmate ran from. */
  brief: z.string(),
  /** The latest complete report; an answer given on a card reads as the card's words. */
  outcome: z.string().nullable(),
  /** The assigned model as the captain knows it ("GPT-6 Sol"); null when none. */
  modelLabel: z.string().nullable(),
  /**
   * Why the crewmate runs on that model, off its routing decision's typed
   * columns; absent when the task never routed or the record cannot say.
   */
  modelReason: modelReasonSchema.optional(),
  /**
   * How the routing decision behind that model compared it with the others
   * (INF-1714), as saved when it was made; absent before INF-1714 or when the
   * crewmate runs on another model than the decision chose.
   */
  modelChoice: modelChoiceSchema.optional(),
  /**
   * The reasoning the crewmate's session opened at on that model, as its
   * newest dispatch recorded it (FI3-439); absent when the record cannot say
   * or the crewmate has since moved to another model.
   */
  reasoning: reasoningSchema.optional(),
  /** Every card the task showed, open and past, newest first. */
  cards: z.array(taskCardRowSchema),
  /** The whole timeline, as recorded. */
  events: z.array(taskEventViewSchema),
  /** Where the task's saved reports hide a secret (docs/private-details.md, "Hidden secrets"). */
  hiddenInReports: z.array(reportSecretMarkSchema).optional(),
  /** The timeline condensed for reading (the record's Activity; the popup audit, A8). */
  activityLog: z.array(taskActivityRowSchema),
  /** Every retained source, including evidence, opened read-only from its exact reference. */
  timeline: z.array(timelineReadingSchema).optional(),
  /**
   * Where the task's time went, worked out at this read from the records the
   * app keeps (the Timeline tab, docs/task-record.md "Where a task's time
   * went"), with all of its wait before a start as Waiting in line: the
   * clock a view that does not know `splitTime` draws. Absent from an older
   * home.
   */
  time: unsplitTimeSchema.optional(),
  /**
   * The same time with that wait told apart: other work held it, it waited
   * for Start, or it stood in line. Beside `time` and not in it, since a
   * view refuses a clock with a lane it does not know. Absent from an older
   * home, where a view draws `time`.
   */
  splitTime: taskTimeSchema.optional(),
  /**
   * The last sentence the crewmate wrote in its session, with its time
   * (`CrewActions.said`): its Now line between its notes (INF-557). Absent
   * or null when it wrote none, or nothing reads its sessions.
   */
  said: taskActionLineSchema.nullable().optional(),
  /**
   * The latest plan the crewmate reported with a progress note (FI3-734):
   * the whole list as declared, with its time; null when it never sent one.
   */
  plan: taskPlanSchema.nullable(),
  /**
   * How a closed row closed: when, and the words recorded with the close
   * (a drop's reason) when there were any beyond the reason's own word, with
   * the fact they were worded from where the app wrote them (`noteSaid`).
   * A close as done adds the delivery facts it recorded (`facts`), and
   * `onWord` when the captain's own word asked it (INF-3169's plan, piece
   * 3); both are absent on any other close, and from an older home.
   */
  closing: z
    .object({
      at: z.number(),
      note: z.string().nullable(),
      noteSaid: saidSchema.optional(),
      facts: z.array(recordDeliveryFactSchema).optional(),
      onWord: z.literal(true).optional(),
    })
    .nullable(),
  /**
   * The newest failure or interruption in plain words (`plainProblem`, whose
   * sign-in reading is the one classifier's); null when there was none. The
   * raw error stays on the timeline.
   */
  problem: z.string().nullable(),
  /**
   * Why a gate holds open work and what ends the wait, in the captain's
   * words (`taskHoldWords`, src/shared/taskHold.ts), read from its gate and
   * its own ask; absent when no gate holds it, or the captain's own does.
   */
  hold: z.object({ title: z.string(), text: z.string() }).optional(),
  asks: z.array(taskAskViewSchema),
  /** The filing, in the open on the record. Absent when this row was not crew-filed. */
  filing: z
    .object({
      why: z.string(),
      originKey: z.string(),
      verdict: z.string().nullable(),
    })
    .optional(),
  /**
   * Retired (`task-detail-issue-retired.md`): a home with that change never
   * sends it, and a view draws nothing from it. It stays in the schema
   * because removing a field breaks the contract until the next major.
   */
  issue: z.object({ number: z.number().int().positive(), url: z.string() }).optional(),
  /** Present only while Drop task applies. The footer confirms these lists. */
  dropEffects: dropEffectsSchema.optional(),
  /**
   * The cards still asking the captain that go down unanswered with an open
   * task, oldest first, which Drop task's question names. Absent when none
   * does, and from an older home (`task-detail-open-questions.md`).
   */
  openQuestions: z.array(z.object({ id: z.string(), title: z.string() })).optional(),
  /**
   * The task's own browser on this Mac, as the captain reads it
   * (docs/task-browser.md, "The view"); absent while it never had one, and
   * on another computer.
   */
  browser: taskBrowserFactSchema.optional(),
  browserDisabled: z.literal(true).optional(),
});
/**
 * An interface, so declarations name it instead of writing out the record:
 * the IPC contract's inferred type would otherwise pass the length
 * TypeScript will serialize (TS7056).
 */
export interface TaskDetail extends z.infer<typeof taskDetailObject> {}
export const taskDetailSchema: z.ZodType<TaskDetail> = taskDetailObject;

/**
 * What changed between two boards: every board push after the first, at any
 * size, rides `inf:tasks:delta`; the first push and the first after rows
 * vanish ride `inf:tasks` whole. No size keeps a board whole: a whole board
 * of thirty rows is about 30 KiB, and a view on a slow link that takes it on
 * every write has its clicks wait behind it (#356). `baseSeq` is the seq of the board
 * the delta applies to; a client whose board carries any other seq has
 * missed a push and resyncs from `inf:tasks:board`. `projects` ride whole:
 * the index is one row per managed repo, and its counts move on most writes.
 */
export const taskBoardDeltaSchema = z.object({
  /** The seq the client's board must carry for this delta to apply. */
  baseSeq: z.number(),
  /** The seq the board carries after applying it. */
  seq: z.number(),
  at: z.number(),
  /** Rows new or changed since the base, whole. */
  upserts: z.array(taskViewSchema),
  removed: z.array(z.string()),
  projects: z.array(projectViewSchema),
  links: z.object({
    added: z.array(taskLinkViewSchema),
    removed: z.array(taskLinkViewSchema),
  }),
});
export type TaskBoardDelta = z.infer<typeof taskBoardDeltaSchema>;

/**
 * The board's canonical row order (creation, then id), which the core's
 * snapshot and a client's applied delta share so that the two are equal as
 * arrays, not only as sets.
 */
export function sortBoardTasks(tasks: readonly TaskView[]): TaskView[] {
  return [...tasks].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

function linkKey(link: TaskLinkView): string {
  return `${link.fromId} ${link.toId} ${link.type}`;
}

export function sortBoardLinks(links: readonly TaskLinkView[]): TaskLinkView[] {
  return [...links].sort((a, b) => linkKey(a).localeCompare(linkKey(b)));
}

/**
 * The delta from `prev` to `next`: by construction
 * `applyTaskBoardDelta(prev, diffTaskBoards(prev, next))` deep-equals
 * `next` (pinned in tasks.test.ts). A row is upserted when its serialized
 * view differs, so a derived-flag change with no write of its own (a
 * blocker closing, a card leaving the stack) travels like any other. A row
 * that is the same object on both boards is the same row, compared without
 * serializing it, and so is the edge array: a core that keeps an untouched
 * row's view between pushes (`TaskProtocol`'s row cache) pays here for the
 * rows it rebuilt, not for the board.
 */
export function diffTaskBoards(prev: TaskBoard, next: TaskBoard): TaskBoardDelta {
  const { upserts, removed } = diffTaskRows(prev.tasks, next.tasks);
  let added: TaskLinkView[] = [];
  let removedLinks: TaskLinkView[] = [];
  if (prev.links !== next.links) {
    const prevLinks = new Map(prev.links.map((link) => [linkKey(link), link]));
    const nextLinks = new Map(next.links.map((link) => [linkKey(link), link]));
    added = [...nextLinks.values()].filter((link) => !prevLinks.has(linkKey(link)));
    removedLinks = [...prevLinks.values()].filter((link) => !nextLinks.has(linkKey(link)));
  }
  return {
    baseSeq: prev.seq,
    seq: next.seq,
    at: next.at,
    upserts,
    removed,
    projects: next.projects,
    links: { added, removed: removedLinks },
  };
}

/**
 * Most pushes change a few rows in place, so both boards list the same ids in
 * the same order: rows are compared by position while they line up, and only
 * the rest, from the first row that moved, came or went, is looked up by id.
 */
function diffTaskRows(prev: readonly TaskView[], next: readonly TaskView[]) {
  const upserts: TaskView[] = [];
  const compare = (was: TaskView | undefined, task: TaskView) => {
    if (was === task) return;
    if (was === undefined || JSON.stringify(was) !== JSON.stringify(task)) upserts.push(task);
  };
  let at = 0;
  for (; at < next.length && prev[at]?.id === next[at]?.id; at++)
    compare(prev[at], next[at] as TaskView);
  const before = new Map(prev.slice(at).map((task) => [task.id, task]));
  for (const task of next.slice(at)) {
    compare(before.get(task.id), task);
    before.delete(task.id);
  }
  return { upserts, removed: [...before.keys()] };
}

/**
 * Applies a delta to the board a client holds. Returns the board unchanged
 * when the delta is older than it (a stale push), the next board when the
 * delta's base is the board's seq, and null on a gap - the one signal to
 * resync from a fresh snapshot rather than guess.
 */
export function applyTaskBoardDelta(board: TaskBoard, delta: TaskBoardDelta): TaskBoard | null {
  if (delta.seq <= board.seq) return board;
  if (delta.baseSeq !== board.seq) return null;
  const rows = new Map(board.tasks.map((task) => [task.id, task]));
  for (const id of delta.removed) rows.delete(id);
  for (const task of delta.upserts) rows.set(task.id, task);
  const links = new Map(board.links.map((link) => [linkKey(link), link]));
  for (const link of delta.links.removed) links.delete(linkKey(link));
  for (const link of delta.links.added) links.set(linkKey(link), link);
  const next: TaskBoard = {
    seq: delta.seq,
    at: delta.at,
    projects: delta.projects,
    tasks: sortBoardTasks([...rows.values()]),
    links: sortBoardLinks([...links.values()]),
  };
  // A board read without its closed rows stays so: a row the delta brings
  // back, or takes off the whole board, is no longer one it left out.
  if (board.closedLeftOut) {
    const gone = new Set([...delta.removed, ...delta.upserts.map((task) => task.id)]);
    const done: Record<string, string[]> = {};
    for (const [projectId, ids] of Object.entries(board.closedLeftOut.done)) {
      const left = ids.filter((id) => !gone.has(id));
      if (left.length > 0) done[projectId] = left;
    }
    next.closedLeftOut = { done };
  }
  return next;
}

/**
 * Whether a board delta may move what the record of task `id` shows
 * (`tasks.detail`): it adds or changes the record's own row, a row the held
 * record names (its parts, the open work under finished parts, its parent,
 * blockers, the tasks it blocks, its wait, its basis, its replacement, the
 * build a review reads, and each task that wrote a line of its Activity) or
 * a row directly under the record or one of those parts; it adds or
 * removes one of the record's links; or it takes any row off the board. The
 * record's own row carries what other rows decide of it (blocked, waits,
 * its parts' counts and status, its replacement), so a change elsewhere
 * that moves the record moves that row too. With no record held yet, every
 * delta may.
 *
 * A busy computer pushes the board about once a second, almost always for
 * other tasks, and each rebuild of a long record holds the home's main
 * thread for tens of milliseconds. A row leaves the board rarely, and the
 * delta names it by id alone where the record may name it by key.
 */
export function boardDeltaMovesRecord(
  delta: TaskBoardDelta,
  id: string,
  held:
    | Pick<
        TaskDetail,
        | "blockedBy"
        | "blocks"
        | "parts"
        | "partsUnderFinished"
        | "parentId"
        | "replacedBy"
        | "reviewOf"
        | "waitChain"
        | "basis"
        | "activityLog"
      >
    | undefined,
): boolean {
  if (!held || delta.removed.length > 0) return true;
  // A record names some rows by key (blockers, its replacement) and others by id, so a row matches by either.
  const named = new Set<string>([id, ...held.blockedBy, ...held.blocks]);
  const under = new Set<string>([id]);
  for (const part of [...(held.parts ?? []), ...(held.partsUnderFinished ?? [])]) {
    named.add(part.id);
    under.add(part.id);
  }
  for (const other of [
    held.parentId,
    held.replacedBy,
    held.reviewOf,
    held.waitChain?.on,
    held.waitChain?.end,
    held.basis?.ref,
  ])
    if (other) named.add(other);
  // A writer's line reads its title and its change's label and link.
  for (const row of held.activityLog) {
    for (const line of [row, ...(row.folded ?? [])]) if (line.from) named.add(line.from.id);
  }
  return (
    delta.upserts.some(
      (row) =>
        named.has(row.id) ||
        named.has(row.key) ||
        (row.parentId !== null && under.has(row.parentId)),
    ) ||
    [...delta.links.added, ...delta.links.removed].some(
      (link) => link.fromId === id || link.toId === id,
    )
  );
}

/**
 * Whether the open cards, pushed whole as `cards`, may have moved the record
 * of task `id` (`tasks.detail`) since `before`, the ones pushed last: one of
 * its own - filed under the task, or listed by the held record, as a decision
 * about it that names no task is - came, changed or left. A pushed card says
 * whether the captain saw it (`Card.seen`, `Card.currentUpdateSeen`), so a
 * sighting the record lists changes it too. With no record held or no
 * earlier push heard, every push may.
 *
 * Any card on the stack changing pushes them all, about once a minute on a
 * busy computer, almost always for another task's card.
 */
export function cardsMoveRecord(
  cards: readonly Card[],
  before: readonly Card[] | undefined,
  id: string,
  held: Pick<TaskDetail, "cards"> | undefined,
): boolean {
  if (!held || !before) return true;
  const listed = new Set(held.cards.map((card) => card.id));
  const own = (all: readonly Card[]) =>
    JSON.stringify(all.filter((card) => card.taskId === id || listed.has(card.id)));
  return own(cards) !== own(before);
}

/** Whether a card's thread, pushed as a line lands on it, is of a card the held record lists. */
export function threadMovesRecord(
  thread: CardThread,
  held: Pick<TaskDetail, "cards"> | undefined,
): boolean {
  return !held || held.cards.some((card) => card.id === thread.cardId);
}

/**
 * Whether a model response of task `taskId` - a turn's end, or a call that
 * carries its own usage - may move what the record of task `id` shows: its
 * family spend counts the task and every task under it (`familySpend`). A
 * task under it answers only while it is open, so with no open work under
 * the record held, only the record's own responses and those of the parts
 * it lists, whose last response can land after they close, move it. With
 * open work under it, or no record held yet, every response may.
 */
export function responseMovesRecord(
  taskId: string,
  id: string,
  held: Pick<TaskDetail, "parts" | "partsUnderFinished"> | undefined,
): boolean {
  if (!held || taskId === id) return true;
  const parts = held.parts ?? [];
  const underFinished = held.partsUnderFinished ?? [];
  return (
    underFinished.length > 0 ||
    parts.some((part) => part.id === taskId || part.status === "open" || part.status === "active")
  );
}

/**
 * How many rows Tasks lists under Done that `board` left out (`closedLeftOut`),
 * in one project or in all: zero on a whole board.
 */
export function closedLeftOutDone(
  board: Pick<TaskBoard, "closedLeftOut">,
  projectId?: string,
): number {
  const done = board.closedLeftOut?.done;
  if (!done) return 0;
  if (projectId !== undefined) return done[projectId]?.length ?? 0;
  let count = 0;
  for (const ids of Object.values(done)) count += ids.length;
  return count;
}
