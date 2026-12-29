import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { JOB_CONFIRM_STEPS, SECOND_TRY } from "../scripts/batch-stop.mjs";
import {
  confirmedFiles,
  nameSecondLooks,
  runNameChecks,
  UNREAD,
  WINDOWS_CONFIRM_STEP,
} from "../scripts/cut-second-look.mjs";
import { groupConfirmFiles } from "../scripts/group-confirm.mjs";
import { hostEnv } from "../src/core/hostEnv";
import {
  githubScript,
  hookedClient,
  jobStarts,
  loadYamlFile,
  root,
  workflowString,
  workflowValue,
} from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs";
import { runWindowsTests } from "./helpers/windowsTestsStep";

// The approved plan for the captain's "how can we get these flakes fixed for
// good?": a cut whose check passed only on a second look, or on a second try on
// a new machine, says so in its release record and starts cut-second-look.yml, which names the cut, the test
// file, the job and the first failure's log, so the cause gets repaired; a cut
// that needed none starts nothing (docs/alpha.md, "Failed alpha checks").

const recorded = (file: string) =>
  readFileSync(new URL(`./fixtures/cut-logs/${file}`, import.meta.url), "utf8");
// The failed ends of two cuts' jobs, as GitHub handed out their logs: the
// Windows-only tests of the cut from main run 283, and the desktop journeys'
// group 12 of the one from main run 279.
const windowsLog = recorded("run-283-windows-only-tests.txt");
const macLog = recorded("run-279-desktop-journeys.txt");
// The arm64 Arch package check of the cut from main run 240, up to and past its failure.
const archLog = recorded("run-240-arm64-arch-package.txt");
const PANEL = "src/core/plugins/folderPanel.windows.integration.test.ts";
const HOOKS = "src/core/hooks/hookRunner.integration.test.ts";
const JOURNEY = "tests/e2e/task-browser-small-view.spec.ts";

/** A step's output as a job's log keeps it: a time before each line, and the workflow commands GitHub reads. */
const asLog = (lines: string[]) =>
  lines
    .map((line) =>
      line.replace(/^::(warning|error)(?: [^:]*)?::/, "##[$1]").replace(/^::group::/, "##[group]"),
    )
    .map((line) => `2026-12-28T07:01:00.0000000Z ${line}`)
    .join("\r\n");

// The recorded failure through windows.yml's own step, whose confirm then passes.
const windowsRun = runWindowsTests(
  {
    "a.yml": `name: Add a panel with no maker from a Windows folder\ntest: ${PANEL}\n`,
    "b.yml": `name: The hook runner\ntest: ${HOOKS}\n`,
  },
  {
    results: { [PANEL]: "FPPP" },
    inputs: { confirm_tests: true },
    log: windowsLog.replace(/^\S+Z /gm, ""),
  },
);
const windowsPassed = asLog(windowsRun.lines);
// The recorded journeys, then what a Mac lane's confirm prints (verify.yml).
const macPassed = [
  macLog.trimEnd(),
  asLog([
    `echo "::warning title=Passed on its confirm::$FILES failed once and passed three more rounds on the same version."`,
    `Confirm round 1 of 3: ${JOURNEY}`,
    `Confirm round 2 of 3: ${JOURNEY}`,
    `Confirm round 3 of 3: ${JOURNEY}`,
    "Passed 3 of 3 rounds.",
    `::warning title=Passed on its confirm::${JOURNEY} failed once and passed three more rounds on the same version.`,
  ]),
].join("\n");

type Step = {
  id?: string;
  name?: string;
  if?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, string>;
};
type Job = {
  if?: string;
  needs?: string | string[];
  outputs?: Record<string, string>;
  permissions?: Record<string, string>;
  "continue-on-error"?: boolean;
  steps?: Step[];
};
const release = (loadYamlFile(".github/workflows/release.yml") as { jobs: Record<string, Job> })
  .jobs;
const look = loadYamlFile(".github/workflows/cut-second-look.yml") as {
  "run-name": string;
  on: Record<string, { inputs: Record<string, unknown> }>;
  jobs: Record<string, Job>;
};

const lead = "Automatic alpha · ";
const first = "2026-12-28T06:00:00Z";
const windowsJob = {
  id: 1,
  name: `${lead}Windows installer / ${lead}Run the Windows-only tests`,
  html_url: "https://github.com/infinitary-labs/infinitary-apps/actions/runs/7/job/1",
  started_at: first,
  steps: [
    { name: "Run each Windows-only test", conclusion: "success" },
    { name: WINDOWS_CONFIRM_STEP, conclusion: "success" },
  ],
};
const macJob = {
  id: 2,
  name: `${lead}Desktop checks / ${lead}Desktop journeys (Mac; group 12/13)`,
  html_url: "https://github.com/infinitary-labs/infinitary-apps/actions/runs/7/job/2",
  started_at: first,
  steps: [{ name: JOB_CONFIRM_STEPS[0]!, conclusion: "success" }],
};
const plainJob = {
  id: 3,
  name: `${lead}Shared card page`,
  html_url: "https://github.com/infinitary-labs/infinitary-apps/actions/runs/7/job/3",
  started_at: first,
  steps: [{ name: JOB_CONFIRM_STEPS[0]!, conclusion: "skipped" }],
};
const failedAgain = {
  ...macJob,
  id: 4,
  steps: [{ name: JOB_CONFIRM_STEPS[0]!, conclusion: "failure" }],
};
const ARCH = "Install and run package (ARM64; Arch; latest image)";
const archJob = {
  id: 5,
  name: `${lead}Linux packages / ${lead}${ARCH}`,
  html_url: "https://github.com/infinitary-labs/infinitary-apps/actions/runs/7/job/5",
  started_at: first,
  conclusion: "failure",
  steps: [{ name: "Install, open and run a crew turn", conclusion: "failure" }],
};
const archAgain = {
  ...archJob,
  id: 6,
  name: `${lead}Linux packages / ${lead}${SECOND_TRY}${ARCH}`,
  html_url: "https://github.com/infinitary-labs/infinitary-apps/actions/runs/7/job/6",
  conclusion: "success",
  steps: [{ name: "Install, open and run a crew turn", conclusion: "success" }],
};
const logs: Record<number, string> = { 1: windowsPassed, 2: macPassed, 5: archLog };

/** GitHub's answers about one attempt of a cut that started at `started`, and the runs it was asked to start. */
function gitHub(jobs: object[], { started = first, held = logs, refuses = false } = {}) {
  const dispatched: Record<string, unknown>[] = [];
  const github = hookedClient({
    rest: {
      actions: {
        listJobsForWorkflowRun: async () => jobs,
        listJobsForWorkflowRunAttempt: async () => jobs,
        getWorkflowRunAttempt: async () => ({ data: { run_started_at: started } }),
        downloadJobLogsForWorkflowRun: async ({ job_id }: { job_id: number }) => {
          if (!held[job_id]) throw Object.assign(new Error("Not Found"), { status: 404 });
          return { data: held[job_id] };
        },
        createWorkflowDispatch: async (request: Record<string, unknown>) => {
          dispatched.push(request);
        },
      },
    },
    paginate: async (method: unknown, request: unknown) => {
      if (refuses) throw Object.assign(new Error("Forbidden"), { status: 403 });
      return (method as (request: unknown) => Promise<object[]>)(request);
    },
  });
  return { github, dispatched };
}
const context = {
  repo: { owner: "infinitary-labs", repo: "infinitary-apps" },
  runId: 7,
  ref: "refs/heads/main",
  serverUrl: "https://github.com",
};
function core() {
  const outputs: Record<string, string> = {};
  const failures: string[] = [];
  const said: string[] = [];
  let summary = "";
  return {
    outputs,
    failures,
    said,
    summaryText: () => summary,
    info: (text: string) => said.push(text),
    notice: (text: string) => said.push(text),
    setOutput: (name: string, value: string) => {
      outputs[name] = value;
    },
    setFailed: (text: string) => failures.push(text),
    summary: {
      addRaw: (text: string) => {
        summary += text;
        return { write: async () => {} };
      },
    },
  };
}

/** A workflow's own github-script step, with its scripts where its checkout puts them. */
async function runScript(step: Step | undefined, api: object, env: Record<string, string>) {
  const reported = core();
  const script = String(step?.with?.script).replace("/.release-tooling/", "/");
  await githubScript(script, ["github", "context", "core", "process", "require"])(
    api,
    context,
    reported,
    { ...process, env: { ...process.env, GITHUB_WORKSPACE: root, ...env } },
    createRequire(import.meta.url),
  );
  return reported;
}
const startStep = release["second-look"]?.steps?.find((step) => step.env?.CUT);
const start = (api: object, attempt = "1") =>
  runScript(startStep, api, { CUT: "0.8.23-alpha.289", GITHUB_RUN_ATTEMPT: attempt });

describe("a job's log that passed on its confirm", () => {
  it("names the Windows test the cut from main run 283 failed on, with its first failure", () => {
    expect(windowsRun.status).toBe(0);
    const [found, ...others] = confirmedFiles(windowsPassed);
    expect(others).toEqual([]);
    expect(found?.file).toBe(PANEL);
    expect(found?.failure).toMatch(/^FAIL\s+unit\s+src\/core\/plugins\/folderPanel\.windows/);
    expect(found?.failure).toContain("Error: Test timed out in 5000ms.");
    expect(found?.failure).not.toContain("Confirm round");
  });

  it("names the journey the cut from main run 279 failed on, with its first failure", () => {
    expect(groupConfirmFiles(macLog)).toEqual({ files: [JOURNEY] });
    const [found, ...others] = confirmedFiles(macPassed);
    expect(others).toEqual([]);
    expect(found?.file).toBe(JOURNEY);
    expect(found?.failure).toMatch(/^1\) \[desktop\] › tests\/e2e\/task-browser-small-view/);
    expect(found?.failure).toContain("Expected length: 1");
    expect(found?.failure).toContain("Received length: 2");
    expect(found?.failure).not.toContain("trace.zip");
  });

  it("names nothing while no confirm passed", () => {
    expect(confirmedFiles(windowsLog)).toEqual([]);
    expect(confirmedFiles(macLog)).toEqual([]);
  });
});

describe("release.yml's second-look job", () => {
  it("starts the run that names each check, for the attempt that looked twice", async () => {
    const { github, dispatched } = gitHub([windowsJob, macJob, plainJob]);
    await start(github);
    expect(dispatched).toEqual([
      {
        owner: "infinitary-labs",
        repo: "infinitary-apps",
        workflow_id: "cut-second-look.yml",
        ref: "refs/heads/main",
        inputs: {
          cut: "0.8.23-alpha.289",
          run: "7",
          attempt: "1",
          checks: `${PANEL} (Run the Windows-only tests); ${JOURNEY} (Desktop journeys (Mac; group 12/13))`,
        },
      },
    ]);
    const inputs = dispatched[0]?.inputs as Record<string, string>;
    expect(Object.keys(look.on.workflow_dispatch!.inputs).sort()).toEqual(
      Object.keys(inputs).sort(),
    );
    expect(workflowString(look["run-name"], { inputs })).toBe(
      `Second look in 0.8.23-alpha.289 · ${inputs.checks}`,
    );
  });

  it("names a check that passed on a second try on a new machine, beside a second look", async () => {
    const { github, dispatched } = gitHub([windowsJob, archJob, archAgain]);
    await start(github);
    expect(dispatched.map((each) => (each.inputs as Record<string, string>).checks)).toEqual([
      `${PANEL} (Run the Windows-only tests); ${ARCH} on a new machine`,
    ]);
  });

  it("starts nothing for a cut with no second look, one that failed again, or a rerun that ran none again", async () => {
    for (const [jobs, options] of [
      [[plainJob], {}],
      [[failedAgain], {}],
      [[archJob, { ...archAgain, conclusion: "failure" }], {}],
      [[archJob, archAgain], { started: "2026-12-28T08:00:00Z" }],
      // A rerun lists a passed job it did not run again with the time it first ran at.
      [[{ ...windowsJob, id: 9 }], { started: "2026-12-28T08:00:00Z" }],
    ] as const) {
      const { github, dispatched } = gitHub([...jobs], options);
      await start(github, "2");
      expect(dispatched).toEqual([]);
    }
  });

  it("still starts the run when the log cannot be read, or a later step failed the job", async () => {
    const { github, dispatched } = gitHub([windowsJob], { held: {} });
    await start(github);
    expect((dispatched[0]?.inputs as Record<string, string> | undefined)?.checks).toBe(
      "a test file its log could not name (Run the Windows-only tests)",
    );
    const later = gitHub([{ ...macJob, conclusion: "failure" }]);
    await start(later.github);
    expect(later.dispatched).toHaveLength(1);
  });

  it("runs for every alpha cut and rehearsal, stopped or not, and for no stable or skipped run", () => {
    const job = release["second-look"]!;
    expect(job.permissions).toEqual({ contents: "read", actions: "write" });
    // Its own failure leaves a published cut passed.
    expect(job["continue-on-error"]).toBe(true);
    const starts = (outputs: object, published: string) =>
      jobStarts(
        job.if ?? "",
        { needs: { resolve: { result: "success", outputs }, published: { result: published } } },
        { success: false, failure: published === "failure", always: true, cancelled: false },
      );
    for (const published of ["skipped", "failure"]) {
      expect(starts({ channel: "alpha", skip: "false" }, published)).toBe(true);
      expect(starts({ channel: "alpha", skip: "true" }, published)).toBe(false);
      expect(starts({ channel: "stable", skip: "false" }, published)).toBe(false);
    }
  });
});

describe("cut-second-look.yml", () => {
  it("names the cut, each test file, its job and the first failure's log", async () => {
    const { github } = gitHub([windowsJob, macJob]);
    const step = look.jobs.name?.steps?.find((each) => each.uses?.includes("github-script"));
    const reported = await runScript(step, github, {
      CUT: "0.8.23-alpha.289",
      RUN: "7",
      ATTEMPT: "1",
    });
    expect(reported.failures).toEqual([]);
    for (const text of [reported.summaryText(), reported.said.join("\n")])
      for (const part of [
        "0.8.23-alpha.289",
        "https://github.com/infinitary-labs/infinitary-apps/actions/runs/7/attempts/1",
        PANEL,
        "Run the Windows-only tests",
        windowsJob.html_url,
        "Error: Test timed out in 5000ms.",
        JOURNEY,
        "Desktop journeys (Mac; group 12/13)",
        macJob.html_url,
        "Received length: 2",
      ])
        expect(text).toContain(part);
    // A failure's own output is never read as a workflow command.
    const logged = reported.said.join("\n").split("\n");
    expect(logged.filter((line) => /^\s*::|##\[/.test(line))).toEqual([]);
  });

  it("names a second try's check, both its jobs and what its first try's log ended with", async () => {
    const reported = core();
    const { github } = gitHub([archJob, archAgain]);
    await nameSecondLooks({ github, context, core: reported, cut: "x", run: 7, attempt: 1 });
    expect(reported.failures).toEqual([]);
    for (const text of [reported.summaryText(), reported.said.join("\n")]) {
      for (const part of [
        ARCH,
        archJob.html_url,
        archAgain.html_url,
        "second try",
        "error: failed to commit transaction (failed to retrieve some files)",
        "Process completed with exit code 1.",
      ])
        expect(text).toContain(part);
      // The steps after the failed one say nothing of it.
      expect(text).not.toContain("actions/upload-artifact");
      expect(text).not.toContain("three more rounds");
    }
  });

  it("fails when the attempt it was given has none", async () => {
    const reported = core();
    const { github } = gitHub([plainJob]);
    await nameSecondLooks({ github, context, core: reported, cut: "x", run: 7, attempt: 1 });
    expect(reported.failures).toEqual([
      "Attempt 1 of run 7 has no check that passed on a second look.",
    ]);
  });

  it("keeps its name short when many checks needed one", () => {
    const many = Array.from({ length: 9 }, (_, at) => ({
      job: "Unit tests (Mac)",
      url: "",
      file: `tests/some-long-test-name-${at}.test.ts`,
      failure: "",
    }));
    const name = runNameChecks(many);
    expect(name.length).toBeLessThanOrEqual(180);
    expect(name).toMatch(
      /^tests\/some-long-test-name-0\.test\.ts \(Unit tests \(Mac\)\); .*; and \d more$/,
    );
  });
});

describe("the release record's line", () => {
  const readStep = release.upload?.steps?.find((step) => step.id === "second-looks");
  const LINE = `Passed only on a second look, three more rounds after one failure: ${PANEL} (Run the Windows-only tests).`;

  it("names each second look, is empty with none, and says when it could not be read", async () => {
    const read = async (api: object) => (await runScript(readStep, api, {})).outputs.record;
    expect(await read(gitHub([windowsJob, plainJob]).github)).toBe(LINE);
    const AGAIN = `Passed only on a second try, on a new machine after one failure: ${ARCH}.`;
    expect(await read(gitHub([archJob, archAgain]).github)).toBe(AGAIN);
    expect(await read(gitHub([windowsJob, archJob, archAgain]).github)).toBe(`${LINE} ${AGAIN}`);
    expect(await read(gitHub([plainJob]).github)).toBe("");
    const reported = core();
    const script = String(readStep?.with?.script).replace("/.release-tooling/", "/");
    await expect(
      githubScript(script, ["github", "context", "core", "process", "require"])(
        gitHub([], { refuses: true }).github,
        context,
        reported,
        { ...process, env: { ...process.env, GITHUB_WORKSPACE: root } },
        createRequire(import.meta.url),
      ),
    ).rejects.toThrow("Forbidden");
    expect(reported.outputs.record).toBe(UNREAD);
  });

  it("reaches the record's notes and the publication's summary, for an alpha only", () => {
    const record = release.upload?.steps?.find((step) => step.id === "private");
    const summary = release.publish?.steps?.find(
      (step) => step.name === "Summarize the publication",
    );
    /** The file each step's own script wrote when the reading gave `line`, uploads stood in for. */
    const written = (line: string) => {
      const temp = scratchDir("infinitary-second-look-record-");
      mkdirSync(join(temp, "packaging"));
      mkdirSync(join(temp, ".release-tooling/scripts"), { recursive: true });
      writeFileSync(join(temp, "packaging/alpha-notice.txt"), "The alpha notice.\n");
      writeFileSync(
        join(temp, ".release-tooling/scripts/publish-release-asset.sh"),
        '#!/bin/sh\necho sha256=abc >> "$GITHUB_OUTPUT"\n',
        { mode: 0o755 },
      );
      const run = (step: Step | undefined, SECOND_LOOKS: string) => {
        const result = spawnSync("bash", ["-eo", "pipefail", "-c", step?.run ?? "exit 1"], {
          cwd: temp,
          env: {
            ...hostEnv(),
            ...Object.fromEntries(Object.keys(step?.env ?? {}).map((name) => [name, ""])),
            ...{ RUNNER_TEMP: temp, GITHUB_OUTPUT: join(temp, "output") },
            ...{ GITHUB_STEP_SUMMARY: join(temp, "summary"), GITHUB_REPOSITORY: "a/b" },
            ...{ CHANNEL: "alpha", VERSION: "0.8.23-alpha.289", DRY_RUN: "false" },
            ...{ TAG_NAME: "v0.8.23-alpha.289", ZIP_NAME: "a.zip", ARTIFACT: "a.zip" },
            ...{ ARTIFACT_SHA256: "abc", SOURCE_COMMIT: "c0ffee", WINDOWS_NAME: "a.exe" },
            ...{ HIGHLIGHTS: "", PROMOTED_FROM: "", ALPHA_RUN: "" },
            SECOND_LOOKS,
          },
          encoding: "utf8",
        });
        expect(result.status, result.stderr).toBe(0);
      };
      const steps = { "second-looks": { outputs: { record: line } } };
      run(record, workflowString(record?.env?.SECOND_LOOKS ?? "", { steps }));
      const second_looks = workflowString(release.upload?.outputs?.second_looks ?? "", { steps });
      const needs = { upload: { outputs: { second_looks } } };
      run(summary, workflowString(summary?.env?.SECOND_LOOKS ?? "", { needs }));
      return [join(temp, "private-release/notes.md"), join(temp, "summary")].map((file) =>
        readFileSync(file, "utf8"),
      );
    };
    const [notes, page] = written(LINE);
    const [plainNotes, plainPage] = written("");
    // The line is all a second look adds to either.
    expect(notes!.replace(`\n${LINE}\n`, "")).toBe(plainNotes);
    expect(notes).toContain(`\n${LINE}\n`);
    expect(page!.replace(`${LINE}\n`, "")).toBe(plainPage);
    expect(page).toContain(`${LINE}\n`);
    const reads = (channel: string) =>
      workflowValue(readStep?.if ?? "", { needs: { resolve: { outputs: { channel } } } });
    expect([reads("alpha"), reads("stable")]).toEqual([true, false]);
  });
});
