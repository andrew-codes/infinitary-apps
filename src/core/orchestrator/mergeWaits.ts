import type { MergeWait } from "../storage/taskRecords";

/** The check watch and assessment have bounds; the tick must still notice a late answer.
 * Only polling can detect a released branch rule, review or queue, so cap those at five minutes. */
const waits: Record<MergeWait, { minutes?: number; cap?: number; wake?: true }> = {
  conflict: { wake: true },
  repair: { wake: true },
  evidence: { minutes: 10 },
  checks: { minutes: 10 },
  protected: { minutes: 5, cap: 5, wake: true },
  review: { minutes: 5, cap: 5, wake: true },
  computing: { minutes: 1 },
  draft: { minutes: 10, wake: true },
  "sign-in": { minutes: 10, wake: true },
  transient: { minutes: 1 },
  outcome: { minutes: 1 },
  refused: { minutes: 10, wake: true },
  "open-work": { minutes: 10, wake: true },
  guidance: {},
  queue: { minutes: 10 },
  "host-queue": { minutes: 1, cap: 5 },
  "host-removed": { wake: true },
  questions: {},
  decisions: { minutes: 10, wake: true },
  continuation: { minutes: 10, wake: true },
  allowance: { minutes: 10, wake: true },
};

export function retryAfter(wait: MergeWait, retries: number, now: number): number | undefined {
  const { minutes, cap = 30 } = waits[wait];
  if (minutes === undefined) return undefined;
  return now + 60_000 * Math.min(minutes * 2 ** Math.min(retries, 5), cap);
}

export function wakesFirstmate(wait: MergeWait): boolean {
  return waits[wait].wake === true;
}
