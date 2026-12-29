import { carriedWrite } from "@shared/liveValidation";
import { formatDurationShort } from "@shared/quotaSignals";
import type { Rigor } from "@shared/rigor";
import type { TaskDelivery, TaskRecord } from "../storage/taskRecords";
import { effectsAwaitingClearance } from "../tasks/liveValidation";
import { reviewCoversHead } from "./reviewCarry";

/**
 * The version of Careful work that waits for its independent review:
 * committed with no pass covering it, or, with `effects`, where those
 * exact effects were asked and wait for a review there to clear them.
 */
export type CarefulReviewOwed = { head: string; effects?: string[] };

/** The version a Careful builder's branch held commits of its own at, and when its report read it. */
export type CommittedVersion = { head: string; at: number };

/**
 * Careful work committed with no review open (INF-7116 fix 3): the task's
 * rigor is Careful, its branch held commits of its own at the version its
 * last report read, no passed review covers that version and no review of
 * the task is open. The host starts no Careful review by itself, so only
 * the first mate can start one; this is the typed fact that wakes it. A
 * review task reads a change and owes no review of its own.
 *
 * A review started or a verdict recorded since that read judges a later
 * version than the kept one, so the kept version owes nothing until the
 * next report reads it again: fix rounds that end in closing text never
 * refresh it.
 *
 * An exact effect asked at the builder's version owes a review there too
 * (INF-15068), even when a pass carried from an earlier version covers it
 * or the branch holds no commits of its own, as a release's does: only a
 * review at that version clears the effect (`effectsAwaitingClearance`). A
 * review started or a verdict recorded since the newest such effect was
 * asked has read it, so a review that left it uncleared owes nothing more
 * until the builder asks again. A write approved at an earlier version
 * waits on a review of the version it starts at, and a review recorded at
 * that version has read it.
 */
export function carefulReviewOwed(input: {
  rigor: Rigor | undefined;
  kind: string | undefined;
  committed: CommittedVersion | undefined;
  reviewOpen: boolean;
  /**
   * When the latest review of the task started, closed ones included. Read
   * only once the cheaper facts leave a version owing, because the first
   * mate's roster asks every task's witnesses and must not walk children.
   */
  reviewStartedAt: () => number | undefined;
  delivery: TaskDelivery | null | undefined;
}): CarefulReviewOwed | undefined {
  const { committed, delivery } = input;
  if (input.rigor !== "reviewed" || input.kind === "review") return undefined;
  if (input.reviewOpen) return undefined;
  const readSince = (at: number) => {
    const reviewedAt = delivery?.reviewedAt;
    if (reviewedAt !== undefined && reviewedAt >= at) return true;
    const reviewStartedAt = input.reviewStartedAt();
    return reviewStartedAt !== undefined && reviewStartedAt >= at;
  };
  if (committed && !reviewCoversHead(delivery, committed.head) && !readSince(committed.at))
    return { head: committed.head };
  // A newer commit makes an effect asked at an older version one that can
  // never start, except a carried write (INF-16179), which waits on a
  // review of the version it starts at. A review of the task since it was
  // asked may have read only that older version, so the write counts as
  // read once a review is recorded at this version; the builder's report
  // times say nothing of when the version was committed.
  const head = committed?.head ?? delivery?.validationHead;
  const validation = delivery?.liveValidation;
  const waiting = effectsAwaitingClearance(validation, head);
  if (!head || !waiting.length) return undefined;
  const read = waiting.every((permission) =>
    carriedWrite(permission.request) && permission.request.head !== head
      ? validation?.reviews.some((review) => review.head === head && review.at >= permission.at)
      : readSince(permission.at),
  );
  if (read) return undefined;
  return { head, effects: waiting.map((permission) => permission.request.id) };
}

/**
 * A review of the task whose start was refused (`TaskStarts.returnStart`'s
 * failed outcome: a start notice and back on request), such as one refused
 * because its account's allowance was spent. Nothing retries it, so it
 * reads nothing and counts as no open review; only the first mate's start
 * of that same review clears it. `waitedMs` runs from its first refusal.
 */
export type UnstartedReview = { key: string; reason: string; waitedMs: number };

/** The refusal reason of a review child whose start failed, when it is one. */
export function refusedReviewStart(
  child: Pick<TaskRecord, "shape" | "status" | "startNotice" | "startPolicy" | "startedAt">,
): string | undefined {
  if (child.shape?.kind !== "review" || child.status !== "open") return undefined;
  if (child.startPolicy !== "on-request" || child.startedAt != null) return undefined;
  return startNoticeReason(child.startNotice);
}

function startNoticeReason(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as { reason?: unknown };
    return typeof parsed.reason === "string" && parsed.reason.length > 0
      ? parsed.reason
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The builder's crew status line for Careful work that owes its review.
 * `held` says its newest report said its work still runs (row 0e's
 * exception, `TaskRuntime.workRuns`): the line then says to start no
 * review yet, as that report's wake does (`carefulUnreviewedText`).
 */
export function carefulReviewStatus(
  owed: CarefulReviewOwed,
  unstarted?: UnstartedReview,
  held?: boolean,
): string {
  const { lead, none, refused } = owedWords(owed);
  // i18n-exempt: crew status served to the first mate, stays English
  if (held)
    return `not ready for its Careful review yet: ${lead}, ${unstarted ? `${refused}its review ${unstarted.key} could not start (${unstarted.reason})` : none}, but its newest report named a check-back or closed a turn while its work still ran, so its builder is not done with that version; start no review now: its next report without a check-back wakes you to start it${unstarted ? `, and then start ${unstarted.key}, whose start was refused, rather than filing another review` : ""}`;
  // i18n-exempt: crew status served to the first mate, stays English
  return unstarted
    ? `waiting for its Careful review: ${lead}, ${refused}${unstartedReviewWords(unstarted)}`
    : `waiting for its Careful review: ${lead}, ${none}`;
}

/**
 * What a crew status line says is owed: the committed version no pass
 * covers, or the exact effects asked at a version, which a pass carried
 * from another version never clears. `none` follows it with no review open,
 * and `refused` leads into a review whose start was refused.
 */
function owedWords(owed: CarefulReviewOwed): { lead: string; none: string; refused: string } {
  const head = owed.head.slice(0, 7);
  // i18n-exempt: crew status served to the first mate, stays English
  if (!owed.effects?.length)
    return {
      lead: `committed at ${head}`,
      none: "no review open and no pass covering it",
      refused: "no pass covering it, and ",
    };
  // i18n-exempt: crew status served to the first mate, stays English
  return {
    lead: `${effectList(owed.effects)} waiting at ${head}, which only a review at that version clears`,
    none: "and no review open",
    refused: "and ",
  };
}

/** The exact effects a review is owed for, named by their request ids. */
export function effectList(effects: readonly string[]): string {
  // i18n-exempt: served to the first mate, stays English
  return `${effects.length === 1 ? "exact effect" : "exact effects"} ${effects.join(", ")}`;
}

/** What the first mate is told of a refused review, in a wake or its crew line. */
export function unstartedReviewWords(review: UnstartedReview): string {
  // i18n-exempt: served to the first mate, stays English
  return `its review ${review.key} could not start (${review.reason}) and has waited ${formatDurationShort(review.waitedMs)} since its start was first refused; nothing retries it, so start ${review.key} when it can rather than filing another review`;
}
