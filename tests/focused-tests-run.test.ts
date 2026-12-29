import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { vitestRunNeeds } from "../scripts/heavy-run-place";
import { FOCUSED_FILES, focusedRun } from "../scripts/vitest-run";
import { batchedProject } from "./helpers/batchedProject";
import { computerLines, declared, repoRoot, start } from "./helpers/heavyRunLine";
import { scratchDir } from "./helpers/scratchDirs";

/**
 * INF-16555: a held batch and the changes behind it wait for a rebuild or a
 * fix, whose six one-file test runs waited 30, 75 and 50 minutes behind other
 * tasks' runs. Its focused tests start at once beside the line
 * (docs/testing.md, "A conflict repair's gate"), and nothing else does.
 * Fixture: the real task channel, command processes and native wrapper over a
 * disposable line that admits nothing, since it is given no reading, and a
 * real clone built on a practice version.
 */
vi.setConfig({ testTimeout: 25_000 });
const computerLine = computerLines();

/** A whole Vitest from cold, as in tests/heavy-run-place.test.ts. */
const COLD_VITEST_BUDGET_MS = 90_000;

/** `pnpm test --focused` of one file from a task shell, its branch being the clone's. */
function focusedTest(shellEnv: NodeJS.ProcessEnv, clone: string) {
  const env: NodeJS.ProcessEnv = {
    ...shellEnv,
    TMPDIR: scratchDir("infinitary-focused-tmp-"),
    GIT_DIR: join(clone, ".git"),
    NO_COLOR: "1",
  };
  delete env.FORCE_COLOR;
  delete env.INFINITARY_UNIT_TEMP_ROOT_OWNED;
  return start(
    process.execPath,
    [join(repoRoot, "scripts", "vitest-run.ts"), "--focused", "tests/job-cores.test.ts"],
    env,
  );
}

describe("a conflict repair's focused tests", () => {
  it("run at once beside a line that admits nothing, on a branch built on a practice version", {
    timeout: COLD_VITEST_BUDGET_MS,
  }, async () => {
    const { shell } = await computerLine();
    const { root, git, own, practice } = batchedProject();
    git("fetch", "-q", "origin", "refs/infinitary/practice/p1");
    git("checkout", "-q", "-b", "inf/rebuilt", "FETCH_HEAD");
    own("src/core/own.ts");
    const run = focusedTest(shell("rebuild"), join(root, "work"));
    try {
      expect(await run.exited, run.output()).toBe(0);
      expect(run.output()).toMatch(/Tests +\d+ passed/);
      expect(run.output()).toContain(practice.slice(0, 11));
    } finally {
      run.child.kill("SIGKILL");
    }
  });

  it("wait in the line like any other run on a branch that left main", async () => {
    const { shell, runs } = await computerLine();
    const { root, git, own } = batchedProject();
    git("checkout", "-q", "-b", "inf/own", "origin/main");
    own("src/core/own.ts");
    const run = focusedTest(shell("own-change"), join(root, "work"));
    try {
      await expect.poll(runs).toEqual([
        {
          taskId: "own-change",
          state: "waiting",
          demand: declared("vitest", vitestRunNeeds(1).needs),
        },
      ]);
    } finally {
      run.child.kill("SIGKILL");
      await expect.poll(runs).toEqual([]);
    }
  });

  it("start beside the line only while they are a few files on a batch or practice version", () => {
    const batch = "6fdfc1cc6c8cdb2b5a0f36083b5189f0283cc499";
    expect(focusedRun(1, { batch }).besideLine).toBe(true);
    expect(focusedRun(FOCUSED_FILES, { batch }).besideLine).toBe(true);
    expect(focusedRun(FOCUSED_FILES + 1, { batch }).besideLine).toBe(false);
    // A folder, a test name or no filter at all.
    expect(focusedRun(Number.POSITIVE_INFINITY, { batch }).besideLine).toBe(false);
    expect(focusedRun(1, {}).besideLine).toBe(false);
    const unread = focusedRun(1, { unread: "Could not resolve host: github.com" });
    expect(unread.besideLine).toBe(false);
    expect(unread.words).toContain("Could not resolve host: github.com");
  });
});
