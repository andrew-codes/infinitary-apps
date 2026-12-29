import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { regenerate } from "./batch-regenerate.ts";
import { changeBase } from "./review-records.ts";

/**
 * The full lint, `pnpm check`: every step it names runs, one after another,
 * even after one fails, and the end names each step that failed (INF-5379's
 * plan, piece 3). As an `&&` chain it stopped at the first failure, so a
 * file-size refusal hid the eighteen lints after it, and each repair of a
 * held batch found only the next failure on its next round.
 *
 * The steps stay in package.json, as this script's arguments, each one
 * separated from the next by a lone `,`, so the quick check
 * (`scripts/check-changed.ts`) and the plain-Node import lint
 * (`scripts/node-imports.ts`) read the same commands there:
 *
 *   node scripts/check.ts node scripts/holds.ts , biome check . , ...
 */
export const STEP_SEPARATOR = ",";

export function checkSteps(args: readonly string[]): string[][] {
  const steps: string[][] = [[]];
  for (const arg of args) {
    if (arg === STEP_SEPARATOR) steps.push([]);
    else steps.at(-1)?.push(arg);
  }
  return steps.filter((step) => step.length > 0);
}

/** The commands `pnpm check` runs, read from its package.json line. */
export function checkCommands(check: string): string[][] {
  return check
    .split("&&")
    .flatMap((command) => {
      const words = command.trim().split(/\s+/);
      return words[0] === "node" && words[1] === "scripts/check.ts"
        ? checkSteps(words.slice(2))
        : [words];
    })
    .filter((words) => words.length > 0 && words[0] !== "");
}

export function runSteps(
  steps: readonly string[][],
  run: (step: readonly string[]) => boolean = (step) => {
    const [program = "", ...args] = step;
    const result = spawnSync(program, args, { stdio: "inherit" });
    if (result.error) console.error(`${step.join(" ")}: ${result.error.message}`);
    return result.status === 0;
  },
): string[][] {
  return steps.filter((step) => !run(step));
}

/**
 * The batch or practice version the branch check measures this branch from
 * (`CHANGE_BASE`; docs/testing.md, "A pushed branch"), undefined when that is
 * where the branch left main.
 */
function versionBuiltOn(root: string): string | undefined {
  const base = process.env.CHANGE_BASE;
  const left = changeBase(root);
  return base && left && base !== left ? base : undefined;
}

/**
 * The failed steps that still fail once the generators a batch runs first
 * wrote their files again. A batch's or practice version can hold a stale
 * copy of one, which fails every branch built on it until the batch writes it
 * (docs/testing/stale-generated-files.md). Only a failure asks for this, since
 * the generators take about 40 seconds and most versions hold no stale copy.
 * When they change nothing, no step runs again: a second try would hide a step
 * that fails now and then.
 */
function failedOnceRegenerated(failed: string[][], root: string, version: string): string[][] {
  let files: string[];
  try {
    files = regenerate(root);
  } catch (error) {
    console.error(`The generators did not finish: ${error instanceof Error ? error.message : error}`);
    return failed;
  }
  if (files.length === 0) return failed;
  const still = runSteps(failed);
  const note = `This branch is built on ${version}. ${failed.length} step(s) failed as pushed; the generators its batch runs then changed ${files.join(", ")}, and ${failed.length - still.length} of those steps passed. The batch writes these files itself, so leave them out of this branch (docs/testing/stale-generated-files.md).`;
  console.log(
    process.env.GITHUB_ACTIONS === "true" ? `::notice title=Generated files written again::${note}` : note,
  );
  return still;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = process.cwd();
  const steps = checkSteps(process.argv.slice(2));
  let failed = runSteps(steps);
  const version = failed.length ? versionBuiltOn(root) : undefined;
  if (version) failed = failedOnceRegenerated(failed, root, version);
  if (failed.length) {
    console.error(`\npnpm check: ${failed.length} of ${steps.length} steps failed:`);
    for (const step of failed) console.error(`  ${step.join(" ")}`);
    process.exitCode = 1;
  } else console.log(`pnpm check: all ${steps.length} steps passed`);
}
