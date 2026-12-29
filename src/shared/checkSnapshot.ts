import { z } from "zod";
import { BATCH_CHECK } from "./batches";
import type { FactDotState } from "./factDot";
import * as m from "./i18n/messages.generated.ts";
import { englishOf, type SaidPart, saidPart, saidTally } from "./i18n/said.ts";

/** Reported check states, shared by the forge reader and every displayed fact. */
export const checkStateSchema = z.enum([
  "success",
  "failure",
  "error",
  "cancelled",
  "timed_out",
  "action_required",
  "startup_failure",
  "stale",
  "skipped",
  "neutral",
  "pending",
]);
export type ForgeCheckState = z.infer<typeof checkStateSchema>;

const RED_STATES = new Set<ForgeCheckState>([
  "failure",
  "error",
  "cancelled",
  "timed_out",
  "action_required",
  "startup_failure",
  "stale",
]);
export function isRedCheckState(state: ForgeCheckState): boolean {
  return RED_STATES.has(state);
}

/**
 * One check in a reading. `neutral` is a finished check that neither passed
 * nor failed, such as a report bot's GitHub check run: it holds nothing, as
 * GitHub's required checks pass on success, skipped or neutral. `manual`
 * marks a check a person must start before it runs, such as a GitLab manual
 * job that blocks its pipeline: it holds the change until someone starts it,
 * and nothing finishes on its own for a wake to report. `failureAllowed`
 * marks a `neutral` check that failed or was cancelled where its project
 * allows it to fail, such as a GitLab job with `allow_failure`: it holds
 * nothing, as GitLab's own pipeline passes with it. `expected` marks a
 * check a rule on the base branch requires that has not reported at this
 * version (#1939); it is also `manual`, so it holds the same way, worded as
 * required and not reported. `queued` marks a `pending` check its CI has
 * not started: it waits in the CI's own queue, such as a GitHub Actions run
 * held by a concurrency group or a GitLab job waiting for a runner, since
 * `queuedAt`, the time the host created it (epoch ms). It is the host's
 * typed state, never a guess from how long the check took. `awaited` marks
 * a `pending` row for a workflow the version is expected to run and has no
 * run of yet: the app's own marker, never a check that ran.
 */
export const checkItemSchema = z.object({
  name: z.string(),
  state: checkStateSchema,
  manual: z.boolean().optional(),
  expected: z.boolean().optional(),
  failureAllowed: z.boolean().optional(),
  queued: z.literal(true).optional(),
  queuedAt: z.number().optional(),
  awaited: z.literal(true).optional(),
});
export type CheckItem = z.infer<typeof checkItemSchema>;

/** A `pending` check its CI has not started (`checkItemSchema`'s `queued`). */
export function waitsInQueue(item: { state: ForgeCheckState; queued?: boolean }): boolean {
  return item.state === "pending" && item.queued === true;
}

/**
 * Whether a reading's own run has not started: it has a pending check of
 * its own, and every one waits in its CI's queue. The batch check is the
 * app's marker, never part of the change's run, and a check waiting for a
 * person to start it is no run of the CI's.
 */
export function runNotStarted(
  items: readonly { name: string; state: ForgeCheckState; queued?: boolean; manual?: boolean }[],
): boolean {
  const pending = items.filter(
    (item) => item.state === "pending" && item.name !== BATCH_CHECK && item.manual !== true,
  );
  return pending.length > 0 && pending.every(waitsInQueue);
}

/** Since when a reading's run has waited in its CI's queue: its queued checks' earliest time. */
export function queuedSince(
  items: readonly { state: ForgeCheckState; queued?: boolean; queuedAt?: number }[],
): number | undefined {
  const times = items.flatMap((item) =>
    waitsInQueue(item) && item.queuedAt !== undefined ? [item.queuedAt] : [],
  );
  return times.length === 0 ? undefined : Math.min(...times);
}

/** What a check waiting in its CI's queue says, for the crew and in a person's language. */
export function checkQueuedWords(): string {
  return m.taskChecksWaitingInQueue();
}

export function waitsToStart(item: { manual?: boolean }): boolean {
  return item.manual === true;
}

export function failsAllowed(item: { failureAllowed?: boolean }): boolean {
  return item.failureAllowed === true;
}

export function checksWaitingToStart(items: readonly CheckItem[]): string[] {
  return items.filter(waitsToStart).map((item) => item.name);
}

/**
 * Whether a reading still has a check queued or running, or is incomplete:
 * the only reading whose finish the check watch waits for and wakes the
 * crewmate on (`./changeChecks.ts`). A held reading with nothing running -
 * a job waiting for a person, say - sends no wake.
 */
export function checksStillRunning(reading: {
  items: readonly { state: ForgeCheckState }[];
  complete?: boolean;
}): boolean {
  return reading.complete === false || reading.items.some((item) => item.state === "pending");
}

/** One current reading, not the crew's judgment or a second history. */
export const checkSnapshotSchema = z.object({
  headSha: z.string(),
  /**
   * The pull request the reading was of, as the reader named it (INF-1873):
   * the task's own, or one it selected to read. The change record binds the
   * reading to that pull request by this number, never by its head alone.
   */
  prNumber: z.number().int().positive().optional(),
  items: z.array(checkItemSchema),
  complete: z.boolean().optional(),
  /** Why part of this reading could not be obtained, not a sign-out inference. */
  problem: z.string().optional(),
  absenceDeclared: z.boolean(),
  /**
   * The host read the pull request as conflicting with its base at this
   * version (#544, #1757): it cannot merge, and GitHub starts no
   * `pull_request` workflow while it conflicts, so checks that passed are
   * not the pull request's whole reading and none may be coming.
   */
  conflict: z.literal(true).optional(),
});
export type CheckSnapshot = z.infer<typeof checkSnapshotSchema>;

/**
 * The default branch's newest run of each check that failed in a reading
 * (INF-1915 fix 1): the version of that branch it was read on, when, and the
 * state there of each check the reading found red, where that branch ran it.
 * Evidence about the failure's cause for the crew's diagnosis and the card,
 * never a merge input: the merge boundary does not read it. The completion
 * card's checks hold does (`checksFailingOnMain`): a failure that branch
 * fails too lets the card up at once, stated from this fact.
 */
export const mainCheckEvidenceSchema = z.object({
  sha: z.string(),
  at: z.number(),
  items: z.array(z.object({ name: z.string(), state: checkStateSchema })),
});
export type MainCheckEvidence = z.infer<typeof mainCheckEvidenceSchema>;
const STATE_WORDS: Record<ForgeCheckState, string> = {
  success: "passed",
  failure: "failed",
  error: "error",
  cancelled: "cancelled",
  timed_out: "timed out",
  action_required: "needs a decision",
  startup_failure: "did not start",
  stale: "out of date",
  skipped: "skipped",
  neutral: "neutral",
  pending: "running",
};

export const CHECK_WAITING_TO_START_WORDS = "waiting to be started";

/** A required check that has not reported, in the crew's words; a person reads the catalog's. */
// i18n-exempt: served to the crew; a person reads `m.taskChecksRequiredNotReported`
export const CHECK_REQUIRED_NOT_REPORTED_WORDS = "required, not reported";

export const CHECK_FAILURE_ALLOWED_WORDS = "allowed to fail";

/**
 * What a reading says of the batch check while the change waits for its
 * batch: the app's own marker, never one of the change's checks running.
 */
export function checksWaitingForBatchWords(): string {
  return m.taskChecksWaitingForBatch();
}

/**
 * Whether the batch check is the reading's only check still queued or
 * running: the change waits for its batch, with nothing of its own running.
 */
function waitsOnlyForBatch(items: readonly { name: string; state: ForgeCheckState }[]): boolean {
  const pending = items.filter((item) => item.state === "pending");
  return pending.length > 0 && pending.every((item) => item.name === BATCH_CHECK);
}

export const CHECKS_NOT_REPORTED_WORDS = "none reported";
export const CHECKS_ABSENT_WORDS = "no checks";
/** What the checks say when the app could not read them all; the task card adds the reason. */
export const CHECKS_UNREADABLE_WORDS = "cannot read all checks";
/** What the checks say when the reading came back incomplete with no reason. */
export const CHECKS_INCOMPLETE_WORDS = "reading incomplete";
/** What the checks say of a pull request its host reads as conflicting with its base. */
// i18n-exempt: the crew's words for a reading; a person reads taskChecksConflict
export const CHECKS_CONFLICT_WORDS = "conflicts with newer work";

/**
 * Whether a reading shows no check that ran (INF-3915): no check at all, or
 * only skipped ones. Right after a pull request opens, the host may list a
 * job that skips on that event before the jobs that run have registered, so
 * such a reading is still pending until the crew declares the absence of
 * checks at that version, exactly as an empty one is.
 */
export function noCheckRan(items: readonly { state: ForgeCheckState }[]): boolean {
  return items.every((item) => item.state === "skipped");
}

/**
 * The checks of a reading that ran where the project lives, any one of which
 * ends the project's record that it runs no pull request checks
 * (docs/forge.md, "A project with no checks"): a skipped check did not run,
 * a required check that has not reported (`expected`) did not either, nor
 * did a workflow still waited for (`awaited`), and the batch check is the app's own, by its name or an earlier queue's.
 */
export function checksThatRan<
  T extends { name: string; state: ForgeCheckState; expected?: boolean; awaited?: boolean },
>(items: readonly T[]): T[] {
  return items.filter(
    (item) =>
      item.state !== "skipped" &&
      item.expected !== true &&
      item.awaited !== true &&
      item.name !== BATCH_CHECK &&
      !item.name.startsWith(`${BATCH_CHECK} [`),
  );
}

/**
 * Whether all a reading still waits for is a workflow run its host has not
 * created (`awaited`): nothing at the version is running, so a conflict there
 * is why none will come (#544).
 */
export function waitsOnlyForRuns(
  items: readonly { state: ForgeCheckState; awaited?: boolean }[],
): boolean {
  const pending = items.filter((item) => item.state === "pending");
  return pending.length > 0 && pending.every((item) => item.awaited === true);
}

/** Display-only tally of reported facts; never a readiness or merge decision. */
export function checkSnapshotSummary(reading: CheckSnapshot): {
  overall: "green" | "red" | "pending" | "none";
  words: string;
  dot: FactDotState;
  problem?: string;
} {
  const problem = reading.problem ? { problem: reading.problem } : {};
  const incomplete = reading.complete === false || Boolean(reading.problem);
  const words = tallyOf(reading)
    .map((item) => item.words)
    .join(" · ");
  if (reading.items.length === 0) {
    if (reading.conflict) return { ...problem, overall: "pending", words, dot: "warn" };
    const absent = reading.absenceDeclared && !incomplete;
    return {
      ...problem,
      overall: absent ? "none" : "pending",
      words,
      dot: absent ? "idle" : reading.problem ? "warn" : "running",
    };
  }
  if (reading.items.some((check) => isRedCheckState(check.state)))
    return { ...problem, overall: "red", words, dot: "failed" };
  // A conflict never reads passed (#544): the checks GitHub could not start
  // are missing from the reading, and the host would refuse the merge.
  if (reading.conflict) return { ...problem, overall: "pending", words, dot: "warn" };
  if (incomplete || reading.items.some((check) => check.state === "pending"))
    return {
      ...problem,
      overall: "pending",
      words,
      dot: reading.problem
        ? "warn"
        : !incomplete && waitsOnlyForBatch(reading.items)
          ? "idle"
          : "running",
    };
  // A check a person must start holds, with nothing running for a wake;
  // a finished neutral one does not (`checkItemSchema`).
  if (reading.items.some(waitsToStart)) return { overall: "pending", words, dot: "warn" };
  if (noCheckRan(reading.items) && !reading.absenceDeclared)
    return { overall: "pending", words, dot: "running" };
  return { overall: "green", words, dot: "ok" };
}

/**
 * The tally a reading's words list, in order, each item as the crew reads it
 * (`words`) and as a fact a person's window words in its own language
 * (`said`): the batch check's marker, a count of each state, and what kept
 * the reading from being whole; a reading with no checks says why instead.
 */
function tallyOf(reading: CheckSnapshot): { words: string; said: SaidPart }[] {
  const incomplete = reading.complete === false || Boolean(reading.problem);
  const unknown = reading.problem
    ? {
        words: `${CHECKS_UNREADABLE_WORDS}: ${reading.problem}`,
        said: saidPart("taskChecksUnreadable", { problem: reading.problem }),
      }
    : { words: CHECKS_INCOMPLETE_WORDS, said: saidPart("taskChecksIncomplete") };
  // The conflict leads: it is what holds the change, whatever the checks read.
  const conflict = reading.conflict
    ? [{ words: CHECKS_CONFLICT_WORDS, said: saidPart("taskChecksConflict") }]
    : [];
  if (reading.items.length === 0) {
    if (conflict.length > 0) return incomplete ? [...conflict, unknown] : conflict;
    if (reading.absenceDeclared && !incomplete)
      return [{ words: CHECKS_ABSENT_WORDS, said: saidPart("taskChecksNone") }];
    if (incomplete) return [unknown];
    return [{ words: CHECKS_NOT_REPORTED_WORDS, said: saidPart("taskChecksNoneReported") }];
  }
  // The batch check waiting in line is counted apart, ahead of the change's
  // own checks, so its marker never reads as a check running (INF-11418).
  const waiting = reading.items.some(
    (check) => check.name === BATCH_CHECK && check.state === "pending",
  );
  const counted = waiting
    ? reading.items.filter((check) => check.name !== BATCH_CHECK)
    : reading.items;
  const counts = new Map<string, { count: number; said: StateSaid }>();
  for (const check of counted) {
    const word = itemWords(check);
    const known = counts.get(word);
    counts.set(word, { count: (known?.count ?? 0) + 1, said: known?.said ?? itemSaid(check) });
  }
  return [
    ...conflict,
    ...(waiting
      ? [{ words: checksWaitingForBatchWords(), said: saidPart("taskChecksWaitingForBatch") }]
      : []),
    ...[...counts].map(([word, { count, said }]) =>
      // A reading of one check names its state alone.
      reading.items.length === 1
        ? { words: word, said: said.one() }
        : { words: `${count} ${word}`, said: said.counted(count) },
    ),
    ...(incomplete ? [unknown] : []),
  ];
}

/**
 * A reading's tally as one fact (`saidTally`), worded where it is shown:
 * the same items `checkSnapshotSummary`'s words list, so its English is
 * those words whenever the process that read it speaks English.
 */
export function checkSnapshotTally(reading: CheckSnapshot): SaidPart {
  return saidTally(tallyOf(reading).map((item) => item.said));
}

function itemWords(check: {
  state: ForgeCheckState;
  queued?: boolean;
  manual?: boolean;
  expected?: boolean;
  failureAllowed?: boolean;
}): string {
  if (check.expected === true) return m.taskChecksRequiredNotReported();
  if (waitsToStart(check)) return CHECK_WAITING_TO_START_WORDS;
  if (failsAllowed(check)) return CHECK_FAILURE_ALLOWED_WORDS;
  if (waitsInQueue(check)) return checkQueuedWords();
  return STATE_WORDS[check.state];
}

/** A state's words as a person reads them: alone, for a reading of one check, or counted. */
type StateSaid = { one: () => SaidPart; counted: (count: number) => SaidPart };

const STATE_SAID: Record<ForgeCheckState, StateSaid> = {
  success: {
    one: () => saidPart("taskChecksPassed"),
    counted: (count) => saidPart("taskChecksPassedCount", { count }),
  },
  failure: {
    one: () => saidPart("taskChecksFailed"),
    counted: (count) => saidPart("taskChecksFailedCount", { count }),
  },
  error: {
    one: () => saidPart("taskChecksError"),
    counted: (count) => saidPart("taskChecksErrorCount", { count }),
  },
  cancelled: {
    one: () => saidPart("taskChecksCancelled"),
    counted: (count) => saidPart("taskChecksCancelledCount", { count }),
  },
  timed_out: {
    one: () => saidPart("taskChecksTimedOut"),
    counted: (count) => saidPart("taskChecksTimedOutCount", { count }),
  },
  action_required: {
    one: () => saidPart("taskChecksNeedsDecision"),
    counted: (count) => saidPart("taskChecksNeedsDecisionCount", { count }),
  },
  startup_failure: {
    one: () => saidPart("taskChecksDidNotStart"),
    counted: (count) => saidPart("taskChecksDidNotStartCount", { count }),
  },
  stale: {
    one: () => saidPart("taskChecksOutOfDate"),
    counted: (count) => saidPart("taskChecksOutOfDateCount", { count }),
  },
  skipped: {
    one: () => saidPart("taskChecksSkipped"),
    counted: (count) => saidPart("taskChecksSkippedCount", { count }),
  },
  neutral: {
    one: () => saidPart("taskChecksNeutral"),
    counted: (count) => saidPart("taskChecksNeutralCount", { count }),
  },
  pending: {
    one: () => saidPart("taskChecksRunning"),
    counted: (count) => saidPart("taskChecksRunningCount", { count }),
  },
};

const REQUIRED_SAID: StateSaid = {
  one: () => saidPart("taskChecksRequiredNotReported"),
  counted: (count) => saidPart("taskChecksRequiredNotReportedCount", { count }),
};
const QUEUED_SAID: StateSaid = {
  one: () => saidPart("taskChecksWaitingInQueue"),
  counted: (count) => saidPart("taskChecksWaitingInQueueCount", { count }),
};

const WAITING_TO_START_SAID: StateSaid = {
  one: () => saidPart("taskChecksWaitingToStart"),
  counted: (count) => saidPart("taskChecksWaitingToStartCount", { count }),
};
const FAILURE_ALLOWED_SAID: StateSaid = {
  one: () => saidPart("taskChecksAllowedToFail"),
  counted: (count) => saidPart("taskChecksAllowedToFailCount", { count }),
};

/** `itemWords` as a fact, case for case. */
function itemSaid(check: Parameters<typeof itemWords>[0]): StateSaid {
  if (check.expected === true) return REQUIRED_SAID;
  if (waitsToStart(check)) return WAITING_TO_START_SAID;
  if (failsAllowed(check)) return FAILURE_ALLOWED_SAID;
  if (waitsInQueue(check)) return QUEUED_SAID;
  return STATE_SAID[check.state];
}

/**
 * The checks as one state, as the hover preview says them (INF-2528, the
 * captain's direction B): `running`, `passed`, `failed`. The counts and a
 * refusal's reason are the task card's (`checkSnapshotSummary`).
 */
export function checkSnapshotState(reading: CheckSnapshot): string {
  return stateOf(reading).words;
}

/**
 * `checkSnapshotState` as a fact a person's window words in its own
 * language, case for case, as a merge card's strip shows it.
 */
export function checkSnapshotStateSaid(reading: CheckSnapshot): SaidPart {
  return stateOf(reading).said;
}

function stateOf(reading: CheckSnapshot): { words: string; said: SaidPart } {
  const { overall } = checkSnapshotSummary(reading);
  const of = (state: ForgeCheckState) => ({
    words: STATE_WORDS[state],
    said: STATE_SAID[state].one(),
  });
  if (overall === "red") return of("failure");
  if (reading.conflict)
    return { words: m.taskChecksConflict(), said: saidPart("taskChecksConflict") };
  if (reading.problem)
    return { words: CHECKS_UNREADABLE_WORDS, said: saidPart("taskChecksCannotReadAll") };
  if (reading.items.length === 0) {
    // A reading with no checks tallies one item, which says why.
    const [why] = tallyOf(reading);
    if (why) return why;
  }
  // Only skipped checks never read passed, even once declared (INF-3915).
  if (noCheckRan(reading.items) && reading.complete !== false) return of("skipped");
  if (overall === "green") return of("success");
  if (reading.complete !== false && waitsOnlyForBatch(reading.items))
    return { words: checksWaitingForBatchWords(), said: saidPart("taskChecksWaitingForBatch") };
  if (runNotStarted(reading.items)) return { words: checkQueuedWords(), said: QUEUED_SAID.one() };
  if (reading.items.some((check) => check.state === "pending")) return of("pending");
  if (reading.complete === false)
    return { words: CHECKS_INCOMPLETE_WORDS, said: saidPart("taskChecksIncomplete") };
  if (reading.items.every((check) => !waitsToStart(check) || check.expected === true))
    return { words: m.taskChecksRequiredNotReported(), said: REQUIRED_SAID.one() };
  return { words: CHECK_WAITING_TO_START_WORDS, said: WAITING_TO_START_SAID.one() };
}

/**
 * A reading of the change's own checks (INF-3208): every check but the
 * batch check, which says where the change stands in its batch, not how its
 * own checks ran. The merge card counts these in its Checks cell and shows
 * the batch check in its Batch check cell.
 */
export function ownChecks(reading: CheckSnapshot): CheckSnapshot {
  if (!reading.items.some((item) => item.name === BATCH_CHECK)) return reading;
  return { ...reading, items: reading.items.filter((item) => item.name !== BATCH_CHECK) };
}

/**
 * How the batch check stands in the reading of `head`, beside the change's
 * own checks (INF-3208): `failed` when the batch failed the version or left
 * it out, and `alone` when that is the reading's only failure, every own
 * check passed, skipped or finished neutral. Undefined when the reading of that
 * version carries no failed batch check.
 */
export function failedBatch(
  delivery: { checks?: CheckSnapshot } | null | undefined,
  head: string,
): { alone: boolean } | undefined {
  const reading = delivery?.checks;
  if (reading?.headSha !== head) return undefined;
  const batch = reading.items.find((item) => item.name === BATCH_CHECK);
  if (!batch || !isRedCheckState(batch.state)) return undefined;
  const own = ownChecks(reading).items;
  return {
    alone:
      reading.complete !== false &&
      !reading.problem &&
      own.every(
        (item) =>
          (item.state === "success" || item.state === "skipped" || item.state === "neutral") &&
          !waitsToStart(item),
      ),
  };
}

const CHECKS_OTHER_VERSION_SAID = saidPart("taskChecksOtherVersion");
export const CHECKS_OTHER_VERSION_WORDS = englishOf(CHECKS_OTHER_VERSION_SAID);

/** A cached reading never describes a different version. */
export function currentCheckSummary(delivery: {
  checks?: CheckSnapshot;
  headSha?: string;
}): ReturnType<typeof checkSnapshotSummary> | undefined {
  const reading = delivery.checks;
  if (!reading) return undefined;
  if (delivery.headSha && delivery.headSha !== reading.headSha)
    return { overall: "pending", words: CHECKS_OTHER_VERSION_WORDS, dot: "idle" };
  return checkSnapshotSummary(reading);
}

/**
 * `currentCheckSummary`'s words as a fact a person's window words in its own
 * language: the reading's tally, or that it is of another version.
 */
export function currentCheckTally(delivery: {
  checks?: CheckSnapshot;
  headSha?: string;
}): SaidPart | undefined {
  const reading = delivery.checks;
  if (!reading) return undefined;
  if (delivery.headSha && delivery.headSha !== reading.headSha) return CHECKS_OTHER_VERSION_SAID;
  return checkSnapshotTally(reading);
}

/**
 * The checks as one state for the change's current version
 * (`checkSnapshotState`): a reading of another version says so, as
 * `currentCheckSummary` does, never that version's result (INF-2538).
 */
export function currentCheckState(delivery: {
  checks?: CheckSnapshot;
  headSha?: string;
}): string | undefined {
  const reading = delivery.checks;
  if (!reading) return undefined;
  if (delivery.headSha && delivery.headSha !== reading.headSha) return CHECKS_OTHER_VERSION_WORDS;
  return checkSnapshotState(reading);
}

/** `currentCheckState` as a fact a person's window words in its own language. */
export function currentCheckStateSaid(delivery: {
  checks?: CheckSnapshot;
  headSha?: string;
}): SaidPart | undefined {
  const reading = delivery.checks;
  if (!reading) return undefined;
  if (delivery.headSha && delivery.headSha !== reading.headSha) return CHECKS_OTHER_VERSION_SAID;
  return checkSnapshotStateSaid(reading);
}

/** Existing merge-check status from facts, not a separate judgment of the work. */
export function currentCheckStatus(
  delivery:
    | {
        ci?: "green" | "red" | "pending" | "no-pr" | "merged";
        checks?: CheckSnapshot;
        headSha?: string;
      }
    | null
    | undefined,
): "green" | "red" | "pending" | "no-pr" | "merged" | undefined {
  if (!delivery) return undefined;
  if (delivery.ci === "no-pr" || delivery.ci === "merged") return delivery.ci;
  const summary = currentCheckSummary(delivery);
  // Declared absence satisfies the check condition; the visible fact remains "no checks".
  return summary ? (summary.overall === "none" ? "green" : summary.overall) : delivery.ci;
}

/**
 * The checks the current reading found red whose newest run on the default
 * branch failed too (INF-1915 fix 1): read from the recorded evidence, only
 * while the reading and the evidence are both of the current version. Names,
 * never a judgment: the card states the fact and the captain decides.
 */
export function checksFailingOnMain(delivery: {
  headSha?: string;
  checks?: CheckSnapshot;
  mainChecks?: MainCheckEvidence & { head: string };
}): string[] {
  const { headSha, checks, mainChecks } = delivery;
  if (!headSha || checks?.headSha !== headSha || mainChecks?.head !== headSha) return [];
  const onMain = new Set(
    mainChecks.items.filter((item) => isRedCheckState(item.state)).map((item) => item.name),
  );
  return [
    ...new Set(
      checks.items
        .filter((item) => isRedCheckState(item.state) && onMain.has(item.name))
        .map((item) => item.name),
    ),
  ];
}

/**
 * Whether every check the current reading found red fails on the default
 * branch too: the one fact that lets a merge card up at once on failed checks
 * without the crew's diagnosis (INF-1915 fix 1). False with no failure.
 */
export function everyFailureOnMain(delivery: {
  headSha?: string;
  checks?: CheckSnapshot;
  mainChecks?: MainCheckEvidence & { head: string };
}): boolean {
  const { headSha, checks } = delivery;
  if (!headSha || checks?.headSha !== headSha) return false;
  const failed = new Set(
    checks.items.filter((item) => isRedCheckState(item.state)).map((item) => item.name),
  );
  if (failed.size === 0) return false;
  const onMain = new Set(checksFailingOnMain(delivery));
  return [...failed].every((name) => onMain.has(name));
}
