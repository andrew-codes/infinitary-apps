import type { WatchQueue } from "../storage/taskRecords";

/**
 * How long any check watch or run watch stands, from when it began, however
 * long its run waits in its CI's queue (docs/forge.md, "The check watch"):
 * nothing is watched forever.
 */
export const WATCH_LIMIT_MS = 24 * 60 * 60_000;

/**
 * The queue's account after one read of a watched run (`WatchQueue`). The
 * time since the account's last read is the run's wait when this read finds
 * it waiting in its CI's queue, and held when another run of the project
 * runs too; a read that finds it running adds nothing. The first read counts
 * from the watch's start.
 */
export function queueAfter(
  queue: WatchQueue | undefined,
  since: number,
  now: number,
  waiting: boolean,
  held: boolean,
): WatchQueue {
  const at = queue?.at ?? since;
  const gap = waiting ? Math.max(0, now - at) : 0;
  return {
    waitedMs: (queue?.waitedMs ?? 0) + gap,
    heldMs: (queue?.heldMs ?? 0) + (waiting && held ? gap : 0),
    at: Math.max(at, now),
  };
}

/**
 * Whether a watch the host refused for its rate limit keeps waiting: past its
 * own bound too, since the refusal says nothing about the run and the next
 * read that answers ends the watch with what it finds. Only the day every
 * watch may stand ends one the host still refuses.
 */
export function waitsOutRefusal(since: number, now: number): boolean {
  return now - since < WATCH_LIMIT_MS;
}

/**
 * Whether a watch ends as timed out at this read: always once 24 hours
 * passed since it began; never while its run waits in its CI's queue behind
 * another run of the project; otherwise once its bound passed, not counting
 * the time its run was held so. With nothing else running a wait counts, so
 * a run no machine takes still ends the watch at its bound.
 */
export function watchTimedOut(input: {
  since: number;
  now: number;
  boundMs: number;
  queue: WatchQueue | undefined;
  waiting: boolean;
  held: boolean;
}): boolean {
  const { since, now, boundMs, queue, waiting, held } = input;
  if (now - since >= WATCH_LIMIT_MS) return true;
  if (waiting && held) return false;
  return now - since - (queue?.heldMs ?? 0) >= boundMs;
}
