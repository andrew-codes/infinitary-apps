import { setCurrentLanguage } from "@shared/i18n/current";
import { SOURCE_LANGUAGE } from "@shared/i18n/languages";
import { describe, expect, it } from "vitest";
import { stub } from "../../../../../tests/helpers/githubForgeStub";
import { checkSnapshotSummary } from "../../../../shared/checkSnapshot";

describe("GitHub pull request check ownership (issue #89)", () => {
  it.each([true, false])(
    "keeps shared-head runs on their own PR (GitHub includes PR links: %s)",
    async (withLinks) => {
      const change = {
        number: 1906,
        url: null,
        branch: "renovate/major-i18n",
        headSha: "feedbeef",
      };
      const original = {
        id: 44058666404,
        name: "CI",
        head_branch: change.branch,
        head_repository: { full_name: "octo/meter" },
        event: "pull_request",
        run_number: 819,
        workflow_id: 386227718,
        check_suite_id: 107973566509,
        status: "completed",
        pull_requests: withLinks ? [{ number: 1906 }] : [],
      };
      const duplicate = {
        ...original,
        id: 44062516965,
        head_branch: "fm/task-alias",
        run_number: 820,
        check_suite_id: 107973566510,
        pull_requests: withLinks ? [{ number: 1948 }] : [],
      };
      const job = (suite: number, conclusion: string) => ({
        name: "Browser invariants",
        status: "completed",
        conclusion,
        check_suite: { id: suite },
      });
      let foreign = duplicate;
      const request = {
        number: change.number,
        head: { sha: change.headSha, ref: change.branch, repo: { full_name: "octo/meter" } },
      };
      let requests = [request];
      const { forge } = await stub({
        "GET /repos/octo/meter/pulls": () => ({ json: requests }),
        "GET /repos/octo/meter/commits/feedbeef/check-runs": () => ({
          json: {
            check_runs: [
              job(original.check_suite_id, "success"),
              job(duplicate.check_suite_id, "failure"),
            ],
          },
        }),
        "GET /repos/octo/meter/commits/feedbeef/status": () => ({ json: { statuses: [] } }),
        "GET /repos/octo/meter/actions/runs": () => ({
          json: { total_count: 2, workflow_runs: [foreign, original] },
        }),
      });
      const read = await forge.checks(change);
      expect({
        complete: read.complete,
        checks: read.items.map(({ state, run }) => [state, run]),
      }).toEqual({ complete: true, checks: [["success", 44058666404]] });
      if (withLinks) {
        // Once the duplicate closes, GitHub can link its run only to the surviving request.
        foreign = { ...duplicate, pull_requests: original.pull_requests };
        expect((await forge.checks(change)).items.map((job) => [job.state, job.run])).toEqual([
          ["success", original.id],
        ]);
      }
      // The same source branch in a different fork can also share this head.
      foreign = {
        ...duplicate,
        head_branch: change.branch,
        head_repository: { full_name: "someone/meter" },
        pull_requests: original.pull_requests,
        status: "queued",
      };
      const withForeignQueued = await forge.checks(change);
      expect(withForeignQueued.items.map((job) => job.run)).toEqual([original.id]);
      if (!withLinks) {
        requests = [...requests, { ...request, number: 1948 }];
        // The crew reads this reason, so it stays English whatever the app speaks (docs/i18n.md).
        setCurrentLanguage("de");
        try {
          expect(await forge.checks(change)).toMatchObject({
            complete: false,
            items: [],
            problem: "GitHub did not identify the pull request for some workflow runs.",
          });
        } finally {
          setCurrentLanguage(SOURCE_LANGUAGE);
        }
      }
    },
  );

  it.each([false, true])(
    "disambiguates shared-head PR links unless they name the same source (same source: %s)",
    async (sameSource) => {
      const change = { number: 1906, url: null, branch: "work/selected", headSha: "feedbeef" };
      const shared = [
        { number: 1906, head: { ref: change.branch, repo: { id: 17 } } },
        {
          number: 1948,
          head: { ref: sameSource ? change.branch : "work/alias", repo: { id: 17 } },
        },
      ];
      const first = {
        id: 1,
        check_suite_id: 11,
        workflow_id: 6,
        event: "pull_request",
        run_number: 1,
        status: "completed",
        head_branch: change.branch,
        head_repository: { id: 17, full_name: "octo/meter" },
        pull_requests: shared,
      };
      const second = {
        ...first,
        id: 2,
        check_suite_id: 12,
        run_number: 2,
        head_branch: shared[1]?.head.ref,
      };
      const job = (suite: number, conclusion: string) => ({
        name: "Build",
        status: "completed",
        conclusion,
        check_suite: { id: suite },
      });
      const { forge } = await stub({
        "GET /repos/octo/meter/commits/feedbeef/check-runs": () => ({
          json: { check_runs: [job(11, "success"), job(12, "failure")] },
        }),
        "GET /repos/octo/meter/commits/feedbeef/status": () => ({ json: { statuses: [] } }),
        "GET /repos/octo/meter/actions/runs": () => ({
          json: { total_count: 2, workflow_runs: [second, first] },
        }),
      });
      const read = await forge.checks(change);
      expect({
        complete: read.complete,
        jobs: read.items.map(({ state, run }) => [state, run]),
      }).toEqual(
        sameSource ? { complete: false, jobs: [] } : { complete: true, jobs: [["success", 1]] },
      );
    },
  );
});

describe("an earlier workflow run's checks", () => {
  it("lets later passing runs decide a cancelled matrix check that kept its template name (INF-12323)", async () => {
    // The Android workflow's runs at the stalled version as GitHub listed
    // them: the workflow's concurrency cancelled two of three identical
    // requests before their matrix expanded, and three later runs passed.
    const head = "800210ea1e751e235d5896065f0b39c6d047f6a7";
    const android = 440057129;
    const [r388, r387, r384, r383, r382, r381] = [
      132143973280, 132143530130, 132139068460, 132134971326, 132134960193, 132134949859,
    ];
    const runs: [number, string, number, number, string][] = [
      [48880445153, "android · affected request", 388, r388, "success"],
      [48880275467, "android", 387, r387, "success"],
      [48878624471, "android", 384, r384, "success"],
      [48877116974, "android", 383, r383, "success"],
      [48877113114, "android", 382, r382, "cancelled"],
      [48877109588, "android", 381, r381, "cancelled"],
    ];
    const template =
      // biome-ignore lint/suspicious/noTemplateCurlyInString: GitHub names a matrix job it cancelled before expanding it this way.
      "${{ (inputs.trigger || 'Manual request') }} · Android journeys (emulator; job ${{ matrix.number }}/${{ needs.request.outputs.count }})";
    const build = "Manual request · Android build, JVM tests and pictures (Linux)";
    const choose = "Manual request · Choose the Android journeys (Linux)";
    const journeys = (job: string) => `Manual request · Android journeys (emulator; job ${job})`;
    const checkRuns: [number, string, string][] = [
      [r388, journeys("1/4"), "success"],
      [r388, journeys("2/4"), "success"],
      [r388, journeys("3/4"), "success"],
      [r388, journeys("4/4"), "success"],
      [r388, build, "success"],
      [r388, choose, "success"],
      [r387, journeys("1/1"), "success"],
      [r387, choose, "success"],
      [r387, build, "success"],
      [r384, journeys("1/1"), "success"],
      [r384, build, "success"],
      [r384, choose, "success"],
      [r383, journeys("1/1"), "success"],
      [r383, choose, "success"],
      [r383, build, "success"],
      [r382, template, "cancelled"],
      [r382, choose, "cancelled"],
      [r382, build, "cancelled"],
      [r381, template, "cancelled"],
      [r381, choose, "cancelled"],
      [r381, build, "cancelled"],
    ];
    let latest: { status: string; conclusion: string | null } = {
      status: "completed",
      conclusion: "success",
    };
    let later = runs;
    let checks = checkRuns;
    // A check's id is its job's: run 382's template job as GitHub's jobs list
    // gave it, cancelled with no runner and no steps.
    const id = (at: number) => 60_000 + at;
    const stalled = id(checkRuns.findIndex(([suite, name]) => suite === r382 && name === template));
    let stalledJob: { runner_id: number | null; runner_name: string | null; steps: unknown[] } = {
      runner_id: null,
      runner_name: null,
      steps: [],
    };
    const { forge, seen } = await stub({
      [`GET /repos/octo/meter/commits/${head}/check-runs`]: () => ({
        json: {
          total_count: checks.length,
          check_runs: checks.map(([suite, name, conclusion]) => ({
            id: id(checkRuns.findIndex((row) => row[0] === suite && row[1] === name)),
            name,
            status: "completed",
            conclusion,
            check_suite: { id: suite },
          })),
        },
      }),
      "GET /repos/octo/meter/actions/runs/48877113114/jobs": () => ({
        json: {
          total_count: 1,
          jobs: [
            {
              id: stalled,
              name: template,
              run_id: 48877113114,
              run_attempt: 1,
              status: "completed",
              conclusion: "cancelled",
              ...stalledJob,
            },
          ],
        },
      }),
      [`GET /repos/octo/meter/commits/${head}/status`]: () => ({ json: { statuses: [] } }),
      "GET /repos/octo/meter/actions/runs": () => ({
        json: {
          total_count: later.length,
          workflow_runs: later.map(([id, name, run_number, check_suite_id, conclusion]) => ({
            id,
            name,
            run_number,
            workflow_id: android,
            event: "workflow_dispatch",
            check_suite_id,
            head_sha: head,
            ...(id === 48880445153 ? latest : { status: "completed", conclusion }),
          })),
        },
      }),
    });
    const branch = "inf/repo-rule-android-journey-harness-and-phase-1-bd1b";
    const read = async () => {
      const facts = await forge.checks({ url: null, branch, headSha: head });
      return checkSnapshotSummary({ headSha: head, ...facts, absenceDeclared: false });
    };

    // Run 388's six checks and run 387's single-job journeys; every other
    // name a later run repeats is decided there.
    expect(await read()).toMatchObject({ overall: "green", words: "7 passed" });
    // Only the run left with an undecided cancelled check has its jobs read.
    const jobReads = () => seen.filter(({ url }) => url.includes("/jobs")).map(({ url }) => url);
    expect(jobReads()).toEqual([
      "/repos/octo/meter/actions/runs/48877113114/jobs?per_page=100&page=1",
    ]);

    // A job that had started, as one GitHub cancels past its timeout-minutes
    // does, keeps holding though later runs passed.
    stalledJob = { runner_id: 7, runner_name: "android-emulator-1", steps: [{ number: 1 }] };
    expect(await read()).toMatchObject({ overall: "red", words: "7 passed · 1 cancelled" });
    stalledJob = { runner_id: null, runner_name: null, steps: [] };

    // While a later run is still going, the cancelled check waits for it.
    latest = { status: "in_progress", conclusion: null };
    expect((await read()).overall).toBe("pending");

    // With only the two cancelled runs listed, run 382 is the newest and its
    // own cancelled checks hold.
    latest = { status: "completed", conclusion: "success" };
    later = runs.slice(4);
    checks = checkRuns.filter(([suite]) => suite === r382 || suite === r381);
    expect(await read()).toMatchObject({ overall: "red", words: "3 cancelled" });

    // A failure keeps holding: a later run that passed without its name decides nothing.
    later = runs;
    checks = checkRuns.map(([suite, name, conclusion]) =>
      suite === r382 && name === template
        ? ([suite, name, "failure"] as [number, string, string])
        : ([suite, name, conclusion] as [number, string, string]),
    );
    expect(await read()).toMatchObject({ overall: "red", words: "7 passed · 1 failed" });
  });

  it("sets aside a never-started cancelled job only for a passing run of its own workflow and event (INF-12323)", async () => {
    type Run = { id: number; workflow: number; event: string; conclusion: string };
    let workflowRuns: Run[] = [];
    let earlier = "cancelled";
    // Run 41's linux-checks job, cancelled before a runner took it.
    const job = {
      id: 4100,
      run_id: 41,
      status: "completed",
      conclusion: "cancelled",
      runner_id: null as number | null,
      runner_name: null,
      steps: [] as unknown[],
    };
    const { forge } = await stub({
      "GET /repos/octo/meter/commits/feedbeef/check-runs": () => ({
        json: {
          check_runs: [
            {
              id: 4100,
              name: "linux-checks",
              status: "completed",
              conclusion: earlier,
              check_suite: { id: 410 },
            },
            { id: 9, name: "lint", status: "completed", conclusion: "success" },
          ],
        },
      }),
      "GET /repos/octo/meter/commits/feedbeef/status": () => ({ json: { statuses: [] } }),
      "GET /repos/octo/meter/actions/runs": () => ({
        json: {
          total_count: workflowRuns.length,
          workflow_runs: workflowRuns.map((run) => ({
            ...run,
            check_suite_id: run.id * 10,
            workflow_id: run.workflow,
            run_number: run.id,
            status: "completed",
            head_sha: "feedbeef",
          })),
        },
      }),
      "GET /repos/octo/meter/actions/runs/41/jobs": () => ({
        json: { total_count: 1, jobs: [job] },
      }),
    });
    // Read as a branch with no number, where every event's runs reach the reader.
    const read = async () => {
      const facts = await forge.checks({ url: null, branch: "b", headSha: "feedbeef" });
      return checkSnapshotSummary({ headSha: "feedbeef", ...facts, absenceDeclared: false })
        .overall;
    };
    const run = (id: number, conclusion: string, workflow = 7, event = "pull_request"): Run => ({
      id,
      workflow,
      event,
      conclusion,
    });
    const first = run(41, "cancelled");

    // A later run of its workflow and event that passed without its name sets it aside.
    workflowRuns = [run(42, "success"), first];
    expect(await read()).toBe("green");
    // One that finished cancelled does not.
    workflowRuns = [run(42, "cancelled"), first];
    expect(await read()).toBe("red");
    // Nor does a passing run of another workflow or another event.
    for (const other of [run(43, "success", 8), run(43, "success", 7, "push")]) {
      workflowRuns = [other, run(42, "cancelled"), first];
      expect(await read()).toBe("red");
    }
    // A job that started, as one GitHub cancels past its timeout-minutes, keeps holding.
    workflowRuns = [run(42, "success"), first];
    job.runner_id = 9;
    job.steps = [{ number: 1 }];
    expect(await read()).toBe("red");
    // So does a failure, whatever its job record says.
    job.runner_id = null;
    job.steps = [];
    earlier = "failure";
    expect(await read()).toBe("red");
  });
});

describe("a workflow run GitHub left queued (INF-16066)", () => {
  // Two task branches' versions as GitHub listed them after its Dec 7 outage:
  // runs created during it stayed queued with no job, GitHub refused to
  // cancel or delete them, and a later run of each workflow and event passed.
  type Run = [
    id: number,
    name: string,
    number: number,
    event: string,
    conclusion: string | null,
    suite: number,
  ];
  const WORKFLOWS: Record<string, number> = {
    ci: 424213310,
    "docs-site": 424213312,
    journeys: 424213315,
    replay: 424213323,
  };
  const forgeOf = async (
    head: string,
    branch: string,
    runs: () => Run[],
    checks: () => [suite: number, name: string, conclusion: string][],
  ) => {
    const { forge } = await stub({
      [`GET /repos/octo/meter/commits/${head}/check-runs`]: () => ({
        json: {
          total_count: checks().length,
          check_runs: checks().map(([suite, name, conclusion]) => ({
            name,
            status: "completed",
            conclusion,
            check_suite: { id: suite },
            app: { slug: "github-actions" },
          })),
        },
      }),
      [`GET /repos/octo/meter/commits/${head}/status`]: () => ({
        json: { state: "pending", statuses: [] },
      }),
      "GET /repos/octo/meter/actions/runs": () => ({
        json: {
          total_count: runs().length,
          workflow_runs: runs().map(([id, name, run_number, event, conclusion, suite]) => ({
            id,
            name,
            run_number,
            event,
            status: conclusion === null ? "queued" : "completed",
            conclusion,
            workflow_id: WORKFLOWS[name],
            check_suite_id: suite,
            head_sha: head,
            head_branch: branch,
            run_attempt: 1,
            pull_requests: [],
          })),
        },
      }),
    });
    return async () => {
      const facts = await forge.checks({ url: null, branch, headSha: head });
      const summary = checkSnapshotSummary({ headSha: head, ...facts, absenceDeclared: false });
      return {
        overall: summary.overall,
        words: summary.words,
        runRows: facts.items.filter((item) => item.summary).map(({ name, state }) => [name, state]),
      };
    };
  };

  it("reads a version green once a later run of each stranded run's workflow and event passed", async () => {
    const head = "eb262b44cbffb00ff1675e008c7028b9b4d867d5";
    const [ci4108, ci4107, docs1673, replay451] = [
      129558373434, 129557258439, 129558373023, 129557274296,
    ];
    // ci 4068 read queued when the hold went up; GitHub has since read it cancelled.
    let ci4068: string | null = null;
    let docsLater = "success";
    let docsEvent = "push";
    const runs = (): Run[] => [
      [47920882237, "docs-site", 1673, docsEvent, docsLater, docs1673],
      [47920882397, "ci", 4108, "push", "success", ci4108],
      [47920463466, "replay", 451, "workflow_dispatch", "success", replay451],
      [47920456875, "ci", 4107, "workflow_dispatch", "success", ci4107],
      [47900172801, "ci", 4069, "push", "startup_failure", 129501167338],
      [47899913934, "replay", 448, "workflow_dispatch", null, 129499729724],
      [47899839405, "ci", 4068, "push", ci4068, 129499245565],
      [47899708241, "docs-site", 1653, "push", null, 129498408526],
      [47899621853, "replay", 447, "workflow_dispatch", "startup_failure", 129498026349],
    ];
    const parts =
      // biome-ignore lint/suspicious/noTemplateCurlyInString: GitHub names a skipped matrix job by its unexpanded template.
      "${{ (((github.event_name == 'pull_request') && 'Pull request') || ((github.event_name == 'push') && 'Branch push') || 'Manual request') }} · Tests a change reaches (Linux; part ${{ matrix.part }}/${{ matrix.parts }})";
    const groups =
      // biome-ignore lint/suspicious/noTemplateCurlyInString: GitHub names a skipped matrix job by its unexpanded template.
      "Manual request · Integration tests (Linux; group ${{ matrix.shard }}/${{ strategy.job-total }})";
    const ciJobs = (suite: number, trigger: string): [number, string, string][] => [
      [suite, parts, "skipped"],
      [suite, groups, "skipped"],
      [suite, "Manual request · Unit tests (Linux)", "skipped"],
      [suite, "Manual request · Environment checks (Linux)", "skipped"],
      ...[
        "Browser tests (Linux; group 1/3)",
        "Browser tests (Linux; group 2/3)",
        "Browser tests (Linux; group 3/3)",
        "Tests a change reaches (Linux)",
        "Tests a change reaches (Linux; part 2)",
        "Tests a change reaches (Linux; part 3)",
        "Tests a change reaches (Linux; part 4)",
        "Code checks (Linux)",
        "Build and critical path (Linux)",
      ].map((job): [number, string, string] => [suite, `${trigger} · ${job}`, "success"]),
    ];
    let docsJobs: [number, string, string][] = [
      [docs1673, "Branch push · Docs site build and check (Linux)", "success"],
    ];
    const read = await forgeOf(
      head,
      "inf/app-change-stop-internal-step-operations-posting-e1b9",
      runs,
      () => [
        ...ciJobs(ci4108, "Branch push"),
        ...ciJobs(ci4107, "Manual request"),
        ...docsJobs,
        [replay451, "Manual request · First mate replay checks", "success"],
      ],
    );

    for (const stranded of [null, "cancelled"]) {
      ci4068 = stranded;
      expect(await read()).toEqual({
        overall: "green",
        words: "8 skipped · 20 passed",
        runRows: [],
      });
    }

    // A later run cancelled before any job holds no check in the stranded run's
    // place; docs-site 1653 reads queued, so it waits in its CI's queue.
    docsLater = "cancelled";
    docsJobs = [];
    expect(await read()).toEqual({
      overall: "pending",
      words: "8 skipped · 19 passed · 1 waiting in its CI's queue",
      runRows: [["docs-site (run 1653)", "pending"]],
    });
    // Nor does one of the same workflow that another event started, such as a request by hand.
    docsLater = "success";
    docsEvent = "workflow_dispatch";
    docsJobs = [[docs1673, "Manual request · Docs site build and check (Linux)", "success"]];
    expect(await read()).toEqual({
      overall: "pending",
      words: "8 skipped · 20 passed · 1 waiting in its CI's queue",
      runRows: [["docs-site (run 1653)", "pending"]],
    });
  });

  it("sets aside a stranded run without the failure to start of another workflow", async () => {
    const head = "8993fab6553cae3a9177170fa91ea5bf2dfb9078";
    const journeys1304 = 129565358853;
    const read = await forgeOf(
      head,
      "inf/keep-antigravity-allowance-reads-from-starting-eaf4",
      () => [
        [47923491924, "journeys", 1304, "workflow_dispatch", "success", journeys1304],
        [47900878532, "ci", 4074, "push", "startup_failure", 129504626173],
        [47900720989, "journeys", 1299, "workflow_dispatch", null, 129503930359],
      ],
      () =>
        [
          "Selected journeys (Linux; part 2/2) / Manual request · Selected app journeys (Linux; serial; part 2/2)",
          "Selected journeys (Linux; part 1/2) / Manual request · Selected app journeys (Linux; parallel; part 1/2)",
          "Selected app journeys (Mac)",
          "Choose and place app journeys",
          "Replace an older request of the same journeys",
        ].map((job) => [journeys1304, `Manual request · ${job}`, "success"]),
    );

    // No later push run of ci came at this version, so its push run that never started holds.
    expect(await read()).toEqual({
      overall: "red",
      words: "5 passed · 1 did not start",
      runRows: [["ci (run 4074)", "startup_failure"]],
    });
  });
});

describe("a branch's own checks beside a closed pull request (INF-11140)", () => {
  it("leaves out the runs of a pull request closed without a merge at the branch's version", async () => {
    // A batched change's branch as GitHub listed it after a crewmate opened a pull
    // request of its own by mistake and closed it: the branch's push run passed,
    // and the closed request's run failed one check at the same version.
    const head = "7a6132ac59bf042c6f7a77204e9ca0c3d286e62e";
    const branch = "inf/app-change-the-ready-list-takes-another-address-07f0";
    const repo = { id: 1464393445, full_name: "octo/meter" };
    const run = (id: number, name: string, event: string, conclusion: string, suite: number) => ({
      id,
      name,
      event,
      status: "completed",
      conclusion,
      check_suite_id: suite,
      workflow_id: { ci: 424213310, "careful-review-check": 428245189 }[name],
      run_number: id % 10_000,
      run_attempt: 1,
      head_sha: head,
      head_branch: branch,
      head_repository: repo,
      pull_requests: linked,
    });
    const job = (id: number, name: string, conclusion: string, suite: number) => ({
      id,
      name,
      status: "completed",
      conclusion,
      check_suite: { id: suite },
      app: { slug: "github-actions" },
      pull_requests: linked,
    });
    const request = {
      number: 906,
      state: "closed",
      merged_at: null as string | null,
      head: { ref: branch, sha: head, repo },
    };
    let linked: { number: number }[] = [];
    let requests: { status?: number; json: unknown } = { json: [request] };
    const { forge, seen } = await stub({
      "GET /repos/octo/meter/pulls": () => requests,
      [`GET /repos/octo/meter/commits/${head}/check-runs`]: () => ({
        json: {
          check_runs: [
            job(
              147903454459,
              "Pull request · Tests a change reaches (Linux; part 3)",
              "failure",
              130266269299,
            ),
            job(147903454482, "Pull request · Code checks (Linux)", "success", 130266269299),
            job(147903443466, "Pull request · Careful review check", "success", 130266262462),
            job(
              147885600833,
              "Branch push · Tests a change reaches (Linux; part 3)",
              "success",
              130252761814,
            ),
            job(147885601210, "Branch push · Code checks (Linux)", "success", 130252761814),
          ],
        },
      }),
      [`GET /repos/octo/meter/commits/${head}/status`]: () => ({
        json: { statuses: [{ context: "Contributor License Agreement", state: "success" }] },
      }),
      "GET /repos/octo/meter/actions/runs": () => ({
        json: {
          total_count: 3,
          workflow_runs: [
            run(48186681548, "ci", "pull_request", "failure", 130266269299),
            run(
              48186679019,
              "careful-review-check",
              "pull_request_target",
              "success",
              130266262462,
            ),
            run(48181567354, "ci", "push", "success", 130252761814),
          ],
        },
      }),
    });
    const read = async () => {
      const facts = await forge.checks({ url: null, branch, headSha: head });
      return {
        complete: facts.complete,
        names: facts.items.map((item) => item.name),
        overall: checkSnapshotSummary({ headSha: head, ...facts, absenceDeclared: false }).overall,
      };
    };
    const ownChecks = [
      "Branch push · Tests a change reaches (Linux; part 3)",
      "Branch push · Code checks (Linux)",
      "Contributor License Agreement",
    ];

    expect(await read()).toEqual({ complete: true, names: ownChecks, overall: "green" });
    // GitHub links a run to no closed request, so the request is looked up by its source branch.
    expect(
      seen.filter(({ url }) => url.startsWith("/repos/octo/meter/pulls")).map(({ url }) => url),
    ).toEqual([
      `/repos/octo/meter/pulls?head=octo%3A${encodeURIComponent(branch)}&state=all&per_page=100`,
    ]);

    // Reopened, the request is open again: GitHub links its runs and they count.
    request.state = "open";
    linked = [{ number: 906 }];
    expect(await read()).toMatchObject({ complete: true, overall: "red" });
    expect((await read()).names).toHaveLength(6);

    // A request list GitHub refuses proves nothing closed, so the runs count as read.
    request.state = "closed";
    linked = [];
    requests = { status: 404, json: { message: "Not Found" } };
    expect(await read()).toMatchObject({ complete: true, overall: "red" });
    expect((await read()).names).toHaveLength(6);
  });
});
