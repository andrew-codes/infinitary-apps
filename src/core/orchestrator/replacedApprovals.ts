import type { MergeAuthorization } from "../storage/taskRecords";
import { type HostKindAt, samePullTarget } from "./mergeAuthorization";

/**
 * The approvals the app took that ended because the work changed
 * (`invalidated`), the one in front included: each names the story note still
 * held for its change (`MergeAuthorization.replaced`, INF-17474). None once
 * the merge is the captain's again, since the app then approves none of them.
 */
export function endedByNewWork(top: MergeAuthorization | undefined): MergeAuthorization[] {
  if (!top || top.holds || top.status === "revoked") return [];
  const front = top.status === "invalidated" && top.issuer !== "captain" ? [top] : [];
  return [...front, ...(top.replaced ?? [])];
}

/** What `next` keeps of the ended approvals it takes the place of: those of other changes. */
export function carryReplaced(
  previous: MergeAuthorization | undefined,
  next: MergeAuthorization,
  kindAt?: HostKindAt,
): MergeAuthorization {
  const kept = endedByNewWork(previous)
    .filter((ended) => !samePullTarget(ended.target, next.target, kindAt))
    .map(
      ({
        queued: _queued,
        replaced: _replaced,
        queueRemovals: _removals,
        attempt: _attempt,
        unsettled: _unsettled,
        ...ended
      }) => ended,
    );
  return { ...next, replaced: kept.length > 0 ? kept : undefined };
}
