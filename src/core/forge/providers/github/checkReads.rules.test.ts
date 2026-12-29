// Issue #1939: a pull request's page showed a blocked or failed security check
// while the task's check reading said nothing failed. Each case below is one way
// GitHub holds a pull request without a check run or a commit status for it,
// answered as GitHub's REST API documents it.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { checkSnapshotSummary, checksStillRunning } from "@shared/checkSnapshot";
import { afterEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../../../tests/helpers/taskDelivery";
import { createChangeDelivery } from "../../../orchestrator/changeDelivery";
import type { CardChecksDeps } from "../../../orchestrator/crewmateCardChecks";
import { pendingCiGate } from "../../../orchestrator/crewmateCardChecks";
import { openInMemoryDatabase } from "../../../storage/db";
import { seedTask } from "../../../tasks/seedTask";
import { TaskService } from "../../../tasks/taskService";
import { RepoRegistry } from "../../../workspace/repoRegistry";
import { seedProject } from "../../../workspace/seedProject";
import { GitHubForge } from "./githubForge";

const PROJECT = "/repos/octo/meter";
const HEAD = "4f1c2a9e8b7d6c5f4e3d2c1b0a99887766554433";
const BRANCH = "fm/task-codeql";
const NUMBER = 77;
const CHANGE = { number: NUMBER, url: null, branch: BRANCH, headSha: HEAD, base: "main" };

type Scenario = {
  /** GitHub's `mergeable_state` for the pull request. */
  mergeableState: string;
  checkRuns: unknown[];
  statuses: unknown[];
  workflowRuns: unknown[];
  /** `GET /rules/branches/main`; undefined answers 404, as an older Enterprise Server does. */
  branchRules?: unknown[];
  /** The checks the branch's own classic protection requires. */
  protects?: string[];
  /** `GET /actions/jobs/<id>` by the job's id; one left out answers 404. */
  jobs?: Record<number, unknown>;
};

const lintPassed = {
  id: 9001,
  name: "lint",
  status: "completed",
  conclusion: "success",
  check_suite: { id: 5001 },
  app: { slug: "some-ci-app" },
  pull_requests: [{ number: NUMBER }],
  started_at: "2026-12-18T20:00:00Z",
  completed_at: "2026-12-18T20:02:00Z",
};

const requiresCodeql = [
  {
    type: "required_status_checks",
    ruleset_id: 42,
    ruleset_source_type: "Repository",
    ruleset_source: "octo/meter",
    parameters: {
      strict_required_status_checks_policy: false,
      required_status_checks: [{ context: "CodeQL" }],
    },
  },
];

const codeScanning = [
  {
    type: "code_scanning",
    ruleset_id: 43,
    parameters: {
      code_scanning_tools: [
        { tool: "CodeQL", security_alerts_threshold: "high_or_higher", alerts_threshold: "errors" },
      ],
    },
  },
];

const codeqlRun = (conclusion: string, runNumber = 12, suite = 6001) => ({
  id: 7000 + runNumber,
  name: "CodeQL",
  check_suite_id: suite,
  workflow_id: 3001,
  event: "pull_request",
  run_number: runNumber,
  run_attempt: 1,
  status: "completed",
  conclusion,
  path: ".github/workflows/codeql.yml",
  run_started_at: "2026-12-18T20:00:00Z",
  head_branch: BRANCH,
  head_sha: HEAD,
  head_repository: { id: 1, full_name: "octo/meter" },
  pull_requests: [{ number: NUMBER, head: { ref: BRANCH, repo: { id: 1 } } }],
});

const codeqlCheck = (conclusion: string, suite = 6001) => ({
  ...lintPassed,
  id: 9002,
  name: "CodeQL",
  conclusion,
  check_suite: { id: suite },
  app: { slug: "github-actions" },
});

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

async function github(scenario: Scenario) {
  const server = createServer(async (req, res) => {
    for await (const _ of req);
    const path = new URL(req.url ?? "/", "http://github").pathname;
    const json = (value: unknown, status = 200) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(value));
    };
    const pull = {
      number: NUMBER,
      html_url: `https://github.com/octo/meter/pull/${NUMBER}`,
      state: "open",
      merged: false,
      draft: false,
      title: "fix: scan the parser",
      body: "",
      node_id: "PR_meter",
      user: { login: "octo" },
      head: { ref: BRANCH, sha: HEAD, repo: { id: 1, full_name: "octo/meter" } },
      base: { ref: "main" },
      mergeable: true,
      mergeable_state: scenario.mergeableState,
      updated_at: "2026-12-18T20:03:00Z",
    };
    if (req.method === "GET" && path === `${PROJECT}/pulls`) json([pull]);
    else if (req.method === "GET" && path === `${PROJECT}/pulls/${NUMBER}`) json(pull);
    else if (req.method === "GET" && path === `${PROJECT}/commits/${HEAD}/check-runs`)
      json({ total_count: scenario.checkRuns.length, check_runs: scenario.checkRuns });
    else if (req.method === "GET" && path === `${PROJECT}/commits/${HEAD}/status`)
      json({
        state: "pending",
        total_count: scenario.statuses.length,
        statuses: scenario.statuses,
      });
    else if (req.method === "GET" && path === `${PROJECT}/actions/runs`)
      json({ total_count: scenario.workflowRuns.length, workflow_runs: scenario.workflowRuns });
    else if (
      req.method === "GET" &&
      path === `${PROJECT}/rules/branches/main` &&
      scenario.branchRules
    )
      json(scenario.branchRules);
    else if (req.method === "GET" && path === `${PROJECT}/branches/main`)
      json({
        name: "main",
        protection: { required_status_checks: { contexts: scenario.protects ?? [] } },
      });
    else if (req.method === "GET" && scenario.jobs?.[Number(path.split("/actions/jobs/")[1])])
      json(scenario.jobs[Number(path.split("/actions/jobs/")[1])]);
    else if (req.method === "GET" && path === PROJECT)
      json({ id: 1, full_name: "octo/meter", default_branch: "main", permissions: { push: true } });
    else if (req.method === "POST" && path === "/graphql")
      json({
        data: {
          repository: {
            pullRequest: {
              reviewDecision: null,
              reviewRequests: { nodes: [] },
              latestOpinionatedReviews: { nodes: [] },
            },
          },
        },
      });
    else json({ message: "Not Found" }, 404);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanup.push(() => {
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const dir = scratchDir("fm-check-rules-");
  const forge = new GitHubForge(
    { kind: "github", host: "github.com", owner: "octo", name: "meter", dir },
    {
      apiBaseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      token: async () => "gho_test",
    },
  );
  const db = openInMemoryDatabase();
  cleanup.push(() => {
    db.close();
  });
  seedProject(db, {
    id: "r1",
    name: "meter",
    path: dir,
    setupKind: "adopt",
    origin: "https://github.com/octo/meter.git",
    delivery: "direct-pr",
    addedAt: 1,
  });
  const now = Date.parse("2026-12-18T20:05:00Z");
  const tasks = new TaskService({ db, strict: true, now: () => now });
  seedTask(tasks, {
    id: "t1",
    title: "Scan the parser",
    repoId: "r1",
    status: "running",
    worktreeDir: dir,
    branch: BRANCH,
  });
  seedDelivery(tasks, "t1", {
    prNumber: NUMBER,
    prUrl: `https://github.com/octo/meter/pull/${NUMBER}`,
  });
  const repos = new RepoRegistry(db, join(dir, "fleet"));
  const delivery = createChangeDelivery({ tasks, repos, forgeFor: () => forge, now: () => now });
  return { forge, delivery, tasks, repos };
}

describe("checks GitHub holds a pull request for without a check run or status (#1939)", () => {
  it("reads a check the base branch's rules require that never reported as required and held, not running", async () => {
    const { forge } = await github({
      mergeableState: "blocked",
      checkRuns: [lintPassed],
      statuses: [],
      workflowRuns: [],
      branchRules: requiresCodeql,
    });
    const reading = await forge.checks(CHANGE);
    expect(reading.complete).toBe(true);
    expect(
      reading.items.map(({ name, state, manual, expected }) => ({ name, state, manual, expected })),
    ).toEqual([
      { name: "lint", state: "success", manual: undefined, expected: undefined },
      { name: "CodeQL", state: "neutral", manual: true, expected: true },
    ]);
    const snapshot = {
      headSha: HEAD,
      items: reading.items.map(({ name, state, manual, expected }) => ({
        name,
        state,
        ...(manual ? { manual } : {}),
        ...(expected ? { expected } : {}),
      })),
      complete: true,
      absenceDeclared: false,
    };
    expect(checkSnapshotSummary(snapshot)).toMatchObject({
      overall: "pending",
      words: "1 passed · 1 required, not reported",
    });
    // Nothing is running for it, so the check watch does not wait two hours on it.
    expect(checksStillRunning(snapshot)).toBe(false);
  });

  it("drops the required check once a status of its name reports", async () => {
    const { forge } = await github({
      mergeableState: "blocked",
      checkRuns: [lintPassed],
      statuses: [
        { id: 1, context: "CodeQL", state: "pending", created_at: "2026-12-18T20:01:00Z" },
      ],
      workflowRuns: [],
      branchRules: requiresCodeql,
    });
    expect((await forge.checks(CHANGE)).items.map(({ name, state }) => [name, state])).toEqual([
      ["lint", "success"],
      ["CodeQL", "pending"],
    ]);
  });

  it("reads a branch's rules as none when GitHub does not answer them", async () => {
    const { forge } = await github({
      mergeableState: "blocked",
      checkRuns: [lintPassed],
      statuses: [],
      workflowRuns: [],
    });
    const reading = await forge.checks(CHANGE);
    expect(reading.complete).toBe(true);
    expect(reading.items.map(({ name }) => name)).toEqual(["lint"]);
  });

  it.each(["startup_failure", "action_required"])(
    "reads a workflow run that finished %s with no job as its run",
    async (conclusion) => {
      const { forge } = await github({
        mergeableState: "unstable",
        checkRuns: [lintPassed],
        statuses: [],
        workflowRuns: [codeqlRun(conclusion)],
        branchRules: [],
      });
      expect(
        (await forge.checks(CHANGE)).items.map(({ name, state, run, summary }) => ({
          name,
          state,
          run,
          summary,
        })),
      ).toEqual([
        { name: "lint", state: "success", run: undefined, summary: undefined },
        { name: "CodeQL (run 12)", state: conclusion, run: 7012, summary: true },
      ]);
    },
  );

  it("lets a later run of the same workflow decide a run that failed to start", async () => {
    const { forge } = await github({
      mergeableState: "clean",
      checkRuns: [lintPassed, codeqlCheck("success", 6002)],
      statuses: [],
      workflowRuns: [codeqlRun("startup_failure"), codeqlRun("success", 13, 6002)],
      branchRules: [],
    });
    expect((await forge.checks(CHANGE)).items.map(({ name, state }) => [name, state])).toEqual([
      ["lint", "success"],
      ["CodeQL", "success"],
    ]);
  });

  it("holds for a code scanning rule's tool only while GitHub reads the pull request blocked", async () => {
    const blocked = await github({
      mergeableState: "blocked",
      checkRuns: [lintPassed],
      statuses: [],
      workflowRuns: [],
      branchRules: codeScanning,
    });
    expect(
      (await blocked.forge.checks(CHANGE)).items.map(({ name, expected }) => [name, expected]),
    ).toEqual([
      ["lint", undefined],
      ["CodeQL", true],
    ]);
    const clean = await github({
      mergeableState: "clean",
      checkRuns: [lintPassed],
      statuses: [],
      workflowRuns: [],
      branchRules: codeScanning,
    });
    expect((await clean.forge.checks(CHANGE)).items.map(({ name }) => name)).toEqual(["lint"]);
    // A scan that reported is read as its own check, failed here.
    const scanned = await github({
      mergeableState: "blocked",
      checkRuns: [lintPassed, codeqlCheck("failure")],
      statuses: [],
      workflowRuns: [codeqlRun("failure")],
      branchRules: codeScanning,
    });
    expect(
      (await scanned.forge.checks(CHANGE)).items.map(({ name, state }) => [name, state]),
    ).toEqual([
      ["lint", "success"],
      ["CodeQL", "failure"],
    ]);
  });

  it("names the required check in check_change with what holds it", async () => {
    const { delivery } = await github({
      mergeableState: "blocked",
      checkRuns: [lintPassed],
      statuses: [],
      workflowRuns: [],
      branchRules: requiresCodeql,
    });
    const answer = await delivery.checkTool.checkForCrew("t1");
    expect(answer).toContain("- lint: completed / success");
    expect(answer).toContain(
      "- CodeQL: expected / required by a rule on the base branch, not reported",
    );
    expect(answer).toContain(
      "CodeQL is required by a rule on the base branch and has not reported at this version",
    );
    expect(answer).not.toContain("nothing in this reading explains it");
  });

  // Intent: INF-19710, a job the workflow lets fail holds nothing once its run ended in
  // success; the bounded check beside this file owns when. This owns what the crew reads.
  it.each([
    [[], "completed / failure, allowed to fail, so it holds nothing"],
    [requiresCodeql, "completed / failure"],
  ])(
    "says in check_change how a job its workflow lets fail counts (rules: %j)",
    async (branchRules, words) => {
      const { delivery } = await github({
        mergeableState: "unstable",
        checkRuns: [lintPassed, codeqlCheck("failure")],
        statuses: [],
        workflowRuns: [codeqlRun("success")],
        branchRules,
        jobs: { 9002: { id: 9002, run_id: 7012, conclusion: "failure" } },
      });
      expect((await delivery.checkTool.checkForCrew("t1")).split("\n")).toContain(
        `- CodeQL: ${words}`,
      );
    },
  );

  // Intent: a pull request is not sent to merge while a check its base branch requires has not
  // reported, a pull request reviewed by its number included. GitHub reads this one clean, as
  // it does for a sign-in a rule set exempts, so the reading alone can hold it.
  it.each([
    ["a rule set", { branchRules: requiresCodeql }],
    ["classic branch protection", { branchRules: [], protects: ["CodeQL"] }],
  ])("holds a merge review while a check %s requires has not reported", async (_by, requires) => {
    const holding = await github({
      mergeableState: "clean",
      checkRuns: [lintPassed],
      statuses: [],
      workflowRuns: [],
      ...requires,
    });
    const { tasks, delivery } = holding;
    await delivery.checkTool.checkForCrew("t1", { pull: NUMBER });
    const review = tasks.get("t1")?.delivery?.mergeReviews?.[0];
    if (!review) throw new Error("no review stored");
    expect(await delivery.reviews.reviewGate("t1", review.id)).toMatch(/^Card refused: .*checks/);
    expect(await delivery.reviews.mergeReview("t1", review.id)).toMatchObject({
      ok: false,
      stop: "checks",
    });
  });

  it("says the reading may be incomplete when GitHub reads blocked for a rule it cannot read", async () => {
    // Such as a rule that asks for signed commits, which no check shows.
    const blocked = await github({
      mergeableState: "blocked",
      checkRuns: [lintPassed],
      statuses: [],
      workflowRuns: [],
      branchRules: [],
    });
    expect(await blocked.delivery.checkTool.checkForCrew("t1")).toContain(
      "GitHub reads this pull request blocked, and nothing in this reading explains it, so the reading may be incomplete",
    );
    const clean = await github({
      mergeableState: "clean",
      checkRuns: [lintPassed],
      statuses: [],
      workflowRuns: [],
      branchRules: [],
    });
    expect(await clean.delivery.checkTool.checkForCrew("t1")).not.toContain(
      "nothing in this reading explains it",
    );
  });

  // Intent: outside issue #544's second case (INF-15060, INF-17809): the merge card went up as
  // passed while a check classic branch protection requires had not reported.
  it("refuses the merge card while a check classic branch protection requires has not reported", async () => {
    const { delivery, tasks, repos } = await github({
      mergeableState: "blocked",
      checkRuns: [lintPassed],
      statuses: [],
      workflowRuns: [],
      branchRules: [],
      protects: ["browser tests"],
    });
    expect(await delivery.checkTool.checkForCrew("t1")).toContain(
      "browser tests is required by a rule on the base branch and has not reported at this version",
    );
    const deps = {
      options: { tasks, repos, checkCi: (taskId: string) => delivery.checks.readForOffer(taskId) },
      host: {
        taskDelivery: () => "direct-pr",
        cards: { openCompletionCard: () => false, threadAwaitingAuthor: () => false },
      },
    } as unknown as CardChecksDeps;
    const refusal = await pendingCiGate(deps, "t1", undefined, {
      kind: "merge",
      after: "close",
    })?.catch((caught: unknown) => (caught instanceof Error ? caught.message : String(caught)));
    expect(refusal).toContain("Card refused");
    expect(refusal).toContain("browser tests");
  });

  it("says so in the merge card's checks hold when no check reported and GitHub reads blocked", async () => {
    const { delivery, tasks, repos } = await github({
      mergeableState: "blocked",
      checkRuns: [],
      statuses: [],
      workflowRuns: [],
      branchRules: [],
    });
    const deps = {
      options: { tasks, repos, checkCi: (taskId: string) => delivery.checks.readForOffer(taskId) },
      host: {
        taskDelivery: () => "direct-pr",
        cards: { openCompletionCard: () => false, threadAwaitingAuthor: () => false },
      },
    } as unknown as CardChecksDeps;
    const refusal = await pendingCiGate(deps, "t1", undefined, {
      kind: "merge",
      after: "close",
    })?.catch((caught: unknown) => (caught instanceof Error ? caught.message : String(caught)));
    expect(refusal).toContain("No check has run at this version");
    expect(refusal).toContain(
      "The project's host reads this pull request blocked, and nothing in the reading explains it, so the reading may be incomplete",
    );
  });
});
