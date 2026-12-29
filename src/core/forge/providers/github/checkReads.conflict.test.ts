// Issues #544 and #1757: GitHub starts no pull_request workflow on a pull
// request that conflicts with its base, while pull_request_target ones still
// run. #544's reading counted only the pull_request_target checks, read
// passed and let the merge card up; #1757's had no check at all, and the
// check watch waited two hours for checks that would never start. The
// answers below are GitHub's for a conflicting pull request of this
// project's own repository (#1825 at 8dfa51b), cut to the fields the app
// reads: mergeable false, mergeable_state dirty, three pull_request_target
// runs that passed, and no pull_request run.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { checkSnapshotSummary } from "@shared/checkSnapshot";
import { afterEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../../../tests/helpers/taskDelivery";
import { createChangeDelivery } from "../../../orchestrator/changeDelivery";
import {
  armWatch,
  CHECK_WATCH_SLOW_MS,
  CHECK_WATCH_WHOLE_AFTER_MS,
  CheckWatcher,
} from "../../../orchestrator/checkWatch";
import { type CardChecksDeps, pendingCiGate } from "../../../orchestrator/crewmateCardChecks";
import type { TypedWake } from "../../../orchestrator/wakes";
import { openInMemoryDatabase } from "../../../storage/db";
import { InboxStore } from "../../../storage/inboxStore";
import { seedTask } from "../../../tasks/seedTask";
import { TaskService } from "../../../tasks/taskService";
import { RepoRegistry } from "../../../workspace/repoRegistry";
import { seedProject } from "../../../workspace/seedProject";
import { GitHubForge } from "./githubForge";

const PROJECT = "/repos/infinitary-labs/infinitary-apps";
const HEAD = "8dfa51b3d36a02be894955b0a33b802474155655";
const BRANCH = "inf/lab-change-544";
const NUMBER = 1825;

/** One pull_request_target workflow of #1825 and the job it ran, both passed. */
const target = (id: number, workflow: string, job: string) => ({
  run: {
    id: 49918051000 + id,
    name: workflow,
    check_suite_id: 134929524000 + id,
    workflow_id: 426392000 + id,
    event: "pull_request_target",
    run_number: 1000 + id,
    run_attempt: 1,
    status: "completed",
    conclusion: "success",
    path: `.github/workflows/${workflow}.yml`,
    run_started_at: "2026-12-16T22:12:58Z",
    head_branch: BRANCH,
    head_sha: HEAD,
    head_repository: { id: 1464393445, full_name: "infinitary-labs/infinitary-apps" },
    pull_requests: [],
  },
  check: {
    id: 153848952000 + id,
    name: job,
    head_sha: HEAD,
    status: "completed",
    conclusion: "success",
    started_at: "2026-12-16T22:13:03Z",
    completed_at: "2026-12-16T22:13:16Z",
    check_suite: { id: 134929524000 + id },
    app: { slug: "github-actions" },
    pull_requests: [],
  },
});

const TARGETS = [
  target(357, "contributor-agreement", "Pull request · Contributor agreement"),
  target(240, "careful-review-check", "Pull request · Careful review check"),
  target(227, "check-file-flag", "Pull request · Check-file flag"),
];

/** The run of `ci` at the newest other pull request's version. */
const CI = {
  ...target(310, "ci", "browser tests").run,
  event: "pull_request",
  head_branch: "inf/earlier-change",
  head_sha: "1a7d0c55e0a94f0c8b1b9d6a4c3e2f1009b8c7d6",
};

type Scenario = {
  /** GitHub's `mergeable` and `mergeable_state`: false and dirty for #1825. */
  mergeable: boolean;
  mergeableState: string;
  runs: typeof TARGETS;
  /** The project's newest other pull request ran its `ci` workflow. */
  usualCi?: true;
};

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

async function github(scenario: Scenario) {
  const server = createServer(async (req, res) => {
    for await (const _ of req);
    const url = new URL(req.url ?? "/", "http://github");
    const path = url.pathname;
    const json = (value: unknown, status = 200) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(value));
    };
    const pull = {
      number: NUMBER,
      html_url: `https://github.com/infinitary-labs/infinitary-apps/pull/${NUMBER}`,
      state: "open",
      merged: false,
      draft: false,
      title: "fix: lab change",
      body: "",
      user: { login: "lab-author" },
      head: {
        ref: BRANCH,
        sha: HEAD,
        repo: { id: 1464393445, full_name: "infinitary-labs/infinitary-apps" },
      },
      base: { ref: "main" },
      mergeable: scenario.mergeable,
      mergeable_state: scenario.mergeableState,
      updated_at: "2026-12-16T22:13:14Z",
    };
    if (req.method === "GET" && path === `${PROJECT}/pulls`) json([pull]);
    else if (req.method === "GET" && path === `${PROJECT}/pulls/${NUMBER}`) json(pull);
    else if (req.method === "GET" && path === `${PROJECT}/commits/${HEAD}/check-runs`)
      json({
        total_count: scenario.runs.length,
        check_runs: scenario.runs.map((one) => one.check),
      });
    else if (req.method === "GET" && path === `${PROJECT}/commits/${HEAD}/status`)
      json({ state: "pending", total_count: 0, statuses: [] });
    else if (
      req.method === "GET" &&
      path === `${PROJECT}/actions/runs` &&
      url.searchParams.get("event") === "pull_request"
    )
      json({ total_count: scenario.usualCi ? 1 : 0, workflow_runs: scenario.usualCi ? [CI] : [] });
    else if (req.method === "GET" && path === `${PROJECT}/actions/runs`)
      json({
        total_count: scenario.runs.length,
        workflow_runs: scenario.runs.map((one) => one.run),
      });
    else if (req.method === "GET" && path === `${PROJECT}/rules/branches/main`) json([]);
    else if (req.method === "GET" && path === PROJECT)
      json({
        id: 1464393445,
        full_name: "infinitary-labs/infinitary-apps",
        default_branch: "main",
        permissions: { push: true },
      });
    else json({ message: "Not Found" }, 404);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanup.push(() => {
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const dir = scratchDir("fm-check-conflict-");
  const forge = new GitHubForge(
    {
      kind: "github",
      host: "github.com",
      owner: "infinitary-labs",
      name: "infinitary-apps",
      dir,
    },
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
    name: "infinitary-apps",
    path: dir,
    setupKind: "adopt",
    origin: "https://github.com/infinitary-labs/infinitary-apps.git",
    delivery: "direct-pr",
    addedAt: 1,
  });
  let now = Date.parse("2026-12-16T22:14:00Z");
  const clock = () => now;
  const tasks = new TaskService({ db, strict: true, now: clock });
  seedTask(tasks, {
    id: "t1",
    title: "Fix the parser",
    repoId: "r1",
    status: "running",
    worktreeDir: dir,
    branch: BRANCH,
  });
  seedDelivery(tasks, "t1", {
    prNumber: NUMBER,
    prUrl: `https://github.com/infinitary-labs/infinitary-apps/pull/${NUMBER}`,
  });
  const repos = new RepoRegistry(db, join(dir, "fleet"));
  const delivery = createChangeDelivery({ tasks, repos, forgeFor: () => forge, now: clock });
  const gate = () => {
    const deps = {
      options: { tasks, repos, checkCi: (taskId: string) => delivery.checks.readForOffer(taskId) },
      host: {
        taskDelivery: () => "direct-pr",
        cards: { openCompletionCard: () => false, threadAwaitingAuthor: () => false },
      },
    } as unknown as CardChecksDeps;
    return pendingCiGate(deps, "t1", undefined, { kind: "merge", after: "close" })?.catch(
      (caught: unknown) => (caught instanceof Error ? caught.message : String(caught)),
    );
  };
  return {
    db,
    tasks,
    delivery,
    gate,
    clock,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

const cell = (tasks: TaskService) => {
  const reading = tasks.get("t1")?.delivery?.checks;
  if (!reading) throw new Error("no reading recorded");
  return checkSnapshotSummary(reading);
};

describe("a pull request GitHub reads as conflicting with its base (#544, #1757)", () => {
  it("#544: its passed pull_request_target checks do not read passed, and the merge card is refused naming the conflict", async () => {
    const { tasks, delivery, gate } = await github({
      mergeable: false,
      mergeableState: "dirty",
      runs: TARGETS,
    });
    const crew = await delivery.checkTool.checkForCrew("t1");
    expect(crew).toContain(
      "Conflict: GitHub reads this pull request as conflicting with main, so it cannot merge and its checks do not read passed.",
    );
    expect(crew).toContain("GitHub starts no pull_request workflow on it while it conflicts");
    expect(crew).toContain(
      "What passes is a pushed version GitHub reads as mergeable, with its checks passed.",
    );
    expect(cell(tasks)).toMatchObject({
      overall: "pending",
      words: "conflicts with newer work · 3 passed",
      dot: "warn",
    });
    const refusal = await gate();
    expect(refusal).toContain(
      "Card refused: GitHub reads this pull request as conflicting with main, so it cannot merge.",
    );
    expect(refusal).toContain(
      "what passes is a pushed version GitHub reads as mergeable, with its checks passed",
    );
    expect(refusal).not.toContain("not passed; a merge decision must wait");
    // The first mate's reading of the same task names the conflict too.
    expect((await delivery.checks.run("t1")).text).toContain(
      "Conflict: GitHub reads this pull request as conflicting with main",
    );
  });

  // A test run not created yet reads pending (INF-20653), and a conflict is why none will come.
  it("tells the crewmate of the conflict at once while the usual test run is still waited for", async () => {
    const { db, tasks, delivery, clock, advance } = await github({
      mergeable: false,
      mergeableState: "dirty",
      runs: TARGETS,
      usualCi: true,
    });
    expect(await delivery.checkTool.checkForCrew("t1")).toContain("ci (not started)");
    expect(tasks.get("t1")?.delivery?.ciWatch).toBeUndefined();
    // A watch armed at the push ends at its next read.
    seedDelivery(tasks, "t1", { headSha: HEAD, ciWatch: armWatch(undefined, HEAD, clock()) });
    const steers: TypedWake[] = [];
    const watcher = new CheckWatcher({
      tasks,
      inbox: new InboxStore(db, { now: clock }),
      read: (taskId, afterTurn) => delivery.checks.readWatched(taskId, afterTurn),
      steer: async (_taskId, wake) => {
        steers.push(wake);
      },
    });
    advance(30_000);
    await watcher.poll(clock());
    expect(steers.map((wake) => wake.facts)).toMatchObject([
      { kind: "checks-settled", outcome: "conflict", head: HEAD },
    ]);
  });

  it("lets the same checks up once GitHub reads the pull request as mergeable", async () => {
    const { tasks, gate } = await github({
      mergeable: true,
      mergeableState: "clean",
      runs: TARGETS,
    });
    expect(await gate()).toBe("checked");
    expect(cell(tasks)).toMatchObject({ overall: "green", words: "3 passed" });
  });

  it("#1757: with no check started, the check watch wakes the crewmate for the conflict instead of waiting", async () => {
    const { db, tasks, delivery, clock, advance } = await github({
      mergeable: false,
      mergeableState: "dirty",
      runs: [],
    });
    // The crewmate pushed and the app armed the watch for the new head.
    seedDelivery(tasks, "t1", { headSha: HEAD, ciWatch: armWatch(undefined, HEAD, clock()) });
    const inbox = new InboxStore(db, { now: clock });
    const steers: TypedWake[] = [];
    const watcher = new CheckWatcher({
      tasks,
      inbox,
      read: (taskId, afterTurn) => delivery.checks.readWatched(taskId, afterTurn),
      steer: async (taskId, wake) => {
        steers.push(wake);
        if (wake.once) inbox.enqueueSteerOnce(taskId, { ...wake, once: wake.once });
      },
    });
    // The pull request is read whole once the watch has stood a while, then every so often.
    const until = clock() + CHECK_WATCH_WHOLE_AFTER_MS + CHECK_WATCH_SLOW_MS;
    while (clock() < until && steers.length === 0) {
      advance(30_000);
      await watcher.poll(clock());
    }
    expect(steers).toHaveLength(1);
    expect(steers[0]?.facts).toMatchObject({
      kind: "checks-settled",
      outcome: "conflict",
      head: HEAD,
    });
    expect(tasks.get("t1")?.delivery?.ciWatch).toBeUndefined();
    expect(cell(tasks)).toMatchObject({ overall: "pending", words: "conflicts with newer work" });
  });
});
