import {
  checkSnapshotSummary,
  type ForgeCheckState,
  isRedCheckState,
  ownChecks,
  queuedSince,
  runNotStarted,
} from "./checkSnapshot";
import { formatTime } from "./i18n/format.ts";
import { englishOf, type Said, type SaidPart, said, saidPart } from "./i18n/said.ts";
import { relativeAge } from "./relativeAge";
import type { RunChecks, TaskDeliveryView } from "./tasks";

/**
 * How long a version's checks have run, or took (INF-587): from the host's
 * own start of the first check, to now while they run, to the last check's
 * finish once they pass, or to the first failure's once they fail. The
 * checks cell says it beside the state word: `running for 15m`,
 * `passed in 14m`, `failed after 9m`. A run its CI has not started counts
 * from when the CI took it: `waiting in its CI's queue for 40m`.
 */
export type ChecksSpan = {
  startedAt: number;
  /** Null while the checks run. */
  finishedAt: number | null;
  /** The word that joins the state to the duration. */
  joint: "for" | "in" | "after";
};

export function checksSpanOf(
  delivery: Pick<TaskDeliveryView, "ci" | "checks" | "headSha" | "ciStartedAt" | "ciFinishedAt">,
): ChecksSpan | null {
  if (delivery.checks && delivery.headSha && delivery.checks.headSha !== delivery.headSha)
    return null;
  // INF-1555 F21: unreadable is not elapsed work, even with an older check's start.
  if (delivery.checks?.problem) return null;
  const { ciStartedAt: startedAt, ciFinishedAt: finishedAt } = delivery;
  // The span times the change's own checks: a change waiting for its batch
  // keeps no running time for the batch check (INF-11418).
  const ci = delivery.checks
    ? checkSnapshotSummary(ownChecks(delivery.checks)).overall
    : delivery.ci;
  const own = delivery.checks ? ownChecks(delivery.checks).items : [];
  const queuedAt = runNotStarted(own) ? queuedSince(own) : undefined;
  if (ci === "pending" && queuedAt !== undefined)
    return { startedAt: queuedAt, finishedAt: null, joint: "for" };
  if (startedAt === undefined) return null;
  if (ci === "pending") return { startedAt, finishedAt: null, joint: "for" };
  if (finishedAt === undefined) return null;
  if (ci === "green") return { startedAt, finishedAt, joint: "in" };
  if (ci === "red") return { startedAt, finishedAt, joint: "after" };
  return null;
}

/**
 * When a version's checks started and finished, by the host's own times
 * (INF-587): the first check's start; once green the last check's finish,
 * once red the first failure's. Both keys are always written, so a reading
 * without them clears an earlier version's times.
 */
export function checksTimes(
  overall: string,
  items: readonly { state: ForgeCheckState; startedAt?: number; finishedAt?: number }[],
): { ciStartedAt: number | undefined; ciFinishedAt: number | undefined } {
  const starts = items.flatMap((item) => (item.startedAt === undefined ? [] : [item.startedAt]));
  if (starts.length === 0) return { ciStartedAt: undefined, ciFinishedAt: undefined };
  const ends = (from: typeof items) =>
    from.flatMap((item) => (item.finishedAt === undefined ? [] : [item.finishedAt]));
  const finished =
    overall === "green"
      ? ends(items)
      : overall === "red"
        ? ends(items.filter((item) => isRedCheckState(item.state)))
        : [];
  return {
    ciStartedAt: Math.min(...starts),
    ciFinishedAt:
      finished.length === 0
        ? undefined
        : overall === "green"
          ? Math.max(...finished)
          : Math.min(...finished),
  };
}

/** A hand-started run's span (INF-594): from the host's start, to its end once it ended. */
export function runChecksSpanOf(run: RunChecks): ChecksSpan | null {
  const { startedAt, finishedAt } = run;
  if (startedAt === undefined) return null;
  if (run.state === "running") return { startedAt, finishedAt: null, joint: "for" };
  if (finishedAt === undefined) return null;
  return { startedAt, finishedAt, joint: run.state === "passed" ? "in" : "after" };
}

/** How long checks ran, in whole minutes: hours only once there is one, null under a minute. */
export function checksLength(ms: number): { hours?: number; minutes: number } | null {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  if (minutes < 1) return null;
  if (minutes < 60) return { minutes };
  return { hours: Math.floor(minutes / 60), minutes: minutes % 60 };
}

/**
 * How long checks ran, in whole minutes, as a fact each reader words in its
 * own language: `under 1m`, `15m`, `1h 05m`. The window's own checks line
 * words its length itself (`checksTimed`, design/core/checksWords.ts).
 */
export function checksDurationSaid(ms: number): SaidPart {
  const length = checksLength(ms);
  if (!length) return saidPart("settleDurationUnderMinute");
  if (length.hours === undefined)
    return saidPart("settleDurationMinutes", { count: length.minutes });
  return saidPart("settleDurationHours", {
    count: length.hours,
    minutes: String(length.minutes).padStart(2, "0"),
  });
}

export function checksDuration(ms: number): string {
  return englishOf(checksDurationSaid(ms));
}

export function checksSpanWords(words: string, span: ChecksSpan, now: number): string {
  return `${words} ${span.joint} ${checksDuration((span.finishedAt ?? now) - span.startedAt)}`;
}

/**
 * How long ago finished checks finished, as a fact each reader words in its
 * own language: `5m ago`, `2h ago`, `1d ago`, or `just now` within the minute.
 */
export function checksFinishedAgoSaid(finishedAt: number, now: number): SaidPart {
  const age = relativeAge(finishedAt, Math.max(now, finishedAt));
  if (age.unit === "now") return saidPart("settleAgoJustNow");
  return saidPart(AGO[age.unit], { count: age.count });
}

const AGO = { m: "settleAgoMinutes", h: "settleAgoHours", d: "settleAgoDays" } as const;

/** `checksFinishedAgoSaid` in English, for a reader that keeps one language. */
export function checksFinishedAgo(finishedAt: number, now: number): string {
  return englishOf(checksFinishedAgoSaid(finishedAt, now));
}

/** Running checks, or a run still going, with how long they have run: `running for 15m`. */
export function runningForSaid(since: number, now: number): Said {
  return said("settleRunningFor", { duration: checksDurationSaid(now - since) });
}

/** A run its CI has not started, with how long it has waited: `waiting in its CI's queue for 40m`. */
export function queuedInCiForSaid(since: number, now: number): Said {
  return said("settleChecksQueuedFor", { duration: checksDurationSaid(now - since) });
}

function clock(at: number): string {
  return formatTime(at, { hour: "numeric", minute: "2-digit" });
}

/**
 * What the checks' words show on rest: when the first check started and
 * when the app last read them, `Started 9:01 PM · read 9:13 PM`; either part
 * left out where it is unknown. `lead` goes first: the counts and how long
 * the checks took, `3 skipped · 1 passed in 7m · started 9:01 PM · read 9:13 PM`,
 * as a merge card's Checks state says them in English (`checksRestSaid`).
 */
export function checksRestWords(
  span: ChecksSpan | null,
  readAt: number | null,
  lead?: string,
): string {
  const words = [
    ...(lead ? [lead] : []),
    ...(span ? [`started ${clock(span.startedAt)}`] : []),
    ...(readAt !== null ? [`read ${clock(readAt)}`] : []),
  ].join(" · ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const REST_SPANNED = {
  for: "settleChecksRestFor",
  in: "settleChecksRestIn",
  after: "settleChecksRestAfter",
} as const;

/**
 * What a merge card's Checks state keeps for rest, as a fact each reader
 * words in its own language: the counts and how long the checks took when
 * the open words do not say them already (`counts`), when the first check
 * started and when the app last read them,
 * `3 skipped · 1 passed in 7m · started 9:01 PM · read 9:13 PM`. Its first
 * letter is drawn a capital where it is shown (`saidSentence`).
 */
export function checksRestSaid(
  span: ChecksSpan | null,
  readAt: number,
  now: number,
  counts?: SaidPart,
): Said {
  const read = { time: readAt };
  if (!span)
    return counts
      ? said("settleChecksRestCounts", { counts, read })
      : said("settleChecksRestRead", { read });
  const started = { time: span.startedAt };
  if (!counts) return said("settleChecksRestStarted", { started, read });
  return said(REST_SPANNED[span.joint], {
    counts,
    duration: checksDurationSaid((span.finishedAt ?? now) - span.startedAt),
    started,
    read,
  });
}
