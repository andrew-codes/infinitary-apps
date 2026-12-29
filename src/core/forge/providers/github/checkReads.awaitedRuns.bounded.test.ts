import { join } from "node:path";
import { checkSnapshotSummary, checksThatRan } from "@shared/checkSnapshot";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../../../tests/helpers/scratchDirs";
import { WORKFLOWS_WAIT_MS } from "../../awaitedWorkflows";
import { FirstReads } from "../../firstReads";
import { ForgeError } from "../../forge";
import { GitHubChecks } from "./checkReads";

// Bounded check of when a pull request may read passed (outside issue #544's third case and its
// second, INF-20653 and INF-17809). The rules, written from those tasks' goals before the code:
// 1. A pull request version first read under ten minutes ago does not read passed while a
//    workflow the newest other pull_request version ran has no run at it, across a restart of the
//    app; after that, and in a project whose pull requests run no workflow, nothing waits for it.
// 2. A pull request does not read passed while a check its base branch requires, by a rule set or
//    by classic branch protection, has not reported, however old the version is.
// A row for either is no check that ran, so it never ends a project's no-checks setting.
// The names, ids and the 75 seconds are the reproduction's, from GitHub's saved answers.

const HEAD = "8dfa51b3d36a02be894955b0a33b802474155655";
const EARLIER = "1a7d0c55e0a94f0c8b1b9d6a4c3e2f1009b8c7d6";
const OLDER = "2b8e1d66f1ba5a1d9c2cae7b5d4f30211ac9d8e7";
const NUMBER = 1825;
const REPO = { id: 1464393445, full_name: "infinitary-labs/infinitary-apps" };
const REPO_PATH = `/repos/${REPO.full_name}`;
const FIRST = Date.parse("2026-12-16T22:13:00Z");

const CI = { id: 424213310, name: "ci" };
const DOCS = { id: 424213377, name: "docs-site" };
const RETIRED = { id: 424213301, name: "old-ci" };
const TEST_CHECK = "browser tests";

const AGES = [0, 75_000, WORKFLOWS_WAIT_MS - 1, WORKFLOWS_WAIT_MS, 2 * 3_600_000];
/** What the newest other pull_request version ran; an older one ran a workflow since retired. */
const USUAL = { nothing: [], ci: [CI], "ci and docs": [CI, DOCS] } as const;
/** The version's own `ci` run. */
const OWN = ["not created", "passed", "failed", "running", "cancelled with no job"] as const;
/** What else has reported at the version. */
const BESIDE = ["nothing", "a passed status", "a skipped check"] as const;
/** What requires the test check. */
const REQUIRED = ["nothing", "a rule set", "branch protection", "unknown"] as const;
const READ_AS = ["pull request", "batch", "branch"] as const;

type Case = {
  age: number;
  usual: keyof typeof USUAL;
  own: (typeof OWN)[number];
  beside: (typeof BESIDE)[number];
  required: (typeof REQUIRED)[number];
  readAs: (typeof READ_AS)[number];
};

const reported = (c: Case) => ["passed", "failed", "running"].includes(c.own);

/** The rules above, with the reader's older ones: red wins, and a reading where nothing ran waits. */
function overallOf(c: Case): "green" | "red" | "pending" {
  if (c.own === "failed") return "red";
  if (c.own === "running") return "pending";
  if (c.readAs === "pull request") {
    if ((c.required === "a rule set" || c.required === "branch protection") && !reported(c))
      return "pending";
    const lacks = USUAL[c.usual].some(({ id }) => id !== CI.id || c.own === "not created");
    if (lacks && c.age < WORKFLOWS_WAIT_MS) return "pending";
  }
  return c.own === "passed" || c.beside === "a passed status" ? "green" : "pending";
}

const run = (
  workflow: { id: number; name: string },
  head: string,
  state: (typeof OWN)[number],
) => ({
  id: workflow.id * 10,
  name: workflow.name,
  check_suite_id: workflow.id * 100,
  workflow_id: workflow.id,
  event: "pull_request",
  run_number: 4490,
  run_attempt: 1,
  status: state === "running" ? "in_progress" : "completed",
  conclusion:
    state === "running"
      ? null
      : state === "passed"
        ? "success"
        : state === "failed"
          ? "failure"
          : "cancelled",
  head_sha: head,
  head_repository: REPO,
  pull_requests: head === HEAD ? [{ number: NUMBER }] : [],
});

function reader(c: Case, firstReads: FirstReads) {
  const own = c.own === "not created" ? [] : [run(CI, HEAD, c.own)];
  const checkRuns = [
    ...(reported(c)
      ? [
          {
            id: 9003,
            name: TEST_CHECK,
            status: own[0]?.status ?? "",
            conclusion: own[0]?.conclusion ?? null,
            check_suite: { id: CI.id * 100 },
            app: { slug: "github-actions" },
          },
        ]
      : []),
    ...(c.beside === "a skipped check"
      ? [{ id: 9004, name: "Preview comment", status: "completed", conclusion: "skipped" }]
      : []),
  ];
  const statuses =
    c.beside === "a passed status"
      ? [{ id: 1, context: "Vercel – examples-todomvc", state: "success" }]
      : [];
  return new GitHubChecks({
    place: "GitHub",
    repoPath: REPO_PATH,
    source: REPO.full_name,
    firstRead: (version, now) => firstReads.of(version, now),
    read: async (path) => {
      if (path.includes(`/actions/runs?head_sha=${HEAD}`))
        return { total_count: own.length, workflow_runs: own };
      if (path.includes("/actions/runs?event=pull_request"))
        return {
          workflow_runs: [
            ...own,
            ...USUAL[c.usual].map((workflow) => run(workflow, EARLIER, "passed")),
            ...(USUAL[c.usual].length > 0 ? [run(RETIRED, OLDER, "passed")] : []),
          ],
        };
      if (path === `${REPO_PATH}/branches/main` && c.required !== "unknown")
        return {
          name: "main",
          protection: {
            required_status_checks: {
              contexts: c.required === "branch protection" ? [TEST_CHECK] : [],
            },
          },
        };
      throw new ForgeError("not-found", `GitHub answered 404 to GET ${path}: Not Found`);
    },
    pages: async (path, itemsOf) => {
      if (path.endsWith("/check-runs"))
        return { items: itemsOf({ check_runs: checkRuns }), complete: true };
      if (path.endsWith("/status")) return { items: itemsOf({ statuses }), complete: true };
      if (path.endsWith("/rules/branches/main"))
        return {
          items: itemsOf(
            c.required === "a rule set"
              ? [
                  {
                    type: "required_status_checks",
                    parameters: { required_status_checks: [{ context: TEST_CHECK }] },
                  },
                ]
              : [],
          ),
          complete: true,
        };
      return { items: itemsOf([]), complete: true };
    },
  });
}

function changeOf(readAs: Case["readAs"]) {
  const change = { url: null, headSha: HEAD };
  if (readAs === "branch") return { ...change, branch: "inf/lab-change-544" };
  if (readAs === "batch") return { ...change, number: NUMBER, branch: "infinitary-batch/53dde658" };
  return { ...change, number: NUMBER, branch: "inf/lab-change-544", base: "main" };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a pull request whose test run or required check has not come (bounded)", () => {
  it("every age, usual workflows, own run, other report, requirement and kind of reading", async () => {
    const dir = scratchDir("fm-awaited-runs-");
    const wrong: string[] = [];
    let cases = 0;
    let waited = 0;
    for (const usual of Object.keys(USUAL) as Case["usual"][])
      for (const own of OWN)
        for (const beside of BESIDE)
          for (const required of REQUIRED)
            for (const readAs of READ_AS) {
              const file = join(dir, `${cases}.json`);
              for (const age of AGES) {
                const c: Case = { age, usual, own, beside, required, readAs };
                vi.setSystemTime(FIRST + age);
                // A new FirstReads on the same file is the app started again.
                const facts = await reader(c, new FirstReads(file)).read(changeOf(readAs));
                const overall = checkSnapshotSummary({
                  headSha: HEAD,
                  ...facts,
                  absenceDeclared: false,
                }).overall;
                const ran = checksThatRan(facts.items).map(({ name }) => name);
                const real = [
                  ...(reported(c) ? [TEST_CHECK] : []),
                  ...(own === "running" ? ["ci (run 4490)"] : []),
                  ...(beside === "a passed status" ? ["Vercel – examples-todomvc"] : []),
                ];
                if (overall !== overallOf(c) || ran.sort().join() !== real.sort().join())
                  wrong.push(`${JSON.stringify(c)}: ${overall}, ran ${ran}`);
                if (facts.items.some((item) => item.name.endsWith("(not started)"))) waited++;
                cases++;
              }
            }
    expect(wrong).toEqual([]);
    expect(cases).toBe(5 * 3 * 5 * 3 * 4 * 3);
    expect(waited).toBeGreaterThan(0);
  });

  it("names the workflow it waits for once, as pending", async () => {
    vi.setSystemTime(FIRST);
    const c: Case = {
      age: 0,
      usual: "ci",
      own: "not created",
      beside: "a passed status",
      required: "nothing",
      readAs: "pull request",
    };
    const facts = await reader(c, new FirstReads()).read(changeOf("pull request"));
    expect(facts.items.map(({ name, state }) => [name, state])).toEqual([
      ["Vercel – examples-todomvc", "success"],
      ["ci (not started)", "pending"],
    ]);
  });

  it("keeps a watch on a version whose required check has not reported while its run may still come", async () => {
    vi.setSystemTime(FIRST);
    const c: Case = {
      age: 0,
      usual: "ci",
      own: "not created",
      beside: "nothing",
      required: "branch protection",
      readAs: "pull request",
    };
    const facts = await reader(c, new FirstReads()).read(changeOf("pull request"));
    expect(facts.items.map(({ name, state }) => [name, state])).toEqual([
      [TEST_CHECK, "neutral"],
      ["ci (not started)", "pending"],
    ]);
  });
});
