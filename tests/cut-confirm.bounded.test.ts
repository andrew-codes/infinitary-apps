import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { hostEnv } from "../src/core/hostEnv";
import { loadYamlFile, root, workflowString, workflowValue } from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs";
import { runWindowsTests } from "./helpers/windowsTestsStep";

/**
 * The captain on alpha cuts: "i feel every couple of cuts would have one fail.
 * how can we get these flakes fixed for good?", and the approved plan's rule:
 * a test counts as passed only on a first pass or on three clean rounds after
 * a failure.
 *
 * A bounded check on the workflows' own steps: every way one test file's runs
 * can go in each kind of job that confirms in a cut, and every pair of ways
 * for two files of the Windows-only list, for an alpha and for a stable. Each
 * step's script runs in bash and its conditions are read as GitHub reads
 * them; only the test runner is a stand-in, which answers each run as told.
 */
vi.setConfig({ testTimeout: 120_000 });

/** One file's runs, `P` or `F` each: the first, then each confirm round until one fails. */
const RUNS = ["P", "FF", "FPF", "FPPF", "FPPP"] as const;
/** The rule, over a file's runs where a failed file is confirmed and where none is. */
const passes = (runs: string, confirmed: boolean) => runs === "P" || (confirmed && runs === "FPPP");

type Step = {
  id?: string;
  name?: string;
  if?: string;
  run?: string;
  shell?: string;
  env?: Record<string, string>;
  "continue-on-error"?: boolean | string;
};
type Job = { uses?: string; steps?: Step[]; with?: Record<string, unknown> };
const jobs = (file: string) =>
  (loadYamlFile(`.github/workflows/${file}`) as { jobs: Record<string, Job> }).jobs;
const release = jobs("release.yml");
const verify = jobs("verify.yml");

/** The confirm inputs release.yml's call of `job` gives on a channel. */
const given = (job: string, channel: "alpha" | "stable") =>
  Object.fromEntries(
    Object.entries(release[job]?.with ?? {})
      .filter(([name]) => name.startsWith("confirm"))
      .map(([name, value]) => [
        name,
        workflowValue(String(value), { needs: { resolve: { outputs: { channel } } } }),
      ]),
  );

/** A recorded log as its job wrote it: GitHub adds the time before each line only to the copy it hands out. */
const recorded = (file: string) =>
  readFileSync(new URL(`./fixtures/cut-logs/${file}`, import.meta.url), "utf8").replace(
    /^\d{4}-\d\d-\d\dT[\d:.]+Z /gm,
    "",
  );
const JOURNEYS = recorded("run-279-desktop-journeys.txt");
const UNIT = recorded("run-283-windows-only-tests.txt");

type Lane = {
  job: Job | undefined;
  /** The step that runs the tests, and the others of the job that could have. */
  tests: string;
  log: string;
  failure: string;
  inputs: (call: Record<string, unknown>) => Record<string, unknown>;
};
const LANES: Record<string, Lane> = {
  "a Mac lane's unit tests": {
    job: verify.lane,
    tests: "unit",
    log: "lane-tests.log",
    failure: UNIT,
    inputs: (call) => call,
  },
  "a Mac lane's journeys": {
    job: verify.lane,
    tests: "e2e",
    log: "lane-tests.log",
    failure: JOURNEYS,
    inputs: (call) => call,
  },
  "a Linux test group": {
    job: verify["linux-tests"],
    tests: "tests",
    log: "linux-tests.log",
    failure: UNIT,
    inputs: (call) => call,
  },
  "a Linux journey group": {
    job: jobs("source-journeys.yml")["source-desktop"],
    tests: "journeys",
    log: "journeys.log",
    failure: JOURNEYS,
    inputs: (call) => ({
      suite: "full",
      confirm_in_group: workflowValue(String(verify["linux-e2e"]?.with?.confirm_in_group), {
        inputs: call,
      }),
    }),
  },
};

/** How one lane ends when its tests' runs go as `runs` says, and how many rounds it ran. */
function laneEnds(lane: Lane, call: Record<string, unknown>, runs: string, finished = true) {
  const inputs = lane.inputs(call);
  const temp = scratchDir("infinitary-cut-confirm-");
  const bin = join(temp, "bin");
  mkdirSync(bin);
  // A run its time limit stopped prints its failure and no closing summary.
  const log = finished
    ? lane.failure
    : lane.failure.replace(/^.*(?:Test Files|\d+ failed).*$/gm, "");
  writeFileSync(join(temp, lane.log), log);
  writeFileSync(join(temp, "results"), runs.slice(1));
  // A round of journeys runs the desktop files, then the parallel lanes', which hold none of these.
  writeFileSync(
    join(bin, "pnpm"),
    [
      "#!/bin/sh",
      'case "$*" in *--project=styles*) exit 0 ;; esac',
      'at=$(($(cat "$RUNNER_TEMP/rounds" 2>/dev/null || echo 0) + 1))',
      'echo "$at" > "$RUNNER_TEMP/rounds"',
      '[ "$(cut -c "$at" "$RUNNER_TEMP/results")" = P ]',
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  // scripts/on-screen.sh asks xvfb-run for a screen, parks the pointer and runs the command after them.
  writeFileSync(join(bin, "xvfb-run"), '#!/bin/sh\nshift 8\nexec "$@"\n', { mode: 0o755 });

  const steps: Record<string, { outcome: string; outputs: Record<string, string> }> = {};
  let failed = false;
  const all = lane.job?.steps ?? [];
  const tests = all.find((step) => step.id === lane.tests);
  const ended = (step: Step | undefined, id: string, ok: boolean, outputs = {}) => {
    steps[id] = { outcome: ok ? "success" : "failure", outputs };
    const goesOn = workflowString(String(step?.["continue-on-error"] ?? false), { inputs });
    if (!ok && goesOn !== "true") failed = true;
  };
  ended(tests, lane.tests, runs[0] === "P");
  const confirms = all.filter(
    (step) => step.id === "confirm-read" || step.name?.startsWith("Confirm the failed "),
  );
  expect(confirms).toHaveLength(2);
  let said = "";
  for (const step of confirms) {
    const status = { success: !failed, failure: failed, always: true, cancelled: false };
    if (!workflowValue(step.if ?? "", { inputs, steps }, status)) continue;
    const output = join(temp, `${steps["confirm-read"] ? "confirm" : "read"}.output`);
    const env = Object.fromEntries(
      Object.entries(step.env ?? {}).map(([name, value]) => [
        name,
        workflowString(value, { inputs, steps, runner: { temp } }),
      ]),
    );
    // GitHub sets pipefail only for a step that names bash as its shell.
    const flags = step.shell === "bash" ? ["--noprofile", "--norc", "-eo", "pipefail"] : ["-e"];
    const result = spawnSync("bash", [...flags, "-c", step.run!], {
      cwd: root,
      env: {
        ...hostEnv(),
        PATH: `${bin}:${hostEnv().PATH}`,
        RUNNER_TEMP: temp,
        GITHUB_OUTPUT: output,
        GITHUB_STEP_SUMMARY: join(temp, "summary"),
        ...env,
      },
      encoding: "utf8",
    });
    said += result.stdout;
    const outputs = existsSync(output)
      ? Object.fromEntries(
          readFileSync(output, "utf8")
            .trim()
            .split("\n")
            .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
        )
      : {};
    ended(step, step.id ?? "confirm", result.status === 0, outputs);
  }
  const rounds = join(temp, "rounds");
  return {
    passed: !failed,
    rounds: existsSync(rounds) ? Number(readFileSync(rounds, "utf8")) : 0,
    warned: said.includes("::warning title=Passed on its confirm::"),
  };
}

describe("a cut's test counts as passed only on a first pass or three clean rounds after a failure", () => {
  it("asks for the confirms in every call of an alpha, and in none of a stable", () => {
    // Read from the workflow, so a call added later is held to the rule too.
    const verifyCalls = Object.keys(release).filter(
      (job) => release[job]?.uses === "./.github/workflows/verify.yml",
    );
    expect(verifyCalls).toEqual(["verify", "mac-retry", "live-catalog"]);
    for (const job of verifyCalls) {
      expect(given(job, "alpha")).toEqual({ confirm_in_group: true, confirm_lanes_in_group: true });
      expect(given(job, "stable")).toEqual({
        confirm_in_group: false,
        confirm_lanes_in_group: false,
      });
    }
    expect(given("windows", "alpha")).toEqual({ confirm_tests: true });
    expect(given("windows", "stable")).toEqual({ confirm_tests: false });
  });

  it.each(Object.keys(LANES))("in %s, for every way its runs can go", (kind) => {
    const lane = LANES[kind]!;
    for (const channel of ["alpha", "stable"] as const)
      for (const runs of RUNS) {
        const confirmed = channel === "alpha";
        expect(laneEnds(lane, given("verify", channel), runs), `${channel} ${runs}`).toEqual({
          passed: passes(runs, confirmed),
          rounds: confirmed ? runs.length - 1 : 0,
          warned: confirmed && runs === "FPPP",
        });
      }
    // A run that never finished names no whole list of failures, so three clean rounds of one file pass nothing.
    expect(laneEnds(lane, given("verify", "alpha"), "FPPP", false)).toEqual({
      passed: false,
      rounds: 0,
      warned: false,
    });
  });

  it("in the Windows-only list, for every pair of ways two files' runs can go", () => {
    const first = "src/core/hooks/hookRunner.integration.test.ts";
    const second = "src/core/terminalStep/wrapper.integration.test.ts";
    const entries = {
      "a.yml": `name: The hook runner\ntest: ${first}\n`,
      "b.yml": `name: The terminal step wrapper\ntest: ${second}\n`,
    };
    for (const channel of ["alpha", "stable"] as const)
      for (const one of RUNS)
        for (const two of RUNS) {
          const confirmed = channel === "alpha";
          const run = runWindowsTests(entries, {
            results: { [first]: one, [second]: two },
            inputs: given("windows", channel),
          });
          const ran = (file: string) =>
            run.lines.filter((line) => line === `pnpm exec vitest run ${file}`).length;
          const goesOn = passes(one, confirmed);
          const label = `${channel} ${one} ${two}`;
          expect(run.status === 0, label).toBe(goesOn && passes(two, confirmed));
          // A failed round ends the job at once: neither another round nor the next file runs.
          expect(ran(first), label).toBe(confirmed ? one.length : 1);
          expect(ran(second), label).toBe(!goesOn ? 0 : confirmed ? two.length : 1);
          const looked = [
            ...(confirmed && one === "FPPP" ? [first] : []),
            ...(confirmed && goesOn && two === "FPPP" ? [second] : []),
          ];
          expect(run.confirmed, label).toBe(looked.join(" "));
          expect(
            run.lines.filter((line) => line.startsWith("::warning title=Passed on its confirm::")),
            label,
          ).toEqual(
            looked.map(
              (file) =>
                `::warning title=Passed on its confirm::${file} failed once and passed three more rounds on the same version.`,
            ),
          );
        }
  });
});
