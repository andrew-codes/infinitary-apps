import type { ChangeReceipt } from "@shared/change";
import {
  approvalCovers,
  currentChange,
  mergingClose,
  otherChangeNumbers,
} from "./changeProjection";
import type { TaskDelivery, TaskRecord } from "./taskRecordTypes";

export type MergeReading = { head: string; sha?: string; from?: string };
export type MergeResult = MergeReading & { already?: boolean; newer?: true };
export type MergeAttemptSource = {
  sent?: string;
  queue?: { head: string; removed: boolean };
  number?: number;
  delivery?: Pick<TaskDelivery, "handedToQueue" | "mergeAuthorization"> | null;
};

/** A later read counts only a send of this version. An unguarded queue handoff
 * belongs to one request and expires on a subsequent observed removal. */
export function mergeResult(
  read: MergeReading,
  attempt: MergeAttemptSource = {},
  direct = false,
): MergeResult {
  const handed = attempt.delivery?.handedToQueue;
  const kept = attempt.delivery?.mergeAuthorization?.handed;
  const queued =
    handed &&
    handed.number === attempt.number &&
    !(kept?.head === handed.head && kept.removed !== undefined && kept.removed >= handed.at)
      ? handed.head
      : undefined;
  const sent =
    attempt.sent ?? (attempt.queue && !attempt.queue.removed ? attempt.queue.head : queued);
  const newer = direct && sent !== read.head;
  return {
    head: read.head,
    ...(read.sha ? { sha: read.sha } : {}),
    ...(read.sha && read.from && !newer ? { from: read.from } : {}),
    ...(newer ? { newer: true } : sent === read.head ? {} : { already: true }),
  };
}

export type MergeEvent = {
  own: boolean;
  repoId?: string;
  number?: number;
  result?: MergeResult;
  by?: "captain";
  at: number | null;
  local?: boolean;
  /** The repository's merge notes were off as it was recorded (`ChangeReceipt.quiet`). */
  quiet?: true;
};

type Merged = ChangeReceipt & { outcome: "merged" } & (
    | { origin: "app"; approved: true }
    | { origin: "found" | "unknown"; approved: false }
  );

/** Only the result of an actual send may carry approval. A host that cannot
 * identify its commit leaves the range unknown, even with a captain click. */
function observed(event: MergeEvent): Merged {
  const { result, by, at } = event;
  return {
    outcome: "merged",
    at,
    ...(result && !result.already && !result.newer
      ? { origin: "app" as const, approved: true as const }
      : { origin: result ? ("found" as const) : ("unknown" as const), approved: false as const }),
    ...(by ? { by } : {}),
    ...(event.quiet ? { quiet: true as const } : {}),
    ...(result?.head ? { head: result.head } : {}),
    ...(result?.sha ? { sha: result.sha, ...(result.from ? { from: result.from } : {}) } : {}),
  };
}

/** An outside observation cannot replace a confirmed send. A new local land
 * is a separate range even when it uses the same branch. Never splice a
 * range start, a timestamp or an approval onto a different commit. */
export function changeOutcome(
  previous: ChangeReceipt | null,
  close: ChangeReceipt | null,
  event?: MergeEvent,
): ChangeReceipt | null {
  const saved = previous?.outcome === "merged" ? previous : undefined;
  const fresh = event && observed(event);
  if (!saved && !fresh) return close;
  const reason = close?.reason ? { reason: close.reason } : {};
  if (!fresh && saved) return { ...saved, ...reason, at: saved.at ?? close?.at ?? null };
  if (!fresh) return close;
  if (!saved || event?.local) return { ...fresh, ...reason };
  const same =
    (!fresh.sha || !saved.sha || fresh.sha === saved.sha) &&
    (!fresh.head || !saved.head || fresh.head === saved.head);
  if (!same)
    return { ...(fresh.approved || (!saved.approved && fresh.sha) ? fresh : saved), ...reason };
  // The merge's first record read the switch; seeing it again never does.
  const { quiet: _again, ...seen } = fresh;
  return {
    ...saved,
    ...seen,
    ...reason,
    origin: saved.approved ? "app" : fresh.origin === "unknown" ? saved.origin : fresh.origin,
    approved: saved.approved === true || fresh.approved,
    at: saved.at ?? fresh.at,
  };
}

/** Only a write reporting a new result can settle a change. A later edit to
 * the approval, a task close or a switch of selected request is not a send. */
export function mergeEvents(
  record: TaskRecord,
  delivery: TaskDelivery | null,
  patch: Partial<TaskDelivery>,
  close?: { reason: string; at: number },
): MergeEvent[] {
  if (
    !patch.mergeAuthorization?.receipt &&
    !patch.mergeReviews?.some((review) => review.receipt) &&
    !patch.mergeResult &&
    patch.ci !== "merged" &&
    !patch.landedMode &&
    !patch.mergedSha &&
    !mergingClose(close?.reason)
  )
    return [];
  const events: MergeEvent[] = [];
  const others = new Set(otherChangeNumbers({ ...record, delivery }));
  function add(number: number | undefined, event: Omit<MergeEvent, "number" | "own">) {
    events.push({ ...event, number, own: number === undefined || !others.has(number) });
  }
  const approval = patch.mergeAuthorization;
  if (
    approval?.receipt &&
    (approval.id !== record.delivery?.mergeAuthorization?.id ||
      !record.delivery?.mergeAuthorization?.receipt)
  ) {
    const { head, sha, from, at, already } = approval.receipt;
    const sent = !already && approvalCovers(approval, head) ? head : undefined;
    add(approval.target.prNumber, {
      result: mergeResult({ head, sha, from }, { sent }),
      at,
      by: approval.issuer === "captain" ? "captain" : undefined,
      repoId: approval.review?.repoId,
    });
  }
  for (const review of patch.mergeReviews ?? []) {
    if (
      !review.receipt ||
      record.delivery?.mergeReviews?.some((item) => item.id === review.id && item.receipt)
    )
      continue;
    const { head, sha, from, at, by, approved } = review.receipt;
    add(review.number, {
      result: mergeResult(
        { head, sha, from },
        { sent: (approved ?? by === "captain") ? head : undefined },
      ),
      at,
      by,
      repoId: review.repoId,
    });
  }
  if (
    patch.mergeResult ||
    patch.ci === "merged" ||
    patch.landedMode ||
    patch.mergedSha ||
    mergingClose(close?.reason)
  ) {
    const number = currentChange(delivery, record.branch).number;
    const local = !!patch.landedMode && patch.landedMode !== "pr";
    const head = patch.landedHead ?? delivery?.headSha;
    const sha = patch.mergedSha;
    const version = head ?? sha;
    const observed =
      version && (sha || patch.ci === "merged" || patch.landedMode)
        ? mergeResult(
            { head: version, sha, from: patch.landedFrom },
            { number, delivery, sent: local && sha && patch.landedFrom ? version : undefined },
          )
        : undefined;
    const result = patch.mergeResult ?? observed;
    add(number, {
      result,
      at: close?.at ?? patch.ciAt ?? null,
      by: patch.landedBy,
      local,
      repoId: delivery?.checkTarget?.repoId,
    });
  }
  return events;
}
