import type { BatchAsk, BatchAsks } from "@shared/batches";

/**
 * A saved Start now, Pause or Resume (docs/forge.md, "Batch controls") and the repair filed for a
 * held batch ("A held batch"): what the captain or the first mate asked of a project's batches,
 * kept apart from its batch record until a turn at that record carries it out, so a pass saving
 * the record it read cannot lose it. Neither kind drops the other.
 */

/**
 * How long a Start now keeps trying while its batch's push is cut each time. Past it the start
 * reads as failed, so nobody watches a start that never comes; the push itself is still sent
 * again on each pass.
 */
export const START_TRIES_MS = 10 * 60_000;

/**
 * The asks once `ask` joins them. Only the last Pause or Resume counts, and a Start now lifts a
 * pause set before it, so an ask replaces any Pause or Resume waiting just ahead of it, and a
 * second Start now joins the first. At most a Start now and one Pause or Resume wait. A new ask
 * takes the last start's failure off the panel.
 */
export function asked(asks: BatchAsks | undefined, ask: BatchAsk): BatchAsks {
  const waiting = [...(asks?.waiting ?? [])];
  if (waiting.at(-1)?.control !== "start-now") waiting.pop();
  const last = waiting.at(-1);
  if (ask.control === "start-now" && last?.control === "start-now")
    waiting[waiting.length - 1] = { ...last, ...(ask.wake ? { wake: true as const } : {}) };
  else waiting.push(ask);
  return { waiting, ...(asks?.repair ? { repair: asks.repair } : {}) };
}

/** The asks once the first one was carried out, or failed as `failed` says. */
export function carriedOut(asks: BatchAsks, failed?: BatchAsks["failed"]): BatchAsks {
  const kept = failed ?? asks.failed;
  return {
    waiting: asks.waiting.slice(1),
    ...(kept ? { failed: kept } : {}),
    ...(asks.repair ? { repair: asks.repair } : {}),
  };
}

/** The asks with no failed start: a batch that opened answers it. */
export function withoutFailure({ failed: _failed, ...asks }: BatchAsks): BatchAsks {
  return asks;
}

/** The asks once a task is filed as the open batch's repair, the last one filed standing. */
export function repairFiled(
  asks: BatchAsks | undefined,
  repair: NonNullable<BatchAsks["repair"]>,
): BatchAsks {
  return { waiting: [], ...asks, repair };
}

/** The asks once the filed repair is in the record, or its batch ended. */
export function repairSettled({ repair: _repair, ...asks }: BatchAsks): BatchAsks {
  return asks;
}
