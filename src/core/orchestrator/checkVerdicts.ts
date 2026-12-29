import { BATCH_CHECK } from "@shared/batches";
import { type CheckDiagnosis, type CheckRepairLedger, failingRun } from "@shared/checkRepair";
import {
  type CheckSnapshot,
  checksFailingOnMain,
  isRedCheckState,
  type MainCheckEvidence,
} from "@shared/checkSnapshot";
import { checksFinishedAgoSaid } from "@shared/checksSpan";
import { englishOf, type Said, said, saidMark } from "@shared/i18n/said";
import { escapeCardText } from "./cardText";

/** The crewmate's judgment, never a host inference from logs or report prose. */
const CHECK_VERDICT_SAID: Record<CheckDiagnosis["classification"], Said> = {
  "own-regression": said("settleVerdictOwnRegression"),
  "baseline-blocked": said("settleVerdictBaselineBlocked"),
  "suspected-flake": said("settleVerdictSuspectedFlake"),
  unknown: said("settleVerdictUnknown"),
};
export const CHECK_VERDICT_WORDS: Record<CheckDiagnosis["classification"], string> = {
  "own-regression": englishOf(CHECK_VERDICT_SAID["own-regression"]),
  "baseline-blocked": englishOf(CHECK_VERDICT_SAID["baseline-blocked"]),
  "suspected-flake": englishOf(CHECK_VERDICT_SAID["suspected-flake"]),
  unknown: englishOf(CHECK_VERDICT_SAID.unknown),
};
const CHECK_VERDICT_MISSING_SAID = said("settleVerdictMissing");
export const CHECK_VERDICT_MISSING = englishOf(CHECK_VERDICT_MISSING_SAID);
/**
 * The host's own fact for a check the crewmate has not diagnosed (INF-1915
 * fix 1): the default branch's newest run of it failed too, read from the
 * recorded evidence, never a judgment about the cause.
 */
const CHECK_FAILS_ON_MAIN_SAID = said("settleVerdictFailsOnMain");
export const CHECK_FAILS_ON_MAIN_WORDS = englishOf(CHECK_FAILS_ON_MAIN_SAID);

/**
 * The sentence under a check that fails on the default branch too: what
 * failed and why it is outside the change, in the open, so the captain
 * decides on that card without opening anything or asking (INF-1891, the
 * captain: "make it very clear to the user what the failure is, and why it
 * is outside of the change").
 */
export function failsOnMainSaid(main: { sha: string; at: number }, now: number): Said {
  return said("settleVerdictMainLine", {
    head: main.sha.slice(0, 7),
    age: checksFinishedAgoSaid(main.at, now),
  });
}

export function failsOnMainSentence(main: { sha: string; at: number }, now: number): string {
  return englishOf(failsOnMainSaid(main, now));
}

/**
 * Whether a check recorded failed at `headSha` still fails there, by the
 * newest reading of it (the captain's answer on INF-3709's plan: an earlier
 * failure the newest reading no longer shows is left out). The pull
 * request's reading of that version shows it red, or a requested run's
 * newest attempt still lists it failed. A reading that is missing, or could
 * not list every check, cannot say a check stopped failing, so the check
 * stays.
 */
function stillFails(
  delivery: { headSha?: string; ciRepair?: CheckRepairLedger; checks?: CheckSnapshot },
  headSha: string,
  check: string,
): boolean {
  const reading = delivery.checks?.headSha === headSha ? delivery.checks : undefined;
  if (!reading) return true;
  if (reading.items.some((item) => item.name === check && isRedCheckState(item.state))) return true;
  if (failingRun(delivery, { headSha, check })) return true;
  if (reading.items.some((item) => item.name === check)) return false;
  return reading.complete === false || Boolean(reading.problem);
}

/** A checks exception cannot pass failures missing from these rows, even in an older saved reading. */
export function namedFailedChecks(delivery: {
  ci?: string;
  headSha?: string;
  ciRepair?: CheckRepairLedger;
  checks?: CheckSnapshot;
}): string[] {
  const { ci, headSha, ciRepair } = delivery;
  if (ci !== "red" || !headSha || !ciRepair) return [];
  return (ciRepair.failures.find((reading) => reading.headSha === headSha)?.checks ?? []).filter(
    (check) => check !== BATCH_CHECK && stillFails(delivery, headSha, check),
  );
}

/**
 * The rows under a merge card's status line, one per failed check: the
 * crewmate's verdict first, then the check's name in mono on the same line,
 * cut by an ellipsis where it runs long; a diagnosed row opens to the whole
 * name and the evidence. Only failures at the offered version belong on its
 * merge card (nightly audit finding 3), only while the newest reading still
 * shows them failing (`stillFails`), and only the pull request's own checks:
 * the crewmate's diagnosis applies to them, while the batch check says the
 * batch's own words under the Batch check state (INF-3208).
 */
export function checkVerdicts(
  delivery: {
    ci?: string;
    headSha?: string;
    ciRepair?: CheckRepairLedger;
    checks?: CheckSnapshot;
    mainChecks?: MainCheckEvidence & { head: string };
  },
  now: number,
): string {
  const { headSha, ciRepair, mainChecks } = delivery;
  const failed = namedFailedChecks(delivery);
  const onMain = new Set(checksFailingOnMain(delivery));
  return failed
    .map((check) => {
      const diagnosis = ciRepair?.diagnoses.findLast(
        (d) => d.headSha === headSha && d.check === check,
      );
      const main = onMain.has(check) ? mainChecks : undefined;
      const verdict = diagnosis
        ? CHECK_VERDICT_SAID[diagnosis.classification]
        : main
          ? CHECK_FAILS_ON_MAIN_SAID
          : CHECK_VERDICT_MISSING_SAID;
      const summary = `${saidMark(verdict, "span", 'class="inf-check-v"')} <span class="inf-mono inf-check-name">${escapeCardText(check)}</span>`;
      // The host's fact stays in the open under the check, whatever the
      // crewmate's verdict says, so the two never hide each other.
      const fact = main
        ? saidMark(
            failsOnMainSaid(main, now),
            "p",
            `class="inf-check-outside" data-check-outside="${escapeCardText(check)}"`,
          )
        : "";
      if (!diagnosis)
        return `<p class="inf-check-verdict" data-check-verdict>${summary}</p>${fact}`;
      // A stable disclosure identity keeps the captain's open evidence through
      // live age refreshes, but not when its version or diagnosis changes.
      const identity = escapeCardText(JSON.stringify([headSha, check, diagnosis]));
      return `<details class="inf-check-verdict" data-check-verdict data-inf-disclosure="${identity}"><summary>${summary}</summary><p class="inf-check-evidence">${escapeCardText(diagnosis.evidence)}</p></details>${fact}`;
    })
    .join("");
}
