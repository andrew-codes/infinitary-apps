import { type CheckSnapshot, noCheckRan } from "@shared/checkSnapshot";
import { BATCH_CHECK } from "../forge";
import type { ChecksToldRunning } from "../storage/taskRecords";

type Checked = Pick<CheckSnapshot, "headSha" | "items" | "complete" | "problem">;

/**
 * The app's batch check stays pending for as long as an approved version
 * waits in line, so it is neither a check of the version's own running nor
 * news when it appears; its failure is news.
 */
function facts(items: Checked["items"]): Checked["items"] {
  return items.filter((item) => item.name !== BATCH_CHECK || item.state !== "pending");
}

/** What the crewmate knows once told that the checks of `reading` still run. */
export function toldRunningAt(
  reading: Checked,
  watch: Pick<ChecksToldRunning, "since" | "at" | "over">,
): ChecksToldRunning {
  return {
    since: watch.since,
    at: watch.at,
    ...(watch.over ? { over: watch.over } : {}),
    head: reading.headSha,
    checks: facts(reading.items).map(({ name, state, manual }) => ({
      name,
      state,
      ...(manual ? { manual } : {}),
    })),
  };
}

/**
 * Whether a reading holds nothing the crewmate was not told at the end of
 * the version's watch: no check that is new and none whose result changed.
 * A check leaving its CI's queue is still only running. Two checks may share
 * a name, so each told check answers for one read.
 */
export function onlyStillRunning(told: ChecksToldRunning | undefined, reading: Checked): boolean {
  if (told?.head !== reading.headSha) return false;
  const left = told.checks.map(factOf);
  return facts(reading.items).every((item) => {
    const at = left.indexOf(factOf(item));
    if (at < 0) return false;
    left.splice(at, 1);
    return true;
  });
}

function factOf(check: ChecksToldRunning["checks"][number]): string {
  return JSON.stringify([check.name, check.state, check.manual === true]);
}

/**
 * Whether a reading ends what `told` stands for: another version, or no
 * check of the version's own running any more, so checks that run there
 * later are a new run. A partial, refused or empty reading ends nothing: the
 * host may only have left the running checks out of it.
 */
export function endsToldRunning(told: ChecksToldRunning, reading: Checked): boolean {
  if (told.head !== reading.headSha) return true;
  if (reading.problem || reading.complete === false || noCheckRan(reading.items)) return false;
  return !facts(reading.items).some((item) => item.state === "pending" && item.manual !== true);
}
