import { describe, expect, it } from "vitest";
import { stub } from "../../../../../tests/helpers/githubForgeStub";
import { checkSnapshotSummary, runNotStarted } from "../../../../shared/checkSnapshot";
import { GitHubForge } from "./githubForge";

/**
 * The REST GitHub forge's check reading against a local stub of GitHub's
 * API: check runs, commit statuses and workflow runs relayed as GitHub gives
 * them, with no suite verdict of the forge's own, every page read, and every
 * failed read typed. Here the token is the test's.
 */

describe("GitHubForge", () => {
  // Accepted INF-1177 piece 0: absence is a reading, not a host verdict.
  it("returns an empty check list without inventing a pending check", async () => {
    const { forge } = await stub({
      "GET /repos/octo/meter/commits/feedbeef/check-runs": () => ({ json: { check_runs: [] } }),
      "GET /repos/octo/meter/commits/feedbeef/status": () => ({ json: { statuses: [] } }),
      "GET /repos/octo/meter/actions/runs": () => ({ json: { total_count: 0, workflow_runs: [] } }),
    });
    expect(await forge.checks({ number: 23, url: null, branch: "b", headSha: "feedbeef" })).toEqual(
      { items: [], complete: true },
    );
  });

  // INF-2675 finding 7: on 2026-11-05 GitHub answered 500, with no message,
  // to a commit's statuses while two pull requests' checks ran; typed as a
  // refusal, it ended both check watches instead of reading again.
  it("types GitHub's 500 on a check reading as transient, so the watch reads again", async () => {
    const head = "5dfc572dc7ea84dfc3a07cf252c8eaedda9541d6";
    const { forge } = await stub({
      [`GET /repos/octo/meter/commits/${head}/check-runs`]: () => ({ json: { check_runs: [] } }),
      [`GET /repos/octo/meter/commits/${head}/status`]: () => ({ status: 500 }),
    });
    await expect(
      forge.checks({ number: 23, url: null, branch: "b", headSha: head }),
    ).rejects.toMatchObject({
      failure: "transient",
      message: `GitHub answered 500 to GET /repos/octo/meter/commits/${head}/status`,
    });
  });

  // INF-988: INF-643's repair was declared at 93355db9 while PR #203
  // conflicted, so GitHub never ran anything there; the pull request then
  // moved on, clean. These are GitHub's answers on 2026-10-23.
  it("reads the requested earlier version without interpreting repair settlement", async () => {
    const head = "93355db9d04e964513879db74d068a7789cb4c16";
    const { forge, seen } = await stub({
      [`GET /repos/octo/meter/commits/${head}/check-runs`]: () => ({
        json: { total_count: 0, check_runs: [] },
      }),
      [`GET /repos/octo/meter/commits/${head}/status`]: () => ({ json: { statuses: [] } }),
      "GET /repos/octo/meter/actions/runs": () => ({ json: { total_count: 0, workflow_runs: [] } }),
    });
    expect(
      await forge.checks(
        { number: 203, url: null, branch: "fm/task-643", headSha: "c7f9d964" },
        head,
      ),
    ).toEqual({ items: [], complete: true });
    expect(seen.map((c) => c.url.split("?")[0])).toEqual([
      `/repos/octo/meter/commits/${head}/check-runs`,
      `/repos/octo/meter/commits/${head}/status`,
      "/repos/octo/meter/actions/runs",
    ]);
  });

  // INF-893: PR #328 read green at 19:07:01Z on its dispatched replay-gate
  // alone, while GitHub was creating its ci, journeys and phone runs. The
  // runs, check and project count below are #328's own, as GitHub gave them.
  it("relays the pull request's own run facts without inferring missing checks, and leaves a run started by hand out of its reading while a branch's reading keeps it (INF-1177, INF-1891)", async () => {
    const head = "21abc81254618e65ff72612b155f0aa261bc5372";
    const replay = {
      id: 39836971427,
      name: "replay",
      event: "workflow_dispatch",
      run_number: 18,
      workflow_id: 393063421,
      check_suite_id: 107972720379,
      status: "completed",
      run_started_at: "2026-10-22T19:04:58Z",
      head_sha: head,
    };
    const ci = {
      id: 39837269252,
      name: "ci",
      event: "pull_request",
      pull_requests: [{ number: 328 }],
      run_number: 819,
      workflow_id: 386227718,
      check_suite_id: 107973566509,
      status: "queued",
      run_started_at: "2026-10-22T19:07:00Z",
      head_sha: head,
    };
    const replayGate = {
      name: "replay-gate",
      status: "completed",
      conclusion: "success",
      started_at: "2026-10-22T19:05:02Z",
      completed_at: "2026-10-22T19:06:06Z",
      check_suite: { id: replay.check_suite_id },
    };
    const replayGateRead = {
      name: "replay-gate",
      state: "success",
      startedAt: Date.parse("2026-10-22T19:05:02Z"),
      finishedAt: Date.parse("2026-10-22T19:06:06Z"),
    };
    let versionRuns: (typeof replay)[] = [replay];
    let checkRuns: (typeof replayGate)[] = [replayGate];
    let projectRuns = 1507;
    const { forge } = await stub({
      [`GET /repos/octo/meter/commits/${head}/check-runs`]: () => ({
        json: { total_count: checkRuns.length, check_runs: checkRuns },
      }),
      [`GET /repos/octo/meter/commits/${head}/status`]: () => ({ json: { statuses: [] } }),
      "GET /repos/octo/meter/actions/runs": (request) => ({
        json: request.url.includes("head_sha=")
          ? { total_count: versionRuns.length, workflow_runs: versionRuns }
          : { total_count: projectRuns, workflow_runs: [] },
      }),
      "GET /repos/octo/meter/pulls/328": () => ({
        json: { mergeable: true, mergeable_state: "clean" },
      }),
    });
    const change = { number: 328, url: null, branch: "fm/task-7aa0123e", headSha: head };

    // The reading #328 got: a replay gate a crewmate started by hand ran at the
    // version, but it is not the pull request's check (INF-1891, the captain:
    // "for merge we only care about the PR checks"), and no run of its own is
    // on the version yet. Nothing is inferred in its place.
    expect(await forge.checks(change)).toMatchObject({ items: [], complete: true });
    // GitHub lists the run before its jobs have checks: still pending, now by the run.
    versionRuns = [ci, replay];
    expect(await forge.checks(change)).toMatchObject({
      // It sums up the run, a row no check of its own (INF-5097 piece 1's review).
      items: [
        {
          name: "ci (run 819)",
          state: "pending",
          summary: true,
          // GitHub reads the run queued: no machine has started it yet.
          queued: true,
          queuedAt: Date.parse(ci.run_started_at),
        },
      ],
    });
    versionRuns = [{ ...ci, status: "completed" }, replay];
    checkRuns = [
      {
        name: "typecheck-lint-build",
        status: "completed",
        conclusion: "success",
        started_at: "2026-10-22T19:08:50Z",
        completed_at: "2026-10-22T19:10:44Z",
        check_suite: { id: ci.check_suite_id },
      },
      replayGate,
    ];
    expect((await forge.checks(change)).items.map((check) => [check.name, check.state])).toEqual([
      ["typecheck-lint-build", "success"],
    ]);
    // A branch's own reading, as the default branch's checks are read, carries
    // no pull request: every run at its version is its own, the hand-started one too.
    versionRuns = [replay];
    checkRuns = [replayGate];
    projectRuns = 0;
    expect(await forge.checks({ ...change, number: undefined })).toMatchObject({
      items: [replayGateRead],
    });
    expect(await forge.checks(change)).toMatchObject({ items: [] });
  });

  it("reads the default branch's own check runs, not a pull request's (INF-833 Fix 4)", async () => {
    const sha = "a".repeat(40);
    const { forge, seen } = await stub({
      "GET /repos/octo/meter": () => ({ json: { default_branch: "main" } }),
      "GET /repos/octo/meter/git/ref/heads/main": () => ({
        json: { object: { type: "commit", sha } },
      }),
      [`GET /repos/octo/meter/commits/${sha}/check-runs`]: () => ({
        json: {
          total_count: 1,
          check_runs: [
            {
              name: "linux-checks",
              status: "completed",
              conclusion: "success",
              started_at: "2026-10-22T06:00:00Z",
              completed_at: "2026-10-22T06:12:00Z",
            },
          ],
        },
      }),
      [`GET /repos/octo/meter/commits/${sha}/status`]: () => ({ json: { statuses: [] } }),
      "GET /repos/octo/meter/actions/runs": () => ({ json: { total_count: 1, workflow_runs: [] } }),
    });
    await expect(forge.branchChecks()).resolves.toMatchObject({
      sha,
      checks: {
        items: [expect.objectContaining({ name: "linux-checks", state: "success" })],
      },
    });
    expect(seen.map((request) => request.url.split("?")[0])).toEqual([
      "/repos/octo/meter",
      "/repos/octo/meter/git/ref/heads/main",
      `/repos/octo/meter/commits/${sha}/check-runs`,
      `/repos/octo/meter/commits/${sha}/status`,
      "/repos/octo/meter/actions/runs",
    ]);
  });

  it("relays check runs and commit statuses without a suite verdict", async () => {
    let runs: { name: string; status: string; conclusion: string | null }[] = [];
    let statuses: { context: string; state: string }[] = [];
    const { forge, seen } = await stub({
      "GET /repos/octo/meter/commits/feedbeef/check-runs": () => ({
        json: { total_count: runs.length, check_runs: runs },
      }),
      "GET /repos/octo/meter/commits/feedbeef/status": () => ({ json: { statuses } }),
    });
    const change = {
      number: 23,
      url: null,
      branch: "b",
      headSha: "feedbeef",
      title: "fix: correct meter",
      body: "Why",
    };
    // Zero of both: green, so a project with no checks can still put work in.
    expect(await forge.checks(change)).toMatchObject({ items: [] });
    runs = [{ name: "linux-checks", status: "completed", conclusion: "success" }];
    statuses = [{ context: "deploy/preview", state: "success" }];
    expect(await forge.checks(change)).toMatchObject({
      items: [
        { name: "linux-checks", state: "success" },
        { name: "deploy/preview", state: "success" },
      ],
    });
    runs = [{ name: "linux-checks", status: "queued", conclusion: null }];
    expect((await forge.checks(change)).items[0]?.state).toBe("pending");
    // A conditional skipped run is finished and does not block green.
    runs = [{ name: "linux-checks", status: "completed", conclusion: "skipped" }];
    expect((await forge.checks(change)).items[0]?.state).toBe("skipped");
    // Skips do not hide unfinished runs or change the neutral policy.
    runs.push({ name: "review", status: "in_progress", conclusion: null });
    expect((await forge.checks(change)).items[1]?.state).toBe("pending");
    runs = [{ name: "review", status: "completed", conclusion: "neutral" }];
    expect((await forge.checks(change)).items[0]?.state).toBe("neutral");
    // Any terminal failure on either source is red.
    runs = [{ name: "linux-checks", status: "completed", conclusion: "success" }];
    statuses = [{ context: "deploy/preview", state: "failure" }];
    expect(
      (await forge.checks(change)).items.find((item) => item.name === "deploy/preview")?.state,
    ).toBe("failure");
    expect(seen.every((request) => request.method === "GET")).toBe(true);
  });

  // The captain's ask (INF-587): the checks cell counts from GitHub's own
  // start and finish. The check runs are main's own on a0cf68a2, as GitHub gave them.
  it("keeps each check's start and finish as GitHub gives them", async () => {
    const { forge } = await stub({
      "GET /repos/octo/meter/commits/feedbeef/check-runs": () => ({
        json: {
          total_count: 2,
          check_runs: [
            {
              name: "integration-tests (2/2)",
              status: "in_progress",
              conclusion: null,
              started_at: "2026-10-20T03:30:48Z",
              completed_at: null,
              check_suite: { id: 106671664368 },
            },
            {
              name: "probe-tests",
              status: "completed",
              conclusion: "success",
              started_at: "2026-10-20T03:30:47Z",
              completed_at: "2026-10-20T03:31:28Z",
              check_suite: { id: 106671664368 },
            },
          ],
        },
      }),
      // A commit status starts when it was first posted, and a settled one ends at its last change.
      "GET /repos/octo/meter/commits/feedbeef/status": () => ({
        json: {
          statuses: [
            {
              context: "deploy/preview",
              state: "success",
              created_at: "2026-10-20T03:30:50Z",
              updated_at: "2026-10-20T03:32:10Z",
            },
          ],
        },
      }),
    });
    const change = { number: 23, url: null, branch: "b", headSha: "feedbeef", title: "fix: x" };
    expect((await forge.checks(change)).items).toMatchObject([
      {
        name: "integration-tests (2/2)",
        state: "pending",
        startedAt: Date.parse("2026-10-20T03:30:48Z"),
      },
      {
        name: "probe-tests",
        state: "success",
        startedAt: Date.parse("2026-10-20T03:30:47Z"),
        finishedAt: Date.parse("2026-10-20T03:31:28Z"),
      },
      {
        name: "deploy/preview",
        state: "success",
        startedAt: Date.parse("2026-10-20T03:30:50Z"),
        finishedAt: Date.parse("2026-10-20T03:32:10Z"),
      },
    ]);
  });

  // INF-1555 F25: passing checks do not turn a transient workflow-list failure into a lasting refusal.
  it.each([502, 503, 504, "timeout"] as const)(
    "keeps workflow metadata failure %s transient with passing checks",
    async (failure) => {
      let metadataStatus = typeof failure === "number" ? failure : 200;
      const { base } = await stub({
        "GET /repos/octo/meter/commits/feedbeef/check-runs": () => ({
          json: {
            check_runs: [{ name: "linux-checks", status: "completed", conclusion: "success" }],
          },
        }),
        "GET /repos/octo/meter/commits/feedbeef/status": () => ({ json: { statuses: [] } }),
        "GET /repos/octo/meter/actions/runs": () => ({
          status: metadataStatus,
          json:
            metadataStatus === 200
              ? { total_count: 0, workflow_runs: [] }
              : { message: "Temporarily unavailable" },
        }),
      });
      let timedOut = failure === "timeout";
      const forge = new GitHubForge(
        { kind: "github", host: "github.com", owner: "octo", name: "meter", dir: "/r" },
        {
          token: async () => "gho_test",
          apiBaseUrl: base,
          fetch: (input, init) =>
            timedOut && String(input).includes("/actions/runs?")
              ? Promise.reject(new DOMException("The request timed out", "TimeoutError"))
              : fetch(input, init),
        },
      );
      const change = { number: 23, url: null, branch: "b", headSha: "feedbeef" };
      try {
        await expect(forge.checks(change)).rejects.toMatchObject({ failure: "transient" });
      } finally {
        timedOut = false;
      }
      metadataStatus = 200;
      expect(await forge.checks(change)).toMatchObject({
        complete: true,
        items: [{ name: "linux-checks", state: "success" }],
      });
    },
  );

  it("sets aside the cancelled duplicate and retains the later check’s run, workflow and event facts (captain F26)", async () => {
    let metadataStatus = 200;
    const { forge } = await stub({
      "GET /repos/octo/meter/commits/feedbeef/check-runs": () => ({
        json: {
          check_runs: [
            {
              name: "linux-checks",
              status: "completed",
              conclusion: "cancelled",
              check_suite: { id: 410 },
            },
            {
              name: "linux-checks",
              status: "completed",
              conclusion: "success",
              check_suite: { id: 420 },
            },
          ],
        },
      }),
      "GET /repos/octo/meter/commits/feedbeef/status": () => ({ json: { statuses: [] } }),
      "GET /repos/octo/meter/actions/runs": () =>
        metadataStatus !== 200
          ? {
              status: metadataStatus,
              json: {
                message: metadataStatus === 401 ? "Bad credentials" : "Metadata unavailable",
              },
            }
          : {
              json: {
                total_count: 2,
                workflow_runs: [
                  {
                    id: 41,
                    check_suite_id: 410,
                    workflow_id: 7,
                    event: "pull_request",
                    pull_requests: [{ number: 23 }],
                    run_number: 41,
                    status: "completed",
                  },
                  {
                    id: 42,
                    check_suite_id: 420,
                    workflow_id: 7,
                    event: "pull_request",
                    pull_requests: [{ number: 23 }],
                    run_number: 42,
                    status: "completed",
                  },
                ],
              },
            },
    });
    const facts = await forge.checks({ number: 23, url: null, branch: "b", headSha: "feedbeef" });
    expect(facts).toEqual({
      complete: true,
      items: [
        {
          name: "linux-checks",
          state: "success",
          status: "completed",
          conclusion: "success",
          run: 42,
          workflow: 7,
          event: "pull_request",
        },
      ],
    });
    metadataStatus = 403;
    const unread = await forge.checks({ number: 23, url: null, branch: "b", headSha: "feedbeef" });
    expect(unread).toMatchObject({
      complete: false,
      items: [{ state: "cancelled" }, { state: "success" }],
    });
    // INF-1555 F14: the lasting refusal remains a fact with its actual reason.
    expect(unread.problem).toContain("Metadata unavailable");
    expect(unread.problem).toContain("GitHub");
    metadataStatus = 503;
    await expect(
      forge.checks({ number: 23, url: null, branch: "b", headSha: "feedbeef" }),
    ).rejects.toMatchObject({ failure: "transient" });
    metadataStatus = 401;
    await expect(
      forge.checks({ number: 23, url: null, branch: "b", headSha: "feedbeef" }),
    ).rejects.toMatchObject({ failure: "sign-in" });
  });

  it("keeps the same-workflow/event boundaries of a later run's decision (captain F26, FI3-585, INF-4584)", async () => {
    type Run = { id: number; workflow: number; event: string; status: string };
    type Check = { name: string; status: string; conclusion: string | null; suite?: number };
    let workflowRuns: Run[] = [];
    let checks: Check[] = [];
    let runsAnswer: { status: number; json: unknown } | undefined;
    const { forge, seen } = await stub({
      "GET /repos/octo/meter/commits/feedbeef/check-runs": () => ({
        json: {
          check_runs: checks.map(({ suite, ...run }) =>
            suite === undefined ? run : { ...run, check_suite: { id: suite } },
          ),
        },
      }),
      "GET /repos/octo/meter/commits/feedbeef/status": () => ({ json: { statuses: [] } }),
      "GET /repos/octo/meter/actions/runs": () =>
        runsAnswer ?? {
          json: {
            total_count: workflowRuns.length,
            workflow_runs: workflowRuns.map((run) => ({
              id: run.id,
              check_suite_id: run.id * 10,
              workflow_id: run.workflow,
              event: run.event,
              pull_requests: run.event === "pull_request" ? [{ number: 23 }] : [],
              run_number: run.id,
              status: run.status,
              head_sha: "feedbeef",
            })),
          },
        },
    });
    const change = { number: 23, url: null, branch: "b", headSha: "feedbeef" };
    // Observe the filtered facts through the same summary the app uses, not a returned verdict.
    const read = async () => {
      const facts = await forge.checks(change);
      return {
        ...facts,
        overall: checkSnapshotSummary({
          headSha: change.headSha,
          items: facts.items,
          complete: facts.complete,
          problem: facts.problem,
          absenceDeclared: false,
        }).overall,
      };
    };
    const ci = (id: number, status = "completed"): Run => ({
      id,
      workflow: 7,
      event: "pull_request",
      status,
    });
    const check = (suite: number, conclusion: string | null, status = "completed"): Check => ({
      name: "linux-checks",
      status,
      conclusion,
      suite: suite * 10,
    });
    // This version's own list; what the newest other version ran is another read.
    const actionsReads = () =>
      seen.filter((request) =>
        request.url.startsWith("/repos/octo/meter/actions/runs?head_sha=feedbeef"),
      ).length;

    // Read the workflow list once even without a cancellation: waiting jobs
    // may not have created checks yet.
    workflowRuns = [ci(41)];
    checks = [check(41, "success")];
    expect((await read()).overall).toBe("green");
    expect(actionsReads()).toBe(1);

    // PR #632's version: one push started two runs of ci, the second
    // cancelled the first before it began, and the second passed.
    workflowRuns = [ci(42), ci(41)];
    checks = [check(41, "cancelled"), check(42, "success")];
    expect(await read()).toMatchObject({
      overall: "green",
      items: [{ name: "linux-checks", state: "success" }],
    });
    expect(seen.map(({ url }) => url)).toContain(
      "/repos/octo/meter/actions/runs?head_sha=feedbeef&per_page=100",
    );

    // The later run's own check decides, whatever it reads.
    checks = [check(41, "cancelled"), check(42, null, "in_progress")];
    expect((await read()).overall).toBe("pending");
    checks = [check(41, "cancelled"), check(42, "failure")];
    expect((await read()).overall).toBe("red");

    // A later run that has not created the check yet: pending, never green.
    workflowRuns = [ci(42, "queued"), ci(41)];
    checks = [check(41, "cancelled"), { name: "lint", status: "completed", conclusion: "success" }];
    expect(await read()).toMatchObject({
      overall: "pending",
      items: [
        { name: "linux-checks", state: "pending" },
        { name: "lint", state: "success" },
        { name: "workflow (run 42)", state: "pending" },
      ],
    });
    // Finished without it, the cancellation still counts.
    workflowRuns = [ci(42), ci(41)];
    expect((await read()).overall).toBe("red");

    // The latest run's cancellation or failure counts, whatever passed before it.
    for (const latest of ["cancelled", "failure"]) {
      checks = [check(41, "success"), check(42, latest)];
      expect((await read()).overall).toBe("red");
    }
    // Another workflow or another event is not the same check, even under one name.
    for (const later of [
      { ...ci(42), workflow: 8 },
      { ...ci(42), event: "push" },
    ]) {
      workflowRuns = [later, ci(41)];
      for (const earlier of ["cancelled", "failure"]) {
        checks = [check(41, earlier), check(42, "success")];
        expect((await read()).overall).toBe("red");
      }
    }
    // A check the app cannot place in a workflow run counts as it reads.
    workflowRuns = [ci(42), ci(41)];
    checks = [{ ...check(41, "cancelled"), suite: undefined }, check(42, "success")];
    expect((await read()).overall).toBe("red");

    // A side read GitHub refuses leaves every check counted; a hiccup or a
    // refused sign-in fails the reading instead of guessing.
    checks = [check(41, "cancelled"), check(42, "success")];
    runsAnswer = { status: 403, json: { message: "Resource not accessible" } };
    expect((await read()).overall).toBe("red");
    runsAnswer = { status: 503, json: { message: "unavailable" } };
    await expect(read()).rejects.toMatchObject({ failure: "transient" });
    runsAnswer = { status: 401, json: { message: "Bad credentials" } };
    await expect(read()).rejects.toMatchObject({ failure: "sign-in" });
  });

  it("lets a newer request of the same workflow decide the check an older failed request left (INF-4584)", async () => {
    // The reading of a pushed branch with no pull request when its merge was
    // refused: a journeys request that named the wrong comparison failed
    // before any test ran, and a newer request of the same journeys passed
    // at the same version.
    const head = "a2c2d6a4f776cbc16f1474840b861c3320744a86";
    const workflowRuns = [
      [43985011182, "journeys", 2662, 386227719, "workflow_dispatch", 119073534410],
      [43983054190, "journeys", 2658, 386227719, "workflow_dispatch", 119068384997],
      [43981548975, "ci", 4854, 386227718, "push", 119064493166],
    ].map(([id, name, run_number, workflow_id, event, check_suite_id]) => ({
      id,
      name,
      run_number,
      workflow_id,
      event,
      check_suite_id,
      status: "completed",
      head_sha: head,
    }));
    const [newer, older, ci] = workflowRuns.map((run) => run.check_suite_id);
    const linux =
      "Manual request · Selected journeys (Linux; part 1/1) / Manual request · Selected app journeys (Linux; parallel; part 1/1)";
    const mac = "Manual request · Selected app journeys (Mac)";
    const replace = "Manual request · Replace an older request of the same journeys";
    const choose = "Manual request · Choose and place app journeys";
    const branchCheck = "Branch push · Code, build, affected tests and critical path (Linux)";
    const integration =
      // biome-ignore lint/suspicious/noTemplateCurlyInString: GitHub names a matrix job it skipped before expanding it this way.
      "Manual request · Integration tests (Linux; group ${{ matrix.shard }}/${{ strategy.job-total }})";
    // Each check as GitHub listed it: its run's suite, name, conclusion, start and finish.
    const checkRuns = [
      [older, mac, "skipped", "2026-11-16T23:54:20Z", "2026-11-16T23:54:20Z"],
      [older, linux, "failure", "2026-11-17T00:03:46Z", "2026-11-17T00:06:11Z"],
      [older, replace, "success", "2026-11-16T23:53:20Z", "2026-11-16T23:53:28Z"],
      [older, choose, "success", "2026-11-16T23:53:20Z", "2026-11-16T23:54:20Z"],
      [newer, linux, "success", "2026-11-17T00:12:13Z", "2026-11-17T00:18:55Z"],
      [newer, mac, "success", "2026-11-17T00:08:50Z", "2026-11-17T00:11:54Z"],
      [newer, replace, "success", "2026-11-17T00:08:20Z", "2026-11-17T00:08:31Z"],
      [newer, choose, "success", "2026-11-17T00:07:28Z", "2026-11-17T00:08:28Z"],
      [ci, "Manual request · Environment checks (Linux)", "skipped", "2026-11-16T23:42:12Z"],
      [ci, integration, "skipped", "2026-11-16T23:42:12Z", "2026-11-16T23:42:12Z"],
      [ci, "Manual request · Unit tests (Linux)", "skipped", "2026-11-16T23:42:12Z"],
      [ci, branchCheck, "success", "2026-11-16T23:43:00Z", "2026-11-16T23:52:50Z"],
    ].map(([suite, name, conclusion, started_at, completed_at = started_at]) => ({
      name,
      status: "completed",
      conclusion,
      started_at,
      completed_at,
      check_suite: { id: suite },
    }));
    const { forge } = await stub({
      [`GET /repos/octo/meter/commits/${head}/check-runs`]: () => ({
        json: { total_count: checkRuns.length, check_runs: checkRuns },
      }),
      [`GET /repos/octo/meter/commits/${head}/status`]: () => ({ json: { statuses: [] } }),
      "GET /repos/octo/meter/actions/runs": () => ({
        json: { total_count: workflowRuns.length, workflow_runs: workflowRuns },
      }),
    });
    const branch = "inf/card-option-words-flow-2be5";
    const facts = await forge.checks({ url: null, branch, headSha: head });
    // What the merge boundary reads: the newer request decided every check
    // the older one left, so the version's checks passed.
    expect(checkSnapshotSummary({ headSha: head, ...facts, absenceDeclared: false })).toMatchObject(
      { overall: "green", words: "5 passed · 3 skipped" },
    );
    expect(facts.items.filter((item) => item.run === 43983054190)).toEqual([]);
    expect(facts.items.find((item) => item.name === linux)).toMatchObject({
      state: "success",
      run: 43985011182,
    });
  });

  it("reads every page of the checks, and never reads a suite it could not finish as green (FI3-304)", async () => {
    const runsPage = (page: number, count: number, conclusion = "success") =>
      Array.from({ length: count }, (_, i) => ({
        name: `job-${page}-${i}`,
        status: "completed",
        conclusion,
      }));
    let total = 130;
    let lastConclusion = "success";
    const { forge, seen } = await stub({
      "GET /repos/octo/meter/commits/feedbeef/check-runs": (request) => {
        const page = Number(new URL(request.url, "http://stub").searchParams.get("page"));
        const remaining = Math.max(0, total - (page - 1) * 100);
        return {
          json: {
            total_count: total,
            check_runs: runsPage(
              page,
              Math.min(100, remaining),
              page === 2 ? lastConclusion : "success",
            ),
          },
        };
      },
      "GET /repos/octo/meter/commits/feedbeef/status": () => ({
        json: { total_count: 1, statuses: [{ context: "deploy", state: "success" }] },
      }),
    });
    const change = { number: 23, url: null, branch: "b", headSha: "feedbeef" };
    const read = await forge.checks(change);
    expect(read.items).toHaveLength(131);
    expect(read.items[0]?.state).toBe("success");
    expect(
      seen.filter((request) => request.url.includes("/check-runs")).map((request) => request.url),
    ).toEqual([
      "/repos/octo/meter/commits/feedbeef/check-runs?per_page=100&page=1",
      "/repos/octo/meter/commits/feedbeef/check-runs?per_page=100&page=2",
    ]);
    // A failure on the second page is a failure of the suite.
    lastConclusion = "failure";
    expect((await forge.checks(change)).items.find((item) => item.name === "job-2-0")?.state).toBe(
      "failure",
    );
    // More checks than the pages the app reads: one pending item stands for the rest.
    lastConclusion = "success";
    total = 1_500;
    const past = await forge.checks(change);
    expect(past.complete).toBe(false);
    expect(past.items.every((item) => item.state === "success")).toBe(true);
  });

  // The approved plan for a CI that takes few runs at once: a run that has not started is a typed
  // fact. The check runs are a test repository's, three runs of one workflow whose job shares a
  // concurrency group with queue: max: one running, two held behind it.
  it("reads a check run its CI holds back as waiting in its queue, with no start of its own", async () => {
    const { forge } = await stub({
      "GET /repos/octo/meter/commits/0b91d32/check-runs": () => ({
        json: {
          total_count: 3,
          check_runs: [
            {
              name: "test",
              status: "in_progress",
              conclusion: null,
              started_at: "2026-12-22T07:09:37Z",
              completed_at: null,
              check_suite: { id: 137779142254 },
            },
            {
              name: "test (b)",
              status: "pending",
              conclusion: null,
              // GitHub sets started_at when it creates a check run, even one that waits.
              started_at: "2026-12-22T07:09:48Z",
              completed_at: null,
              check_suite: { id: 137779292818 },
            },
            {
              name: "test (a)",
              status: "queued",
              conclusion: null,
              started_at: "2026-12-22T07:09:41Z",
              completed_at: null,
              check_suite: { id: 137779243621 },
            },
          ],
        },
      }),
      "GET /repos/octo/meter/commits/0b91d32/status": () => ({ json: { statuses: [] } }),
    });
    const change = { number: 23, url: null, branch: "b", headSha: "0b91d32", title: "fix: x" };
    const items = (await forge.checks(change)).items;
    expect(items.find((item) => item.name === "test")).toMatchObject({
      state: "pending",
      startedAt: Date.parse("2026-12-22T07:09:37Z"),
    });
    expect(items.find((item) => item.name === "test")?.queued).toBeUndefined();
    for (const [name, at] of [
      ["test (b)", "2026-12-22T07:09:48Z"],
      ["test (a)", "2026-12-22T07:09:41Z"],
    ] as const) {
      const item = items.find((each) => each.name === name);
      expect(item).toMatchObject({ state: "pending", queued: true, queuedAt: Date.parse(at) });
      expect(item?.startedAt).toBeUndefined();
    }
  });

  // The review of the CI queue reading: a re-run keeps `created_at` at its first attempt while
  // `run_started_at` restarts, and a run waiting for an environment's approval waits for a person.
  it("times a held re-run from its own attempt and reads a run waiting for approval as running", async () => {
    const head = "0b91d3212bbff076fecde6408ec4f3a6dc393410";
    const run = {
      id: 50997290022,
      name: "ci",
      event: "pull_request",
      pull_requests: [{ number: 23 }],
      run_number: 41,
      run_attempt: 2,
      workflow_id: 386227718,
      check_suite_id: 137779243621,
      status: "pending",
      created_at: "2026-12-22T03:02:11Z",
      run_started_at: "2026-12-22T07:09:40Z",
      head_sha: head,
    };
    let runs = [run];
    const { forge } = await stub({
      [`GET /repos/octo/meter/commits/${head}/check-runs`]: () => ({
        json: { total_count: 0, check_runs: [] },
      }),
      [`GET /repos/octo/meter/commits/${head}/status`]: () => ({ json: { statuses: [] } }),
      "GET /repos/octo/meter/actions/runs": (request) => ({
        json: request.url.includes("head_sha=")
          ? { total_count: runs.length, workflow_runs: runs }
          : { total_count: 1, workflow_runs: [] },
      }),
      "GET /repos/octo/meter/pulls/23": () => ({
        json: { mergeable: true, mergeable_state: "clean" },
      }),
    });
    const change = { number: 23, url: null, branch: "b", headSha: head };
    expect((await forge.checks(change)).items).toEqual([
      expect.objectContaining({
        name: "ci (run 41)",
        queued: true,
        queuedAt: Date.parse("2026-12-22T07:09:40Z"),
      }),
    ]);
    runs = [{ ...run, status: "waiting" }];
    const [approval] = (await forge.checks(change)).items;
    expect(approval).toMatchObject({ name: "ci (run 41)", state: "pending" });
    expect(approval?.queued).toBeUndefined();
  });

  // The captain's choice on the review of the CI queue reading: a run waits in its CI's queue
  // when every unfinished job does. The shape is a test repository's two-job workflow whose
  // heavy job shares a concurrency group with queue: max: GitHub reads the run pending once its
  // light job passed, with the held job's check run pending.
  it("reads a two-job run whose light job passed and heavy job is held as waiting", async () => {
    const head = "6c88a6c0b91d3212bbff076fecde6408ec4f3a6d";
    const { forge } = await stub({
      [`GET /repos/octo/meter/commits/${head}/check-runs`]: () => ({
        json: {
          total_count: 2,
          check_runs: [
            {
              id: 158163448981,
              name: "test",
              status: "pending",
              conclusion: null,
              started_at: "2026-12-23T00:19:20Z",
              completed_at: null,
              app: { slug: "github-actions" },
              check_suite: { id: 138354109310 },
            },
            {
              id: 158163447768,
              name: "lint",
              status: "completed",
              conclusion: "success",
              started_at: "2026-12-23T00:19:28Z",
              completed_at: "2026-12-23T00:19:31Z",
              app: { slug: "github-actions" },
              check_suite: { id: 138354109310 },
            },
          ],
        },
      }),
      [`GET /repos/octo/meter/commits/${head}/status`]: () => ({ json: { statuses: [] } }),
      "GET /repos/octo/meter/actions/runs": (request) => ({
        json: request.url.includes("head_sha=")
          ? {
              total_count: 1,
              workflow_runs: [
                {
                  id: 51206868333,
                  name: "twojob",
                  event: "push",
                  pull_requests: [],
                  run_number: 2,
                  workflow_id: 386227719,
                  check_suite_id: 138354109310,
                  status: "pending",
                  created_at: "2026-12-23T00:19:19Z",
                  run_started_at: "2026-12-23T00:19:19Z",
                  head_sha: head,
                },
              ],
            }
          : { total_count: 1, workflow_runs: [] },
      }),
    });
    const items = (
      await forge.checks({ number: undefined, url: null, branch: "tj-2", headSha: head })
    ).items;
    expect(items.find((item) => item.name === "lint")).toMatchObject({ state: "success" });
    expect(items.find((item) => item.name === "test")).toMatchObject({
      state: "pending",
      queued: true,
      queuedAt: Date.parse("2026-12-23T00:19:20Z"),
    });
    expect(items.find((item) => item.name === "twojob (run 2)")).toMatchObject({
      state: "pending",
      queued: true,
      queuedAt: Date.parse("2026-12-23T00:19:19Z"),
    });
    expect(runNotStarted(items)).toBe(true);
  });

  it("lists only the project's runs that are running, one read for the whole repository", async () => {
    const { forge, seen } = await stub({
      "GET /repos/octo/meter/actions/runs": () => ({
        json: {
          total_count: 2,
          workflow_runs: [
            { id: 50997328318, head_sha: "0b91d3212bbff076fecde6408ec4f3a6dc393410" },
            { id: 50997252508, head_sha: "c30a95c0b91d3212bbff076fecde6408ec4f3a6d" },
          ],
        },
      }),
    });
    expect(await forge.runsRunning()).toEqual([
      { id: 50997328318, head: "0b91d3212bbff076fecde6408ec4f3a6dc393410" },
      { id: 50997252508, head: "c30a95c0b91d3212bbff076fecde6408ec4f3a6d" },
    ]);
    expect(seen).toHaveLength(1);
    expect(new URL(seen[0]?.url ?? "", "https://api.github.com").searchParams.get("status")).toBe(
      "in_progress",
    );
  });
});
