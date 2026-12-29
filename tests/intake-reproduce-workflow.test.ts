/**
 * The fences of the reproduce lab's two workflow files (docs/outside-intake.md, "Reproduced on
 * GitHub"), whose sources live here and whose copies run in the lab's own repository. The intent is
 * the approved plan's reproduction part (INF-15909, INF-16043): a stranger's issue, comment or pull
 * request never starts one; only the agent's step holds the plan's sign-in; nothing there can write
 * to the app's repository or fill a cache; and a reproduction counts only after a watcher and a
 * rerun, neither with a model or the sign-in.
 */

import { describe, expect, it } from "vitest";
import { jobStarts, loadYamlFile, workflowString } from "./helpers/releaseWorkflows";
import { sparseCheckoutGaps } from "./helpers/sparseCheckout";

type Step = {
  if?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
};
type Job = {
  if?: string;
  environment?: string;
  permissions?: Record<string, string>;
  "timeout-minutes"?: number;
  uses?: string;
  secrets?: unknown;
  steps?: Step[];
};
type Workflow = {
  on: Record<string, unknown>;
  permissions: Record<string, string>;
  concurrency?: { group: string; "cancel-in-progress": boolean };
  jobs: Record<string, Job>;
};
const main = loadYamlFile("scripts/intake/reproduce/lab/reproduce.yml") as Workflow;
const one = loadYamlFile("scripts/intake/reproduce/lab/reproduce-one.yml") as Workflow;
const jobs = [...Object.entries(main.jobs), ...Object.entries(one.jobs)];
const withSteps = jobs.filter((entry): entry is [string, Job & { steps: Step[] }] =>
  Boolean(entry[1].steps),
);

const starts = (job: Job, contexts: Record<string, unknown>) =>
  jobStarts(job.if!, contexts, { success: true, failure: false, always: true, cancelled: false });

describe("the reproduce lab's workflow files", () => {
  it("start on a timer or by hand alone", () => {
    expect(Object.keys(main.on).sort()).toEqual(["schedule", "workflow_dispatch"]);
    expect(Object.keys(one.on)).toEqual(["workflow_call"]);
  });

  // GitHub drops a waiting start for a newer one in its group, and the timer starts while it is off too.
  it("work on bugs one run at a time, and never drop a start by hand for an idle timer's", () => {
    expect(main.concurrency!["cancel-in-progress"]).toBe(false);
    const group = (event_name: string, mode?: string, TIMER = "") =>
      workflowString(main.concurrency!.group, {
        github: { event_name, run_id: 77 },
        inputs: mode ? { mode } : {},
        vars: { TIMER },
      });
    expect(group("schedule", undefined, "on")).toBe("reproduce-bugs");
    expect(group("workflow_dispatch", "bugs")).toBe("reproduce-bugs");
    expect(group("schedule")).toBe("reproduce-77");
    expect(group("workflow_dispatch", "crafted")).toBe("reproduce-crafted");
  });

  it("run the timer only once the repository's variable turns it on, and only from main", () => {
    const list = (event_name: string, ref: string, TIMER = "") =>
      starts(main.jobs.list!, { github: { event_name, ref }, vars: { TIMER } });
    expect(list("schedule", "refs/heads/main")).toBe(false);
    expect(list("schedule", "refs/heads/main", "on")).toBe(true);
    expect(list("workflow_dispatch", "refs/heads/main")).toBe(true);
    expect(list("workflow_dispatch", "refs/heads/tmp/other", "on")).toBe(false);
  });

  it("name the sign-in in the agent's one step alone, in the environment that only main reaches", () => {
    const naming = withSteps.flatMap(([id, job]) =>
      job.steps
        .filter((step) => JSON.stringify(step).includes("secrets."))
        .map((step) => [id, step.env?.CLAUDE_CODE_OAUTH_TOKEN]),
    );
    expect(naming).toEqual([["agent", "${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}"]]);
    expect(one.jobs.agent!.environment).toBe(
      "${{ inputs.mode == 'planted' && 'planted' || 'reproduce' }}",
    );
    for (const [id, job] of jobs) if (id !== "agent") expect(job.environment, id).toBeUndefined();
    // Without it a called workflow's job can find its environment's secret empty.
    expect(main.jobs.bug!.secrets).toBe("inherit");
  });

  it("give one job a write, the watcher's to turn the runs off, and the agent and rerun no scope at all", () => {
    const writes = jobs.flatMap(([id, job]) =>
      Object.entries(job.permissions ?? {}).flatMap(([scope, level]) =>
        level === "write" ? [`${id} ${scope}`] : [],
      ),
    );
    // GitHub refuses a called workflow a scope its caller does not hold, so the caller names it too.
    expect(writes).toEqual(["bug actions", "watch actions"]);
    expect(one.permissions).toEqual({});
    expect(main.permissions).toEqual({ contents: "read" });
    for (const id of ["agent", "rerun"]) expect(one.jobs[id]!.permissions, id).toEqual({});
  });

  it("keep no cache and no checkout credential, and cap every job's time", () => {
    for (const [id, job] of withSteps) {
      expect(job["timeout-minutes"], id).toBeGreaterThan(0);
      for (const step of job.steps) {
        expect(step.uses ?? "", id).not.toMatch(/^actions\/cache/);
        expect(step.with?.cache, id).toBeUndefined();
        if (step.uses?.startsWith("actions/checkout@"))
          expect(step.with?.["persist-credentials"], id).toBe(false);
      }
    }
  });

  it("check out every file their scripts import", () => {
    for (const [id, job] of withSteps) {
      const sparse = sparseCheckoutGaps(job)!;
      expect(sparse.scripts.length, id).toBeGreaterThan(0);
      expect(sparse.gaps, id).toEqual([]);
    }
  });

  it("rerun only what the agent says it reproduced and the watcher read as clean", () => {
    const rerun = (reproduced: string, clean: string) =>
      starts(one.jobs.rerun!, {
        needs: { agent: { outputs: { reproduced } }, watch: { outputs: { clean } } },
      });
    expect(rerun("true", "true")).toBe(true);
    expect(rerun("true", "false")).toBe(false);
    expect(rerun("true", "")).toBe(false);
    expect(rerun("false", "true")).toBe(false);
  });

  // A lost machine gives no output at all, and nobody saw what its agent did.
  it("watch every run whose agent began, a lost machine's too, and pause on anything but a clean log", () => {
    const watch = (result: string, began: string) =>
      starts(one.jobs.watch!, {
        inputs: { mode: "bugs" },
        needs: { agent: { result, outputs: { began } } },
      });
    expect(watch("success", "yes")).toBe(true);
    expect(watch("failure", "yes")).toBe(true);
    expect(watch("failure", "")).toBe(true);
    expect(watch("failure", "no")).toBe(false);
    const pause = one.jobs.watch!.steps!.find((step) => step.run?.includes("--pause"))!;
    const pauses = (clean: string, mode: string) =>
      jobStarts(
        pause.if!,
        { inputs: { mode }, steps: { watch: { outputs: { clean } } } },
        { success: false, failure: true, always: true, cancelled: false },
      );
    expect(pauses("false", "bugs")).toBe(true);
    expect(pauses("", "bugs")).toBe(true);
    expect(pauses("true", "bugs")).toBe(false);
    expect(pauses("false", "crafted")).toBe(false);
  });
});
