import { checksThatRan, isRedCheckState } from "@shared/checkSnapshot";
import type { ForgeCheck, ForgeChecks } from "../forge";

/**
 * How long after the app pushed a batch's version, or the host confirmed its pull request,
 * a reading where no check ran may count as no checks in a project recorded as running none
 * (docs/forge.md, "A project with no checks"). GitHub registers a pull request's workflow
 * runs within seconds of it opening, and an empty list looks the same whether runs are
 * still coming or none will, so the minute is the only way to tell them apart.
 */
export const BATCH_EMPTY_READING_MIN_MS = 60_000;

/** How long a batch version waits with no check started before the first mate hears it once. */
export const BATCH_NO_CHECKS_WAKE_MS = 2 * 60 * 60_000;

export type BatchNoChecksFacts = {
  /** Whether the project's host runs checks at all (`Forge.hasChecks`). */
  hostHasChecks: boolean;
  /** Whether the project is recorded as running no pull request checks (`RepoView.noChecks`). */
  projectRecord: boolean;
  /** When the app last pushed this version or the host confirmed its pull request, whichever is later. */
  pushed: number;
  now: number;
};

/**
 * Whether a batch's reading where no check ran - none at all, or only skipped ones - counts
 * as passed. A batch pull request runs the project's pull request checks, which no member's
 * pushed branch ran, so a member's declaration for its own branch is no input here: only a
 * host with no checks, or the project's record that its pull requests run none, held for a
 * minute after the push so runs that are on their way register first.
 */
export function batchRunsNoChecks(facts: BatchNoChecksFacts): boolean {
  if (!facts.hostHasChecks) return true;
  return facts.projectRecord && facts.now - facts.pushed >= BATCH_EMPTY_READING_MIN_MS;
}

/** A complete reading where no check ran: none at all, or only skipped ones. */
export function noneStartedOn(
  checks: Pick<ForgeChecks, "items" | "complete" | "problem">,
): boolean {
  return checks.complete !== false && !checks.problem && checksThatRan(checks.items).length === 0;
}

/** A finished check that failed, never one that was cancelled before it finished. */
export function failedOnItsOwn(item: ForgeCheck): boolean {
  return isRedCheckState(item.state) && item.state !== "cancelled";
}

/**
 * The checks of a held batch's reading that never ran to an end on its
 * changes, each name once: cancelled, skipped or not finished yet, a manual
 * job nobody started, and a job its project allows to fail that was
 * cancelled. A check that also failed, in another run of the same name, did
 * run to an end. A row that sums up a whole run (`ForgeCheck.summary`) names
 * no check, its jobs are the checks, except a cancelled one: it is red, so it
 * has to read as cancelled and never as failed. Undefined when the reading is
 * incomplete, so which checks never ran is not known.
 */
export function notRun(checks: ForgeChecks): string[] | undefined {
  if (checks.complete === false || checks.problem || checks.notStarted) return undefined;
  const failed = new Set(checks.items.filter(failedOnItsOwn).map((item) => item.name));
  const unfinished = (item: ForgeCheck) =>
    item.state === "cancelled" ||
    (item.summary !== true &&
      (item.state === "skipped" ||
        item.state === "pending" ||
        (item.state === "neutral" &&
          (item.manual === true ||
            (item.failureAllowed === true && /^cancell?ed$/.test(item.status ?? ""))))));
  return [
    ...new Set(
      checks.items
        .filter((item) => unfinished(item) && !failed.has(item.name))
        .map((item) => item.name),
    ),
  ];
}

/** Of `notRun`, the checks the project itself skipped: nothing cut them short. */
export function skipped(checks: ForgeChecks): string[] {
  const others = new Set(
    checks.items.filter((item) => item.state !== "skipped").map((item) => item.name),
  );
  const names = checks.items
    .filter((item) => item.state === "skipped" && item.summary !== true && !others.has(item.name))
    .map((item) => item.name);
  return [...new Set(names)];
}
