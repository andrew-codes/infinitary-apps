import { describe, expect, it } from "vitest";
import { PROJECT_MAC_GROUP } from "../scripts/check-lanes.mjs";
import { BRANCH_CHECK, STARTED } from "./helpers/prCheckJobs";
import { jobStarts, loadYamlFile, workflowValue } from "./helpers/releaseWorkflows";

// INF-4960 kept outside pull requests off the project's runners by skipping
// them; the captain's choice on INF-5002, "Contributors run on GitHub; you
// approve each", runs them on GitHub's own machines instead (docs/public-ci.md,
// "Outside contributors"). The workflow contract is checked here; the owner's
// approval of each outside run is the host's gate.
describe("public CI admission", () => {
  const repository = "infinitary-labs/infinitary-apps";
  const contributor = "contributor/infinitary-apps";
  const paths = [
    ".github/workflows/ci.yml",
    ".github/workflows/docs-site.yml",
    ".github/workflows/batch-pull-request.yml",
    ".github/workflows/contributors.yml",
  ];
  type Job = {
    if?: string;
    needs?: string | string[];
    "runs-on"?: string;
    strategy?: { matrix?: Record<string, unknown> | string };
    uses?: string;
    with?: Record<string, unknown>;
  };
  const jobsOf = (path: string) => loadYamlFile(path).jobs as Record<string, Job>;
  const pullRequest = (headRepo: string, branch: string) => ({
    event_name: "pull_request",
    repository,
    head_ref: branch,
    base_ref: "main",
    sha: "a".repeat(40),
    ref: "refs/pull/1/merge",
    run_attempt: "1",
    event: {
      repository: { default_branch: "main" },
      pull_request: { head: { repo: { full_name: headRepo } } },
    },
  });
  /** The jobs a pull request starts on its own, before any job's outputs. */
  function admitted(headRepo: string, branch: string) {
    const github = pullRequest(headRepo, branch);
    return paths.map((path) => {
      const jobs = jobsOf(path);
      return Object.keys(jobs).filter((name) => {
        const job = jobs[name];
        if (job?.needs) return false;
        return !job?.if || workflowValue(job.if, { github, inputs: { sweep: false } });
      });
    });
  }
  // Every routing variable naming one of the project's own machines.
  const ownMachines = {
    LINUX_RUNNER: "shell-pc-linux",
    LINUX_QUEUES: JSON.stringify(
      Object.fromEntries(
        ["light", "light_gate", "ci", "gate", "checks", "typecheck"].map((kind) => [
          kind,
          `q-${kind}`,
        ]),
      ),
    ),
    MAC_RUNNER: "mini-mac-any",
    MAC_QUEUES: '{"journeys":"q-journeys","split":"q-split","light":"q-light","native":"q-native"}',
    WINDOWS_RUNNER: "shell-pc-windows",
    WINDOWS_CLEAN_RUNNER: "shell-pc-win11",
  };
  const hostedLabel = /^(ubuntu-2\d\.04|macos-\d+|windows-20\d\d)$/;

  it("starts an outside pull request's checks, never the batch, even on a batch-like branch", () => {
    for (const branch of ["inf/ordinary", "infinitary-batch/reviewed"])
      expect(admitted(contributor, branch), branch).toEqual([
        STARTED,
        ["build-and-check"],
        [],
        ["paths"],
      ]);
  });

  it("runs every job an outside pull request reaches on GitHub's own machines", () => {
    const github = pullRequest(contributor, "inf/ordinary");
    const reached: string[] = [];
    const runner = (
      where: string,
      job: Job | undefined,
      inputs: Record<string, unknown>,
      matrix: Record<string, unknown> = {},
    ) => {
      const value = job?.["runs-on"] ?? "";
      const label = !value.includes("${{")
        ? value
        : workflowValue(value, { github, inputs, vars: ownMachines, matrix });
      reached.push(`${where} ${label}`);
      expect(label, where).toMatch(hostedLabel);
    };
    /** Each matrix a job's lanes take, from its declared values or its expression. */
    const lanes = (job: Job, inputs: Record<string, unknown>): Record<string, unknown>[] => {
      const matrix = job.strategy?.matrix;
      if (!matrix || typeof matrix === "string") return [{}];
      const rows: Record<string, unknown>[] = [];
      for (const [key, declared] of Object.entries(matrix)) {
        const value =
          typeof declared === "string" && declared.includes("${{")
            ? workflowValue(declared, { github, inputs, vars: ownMachines })
            : declared;
        if (!Array.isArray(value)) continue;
        if (key === "include") rows.push(...value);
        else rows.push(...value.map((one) => ({ [key]: one })));
      }
      return rows.length ? rows : [{}];
    };
    /** Every job a call reaches, with the inputs GitHub gives it: the caller's, over the defaults. */
    const follow = (file: string, passed: Record<string, unknown>) => {
      const workflow = loadYamlFile(file) as {
        on: { workflow_call?: { inputs?: Record<string, { default?: unknown }> } };
        jobs: Record<string, Job>;
      };
      const defaults = Object.fromEntries(
        Object.entries(workflow.on.workflow_call?.inputs ?? {}).map(([name, input]) => [
          name,
          input.default ?? null,
        ]),
      );
      const inputs = { ...defaults, ...passed };
      for (const [jobId, job] of Object.entries(workflow.jobs)) {
        const where = `${file}:${jobId}`;
        // Assume dependencies pass, but count jobs gated by outputs we do not read here.
        const needs = Object.fromEntries(
          [job.needs ?? []].flat().map((id) => [id, { result: "success" }]),
        );
        if (
          job.if &&
          !job.if.includes(".outputs.") &&
          !jobStarts(
            job.if,
            { github, inputs, needs },
            {
              success: true,
              failure: false,
              always: true,
              cancelled: false,
            },
          )
        )
          continue;
        if (job.uses) {
          const given = Object.fromEntries(
            Object.entries(job.with ?? {}).map(([name, value]) => [
              name,
              // A whole expression is read; text around one, such as an
              // artifact name, decides no machine and passes on as written.
              typeof value === "string" && /^\$\{\{[^}]*\}\}$/.test(value.trim())
                ? workflowValue(value, { github, inputs, matrix: {}, strategy: {} })
                : value,
            ]),
          );
          follow(String(job.uses).replace("./", ""), given);
          continue;
        }
        for (const matrix of lanes(job, inputs))
          runner([where, ...Object.values(matrix).map(String)].join(" "), job, inputs, matrix);
      }
    };
    const [ci = {}, docs = {}, , contributors = {}] = paths.map(jobsOf);
    for (const id of BRANCH_CHECK) runner(`ci.yml:${id}`, ci[id], { sweep: false });
    runner("docs-site.yml:build-and-check", docs["build-and-check"], {});
    runner("contributors.yml:paths", contributors.paths, {});
    runner("contributors.yml:android-paths", contributors["android-paths"], {});
    const calls = Object.entries(contributors).filter(([, job]) => job.uses);
    expect(calls.map(([id, job]) => `${id} ${job.uses}`)).toEqual([
      "sweep ./.github/workflows/verify.yml",
      "journeys ./.github/workflows/journeys.yml",
      "startup ./.github/workflows/linux-startup.yml",
      "windows ./.github/workflows/windows.yml",
      "android ./.github/workflows/android.yml",
    ]);
    for (const [, call] of calls) follow(String(call.uses).replace("./", ""), { ...call.with });
    // The batch's Mac lanes reached GitHub's Mac, its Linux test groups and
    // journeys hosted Ubuntu, and the Windows build GitHub's Windows; the
    // PC's fresh Windows 11 check and the signed installer checks took none.
    // On GitHub's Macs the native work is two jobs and the parallel journeys several.
    for (const lane of [
      "mac",
      "mac-unit",
      "parallel-1",
      "parallel-2",
      "parallel-3",
      "parallel-4",
      "desktop-1",
      "desktop-2",
    ])
      expect(reached).toContain(`.github/workflows/verify.yml:lane ${lane} macos-15`);
    // The last desktop group, the journeys GitHub's Mac runs too close to a
    // fixed line, is left to the batch, which runs it on the project's Mac.
    expect(reached).toContain(".github/workflows/verify.yml:lane desktop-9 macos-15");
    expect(reached.filter((line) => line.includes(`:lane ${PROJECT_MAC_GROUP} `))).toEqual([]);
    expect(reached).toContain(".github/workflows/verify.yml:lane linux-checks ubuntu-24.04");
    expect(
      reached.some((line) => /verify\.yml:linux-tests Unit tests .* ubuntu-24\.04$/.test(line)),
    ).toBe(true);
    expect(reached).toContain(
      ".github/workflows/source-journeys.yml:source-desktop desktop 10 10 ubuntu-24.04",
    );
    // The edited journeys' rounds reached hosted Ubuntu and GitHub's Mac, and
    // the request-replacing job, which only a request needs, took none.
    expect(reached).toContain(".github/workflows/journeys.yml:choose-journeys ubuntu-24.04");
    expect(reached).toContain(".github/workflows/journeys.yml:affected-journeys macos-15");
    expect(reached.some((line) => line.includes("replace-older-request"))).toBe(false);
    expect(reached).toContain(".github/workflows/linux-startup.yml:runtime-facts ubuntu-24.04");
    expect(reached).toContain(".github/workflows/windows.yml:build windows-2025");
    expect(
      reached.some((line) => line.startsWith(".github/workflows/windows.yml:wait-for-batch")),
    ).toBe(false);
    expect(reached.some((line) => line.startsWith(".github/workflows/windows.yml:check"))).toBe(
      false,
    );
    // The Android build, its chooser and its emulator journeys reached hosted Ubuntu.
    expect(reached).toContain(".github/workflows/android.yml:checks ubuntu-24.04");
    expect(reached).toContain(".github/workflows/android.yml:request ubuntu-24.04");
    expect(
      reached.some((line) =>
        /^\.github\/workflows\/android\.yml:journeys .*ubuntu-24\.04$/.test(line),
      ),
    ).toBe(true);
    expect(reached.some((line) => line.includes("mac-installer.yml"))).toBe(false);
  });

  // Outside checks keep the batch selection, not its routing or how it
  // confirms (the batch in confirm jobs, an outside run in the failed job,
  // tests/contributors-confirm.test.ts): the branch check and full sweep
  // already cover the critical path.
  it("runs the swept batch's selection on an outside pull request", () => {
    const batch = jobsOf(".github/workflows/batch-checks.yml");
    const contributors = jobsOf(".github/workflows/contributors.yml");
    const called = (jobs: Record<string, Job>) =>
      new Set(Object.values(jobs).flatMap((job) => (job.uses ? [job.uses] : [])));
    for (const uses of called(batch))
      if (uses !== "./.github/workflows/source-journeys.yml")
        expect(called(contributors).has(uses), uses).toBe(true);
    const routing =
      "trigger ref mac_runner native_runner project_mac_runner fleet_tests confirm confirm_in_group confirm_lanes_in_group".split(
        " ",
      );
    const selection = (job: Job | undefined) =>
      Object.entries(job?.with ?? {})
        .filter(([name]) => !routing.includes(name))
        .sort();
    const skip = "skip_project_mac_group";
    expect(selection(contributors.sweep).filter(([name]) => name !== skip)).toEqual(
      selection(batch.sweep),
    );
    expect(contributors.sweep?.with?.mac_runner).toBe("macos-15");
    expect(contributors.sweep?.with?.project_mac_runner).toBe("macos-15");
    // The one lane the batch runs and the outside run does not: the group
    // GitHub's Mac runs too close to a fixed line, which the batch runs on
    // the project's Mac after the merge click.
    const verify = loadYamlFile(".github/workflows/verify.yml") as {
      on: { workflow_call: { inputs: Record<string, { default?: unknown }> } };
      jobs: { lane: { strategy: { matrix: { lane: string } } } };
    };
    const defaults = Object.fromEntries(
      Object.entries(verify.on.workflow_call.inputs).map(([name, input]) => [
        name,
        input.default ?? null,
      ]),
    );
    const lanesOf = (job: Job | undefined) =>
      workflowValue(verify.jobs.lane.strategy.matrix.lane, {
        inputs: { ...defaults, ...job?.with },
        vars: ownMachines,
      }) as string[];
    const batchLanes = lanesOf(batch.sweep);
    expect(batch.sweep?.with).not.toHaveProperty(skip);
    expect(batchLanes).toContain(PROJECT_MAC_GROUP);
    expect(batchLanes).toContain("desktop-9");
    expect(lanesOf(contributors.sweep)).toEqual(
      batchLanes.filter((lane) => lane !== PROJECT_MAC_GROUP),
    );
  });

  it("keeps the ordinary and swept internal PR routes, and starts no contributor job", () => {
    expect(admitted(repository, "inf/ordinary")).toEqual([STARTED, ["build-and-check"], [], []]);
    expect(admitted(repository, "infinitary-batch/reviewed")).toEqual([
      [],
      ["build-and-check"],
      ["checks"],
      [],
    ]);
  });
});
