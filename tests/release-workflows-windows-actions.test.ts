import { existsSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import {
  expectNothingOfTheSource,
  type Job,
  packageJsonRead,
  runJob,
  SOURCE_ELECTRON,
  SOURCE_PNPM,
} from "./helpers/releaseLocalActions";
import { jobStarts, loadYamlFile } from "./helpers/releaseWorkflows";
import { runWindowsTests } from "./helpers/windowsTestsStep";

// release.yml's windows job calls windows.yml with the release's source
// commit, which for a stable is its alpha's own commit, as it calls
// linux-packages.yml. Each job takes every local action, and the zip reader
// its build runs, from the workflow's own commit, so a stable whose alpha
// predates one of them still builds and checks its installer.

const { jobs } = loadYamlFile(".github/workflows/windows.yml") as {
  jobs: Record<string, Job & { if?: string }>;
};

describe("windows.yml's local actions in a stable built from an older alpha", () => {
  const { "wait-for-batch": wait, ...windowsJobs } = jobs;

  it("does not start the manual Windows queue wait in a stable release", () => {
    expect(
      jobStarts(
        wait?.if ?? "true",
        {
          github: { workflow: "release", event_name: "workflow_dispatch" },
        },
        { success: true, failure: false, cancelled: false, always: true },
      ),
    ).toBe(false);
  });
  for (const [name, job] of Object.entries(windowsJobs)) {
    it(`finds every local action of its ${name} job in the workflow's own commit`, () => {
      const { workspace, actions } = runJob(job);
      expect(actions.length).toBeGreaterThan(0);
      for (const { folder } of actions)
        expect(relative(workspace, folder)).toMatch(/^\.release-tooling\/\.github\/actions\//);
    });

    it(`runs nothing of the older source's own in the actions of its ${name} job`, () => {
      const { workspace, actions } = runJob(job);
      expectNothingOfTheSource(workspace, actions);
    });

    it(`runs the workflow's own action scripts in its ${name} job`, () => {
      const { workspace } = runJob(job);
      for (const step of job.steps)
        for (const [script] of (step.run ?? "").matchAll(/\S*\.github\/actions\/\S+/g)) {
          expect(script, step.name).toMatch(/^\.release-tooling\//);
          expect(existsSync(join(workspace, script)), `${script} is checked out`).toBe(true);
        }
    });
  }

  it("restores the Electron download of the source it installs, not the workflow's", () => {
    for (const [name, job] of Object.entries(windowsJobs)) {
      const { workspace, actions } = runJob(job);
      const pkg = packageJsonRead(workspace, actions, "electron-download");
      expect([name, pkg.devDependencies.electron]).toEqual([name, SOURCE_ELECTRON]);
    }
  });

  it("sets up the pnpm the source pins, not the workflow's", () => {
    for (const [name, job] of Object.entries(windowsJobs)) {
      const { workspace, actions } = runJob(job);
      const pkg = packageJsonRead(workspace, actions, "pnpm");
      expect([name, pkg.packageManager]).toEqual([name, SOURCE_PNPM]);
    }
  });
});

// INF-17300's approved part: one file per Windows test, so two changes that
// each add one never edit the same lines, and behaving as one step each did.
describe("windows.yml's listed Windows tests", () => {
  const registry = "src/core/policy/readPolicy.registry.integration.test.ts";

  it("reads the entries from the workflow's own commit", () => {
    const { workspace } = runJob(jobs.tests as Job);
    expect(
      existsSync(join(workspace, ".release-tooling/.github/windows-tests/hook-runner.yml")),
    ).toBe(true);
  });

  const wrapper = "src/core/terminalStep/wrapper.integration.test.ts";
  const hooks = "src/core/hooks/hookRunner.integration.test.ts";
  // A Windows checkout may end a line with CRLF.
  const three = {
    "policy.yml": `name: The registry policy read\ntest: ${registry}\n`,
    "hooks.yml": `# cmd.exe.\r\nname: The hook runner\r\ntest: ${hooks}\r\n`,
    "wrapper.yml": `name: The terminal step wrapper\ntest: ${wrapper}\n`,
  };

  it("runs each listed test alone under its name, in the order of the entry files", () => {
    expect(runWindowsTests(three)).toMatchObject({
      status: 0,
      lines: [
        `::group::The hook runner (${hooks})`,
        `pnpm exec vitest run ${hooks}`,
        "::endgroup::",
        `::group::The registry policy read (${registry})`,
        `pnpm exec vitest run ${registry}`,
        "::endgroup::",
        `::group::The terminal step wrapper (${wrapper})`,
        `pnpm exec vitest run ${wrapper}`,
        "::endgroup::",
      ],
    });
  });

  it("fails at the first listed test that fails and names it", () => {
    const run = runWindowsTests(three, { results: { [registry]: "F" } });
    expect(run.status).toBe(1);
    expect(run.lines.at(-1)).toBe(`::error::The registry policy read failed (${registry})`);
    expect(run.lines).not.toContain(`pnpm exec vitest run ${wrapper}`);
  });

  it.each([
    ["no entry", {} as Record<string, string>],
    ["an entry with no test", { "policy.yml": "name: The registry policy read\n" }],
  ])("fails rather than pass with %s", (_kind, entries) => {
    expect(runWindowsTests(entries).status).toBe(1);
  });
});
