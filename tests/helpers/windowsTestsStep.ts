import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hostEnv } from "../../src/core/hostEnv";
import { loadYamlFile, workflowString } from "./releaseWorkflows";
import { scratchDir } from "./scratchDirs";

/**
 * windows.yml's "Run each Windows-only test" step, run in bash as the job runs
 * it, with a pnpm that answers for each test file instead of running it.
 */
const step = (
  loadYamlFile(".github/workflows/windows.yml") as {
    jobs: {
      tests: { steps: { name?: string; run?: string; env?: Record<string, string> }[] };
    };
  }
).jobs.tests.steps.find((each) => each.name === "Run each Windows-only test");

const slug = (file: string) => file.replaceAll("/", "_");

export function runWindowsTests(
  entries: Record<string, string>,
  {
    results = {},
    inputs = {},
    log = "",
  }: {
    /** Each file's runs in order, `P` or `F` a run; a run past the end passes. */
    results?: Record<string, string>;
    /** The call's inputs. */
    inputs?: Record<string, unknown>;
    /** What a failed run prints. */
    log?: string;
  } = {},
) {
  const folder = scratchDir("infinitary-windows-tests-");
  const listed = join(folder, ".release-tooling/.github/windows-tests");
  mkdirSync(listed, { recursive: true });
  for (const [name, text] of Object.entries(entries)) writeFileSync(join(listed, name), text);
  const bin = join(folder, "bin");
  mkdirSync(bin);
  writeFileSync(join(folder, "failure.log"), log);
  for (const [file, runs] of Object.entries(results))
    writeFileSync(join(folder, `${slug(file)}.results`), runs);
  writeFileSync(
    join(bin, "pnpm"),
    [
      "#!/bin/sh",
      'printf "pnpm %s\\n" "$*"',
      'runs="$FOLDER/$(printf %s "$4" | tr / _)"',
      '[ -f "$runs.results" ] || exit 0',
      'at=$(($(cat "$runs.count" 2>/dev/null || echo 0) + 1))',
      'echo "$at" > "$runs.count"',
      '[ "$(cut -c "$at" "$runs.results")" = F ] || exit 0',
      'cat "$FOLDER/failure.log"',
      "exit 1",
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  const output = join(folder, "output");
  const summary = join(folder, "summary");
  const env = Object.fromEntries(
    Object.entries(step?.env ?? {}).map(([name, value]) => [
      name,
      workflowString(value, { inputs }),
    ]),
  );
  const result = spawnSync(
    "bash",
    ["--noprofile", "--norc", "-e", "-o", "pipefail", "-c", step?.run ?? "exit 2"],
    {
      cwd: folder,
      env: {
        ...hostEnv(),
        PATH: `${bin}:${hostEnv().PATH}`,
        FOLDER: folder,
        GITHUB_OUTPUT: output,
        GITHUB_STEP_SUMMARY: summary,
        ...env,
      },
      encoding: "utf8",
    },
  );
  const written = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : "");
  return {
    status: result.status,
    lines: result.stdout.trim().split("\n"),
    /** The step's output as GitHub reads it: the last value written. */
    confirmed: written(output)
      .trim()
      .split("\n")
      .at(-1)!
      .replace(/^confirmed=/, ""),
    summary: written(summary),
  };
}
