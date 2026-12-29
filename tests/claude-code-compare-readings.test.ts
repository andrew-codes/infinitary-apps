import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  limitLines,
  plannedLimits,
  recordedTrials,
  scoreChange,
} from "../scripts/evals/claudeCodeCompareChange.ts";
import { changeReadings } from "../scripts/evals/claudeCodeCompareReadings.ts";
import { isHandOver, readComparisonTrialFiles } from "../scripts/evals/claudeCodeCompareRecords.ts";
import type { ComparisonTrial } from "../scripts/evals/claudeCodeCompareScore.ts";
import { madeUpRound } from "./helpers/madeUpCompareRound.ts";
import { scratchDir } from "./helpers/scratchDirs.ts";

/**
 * INF-19760's approved plan, part split-score: a change is read at the same number of steps, with a
 * range from its own repeats. Every run here is made up.
 */

const ROUND = madeUpRound();
const RUN = { clientVersion: ROUND.clientVersion, model: ROUND.model };

type Made = { steps: number; input: number; handOver: number; wallMs: number };
const made = (task: string, repeat: number, run: Partial<Made>): ComparisonTrial => {
  const { steps, input, handOver, wallMs } = {
    ...{ steps: 30, input: 1_000_000, handOver: 7, wallMs: 200_000 },
    ...run,
  };
  return {
    task,
    repeat,
    side: "infinitary",
    seats: ["infinitary"],
    ending: "complete",
    acceptance: "pass",
    usageComplete: true,
    wallMs,
    modelMs: null,
    toolMs: null,
    firstmateMs: 0,
    computer: ROUND.computer,
    identity: ROUND.tasks[task] ?? "",
    calls: [
      {
        seat: "builder",
        requests: steps,
        model: ROUND.model,
        startedAt: 0,
        endedAt: null,
        toolMs: null,
        input,
        cacheRead: 0,
        cacheWrite5m: 0,
        cacheWrite1h: 0,
        output: 0,
        summaries: 0,
        commands: [],
        handOver,
      },
    ],
  };
};
const handOvers = (task: string, counts: number[]) =>
  counts.map((handOver, i) => made(task, i + 1, { handOver }));

describe("a change's readings beside the medians", () => {
  it("show fewer tokens at the same steps when more steps hide them in the whole run", () => {
    // Input is a task's level times steps^1.5, a fifth less after the change, give or take 1%.
    const runs = (steps: number[], share: number) =>
      ["t01", "t02"].flatMap((task, level) =>
        steps.map((count, i) =>
          made(task, i + 1, {
            steps: count,
            input: 10_000 * (level + 1) * share * count ** 1.5 * [1.01, 1, 0.99][i]!,
          }),
        ),
      );
    const { builder } = scoreChange(
      runs([36, 30, 42], 0.8),
      RUN,
      runs([30, 25, 35], 1),
      ROUND,
    ).parts;
    const { averages, atSameSteps } = builder!;
    expect(atSameSteps.inputTokens?.value).toBeCloseTo(0.8, 2);
    expect(atSameSteps.inputTokens?.shown).toBe("lower");
    expect(atSameSteps.steps?.value).toBeCloseTo(1.2, 2);
    // 0.8 times 1.2^1.5.
    expect(averages.inputTokens?.value).toBeCloseTo(1.052, 2);
    expect(averages.inputTokens?.shown).toBe("within chance");
  });

  it("take each range from the compared repeats, by Student's t", () => {
    const { handOverSteps } = changeReadings(
      handOvers("t01", [4, 5, 6]),
      handOvers("t01", [8, 9, 10]),
      true,
    );
    expect(handOverSteps).toMatchObject({ before: 9, after: 5, value: -4, shown: "lower" });
    // A run differs by 1 with 4 degrees of freedom: 2.776 × √(2/3) = 2.267.
    expect(handOverSteps?.low).toBeCloseTo(-6.267, 3);
    expect(handOverSteps?.high).toBeCloseTo(-1.733, 3);
    const alone = changeReadings(handOvers("t01", [5]), handOvers("t01", [9]), true);
    expect(alone.handOverSteps).toMatchObject({ value: -4, low: null, shown: null });
  });

  // A task's repeats can agree by luck, which raised too many false alarms while they alone set the range.
  it("widen a range by how unevenly the tasks changed", () => {
    const { handOverSteps } = changeReadings(
      [...handOvers("t01", [4, 5, 6]), ...handOvers("t02", [8, 9, 10])],
      [...handOvers("t01", [8, 9, 10]), ...handOvers("t02", [8, 9, 10])],
      true,
    );
    // The fit leaves √(20/9) a run with 9 degrees of freedom: 2.262 × 1.491 × √(1/3) = 1.947.
    expect(handOverSteps?.value).toBe(-2);
    expect(handOverSteps?.low).toBeCloseTo(-3.947, 3);
  });

  it("leave out time between two computers and a run that never finished", () => {
    const before = handOvers("t01", [8, 9, 10]);
    const cut = { ...made("t01", 4, { handOver: 0 }), ending: "unfinished" as const };
    const read = changeReadings([...handOvers("t01", [4, 5, 6]), cut], before, false);
    expect(read.handOverSteps?.after).toBe(5);
    expect(read.averages.wallMs).toBe(null);
    expect(read.atSameSteps.wallMs).toBe(null);
  });
});

it("says before any run how small a drop each score shows 8 times in 10", () => {
  const tasks = ["t01", "t02", "t03", "t04"];
  const earlier = scoreChange(
    handOvers("t01", [4, 5, 6]),
    RUN,
    handOvers("t01", [8, 9, 10]),
    ROUND,
  );
  const limits = (repeats: number) =>
    plannedLimits(["infinitary"], tasks, repeats, earlier, ROUND).handOverSteps;
  // (2.120 + 0.865) × √(2/12), then (2.021 + 0.851) × √(2/24), for runs that differ by 1.
  expect(limits(3)).toBeCloseTo(1.218, 3);
  expect(limits(6)).toBeCloseTo(0.829, 3);
  expect(limits(1)).toBe(null);
  // The recorded round keeps no shell lines, so it cannot say this of hand-over steps.
  const recorded = limitLines(plannedLimits(["infinitary"], tasks, 3, undefined, ROUND));
  expect(recorded.at(-1)).toBe("hand-over steps: unknown");
  expect(recorded[1]).toMatch(/^input tokens: medians \d+%, averages \d+%, at the same steps/);
  const [trial] = recordedTrials(ROUND);
  expect(trial?.calls[0]?.handOver).toBe(undefined);
});

describe("a hand-over step", () => {
  it.each([
    "infinitary-change-axi prepare --help 2>&1 | head -80",
    "cd app && infinitary-task-axi guide cards",
    "git add -A && git commit -qm 'fix: x' && infinitary-task-axi progress --text \"Fixed\"",
    'infinitary-change-axi prepare --story "$(cat <<\'EOF\'\n{"title":"It\'s fixed"}\nEOF\n)"',
    "infinitary-change-axi \\\n  open --title 'fix: x'",
    "infinitary-card-axi emit --id a --body-file card.html",
  ])("is a line that calls one: %s", (line) => {
    expect(isHandOver(line)).toBe(true);
  });
  it.each([
    "infinitary-change-axi check",
    "infinitary-task-axi report --text 'See infinitary-change-axi prepare --help'",
    'git commit -m "docs: name infinitary-task-axi progress"',
    "cat > notes.md <<'EOF'\nIt's infinitary-task-axi progress, then infinitary-card-axi emit.\nEOF",
    "grep -n 'infinitary-task-axi progress' docs/a.md",
    "pnpm test --help; infinitary-load-axi",
  ])("is no other line: %s", (line) => {
    expect(isHandOver(line)).toBe(false);
  });

  it("counts once for each request whose own tool calls ran one", () => {
    const folder = scratchDir("compare-hand-over-");
    const write = (name: string, value: unknown) =>
      writeFileSync(join(folder, name), JSON.stringify(value));
    const role = { accountId: "acct_4d1f09c2", model: RUN.model };
    const id = "t01-1-infinitary";
    write("run-sheet.json", {
      version: "b".repeat(40),
      roles: { builder: role, firstmate: role },
      maximumInputTokens: 7_000_000,
      cases: [{ id }],
      comparison: {
        clientVersion: RUN.clientVersion,
        design: "c".repeat(64),
        expectedPairs: 1,
        computer: ROUND.computer,
        cases: [{ group: id, seat: "infinitary", identity: ROUND.tasks.t01 }],
      },
    });
    write("registry-check.json", { unchanged: true });
    write("comparison-budget.json", { ceiling: 7_000_000, counted: 3_000, invalid: false });
    const lines = [
      ["infinitary-change-axi prepare --help", "infinitary-task-axi progress --text 'Fixed'"],
      ["pnpm test"],
      ["infinitary-change-axi prepare --story @story.json"],
    ];
    const tools = (step: number) => lines[step]!.map((_, i) => `toolu_${step}${i}`);
    write(`${id}.json`, {
      ending: "normal",
      endedAtStory: true,
      wallMs: 60_000,
      frames: [],
      native: lines.map((commands, step) => ({
        role: "assistant",
        content: commands.map((command, i) => ({
          type: "toolCall",
          id: tools(step)[i],
          name: "Bash",
          arguments: { command },
        })),
      })),
    });
    write(
      `${id}.receipts.json`,
      lines.map((_, step) => ({ messageId: `msg_${step}`, tools: tools(step) })),
    );
    mkdirSync(join(folder, id));
    write(`${id}/meter.json`, {
      requests: lines.map((_, step) => ({
        kind: "metered",
        messageId: `msg_${step}`,
        settled: "usage",
        startedAt: step,
        endedAt: step + 1,
        usage: { fresh: 1_000, cacheRead: 0, cacheWrite: 0 },
      })),
      trialMs: 60_000,
      totals: { overBound: 0, reserved: 0 },
    });
    const [trial] = readComparisonTrialFiles(folder).trials;
    expect(trial?.calls.map(({ handOver }) => handOver)).toEqual([1, 0, 1]);
  });
});
