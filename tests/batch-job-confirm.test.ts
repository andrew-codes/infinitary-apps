import { describe, expect, it } from "vitest";
import { failures } from "../scripts/batch-failures.mjs";
import { BATCH_PULL_CHECKS } from "../scripts/batch-pull.mjs";
import { batch, JOB_CONFIRM_STEPS } from "../scripts/batch-stop.mjs";
import {
  confirmedRun,
  FAILED_FILE,
  FAILED_JOB,
  githubOf,
  groupConfirmOf,
  jobsOf,
  outputsOf,
  playwrightLog,
  rehearsal,
  repo,
  workflow,
} from "./helpers/batchPullFixtures";
import { workflowString, workflowValue } from "./helpers/releaseWorkflows";

// The captain's ask: "very often our batch checks will have just 2-3 checks
// running for much longer than everything else", and the approved piece
// "recheck failed Mac and journey tests at once". A failed Mac lane or Linux
// journey group of the swept batch runs its failed files again in its own job,
// which stays failed, and a failed job that names no test file no longer stops
// the others from being confirmed (docs/testing.md, "The swept batch").

const checks = workflow("batch-checks.yml");
const desktop = `${BATCH_PULL_CHECKS}Merge batch · Desktop checks / Merge batch · `;
const group = `${BATCH_PULL_CHECKS}${FAILED_JOB}`;
const lane = `${desktop}Desktop journeys (Mac; group 6/10)`;
const unit = `${desktop}Unit tests (Mac)`;
const startup = `${BATCH_PULL_CHECKS}Merge batch · Linux startup / Merge batch · Automatic startup checks (Linux)`;
const code = `${desktop}Code checks and build (Linux)`;
const JOURNEY = "tests/e2e/now-collapse.spec.ts";
const STARTUP_FILE = "tests/linux-startup.test.ts";
const [LANE_STEP] = JOB_CONFIRM_STEPS;
// The lane log of PR #2894's Mac unit job ended like this: every test passed
// and the run failed on a leftover scratch folder.
const NAMELESS = "2026-12-25T03:00:00.0000000Z  Tests  741 passed (741)\n";

type Failed = {
  name: string;
  log: string;
  /** Its own confirm step's conclusion; `skipped` when the step did not run. */
  own: "success" | "failure" | "cancelled" | "skipped";
  /** Its test group's confirm job's conclusion; `skipped` when it did not run. */
  beside: "success" | "failure" | "skipped";
};

/** Each way the three kinds of job can fail, or `null` when the job passed. */
const GROUP: (Failed | null)[] = [
  null,
  ...(["success", "failure", "skipped"] as const).map((beside) => ({
    name: group,
    log: `2026-12-25T03:00:00.0000000Z  FAIL  |integration| ${FAILED_FILE} > writes the record\n`,
    own: "skipped" as const,
    beside,
  })),
  // A group's confirm fails a failed group whose log names no file.
  ...(["failure", "skipped"] as const).map((beside) => ({
    name: group,
    log: NAMELESS,
    own: "skipped" as const,
    beside,
  })),
];
const MAC: (Failed | null)[] = [
  null,
  ...(["success", "failure", "cancelled", "skipped"] as const).map((own) => ({
    name: lane,
    log: playwrightLog(JOURNEY),
    own,
    beside: "skipped" as const,
  })),
  { name: unit, log: NAMELESS, own: "skipped", beside: "skipped" },
];
const OTHER: (Failed | null)[] = [
  null,
  { name: startup, log: playwrightLog(STARTUP_FILE), own: "skipped", beside: "skipped" },
  { name: startup, log: NAMELESS, own: "skipped", beside: "skipped" },
];
const fileOf = (job: Failed) =>
  job.name === group ? FAILED_FILE : job.name === lane ? JOURNEY : STARTUP_FILE;
const named = (job: Failed) => job.log !== NAMELESS;

/** The run GitHub would list: the batch's jobs, those in `failed` failed. */
function listed(failed: Failed[]) {
  const jobs = jobsOf(confirmedRun).filter(
    (job) => ![lane, unit, startup, code].includes(job.name),
  );
  for (const [index, name] of [lane, unit, startup, code].entries())
    jobs.push({ ...jobs[0]!, id: 9_000 + index, name, conclusion: "success" });
  return jobs.map((job) => {
    const own = failed.find((each) => each.name === job.name);
    const confirmed = failed.find((each) => groupConfirmOf(each.name) === job.name);
    return {
      ...job,
      conclusion: own ? "failure" : confirmed ? confirmed.beside : job.conclusion,
      steps: own ? [{ name: LANE_STEP!, conclusion: own.own }] : [],
    };
  });
}

/** The failures job, the later confirm's condition and the last job's, as the workflow runs them. */
async function verdict(failed: Failed[], later: "success" | "failure") {
  const jobs = listed(failed);
  const logs = Object.fromEntries(failed.map((job) => [job.name, job.log]));
  const outputs = await outputsOf((core) =>
    failures({ github: githubOf(jobs, logs), context: { repo, runId: rehearsal.run }, core }),
  );
  const failedStartup = failed.some((job) => job.name === startup);
  const needs = {
    ...confirmedRun.needs,
    sweep: { result: failed.some((job) => job.name !== startup) ? "failure" : "success" },
    startup: { result: failedStartup ? "failure" : "success" },
    failures: { result: "success", outputs },
  };
  const status = { success: true, failure: false, always: true, cancelled: false };
  const runs = Boolean(workflowValue(String(checks.jobs["confirm-later"]!.if), { needs }, status));
  const after = { ...needs, "confirm-later": { result: runs ? later : "skipped" } };
  return {
    outputs,
    runs,
    passes: workflowValue(String(checks.jobs.passed!.if), { needs: after }, status),
  };
}

describe("the swept batch's verdict over failed jobs", () => {
  // Two rules. The batch passes only when every failed job's failed files
  // passed their rounds: in the job itself, beside its group, or in the later
  // confirm. And every failed job that names files has them run again by one
  // of those, whatever another failed job's log holds, unless the code checks
  // failed. Bounded check: every way a Linux test group, a Mac job and the
  // startup fixtures can fail together, with the code checks passed or
  // failed and the later confirm passing or failing.
  it("passes only when every failed job's files passed, and confirms every job that names them", async () => {
    let cases = 0;
    for (const a of GROUP)
      for (const b of MAC)
        for (const c of OTHER)
          for (const codeFailed of [false, true])
            for (const later of ["success", "failure"] as const) {
              const failed = [a, b, c].filter((job): job is Failed => job !== null);
              if (codeFailed)
                failed.push({ name: code, log: NAMELESS, own: "skipped", beside: "skipped" });
              if (!failed.length) continue;
              const earlier = (job: Failed) =>
                [job.own, job.beside].find((end) => end !== "skipped");
              const answered = (job: Failed) => {
                const first = earlier(job);
                return first ? first === "success" : named(job) && later === "success";
              };
              const { outputs, runs, passes } = await verdict(failed, later);
              const label = `${JSON.stringify(failed.map((j) => [j.name.split(" · ").at(-1), named(j), j.own, j.beside]))} later ${later}`;
              expect(passes, label).toBe(failed.every(answered));
              const left = failed.filter((job) => named(job) && !earlier(job));
              const expected = codeFailed ? [] : left.map(fileOf);
              expect(outputs.files!.split(" ").filter(Boolean).sort(), label).toEqual(
                expected.sort(),
              );
              expect(runs, label).toBe(expected.length > 0);
              cases++;
            }
    // 6 group, 6 Mac and 3 startup states, code checks twice and the later
    // confirm twice, less the two with nothing failed.
    expect(cases).toBe(6 * 6 * 3 * 2 * 2 - 2);
  });
});

describe("a batch's Mac lane and Linux journey group", () => {
  type Step = { id?: string; name?: string; if?: string; "continue-on-error"?: string };
  const stepsOf = (file: string, job: string) => workflow(file).jobs[job]!.steps as Step[];
  const sweep = { ...checks.jobs.sweep!.with };

  it("confirms in the job, which stays failed, in the sweep and its Mac retry", () => {
    const verify = workflow("verify.yml");
    for (const id of ["sweep", "mac-retry"]) expect(checks.jobs[id]!.with!.confirm, id).toBe(true);
    const journeys = verify.jobs["linux-e2e"]!.with!;
    const inputs = {
      ...sweep,
      suite: "full",
      confirm: workflowValue(String(journeys.confirm), { inputs: sweep }),
      confirm_in_group: workflowValue(String(journeys.confirm_in_group), { inputs: sweep }),
    };
    const lanes: [Step[], string[], Record<string, unknown>, string][] = [
      [stepsOf("verify.yml", "lane"), ["unit", "e2e"], sweep, JOB_CONFIRM_STEPS[0]!],
      [
        stepsOf("source-journeys.yml", "source-desktop"),
        ["journeys"],
        inputs,
        JOB_CONFIRM_STEPS[1]!,
      ],
    ];
    for (const [steps, tests, contexts, name] of lanes) {
      const confirm = steps.find((step) => step.name === name)!;
      for (const id of tests) {
        const step = steps.find((each) => each.id === id)!;
        // The tests' failure stands, so the job ends failed whatever the confirm answers.
        expect(workflowString(String(step["continue-on-error"]), { inputs: contexts }), id).toBe(
          "false",
        );
        const outcomes = (ids: string[]) =>
          Object.fromEntries(ids.map((each) => [each, { outcome: "skipped" }]));
        const after = {
          ...outcomes(tests),
          [id]: { outcome: "failure" },
          "confirm-read": { outcome: "success" },
        };
        expect(workflowValue(String(confirm.if), { inputs: contexts, steps: after }), id).toBe(
          true,
        );
        // A call that asks for no confirm, such as a branch's request, runs none.
        expect(
          workflowValue(String(confirm.if), { inputs: { suite: "full" }, steps: after }),
          id,
        ).toBe(false);
      }
    }
  });
});

describe("the batch's watch beside lanes that confirm their own files", () => {
  const job = (
    name: string,
    status: string,
    conclusion: string | null = null,
    confirm?: string,
  ) => ({
    id: name.length,
    name,
    status,
    conclusion,
    steps: confirm ? [{ name: LANE_STEP!, conclusion: confirm }] : [],
  });
  const running = (name: string) => job(name, "in_progress");
  const passed = (name: string) => job(name, "completed", "success");

  it("stops the Mac and Windows checks when a job's own confirm failed again", async () => {
    const log = `2026-12-25T03:00:00.0000000Z Confirm round 1 of 3: ${JOURNEY}\n2026-12-25T03:00:00.0000000Z Failed in round 1 of 3.\n`;
    const jobs = [passed(code), job(lane, "completed", "failure", "failure"), running(unit)];
    const found = await batch.stop(jobs, {
      github: githubOf(jobs, { [lane]: log }),
      context: { repo },
      core: { notice: () => {}, warning: () => {} },
      read: new Set<number>(),
    } as never);
    expect(found).toMatchObject({
      kind: "confirm",
      failed: `Desktop journeys (Mac; group 6/10) failed again on ${JOURNEY}`,
    });
  });

  // A lane's confirm can fail after the test groups and Windows ended, so
  // the watch stays while a Mac lane can still be stopped by another lane.
  // Bounded check: every set of two Mac lanes and one Linux journey group
  // still running or passed.
  it("keeps watching while a running Mac lane can be stopped by another lane's confirm", () => {
    const trigger = { inputs: { trigger: "Merge batch" } };
    const windows = workflowString(workflow("batch-checks.yml").jobs.windows!.name!, trigger);
    const journey = `${desktop}Linux journeys / Merge batch · App journeys (Linux; serial group 1/10)`;
    const names = [lane, unit, journey];
    for (let mask = 0; mask < 2 ** names.length; mask++) {
      const jobs = names.map((name, at) => (mask & (1 << at) ? running(name) : passed(name)));
      const macRunning = mask & 0b011;
      const others = names.filter((_name, at) => mask & (1 << at)).length;
      // The skipped Windows check, and the one unexpanded row of a skipped
      // test group confirm matrix.
      const settled = [
        passed(code),
        job(`${BATCH_PULL_CHECKS}${windows}`, "completed", "skipped"),
        job(`${desktop}Confirm failed \${{ matrix.group }}`, "completed", "skipped"),
      ];
      expect(batch.state([...settled, ...jobs], new Set()), `${mask}`).toBe(
        macRunning && others > 1 ? "running" : "ended",
      );
    }
  });
});
