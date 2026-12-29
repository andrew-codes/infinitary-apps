import { describe, expect, it } from "vitest";
import { checkSnapshotSummary } from "../../../../shared/checkSnapshot";
import { ForgeError } from "../../forge";
import { GitHubChecks } from "./checkReads";

// Bounded check of when a check GitHub reports failed holds nothing
// (INF-19710). The rule, written from the task's goal before the code: a
// failed check is allowed to fail only when it is one of the jobs of a
// workflow run that ended in success, and GitHub says the branch its pull
// request goes into does not require it; every other check counts exactly as
// GitHub reports it. The names, ids and answers are batch run 52045133278's, whose
// "Watch for a stop" job lost its runner while the run ended in success.

const HEAD = "c2b33fe32ea925cca72398eb6665b220fcb42f21";
const BRANCH = "infinitary-batch/53dde658";
const NUMBER = 3001;
const RUN = 52045133278;
const SUITE = 140704732620;
const WATCH = {
  id: 160925141689,
  name: "Merge batch · Batch checks / Merge batch · Watch for a stop",
};
const TYPECHECK = {
  id: 160925142033,
  name: "Merge batch · Batch checks / Merge batch · Desktop checks / Merge batch · Check verification request",
};

const RUN_STATES = ["in_progress", "success", "failure", "cancelled"] as const;
const CONCLUSIONS = ["success", "failure", "cancelled", "timed_out", "action_required"] as const;
/** Whose job the check is: this run's, another run's, or no job at all, as a test report's check. */
const JOBS = ["own", "other-run", "none"] as const;
/**
 * What requires the check: nothing, a rule set, or the branch's own protection; nothing on an
 * older Enterprise Server, which knows no rule sets; or unknown, where GitHub refuses the branch.
 */
const RULES = ["none", "rule-set", "protection", "no-rule-sets", "refused"] as const;
/** A pull request that names its base, a batch's that names none, or a branch with no pull request. */
const READ_AS = ["pull", "batch", "branch"] as const;
/** A later run of the same workflow that finished without a check of this name. */
const LATER = ["none", "success", "failure"] as const;

type Case = {
  run: (typeof RUN_STATES)[number];
  conclusion: (typeof CONCLUSIONS)[number];
  job: (typeof JOBS)[number];
  rules: (typeof RULES)[number];
  readAs: (typeof READ_AS)[number];
  later: (typeof LATER)[number];
};

function allowed(c: Case): boolean {
  const notRequired = c.readAs === "branch" || c.rules === "none" || c.rules === "no-rule-sets";
  return c.conclusion === "failure" && c.run === "success" && c.job === "own" && notRequired;
}

function overallOf(c: Case): "green" | "red" | "pending" {
  if (c.conclusion !== "success" && !allowed(c)) return "red";
  // A run still going holds the version until a later run of its workflow
  // passes (INF-16066).
  return c.run === "in_progress" && c.later !== "success" ? "pending" : "green";
}

const workflowRun = (id: number, suite: number, number: number, state: Case["run"]) => ({
  id,
  name: "batch",
  check_suite_id: suite,
  workflow_id: 424213309,
  event: "pull_request",
  run_number: number,
  run_attempt: 1,
  status: state === "in_progress" ? "in_progress" : "completed",
  conclusion: state === "in_progress" ? null : state,
  head_sha: HEAD,
  head_branch: BRANCH,
  head_repository: { id: 1, full_name: "octo/meter" },
  pull_requests: [{ number: NUMBER }],
});

const checkRun = (check: { id: number; name: string }, conclusion: string) => ({
  ...check,
  status: "completed",
  conclusion,
  check_suite: { id: SUITE },
  app: { slug: "github-actions" },
  pull_requests: [{ number: NUMBER }],
});

async function read(c: Case) {
  const workflowRuns = [
    workflowRun(RUN, SUITE, 1566, c.run),
    ...(c.later === "none" ? [] : [workflowRun(RUN + 1, SUITE + 1, 1567, c.later)]),
  ];
  const checkRuns = [checkRun(WATCH, c.conclusion), checkRun(TYPECHECK, "success")];
  const checks = new GitHubChecks({
    place: "GitHub",
    repoPath: "/repos/octo/meter",
    source: "octo/meter",
    read: async (path: string) => {
      if (path.includes("/actions/runs?"))
        return { total_count: workflowRuns.length, workflow_runs: workflowRuns };
      if (path === `/repos/octo/meter/pulls/${NUMBER}`)
        return { number: NUMBER, base: { ref: "main" } };
      if (path === `/repos/octo/meter/actions/jobs/${WATCH.id}` && c.job !== "none")
        return { id: WATCH.id, run_id: c.job === "own" ? RUN : 52035350928 };
      if (path === "/repos/octo/meter/branches/main" && c.rules !== "refused") {
        const contexts = c.rules === "protection" ? [WATCH.name] : [];
        return { name: "main", protection: { required_status_checks: { contexts } } };
      }
      throw new ForgeError("not-found", `GitHub answered 404 to GET ${path}: Not Found`);
    },
    pages: async <T>(path: string, itemsOf: (page: unknown) => T[]) => {
      if (path.endsWith("/check-runs"))
        return { items: itemsOf({ check_runs: checkRuns }), complete: true };
      if (path.endsWith("/status")) return { items: itemsOf({ statuses: [] }), complete: true };
      if (path.endsWith("/annotations")) return { items: itemsOf([]), complete: true };
      if (path.endsWith("/jobs"))
        // The cancelled job had a runner and steps, so a later run's pass never sets it aside.
        return {
          items: itemsOf({
            jobs: [
              {
                id: WATCH.id,
                run_id: RUN,
                status: "completed",
                conclusion: c.conclusion,
                runner_id: 13664,
                steps: [{ number: 1 }],
              },
            ],
          }),
          complete: true,
        };
      if (path.endsWith("/rules/branches/main") && c.rules !== "no-rule-sets")
        return {
          items: itemsOf(
            c.rules === "rule-set"
              ? [
                  {
                    type: "required_status_checks",
                    parameters: { required_status_checks: [{ context: WATCH.name }] },
                  },
                ]
              : [],
          ),
          complete: true,
        };
      throw new ForgeError("not-found", `GitHub answered 404 to GET ${path}: Not Found`);
    },
  });
  const change = { url: null, branch: BRANCH, headSha: HEAD };
  return checks.read(
    c.readAs === "branch"
      ? change
      : { ...change, number: NUMBER, ...(c.readAs === "pull" ? { base: "main" } : {}) },
  );
}

describe("a failed job GitHub's own run passes with (bounded)", () => {
  it("every run state, conclusion, owner of the check, rule, kind of reading and later run", async () => {
    let cases = 0;
    let holdsNothing = 0;
    for (const run of RUN_STATES)
      for (const conclusion of CONCLUSIONS)
        for (const job of JOBS)
          for (const rules of RULES)
            for (const readAs of READ_AS)
              for (const later of LATER) {
                const c: Case = { run, conclusion, job, rules, readAs, later };
                const facts = await read(c);
                const check = facts.items.find((item) => item.name === WATCH.name);
                const got = {
                  state: check?.state,
                  allowed: check?.failureAllowed === true,
                  overall: checkSnapshotSummary({
                    headSha: HEAD,
                    ...facts,
                    absenceDeclared: false,
                  }).overall,
                };
                const want = {
                  state: allowed(c) ? "neutral" : conclusion,
                  allowed: allowed(c),
                  overall: overallOf(c),
                };
                if (JSON.stringify(got) !== JSON.stringify(want))
                  expect({ c, ...got }).toEqual({ c, ...want });
                if (got.allowed) holdsNothing++;
                cases++;
              }
    expect(cases).toBe(4 * 5 * 3 * 5 * 3 * 3);
    // A failed job of its own run that succeeded, by 3 later runs: a branch's own reading under
    // all 5 rules, and each kind of pull request's under the 2 that require nothing.
    expect(holdsNothing).toBe((5 + 2 * 2) * 3);
  });

  it.each([
    ["a server error", new ForgeError("transient", "GitHub answered 502"), "transient"],
    ["a refused sign-in", new ForgeError("sign-in", "GitHub answered 401"), "sign-in"],
  ])("fails the reading on %s instead of guessing", async (_, refusal, failure) => {
    const run = workflowRun(RUN, SUITE, 1566, "success");
    const checks = new GitHubChecks({
      place: "GitHub",
      repoPath: "/repos/octo/meter",
      source: "octo/meter",
      read: async (path: string) => {
        if (path.includes("/actions/jobs/")) throw refusal;
        return { total_count: 1, workflow_runs: [run] };
      },
      pages: async <T>(path: string, itemsOf: (page: unknown) => T[]) => ({
        items: path.endsWith("/check-runs")
          ? itemsOf({ check_runs: [checkRun(WATCH, "failure")] })
          : itemsOf({ statuses: [] }),
        complete: true,
      }),
    });
    await expect(checks.read({ url: null, branch: BRANCH, headSha: HEAD })).rejects.toMatchObject({
      failure,
    });
  });
});
