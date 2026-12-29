import type { BatchHold, OpenBatch } from "./batches.ts";

/**
 * Who has a held batch's next step (docs/forge.md, "A held batch"), by the
 * facts the app holds: the crew while something moves the batch - its
 * recorded repair, or a batch of one's own crewmate, works or waits on
 * something that ends by itself, a check of it still runs, or a declared fix
 * joins at the next pass - or a rerun declaration names every check the hold
 * names now; the captain while that repair's task waits on a card of theirs,
 * or a setting where the project lives refuses the merge; a rule there; no
 * one while no repair is recorded or it closed; and `stalled` while a repair
 * is recorded but nothing moves the batch, which draws as no one. Each state
 * draws its own words in the Batches panel and Settings, and only the
 * captain's, no one's and stalled offer the by-hand answers first. The
 * Batches panel keeps a copy (`holdState` in its `words.ts`), since a panel
 * imports only its own files; a test holds the two equal.
 */
export type BatchHoldState =
  | "repairing"
  | "own"
  | "fixing"
  | "sent-back"
  | "passed"
  | "approve"
  | "card"
  | "setting"
  | "rule"
  | "none"
  | "stalled";

/** The facts `batchHoldState` reads. */
export type BatchHoldFacts = {
  reason: BatchHold["reason"];
  /** The checks the hold names now (`BatchHold.checks`). */
  checks: readonly string[];
  /** The hold's repair (`batchRepairOf`), or null. */
  repair: { own: boolean; fixing: boolean } | null;
  /** It waits for that repair's fix after changes were sent back. */
  awaitsFix: boolean;
  /** The checks its repair's rerun declaration names at its version (`OpenBatch.passed`), or null. */
  passed: readonly string[] | null;
  /**
   * A check still runs at the commit the app reads (`checksReading`): its
   * version, its declared fix's early run's commit, or, while it waits for
   * its fix, whatever its pull request carries; or the app has not read
   * them yet, as after a restart, when it cannot say none runs.
   */
  checksRun: boolean;
  /** A declared fix joins it at the next pass (`awaitedJoins`). */
  fixJoins: boolean;
  /**
   * A review, or repair assessment, of the repair's task is at work - running or starting -
   * or has a card up: the repair waits on it. An idle review kept for proof moves nothing.
   */
  reviewing: boolean;
  /**
   * The repair's task as the board lists it, or null before the board was
   * read, when the app cannot say it stopped: its status, its crewmate's
   * activity, whether it waits on something that ends by itself (`waiting`:
   * a watched run or checks, background work, another task, a scheduled
   * continuation or an allowance reset, never the captain's decision or
   * Start), the card it waits on and whether that card merges, which for a
   * repair is its fix waiting for approval. The board lists every open
   * task, so a repair it no longer lists reads as closed.
   */
  task: {
    status: string;
    activity: string | null;
    waiting: boolean;
    waitingCardId: string | null;
    waitingCardMerges?: boolean;
  } | null;
};

/** Who has a held batch's next step, and which words say it. */
export function batchHoldState(facts: BatchHoldFacts): BatchHoldState {
  if (facts.reason === "merge-way") return "setting";
  if (facts.reason === "rules") return "rule";
  const declared = facts.passed;
  if (declared && facts.checks.every((check) => declared.includes(check))) return "passed";
  const { repair, task } = facts;
  if (!repair || task?.status === "done" || task?.status === "dropped") return "none";
  if (task?.waitingCardId) return task.waitingCardMerges ? "approve" : "card";
  const works =
    task === null ||
    task.waiting ||
    facts.reviewing ||
    (task.status === "active" && (task.activity === "running" || task.activity === "starting"));
  if (!works && !facts.checksRun && !facts.fixJoins) return "stalled";
  if (facts.awaitsFix) return "sent-back";
  if (repair.fixing) return "fixing";
  return repair.own ? "own" : "repairing";
}

/** The standing waits on a task's board row that end by themselves, so its crewmate is waiting, not stopped. */
export function waitsByItself(waits: readonly { kind: string }[] | undefined): boolean {
  return (waits ?? []).some((wait) => wait.kind !== "decision" && wait.kind !== "backlog");
}

/** What `batchHoldFactsOf` reads of an open batch in `batches.list`; `checks` null while unread. */
export type BatchHoldOpen = {
  repair: {
    taskId: string;
    own: boolean;
    fixing: boolean;
    review?: { taskId: string } | null;
  } | null;
  awaitsFix: boolean;
  passed: boolean;
  passedChecks?: readonly string[];
  fixJoins?: boolean;
  checks: { running: number } | null;
};

/** The board row facts `batchHoldFactsOf` reads of a held batch's repair. */
export type BatchHoldRow = {
  id: string;
  status: string;
  activity: string | null;
  waits?: readonly { kind: string }[];
  waitingCardId: string | null;
  waitingCardMerges?: true;
};

/**
 * The facts `batchHoldState` reads, from a held open batch as `batches.list`
 * gives it and the board's open rows, or null before the board is read. A
 * declaration from an older home names no checks: it answers the hold's. The
 * repair's open review moves it only while at work, waiting on something that
 * ends by itself, or with a card up: an idle review kept for proof, or one the
 * board does not list, moves nothing. The
 * Batches panel keeps a copy (`holdFactsOf` in its `words.ts`); a test holds
 * the two equal.
 */
export function batchHoldFactsOf(
  open: BatchHoldOpen,
  hold: { reason: BatchHoldFacts["reason"]; checks: readonly string[] },
  rows: readonly BatchHoldRow[] | null,
): BatchHoldFacts {
  const repair = open.repair;
  const row = repair ? rows?.find((task) => task.id === repair.taskId) : undefined;
  const review = repair?.review;
  const reviewRow = review ? rows?.find((task) => task.id === review.taskId) : undefined;
  return {
    reason: hold.reason,
    checks: hold.checks,
    repair: repair ? { own: repair.own, fixing: repair.fixing } : null,
    awaitsFix: open.awaitsFix,
    passed: open.passed ? (open.passedChecks ?? hold.checks) : null,
    checksRun: open.checks === null || open.checks.running > 0,
    fixJoins: open.fixJoins === true,
    reviewing:
      reviewRow !== undefined &&
      (reviewRow.waitingCardId !== null ||
        waitsByItself(reviewRow.waits) ||
        (reviewRow.status === "active" &&
          (reviewRow.activity === "running" || reviewRow.activity === "starting"))),
    task: row
      ? {
          status: row.status,
          activity: row.activity,
          waiting: waitsByItself(row.waits),
          waitingCardId: row.waitingCardId,
          ...(row.waitingCardMerges ? { waitingCardMerges: true } : {}),
        }
      : rows && repair
        ? { status: "done", activity: null, waiting: false, waitingCardId: null }
        : null,
  };
}

/** Whether the crew has a held batch's next step: nothing is asked of the captain. */
export function crewHolds(state: BatchHoldState): boolean {
  return (
    state === "repairing" ||
    state === "own" ||
    state === "fixing" ||
    state === "sent-back" ||
    state === "passed"
  );
}

/**
 * What happens next to a change left out of its batch, and who has it
 * (docs/forge.md, "The Batches panel"). The first that holds wins: the
 * captain while its task waits on a merge card (`merge`) or another card of
 * theirs (`answer`); nothing needed while its kept approval carries to a
 * newer version whose checks run (`rejoins`); the crew while its crewmate
 * works (`rebuilding`), a review of it is open (`review`) or the app watches
 * its checks or a run for its crewmate (`checks`); nothing needed while it
 * waits on a change ahead (`after`) or merges alone (`alone`); its crewmate
 * while its task is still open with none of these (`idle`); and no one once
 * its task closed or the board does not list it. A carried approval comes
 * before the crew because an open review never holds its merge. The Batches
 * panel keeps a copy (`leftOutNext` in its `words.ts`), since a panel
 * imports only its own files; a test holds the two equal.
 */
export type LeftOutNext =
  | "merge"
  | "answer"
  | "rejoins"
  | "rebuilding"
  | "review"
  | "checks"
  | "after"
  | "alone"
  | "idle"
  | "none";

/** The facts `leftOutNext` reads. */
export type LeftOutFacts = {
  /** The left-out entry's own facts, as `batches.list` gives them. */
  rejoins: boolean;
  review: boolean;
  ahead: boolean;
  alone: boolean;
  /** Its task as the board lists it, or null when the board does not list it. */
  task: {
    status: string;
    activity: string | null;
    waitingCardId: string | null;
    waitingCardMerges?: boolean;
    /** Its row's standing waits hold a `checks` or `run` wait; absent on an older home. */
    checks?: boolean;
  } | null;
};

/** What happens next to a change left out of its batch. */
export function leftOutNext(facts: LeftOutFacts): LeftOutNext {
  const { task } = facts;
  if (task?.waitingCardId) return task.waitingCardMerges ? "merge" : "answer";
  if (facts.rejoins) return "rejoins";
  if (task?.status === "active" && (task.activity === "running" || task.activity === "starting"))
    return "rebuilding";
  if (facts.review) return "review";
  if (task?.status === "active" && task.checks) return "checks";
  if (facts.ahead) return "after";
  if (facts.alone) return "alone";
  if (task?.status === "active" || task?.status === "open") return "idle";
  return "none";
}

/**
 * The task repairing an open batch's hold: the one recorded as its repair
 * (`OpenBatch.repair`), or, for a batch of one held on its checks, that
 * change's own crewmate (`own`); `fixing` when it declared its change the
 * hold's fix. Undefined with neither, or while the batch is not held.
 */
export function batchRepairOf(
  open: OpenBatch,
  fixes: readonly string[] | undefined,
): { taskId: string; own: boolean; fixing: boolean } | undefined {
  if (!open.hold) return undefined;
  const only = open.members.length === 1 ? open.members[0]?.taskId : undefined;
  const taskId = open.repair ?? (open.hold.reason === "checks" ? only : undefined);
  if (!taskId) return undefined;
  return { taskId, own: taskId === only, fixing: (fixes ?? []).includes(taskId) };
}
