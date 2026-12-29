import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { expect, it } from "vitest";
import {
  LIST_FILE,
  nextOrder,
  ORDER_FILE,
  orderIn,
  orderProblems,
  STEPS_FOLDER,
} from "../scripts/migration-order.ts";
import { loadYamlFile } from "./helpers/releaseWorkflows.ts";
import { scratchDir } from "./helpers/scratchDirs";

/**
 * INF-17172, the captain's pick to split the shared files most changes clash
 * on: a new migration is a file of its own, and "migrations keep their exact
 * order and numbers". A saved database knows a step by its place alone, so a
 * step on main keeps its place whatever a change or a batch brings.
 */

/** Every ordered pick of any number of `names`. */
function arrangements(names: readonly string[]): string[][] {
  return [
    [],
    ...names.flatMap((name) =>
      arrangements(names.filter((other) => other !== name)).map((rest) => [name, ...rest]),
    ),
  ];
}

const STEPS = ["card-facts", "rule-runbook", "task-stay", "watch-yes"];

// Every case up to four steps: main holds any of them in any order, and the
// file being rewritten names any of them, or a step that is gone, in any order.
it("keeps every step on main at its number, whatever the order file says, and adds each other step once", () => {
  const files = arrangements([...STEPS, "renamed-away"]);
  let cases = 0;
  const wrong: unknown[] = [];
  for (const released of arrangements(STEPS))
    for (const current of files) {
      const order = nextOrder(released, current, STEPS);
      const kept = released.every((name, at) => order[at] === name);
      const each = order.length === STEPS.length && STEPS.every((name) => order.includes(name));
      if (!kept || !each) wrong.push({ released, current, order });
      // The check passes exactly the files a database that ran main's steps can take.
      const takes =
        released.every((name, at) => current[at] === name) &&
        [...current].sort().join() === STEPS.join();
      if ((orderProblems(released, current, STEPS).length === 0) !== takes)
        wrong.push({ released, current, takes });
      cases += 1;
    }
  expect(wrong.slice(0, 3)).toEqual([]);
  // 65 orders of main's steps by 326 order files.
  expect(cases).toBe(21_190);
});

function project() {
  const dir = scratchDir("infinitary-migration-order-");
  const root = join(dir, "work");
  mkdirSync(root);
  const env = {
    PATH: process.env.PATH,
    HOME: dir,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
  };
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@localhost", ...args], {
      cwd: root,
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const step = (name: string) =>
    write(
      `${STEPS_FOLDER}/${name}.ts`,
      'import type { Migration } from "../migration";\n\nexport const migration: Migration = "SELECT 1";\n',
    );
  const list = (...entries: string[]) =>
    write(
      LIST_FILE,
      `export const MIGRATIONS: readonly Migration[] = [\n${entries.map((entry) => `  ${entry},\n`).join("")}];\n`,
    );
  const run = (cwd: string, args: string[], released?: string) => {
    const ran = spawnSync(process.execPath, [resolve("scripts/migration-order.ts"), ...args], {
      cwd,
      env: { ...env, ...(released ? { RELEASED_MIGRATIONS_AT: released } : {}) },
      encoding: "utf8",
    });
    return { ok: ran.status === 0, said: ran.stdout + ran.stderr };
  };
  const commit = (message: string) => {
    git("add", "-A");
    git("commit", "-q", "-m", message);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  list("addTaskPin", "addJobEnds", "...MIGRATION_STEPS");
  write(ORDER_FILE, "");
  write(`${STEPS_FOLDER}/README.md`, "# Migration steps\n");
  commit("the folder");
  return { dir, root, env, git, step, list, run, commit };
}

it("puts a batch's older change after the step main released meanwhile, from a checkout of one commit", () => {
  const { dir, root, env, git, step, run, commit } = project();

  // Its name sorts first and its branch never saw main's newer step.
  git("switch", "-q", "-c", "older");
  step("add-task-stay");
  expect(run(root, ["--write"]).ok).toBe(true);
  commit("feat(moves): number each stay of a task");
  git("switch", "-q", "main");
  step("watch-read-yes");
  expect(run(root, ["--write"]).ok).toBe(true);
  const main = commit("feat(automation): watch an answer");

  git("switch", "-q", "-c", "infinitary-batch/one");
  // The order file is the one clash, and the worst copy of it is the change's own.
  expect(() => git("merge", "-q", "--no-edit", "older")).toThrow();
  expect(git("diff", "--name-only", "--diff-filter=U")).toBe(ORDER_FILE);
  git("checkout", "-q", "--theirs", "--", ORDER_FILE);
  commit("the batch");

  const batch = join(dir, "batch");
  execFileSync(
    "git",
    ["clone", "-q", "--depth=1", "--branch=infinitary-batch/one", `file://${root}`, batch],
    { env },
  );
  const unread = run(batch, ["--write"], main);
  expect(unread.ok, unread.said).toBe(false);

  // The batch's first job fetches main itself, before it writes and then checks the order.
  const { steps } = (
    loadYamlFile(".github/workflows/batch-checks.yml") as {
      jobs: { regenerate: { steps: { run?: string }[] } };
    }
  ).jobs.regenerate;
  const at = (words: string) => steps.findIndex((candidate) => candidate.run?.includes(words));
  const fetch = at("RELEASED_MIGRATIONS_AT=");
  expect(fetch).toBeGreaterThanOrEqual(0);
  expect(at("scripts/batch-regenerate.ts")).toBeGreaterThan(fetch);
  expect(at("node scripts/migration-order.ts")).toBeGreaterThan(at("scripts/batch-regenerate.ts"));
  const named = join(dir, "github-env");
  execFileSync("bash", ["-e", "-c", steps[fetch]?.run ?? "false"], {
    cwd: batch,
    env: { ...env, TOKEN: "token", GITHUB_SERVER_URL: "https://localhost", GITHUB_ENV: named },
    stdio: "ignore",
  });
  expect(readFileSync(named, "utf8").trim()).toBe(`RELEASED_MIGRATIONS_AT=${main}`);

  const stale = run(batch, [], main);
  expect(stale.ok).toBe(false);
  expect(stale.said).toContain("main's steps no longer come first");
  expect(run(batch, ["--write"], main).ok).toBe(true);
  expect(orderIn(readFileSync(join(batch, ORDER_FILE), "utf8"))).toEqual([
    "watch-read-yes",
    "add-task-stay",
  ]);
  expect(run(batch, [], main).ok).toBe(true);
});

it("refuses a new, lost or moved entry in the list ahead of the steps, and a released step that is gone", () => {
  const { root, git, step, list, run, commit } = project();
  step("watch-read-yes");
  expect(run(root, ["--write"]).ok).toBe(true);
  const main = commit("main");

  list("addTaskPin", "addJobEnds", "addTaskStays", "...MIGRATION_STEPS");
  expect(run(root, [], main).said).toContain(`put a new migration in a file in ${STEPS_FOLDER}/`);
  list("addTaskPin", "addJobEnds", "...MIGRATION_STEPS", "addTaskStays");
  expect(run(root, [], main).said).toContain("is the last entry of MIGRATIONS");
  list("addJobEnds", "addTaskPin", "...MIGRATION_STEPS");
  expect(run(root, [], main).said).toContain("entry 1 of MIGRATIONS is not where main has it");
  // A function renamed in place keeps its number.
  list("addTaskPin", "addEndedJobs", "...MIGRATION_STEPS");
  expect(run(root, [], main).ok).toBe(true);

  git("mv", `${STEPS_FOLDER}/watch-read-yes.ts`, `${STEPS_FOLDER}/watch-yes.ts`);
  const renamed = run(root, ["--write"], main);
  expect(renamed.ok).toBe(false);
  expect(renamed.said).toContain("watch-read-yes.ts is on main and gone here");
});
