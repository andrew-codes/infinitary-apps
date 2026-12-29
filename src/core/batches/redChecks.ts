/**
 * What a batch's reading says of the checks that did not pass (docs/forge.md, "The Batches
 * panel"): which failed, which were cancelled before they finished, and which failed first.
 */
import type { BatchChecksReading, BatchHold } from "@shared/batches";
import { redChecks } from "@shared/checkNames";
import { isRedCheckState, queuedSince, waitsInQueue } from "@shared/checkSnapshot";
import type { ForgeCheck, ForgeChecks } from "../forge";
import { failedOnItsOwn, notRun, skipped } from "./noChecks";

/** The red checks of a reading, each name once, in the reading's order. */
export function redNames(items: readonly ForgeCheck[]): string[] {
  return [...new Set(items.filter((item) => isRedCheckState(item.state)).map((item) => item.name))];
}

/**
 * When each failed check first ended, or undefined where the host did not say for one of them. A
 * row that sums up a whole run ends after the job that failed it, so it counts only where no job
 * failed.
 */
function failedEnds(items: readonly ForgeCheck[]): Map<string, number> | undefined {
  const failed = items.filter(failedOnItsOwn);
  const jobs = failed.filter((item) => item.summary !== true);
  const ends = new Map<string, number>();
  for (const { name, finishedAt } of jobs.length ? jobs : failed) {
    if (finishedAt === undefined) return undefined;
    ends.set(name, Math.min(ends.get(name) ?? finishedAt, finishedAt));
  }
  return ends;
}

/** The check that failed before every other: a lone one, or the only one with the earliest end. */
function firstFailed(items: readonly ForgeCheck[]): string | undefined {
  const failed = items.filter(failedOnItsOwn);
  const jobs = failed.filter((item) => item.summary !== true);
  const names = new Set((jobs.length ? jobs : failed).map((item) => item.name));
  if (names.size === 1) return [...names][0];
  const [first, second] = [...(failedEnds(items) ?? [])].sort(([, a], [, b]) => a - b);
  return first && second && first[1] < second[1] ? first[0] : undefined;
}

/**
 * A checks hold's facts about a red reading: `items` as the batch counts them, with the checks
 * answered on a rerun passed, and `checks` as the host gave it. Failed checks come first, in the
 * order they ended where the host says so.
 */
export function heldChecks(
  items: readonly ForgeCheck[],
  checks: ForgeChecks,
): Pick<BatchHold, "checks" | "notRun" | "skipped" | "firstFailed"> {
  const red = redNames(items);
  const never = notRun(checks);
  if (!never) return { checks: red };
  const { failed, cancelled } = redChecks(red, never);
  const ends = failedEnds(items);
  const first = firstFailed(items);
  const last = Number.POSITIVE_INFINITY;
  const ordered = ends
    ? failed.toSorted((a, b) => {
        const [one, other] = [ends.get(a) ?? last, ends.get(b) ?? last];
        return one === other ? 0 : one - other;
      })
    : failed;
  const left = skipped(checks);
  return {
    checks: [...ordered, ...cancelled],
    notRun: never,
    ...(left.length ? { skipped: left } : {}),
    ...(first !== undefined ? { firstFailed: first } : {}),
  };
}

/** The checks counted by state, as the Batches panel shows them. */
export function checksReading(
  head: string,
  at: number,
  items: readonly ForgeCheck[],
  checks: ForgeChecks,
): BatchChecksReading {
  const { failed, cancelled, unknown } = redChecks(redNames(items), notRun(checks));
  const queued = items.filter(waitsInQueue).length;
  const since = queuedSince(items);
  const names = [...failed, ...unknown];
  return {
    head,
    at,
    passed: items.filter((item) => item.state === "success").length,
    failed: names.length,
    // Absent where it is not known, which is not none.
    ...(unknown.length ? {} : { cancelled: cancelled.length }),
    running: items.filter((item) => item.state === "pending").length,
    ...(queued > 0 ? { queued } : {}),
    ...(queued > 0 && since !== undefined ? { queuedSince: since } : {}),
    failedNames: names,
  };
}
