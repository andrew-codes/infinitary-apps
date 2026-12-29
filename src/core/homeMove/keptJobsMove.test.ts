import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  type KeptJob,
  KeptJobs,
  keptJobsFile,
  keptJobsText,
  readKeptJobs,
} from "../tasks/keptJobs";
import { handOverKeptJobs } from "./handOver";
import { HandOverJournal } from "./handOverJournal";

/**
 * Outside request #2057: after a first mate moves to another computer, Kept
 * running still lists every recorded kept job under the computer it runs on.
 * The rule, checked across every list of up to three jobs:
 *
 * After a first mate's move, each recorded kept job is listed under the
 * computer it runs on: one the old home ran itself under the old home's new
 * entry, one on the destination under this computer, any other where it
 * was; a move that does not finish gives back the same list.
 *
 * Each case writes the old home's record as `KeptJobs` keeps it, names its
 * own jobs at the stop (`KeptJobs.leave`), carries the file to the
 * destination as the record crosses, and hands it over there
 * (`handOverKeptJobs`); and, for a move that does not finish, takes the
 * stop's naming back (`KeptJobs.stay`).
 */

/** The old home's entry the stop makes for itself, the destination's, and a third computer's. */
const MOVED = "6f1d2c3b-old-home";
const DESTINATION = "b7e4a9d0-mac-mini";
const OTHER = "c2a8f5e1-mac-studio";

/** Each job one case may hold: where it runs, and whether its task's close still decides it. */
const KINDS: { computer: string | null; untilClose: boolean }[] = [];
for (const computer of [null, DESTINATION, OTHER])
  for (const untilClose of [false, true]) KINDS.push({ computer, untilClose });

/** A job as a close records it, its kept folder on the computer it runs on. */
function job(index: number, kind: (typeof KINDS)[number]): KeptJob {
  const where = kind.computer ?? "home";
  return {
    computer: kind.computer,
    account: "someone",
    label: `nightly backup ${index}`,
    check: `launchctl print gui/501/com.example.backup-${index}`,
    remove: `launchctl bootout gui/501/com.example.backup-${index}`,
    folder: `/Users/someone/Library/Application Support/Infinitary/kept/task-${index}-s1-${where}`,
    task: `task-${index}`,
    key: `INF-${index}`,
    at: 1_700_000_000_000 + index,
    ...(kind.untilClose ? { untilClose: true as const } : {}),
  };
}

/** Every list of up to `bound` jobs, each of every kind. */
function* lists(bound: number): Generator<KeptJob[]> {
  function* grow(prefix: KeptJob[]): Generator<KeptJob[]> {
    yield prefix;
    if (prefix.length === bound) return;
    for (const kind of KINDS) yield* grow([...prefix, job(prefix.length + 1, kind)]);
  }
  yield* grow([]);
}

/** Where the rule says each job is listed after the move, worked out from where it ran before. */
function afterMove(jobs: readonly KeptJob[]): KeptJob[] {
  return jobs.map((each) => {
    if (each.computer === null) return { ...each, computer: MOVED };
    if (each.computer === DESTINATION) return { ...each, computer: null };
    return each;
  });
}

function write(file: string, jobs: readonly KeptJob[]): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, keptJobsText(jobs));
}

const BOUND = 3;

describe("the kept jobs a first mate's move carries", () => {
  it(`lists each job under the computer it runs on, and gives the list back when the move does not finish, for every list of up to ${BOUND} jobs`, () => {
    const root = scratchDir("infinitary-kept-jobs-move-");
    const oldFile = keptJobsFile(join(root, "old", "crewmates"));
    const destinationHome = join(root, "destination");
    const arrived = keptJobsFile(join(destinationHome, "crewmates"));
    mkdirSync(dirname(arrived), { recursive: true });
    const journal = new HandOverJournal([], () => {}, join(root, "made-since"));
    let cases = 0;
    for (const jobs of lists(BOUND)) {
      cases += 1;
      // The move that finishes.
      write(oldFile, jobs);
      new KeptJobs(oldFile).leave(MOVED);
      copyFileSync(oldFile, arrived);
      handOverKeptJobs(destinationHome, DESTINATION, journal);
      expect(readKeptJobs(arrived)).toEqual(afterMove(jobs));
      // The move that does not: the old home's own record as it was.
      write(oldFile, jobs);
      const record = new KeptJobs(oldFile);
      record.leave(MOVED);
      record.stay(MOVED);
      expect(record.list()).toEqual(jobs);
      expect(readKeptJobs(oldFile)).toEqual(jobs);
    }
    // 1 + 6 + 6^2 + 6^3 lists of six kinds of job.
    expect(cases).toBe(259);
  });
});
