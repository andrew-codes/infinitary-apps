import { describe, expect, it } from "vitest";
import {
  CREATED,
  type WatchedJob,
  type WatchedRunFixture,
  watchedGitHub,
  watchedRun,
} from "../../../../../tests/helpers/watchedGitHub";
import { GitHubForge } from "./githubForge";

/**
 * INF-18500's approved plan, part 1: a round of watches asks GitHub about
 * every run and version together, and learn what today's REST reads say.
 */

const HEAD = "1fe170f8670d1c5b8f4c2f0f1d4c9a6be2d50a11";
const BRANCH = "inf/keep-the-round-together";
const later = "2026-12-25T21:19:22Z";

const job = (id: number, name: string, over: Partial<WatchedJob> = {}): WatchedJob => ({
  id,
  name,
  status: "in_progress",
  conclusion: null,
  started: CREATED,
  completed: null,
  ...over,
});
const failed = { status: "completed", conclusion: "failure", completed: later };

/** A version with a phone run named by its request, a rerun, and a run a later one replaced. */
const runs = (): WatchedRunFixture[] => [
  watchedRun(51_848_594_941, {
    head: HEAD,
    branch: BRANCH,
    name: "phone · affected request",
    workflow: 424_213_320,
    event: "workflow_dispatch",
    status: "queued",
    jobs: [job(160_298_871_476, "phone (1)", { status: "queued" })],
  }),
  watchedRun(51_849_533_596, {
    head: HEAD,
    branch: BRANCH,
    attempt: 2,
    started: later,
    jobs: [
      job(160_298_871_823, "linux-checks", { ...failed, failedStep: "Typecheck" }),
      job(160_298_871_861, "unit-tests", { started: later }),
    ],
  }),
  watchedRun(51_849_533_001, {
    head: HEAD,
    branch: BRANCH,
    workflow: 424_213_309,
    name: "docs-site",
    status: "completed",
    conclusion: "failure",
    jobs: [job(160_298_870_001, "build", failed)],
  }),
  watchedRun(51_849_533_002, {
    head: HEAD,
    branch: BRANCH,
    workflow: 424_213_309,
    name: "docs-site",
    number: 2,
  }),
];
const change = { branch: BRANCH, headSha: HEAD, url: null };

describe("GitHub's batched watch reads", () => {
  it("reads each run as the REST reads do, leaving out only the failed step a wake reads for itself", async () => {
    const { forge, requests } = watchedGitHub(runs);
    const ids = runs().map((run) => run.id);
    const batched = await forge.watchedRuns(ids);
    expect(requests.filter((request) => request.path === "/graphql")).toHaveLength(1);
    expect([...batched.keys()]).toEqual(ids);
    for (const id of ids) {
      const { finishedAt: _, ...run } = await forge.workflows.run(id);
      const list = await forge.workflows.jobs(id);
      const jobs = list.jobs.map((item) => ({ ...item, failedAt: null }));
      expect(batched.get(id)).toEqual({ run, list: { ...list, jobs } });
    }
    expect(batched.get(51_848_594_941)?.run.name).toBe("phone · affected request");
    expect(batched.get(51_849_533_596)?.run.startedAt).toBe(Date.parse(later));
  });

  it("reads a version's checks as the REST reads do, statuses, reruns and replaced runs included", async () => {
    const { forge, control, requests } = watchedGitHub(runs);
    control.statuses[HEAD] = [
      // Two of pull request #968's statuses of Dec 25, 2026: one second, listed by id over REST.
      {
        context: "Contributor License Agreement",
        state: "success",
        created_at: CREATED,
        updated_at: CREATED,
      },
      { context: "Careful review", state: "pending", created_at: CREATED, updated_at: CREATED },
      {
        context: "Journeys the change requests",
        state: "success",
        description: "Run 51847474838 passed the 123 journeys the change requests",
        target_url: "https://github.com/acme/meter/actions/runs/51847474838",
        created_at: later,
        updated_at: later,
      },
    ];
    const batched = await (await forge.watchedChecks([HEAD])).get(HEAD)?.(change);
    expect(requests.filter((request) => request.path.includes("/check-runs"))).toEqual([]);
    expect(batched).toEqual(await forge.checks(change));
    expect(batched?.items.map((check) => [check.name, check.state])).toEqual([
      ["unit-tests", "pending"],
      ["linux-checks", "failure"],
      ["phone (1)", "pending"],
      ["build", "pending"],
      ["Careful review", "pending"],
      ["Contributor License Agreement", "success"],
      ["Journeys the change requests", "success"],
      ["phone · affected request (run 1)", "pending"],
      ["ci (run 1)", "pending"],
      ["docs-site (run 2)", "pending"],
    ]);
  });

  it("leaves out what it cannot read whole, so its reader takes the REST reads", async () => {
    const world = runs();
    const { forge } = watchedGitHub(() => world);
    const [cut, missing, kept] = world as [WatchedRunFixture, WatchedRunFixture, WatchedRunFixture];
    cut.total = 101;
    expect((await forge.watchedChecks([HEAD])).has(HEAD)).toBe(false);
    missing.leftOut = true;
    const ids = [cut.id, missing.id, kept.id, 404];
    expect([...(await forge.watchedRuns(ids)).keys()]).toEqual([kept.id]);
  });

  it("answers nothing when GitHub refuses the query for another reason than its rate limit", async () => {
    const { forge, control } = watchedGitHub(runs);
    const refusals = [
      () => new Response("Bad Gateway", { status: 502 }),
      () => new Response(JSON.stringify({ message: "Resource not accessible" }), { status: 403 }),
      () =>
        Response.json({
          errors: [{ message: "Field 'runAttempt' doesn't exist on type 'WorkflowRun'" }],
        }),
    ];
    for (const refusal of refusals) {
      control.refuse = (_method, path) => (path === "/graphql" ? refusal() : undefined);
      expect((await forge.watchedRuns([51_849_533_596])).size).toBe(0);
      expect((await forge.watchedChecks([HEAD])).size).toBe(0);
    }
  });

  it("leaves a version to its REST reads when GitHub refuses the list of its workflow runs", async () => {
    const { forge, control } = watchedGitHub(runs);
    control.refuse = (_method, path) =>
      path.includes("/actions/runs?head_sha=")
        ? Response.json({ message: "Resource not accessible by integration" }, { status: 403 })
        : undefined;
    const read = (await forge.watchedChecks([HEAD])).get(HEAD);
    expect(await read?.(change)).toBeUndefined();
    expect((await forge.checks(change)).problem).toContain("Resource not accessible");
  });

  it("fails only its own answer for a project whose address names no owner and name", async () => {
    const forge = new GitHubForge(
      { kind: "github", host: "github.com", dir: "/r" },
      { token: async () => "gho_fixture_owned_by_app" },
    );
    const asks = [forge.watchedRuns([51_849_533_596]), forge.watchedChecks([HEAD])];
    for (const ask of asks) await expect(ask).rejects.toThrow("names no owner and name");
  });
});
