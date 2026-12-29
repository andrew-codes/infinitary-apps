import { describe, expect, it } from "vitest";
import type { Run } from "../scripts/phone-order";
import { passedPhoneRun } from "../scripts/phone-release-passed";

// The ask (a repo rule): a TestFlight release of a commit whose phone checks already passed does not run them again.
// The rule checked here, docs/ios.md "TestFlight releases": an earlier run counts only when it built that very commit
// and every job its check was dealt is there and passed; passes are never added up across runs.

const COMMIT = "7190df1b72259a17e6c2d28dddc55e286497d868";
const OTHER = "a66274774bf4a8879358161e818fc2db21f696fb";
const RESULTS = ["success", "failure", "cancelled", "skipped", "absent"] as const;
type Result = (typeof RESULTS)[number];
type Earlier = { sha: string; results: readonly Result[] };

// Every check dealt into one to three jobs, each job ending any way or never listed, at either commit.
const lists = (of: number): Result[][] =>
  of === 0 ? [[]] : lists(of - 1).flatMap((head) => RESULTS.map((result) => [...head, result]));
const EVERY_RUN: Earlier[] = [COMMIT, OTHER].flatMap((sha) =>
  [1, 2, 3].flatMap((of) => lists(of).map((results) => ({ sha, results }))),
);

// Run 51471799742's job names, as GitHub lists them.
const jobs = ({ results }: Earlier) =>
  results.flatMap((conclusion, index) =>
    conclusion === "absent"
      ? []
      : [
          {
            name: `Requested TestFlight · Phone checks / Requested TestFlight · Phone checks (job ${index + 1} of ${results.length}: iPhone)`,
            conclusion,
          },
        ],
  );
const counts = (run: Earlier) =>
  run.sha === COMMIT && run.results.every((result) => result === "success");

describe("which earlier release run's phone checks a release takes", () => {
  it("takes the first run that passed its whole deal at this commit, over every pair of runs of up to three jobs", async () => {
    const run = (earlier: Earlier, id: number) => ({ id, head_sha: earlier.sha }) as Run;
    const listed = EVERY_RUN.map(jobs);
    const wrong: string[] = [];
    for (const [first, one] of EVERY_RUN.entries()) {
      for (const [second, two] of EVERY_RUN.entries()) {
        const found = await passedPhoneRun(
          [run(one, 1), run(two, 2)],
          async ({ id }) => listed[id === 1 ? first : second]!,
          COMMIT,
        );
        const expected = counts(one) ? 1 : counts(two) ? 2 : undefined;
        if (found?.id !== expected) wrong.push(JSON.stringify([one, two, found?.id]));
      }
    }
    expect(EVERY_RUN).toHaveLength(310);
    expect(wrong).toEqual([]);
  });

  it("takes no run whose deal lists a job twice in place of another, or jobs of two deals", async () => {
    const job = (place: number, of: number) => ({
      name: `Requested TestFlight · Phone checks / Requested TestFlight · Phone checks (job ${place} of ${of}: iPhone)`,
      conclusion: "success",
    });
    const run = { id: 1, head_sha: COMMIT } as Run;
    for (const listed of [
      [job(1, 2), job(1, 2)],
      [job(1, 2), job(2, 3)],
      [job(1, 1), job(1, 1)],
    ]) {
      expect(await passedPhoneRun([run], async () => listed, COMMIT)).toBeUndefined();
    }
  });
});
