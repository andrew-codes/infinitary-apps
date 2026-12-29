import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { comparisonEvaluation, comparisonSchedule } from "../scripts/evals/claudeCodeCompare.ts";
import { ceilingReading } from "../scripts/evals/claudeCodeCompareCeiling.ts";
import {
  recordedRound,
  recordedTrials,
  type Selection,
  scoreChange,
  selectTrial,
  withRecordedPlain,
} from "../scripts/evals/claudeCodeCompareChange.ts";
import { type ComparisonTrial, scoreComparison } from "../scripts/evals/claudeCodeCompareScore.ts";
import { runEvaluation } from "../scripts/evals/runner.ts";
import { hostEnv } from "../src/core/hostEnv.ts";
import { options } from "./helpers/accountEvalRun.ts";
import { madeUpRound } from "./helpers/madeUpCompareRound.ts";
import { scratchDir } from "./helpers/scratchDirs.ts";

/**
 * INF-16001's approved plan, part 1: a change proves its effect on tokens and time from a few runs,
 * read against the recorded round, without the whole comparison running again.
 */

const RUN = { clientVersion: "2.1.356", model: "claude-opus-5-5" };
const SEATS = ["firstmate", "infinitary", "plain"] as const;

function pilotPlan(root: string, only?: Selection, inputCeiling = 40_000_000) {
  const patch = join(root, "acceptance.patch");
  writeFileSync(
    patch,
    "diff --git a/handbook-check.sh b/handbook-check.sh\nnew file mode 100644\n--- /dev/null\n+++ b/handbook-check.sh\n@@ -0,0 +1 @@\n+grep -Fx 'Journey stand-ins live beside the journey.' handbook.md\n",
  );
  const words =
    "Add a line to the testing handbook noting that journey stand-ins live beside the journey.";
  return {
    scale: "pilot" as const,
    root: join(root, "cases"),
    inputCeiling,
    client: { executable: process.execPath, version: RUN.clientVersion },
    ...(only ? { only } : {}),
    cases: (["t01", "t02", "t03"] as const).map((id) => ({
      id,
      source: "infinitary" as const,
      language: "typescript" as const,
      size: "small" as const,
      project: "testing-handbook",
      mirror: join(root, "mirror"),
      base: "0".repeat(40),
      install: "true",
      delivery: "queue-pr" as const,
      words,
      goal: words,
      seen: false,
      acceptance: { patch, command: ["/bin/bash", "handbook-check.sh"] },
    })),
  };
}

const some = <T>(all: readonly T[]): T[][] =>
  all.reduce<T[][]>((sets, item) => [...sets, ...sets.map((set) => [...set, item])], [[]]);

describe("a manifest's filters", () => {
  it("keep exactly the named seats, tasks and repeats, for every choice of them, in the round's order", () => {
    const root = scratchDir("compare-filters-");
    const whole = comparisonSchedule(pilotPlan(root)).map(({ id }) => id);
    expect(whole).toHaveLength(18);
    for (const seats of some(SEATS))
      for (const tasks of some(["t01", "t02", "t03"]))
        for (const repeats of some([1, 2])) {
          const only: Selection = {
            ...(seats.length ? { seats } : {}),
            ...(tasks.length ? { tasks } : {}),
            ...(repeats.length ? { repeats } : {}),
          };
          const kept = whole.filter((id) => {
            const [task, repeat, seat] = id.split("-");
            return (
              (!seats.length || seats.some((name) => name === seat)) &&
              (!tasks.length || tasks.some((name) => name === task)) &&
              (!repeats.length || repeats.some((number) => String(number) === repeat))
            );
          });
          const got = comparisonSchedule(pilotPlan(root, only)).map(({ id }) => id);
          expect(got, JSON.stringify(only)).toEqual(kept);
        }
    expect(() => comparisonSchedule(pilotPlan(root, { tasks: ["t04"] }))).toThrow("t04");
    expect(() => comparisonSchedule(pilotPlan(root, { repeats: [3] }))).toThrow("3");
  });

  it("are named on the run sheet beside its computer and a ceiling too low for a web search", async () => {
    const root = scratchDir("compare-filtered-sheet-");
    mkdirSync(join(root, "mirror"));
    const client = join(root, "claude");
    writeFileSync(client, `#!/bin/sh\nprintf '%s (Claude Code)\\n' ${RUN.clientVersion}\n`, {
      mode: 0o755,
    });
    const only: Selection = { seats: ["infinitary"], tasks: ["t02"], repeats: [2] };
    const plan = pilotPlan(root, only, 8_000_000);
    const module = comparisonEvaluation(
      { ...plan, client: { ...plan.client, executable: client } },
      join(root, "comparison.json"),
    );
    if (!module.comparison) throw new Error("Expected a paired module");
    module.comparison.mergedVersion = false;
    const { sheet } = await runEvaluation(options(root, "claude"), {
      module,
      clientBase: () => ({ HOME: join(root, "home"), PATH: process.env.PATH }),
    });
    expect(sheet.cases.map(({ id }) => id)).toEqual(["t02-2-infinitary"]);
    expect(sheet.comparison).toMatchObject({
      only,
      mergedVersion: false,
      computer: { cpu: expect.any(String), cores: expect.any(Number) },
      ceiling: { webSearchReserve: 9_000_000, holdsWebSearch: false },
    });
    expect(sheet.comparison?.ceiling.says).toContain("too low for a web search");
    expect(sheet.comparison?.timing).toContain(sheet.comparison?.computer.cpu);
  });
});

const ROUND = madeUpRound();
const infinitary = () => recordedTrials(ROUND).filter(({ side }) => side === "infinitary");

// INF-16001: one web search reserves 9M tokens, which can stop a round whose ceiling is lower.
it("asks a ceiling to hold the scheduled runs' highest recorded input and one 9M web search", () => {
  const rows = [{ task: "t04", seat: "infinitary" as const }];
  // The third repeat's builder: 63 fresh, 630,000 read and 31,500 written.
  const expected = 661_563;
  expect(ceilingReading(1, rows, ROUND)).toMatchObject({ expected, enough: 9_661_563 });
  expect(ceilingReading(9_661_563, rows, ROUND).holdsWebSearch).toBe(true);
  expect(ceilingReading(9_661_562, rows, ROUND).holdsWebSearch).toBe(false);
});

it("scores the whole round and its filtered Infinitary seats beside the recorded plain runs alike", () => {
  const filtered = recordedTrials(ROUND).flatMap(
    (trial) => selectTrial(trial, { seats: ["firstmate", "infinitary"] }) ?? [],
  );
  expect(filtered).toHaveLength(36);
  for (const trials of [recordedTrials(ROUND), withRecordedPlain(filtered, RUN, ROUND)]) {
    const score = scoreComparison(trials);
    expect(score.bothSolvedTasks).toBe(12);
    // Twice the plain effort on odd tasks and half on even ones.
    expect(score.perTask[0]?.ratios).toMatchObject({ weightedTokens: 2, wallMs: 2, calls: 2 });
    expect(score.perTask[1]?.ratios).toMatchObject({ weightedTokens: 0.5, wallMs: 0.5 });
    expect(score.comparison.weightedTokens?.ratio).toBeCloseTo(1, 10);
    expect(score.comparison.wallMs?.ratio).toBeCloseTo(1, 10);
  }
});

// A recorded round holds unpublished results, and this repository is public.
it("reads the recorded round only from a file outside the repository", () => {
  const file = join(scratchDir("compare-round-"), "round.json");
  writeFileSync(file, JSON.stringify(ROUND));
  expect(recordedRound({ CLAUDE_COMPARE_RECORDED: file })).toEqual(ROUND);
  expect(recordedRound({})).toBe(undefined);
  for (const refused of [
    join(process.cwd(), "scripts/evals/round.json"),
    "round.json",
    "../round.json",
  ])
    expect(() => recordedRound({ CLAUDE_COMPARE_RECORDED: refused })).toThrow(
      "outside the repository",
    );
});

it("reuses the recorded plain runs only for the same client, model and task", () => {
  const [trial] = infinitary();
  if (!trial) throw new Error("Expected a recorded trial");
  const beside = (run: typeof RUN) => () => withRecordedPlain([trial], run, ROUND);
  expect(beside({ ...RUN, clientVersion: "2.1.358" })).toThrow("2.1.358");
  expect(beside({ ...RUN, model: "claude-opus-5-6" })).toThrow("claude-opus-5-6");
  const other = { ...trial, identity: "0".repeat(64) };
  expect(() => withRecordedPlain([other], RUN, ROUND)).toThrow("another version of t01");
  expect(() => scoreChange([other], RUN, [], ROUND)).toThrow("Run the version before beside");
  // The version before still stands beside it; the recorded round then says nothing.
  const score = scoreChange([other], RUN, [other], ROUND);
  expect(score.parts.whole?.change.weightedTokens).toBe(1);
  expect(score.againstPlain).toBe(null);
});

/** A builder-only run of `task` that took `factor` times the effort of its middle recorded one. */
const builderRun = (task: string, repeat: number, factor: number): ComparisonTrial => {
  const like = infinitary().find((trial) => trial.task === task && trial.repeat === 2);
  const builder = like && selectTrial(like, { seats: ["infinitary"] });
  if (!builder) throw new Error(`No recorded ${task}`);
  const scaled = (value: number | null) => (value === null ? null : value * factor);
  return {
    ...builder,
    repeat,
    wallMs: builder.wallMs * factor,
    calls: builder.calls.map((call) => ({
      ...call,
      input: scaled(call.input),
      cacheRead: scaled(call.cacheRead),
      cacheWrite5m: scaled(call.cacheWrite5m),
      cacheWrite1h: scaled(call.cacheWrite1h),
      output: scaled(call.output),
    })),
  };
};
const FOUR = ["t01", "t02", "t03", "t04"];

describe("a change's score", () => {
  it("shows a gain only beyond what chance does to unchanged runs", () => {
    const by = (factor: number) =>
      scoreChange(
        FOUR.map((task) => builderRun(task, 1, factor)),
        RUN,
        [],
        ROUND,
      ).parts.builder;
    expect(by(0.4)?.change.weightedTokens).toBeCloseTo(0.4, 10);
    expect(by(0.4)?.beyondSpread).toMatchObject({ weightedTokens: true, wallMs: true });
    expect(by(0.9)?.beyondSpread).toMatchObject({ weightedTokens: false, wallMs: false });
  });

  it("places a builder-only change beside plain runs with the first mate's recorded part", () => {
    const { parts, againstPlain } = scoreChange(
      ["t01", "t02"].map((task) => builderRun(task, 1, 0.4)),
      RUN,
      [],
      ROUND,
    );
    expect(Object.keys(parts)).toEqual(["builder"]);
    // t01: 40 s filing and 144 s building over 200 s; t02: 10 s and 36 s over 200 s.
    expect(againstPlain?.after.wallMs).toBeCloseTo(Math.sqrt(0.92 * 0.23), 10);
    expect(againstPlain?.measuredApart).toBe(true);
  });

  // t01's three recorded runs agree within 1%, which alone would call this a change.
  it("never calls one version run beside itself a change", () => {
    const after = [builderRun("t01", 1, 0.87)];
    const { parts } = scoreChange(after, RUN, [builderRun("t01", 1, 1)], ROUND);
    expect(parts.builder?.change.weightedTokens).toBeCloseTo(0.87, 10);
    expect(parts.builder?.beyondSpread).toEqual({
      weightedTokens: false,
      inputTokens: false,
      calls: false,
      wallMs: false,
    });
  });

  // A first mate's last request can end before its usage is read; its trial's builder was read in full.
  it("keeps a builder's tokens when only the first mate's went unread", () => {
    const [trial] = infinitary();
    if (!trial) throw new Error("Expected a recorded trial");
    const cut = { ...trial, usageComplete: false, builderRead: true };
    const { parts } = scoreChange([cut], RUN, [trial], ROUND);
    expect(parts.builder?.change.weightedTokens).toBe(1);
    expect(parts.firstmate?.change.weightedTokens).toBe(null);
    expect(parts.whole?.change.weightedTokens).toBe(null);
  });

  it("takes each task's median first and the geometric mean of the tasks after", () => {
    // Medians: t01 0.5 over 1, t04 3 over 1, so √1.5. A mean of all runs would differ.
    const { parts } = scoreChange(
      [0.5, 2.25, 0.25]
        .map((factor, i) => builderRun("t01", i + 1, factor))
        .concat(builderRun("t04", 1, 3)),
      RUN,
      [builderRun("t01", 1, 1), builderRun("t04", 1, 1)],
      ROUND,
    );
    expect(parts.builder?.change.wallMs).toBeCloseTo(Math.sqrt(1.5), 10);
    expect(parts.builder?.change.weightedTokens).toBeCloseTo(Math.sqrt(1.5), 10);
    expect(parts.builder?.change.calls).toBe(1);
  });

  it("compares tokens but never time between two computers", () => {
    const laptop = { cpu: "Apple M5 Pro", cores: 15, memoryGb: 48 };
    const there = (factor: number) =>
      FOUR.map((task) => ({ ...builderRun(task, 1, factor), computer: laptop }));
    const apart = scoreChange(there(0.8), RUN, [], ROUND);
    expect(apart.parts.builder?.change.wallMs).toBe(null);
    expect(apart.againstPlain?.after.wallMs).toBe(null);
    expect(apart.parts.builder?.change.weightedTokens).toBeCloseTo(0.8, 10);
    expect(apart.notes.join(" ")).toContain("different computers");
    const beside = scoreChange(there(0.8), RUN, there(1), ROUND);
    expect(beside.parts.builder?.change.wallMs).toBeCloseTo(0.8, 10);
    const verdict = scoreComparison(
      recordedTrials(ROUND).map((trial) =>
        trial.side === "infinitary" ? { ...trial, computer: laptop } : trial,
      ),
    );
    expect(verdict.comparison.wallMs).toBe(null);
    expect(verdict.comparison.weightedTokens?.ratio).toBeCloseTo(1, 10);
  });

  it("scores a change against the version before without a recorded round", () => {
    const runs = (factor: number) => FOUR.map((task) => builderRun(task, 1, factor));
    const { parts, againstPlain } = scoreChange(runs(0.5), RUN, runs(1));
    expect(parts.builder?.change.weightedTokens).toBeCloseTo(0.5, 10);
    expect(parts.builder?.beyondSpread.weightedTokens).toBe(null);
    expect(againstPlain).toBe(null);
    expect(() => scoreChange(runs(0.5), RUN)).toThrow("CLAUDE_COMPARE_RECORDED");
  });
});

// INF-16001: a run the round's own limit stops is half done, and its change was graded as a failed task.
it("scores a run the round's input limit stopped as stopped, never as a failed task", () => {
  const folder = scratchDir("compare-stopped-");
  const write = (name: string, value: unknown) =>
    writeFileSync(join(folder, name), JSON.stringify(value));
  const role = { accountId: "acct_4d1f09c2", model: RUN.model };
  const identity = ROUND.tasks.t01;
  write("run-sheet.json", {
    version: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    roles: { builder: role, firstmate: role },
    maximumInputTokens: 7_000_000,
    cases: [{ id: "t01-3-infinitary" }],
    comparison: {
      clientVersion: RUN.clientVersion,
      design: "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
      expectedPairs: 36,
      computer: ROUND.computer,
      cases: [{ group: "t01-3-infinitary", seat: "infinitary", identity }],
    },
  });
  write("registry-check.json", { unchanged: true });
  write("comparison-budget.json", { ceiling: 7_000_000, counted: 400_000, invalid: false });
  write("t01-3-infinitary.json", {
    ending: "bounded",
    reason: "round input limit",
    wallMs: 60_000,
    frames: [],
  });
  mkdirSync(join(folder, "t01-3-infinitary"));
  write("t01-3-infinitary/meter.json", {
    requests: [],
    trialMs: 60_000,
    totals: { overBound: 0, reserved: 0, closedBy: "ceiling" },
  });
  write("t01-3-infinitary/grade.json", { acceptance: "fail", reason: "No accepted story" });
  const round = join(folder, "round.json");
  writeFileSync(round, JSON.stringify(ROUND));
  const score = JSON.parse(
    execFileSync(
      process.execPath,
      ["scripts/evals/claude-code-compare-score.ts", "--after", folder],
      { env: { ...hostEnv(), CLAUDE_COMPARE_RECORDED: round }, encoding: "utf8" },
    ),
  );
  expect(score.parts).toEqual({});
  expect(score.leftOut).toEqual([
    { task: "t01", repeat: 3, why: "stopped by the round's input limit" },
  ]);
  const stopped = recordedTrials(ROUND).map((trial) =>
    trial.task === "t01" && trial.side === "infinitary" && trial.repeat === 3
      ? { ...trial, ending: "stopped" as const, acceptance: "not-run" as const }
      : trial,
  );
  const verdict = scoreComparison(stopped);
  expect(verdict.infinitary.runs).toBe(35);
  expect(verdict.stopped).toEqual([{ task: "t01", repeat: 3, side: "infinitary" }]);
  expect(verdict.verdict).toBe("inconclusive");
});
