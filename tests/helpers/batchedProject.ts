import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { scratchDir } from "./scratchDirs";

/**
 * A crewmate's clone of a project that merges in batches, in real git: a
 * scratch origin holds main, two batch branches and a practice version under
 * `refs/infinitary/practice/`, and the clone builds on them as the batch
 * line's rebuild wake says. `tests/check-changed-base.test.ts` reads a branch's
 * base from it and `tests/focused-tests-run.test.ts` starts focused tests on it.
 */
export function batchedProject() {
  const root = scratchDir("infinitary-batched-project-");
  const origin = join(root, "origin.git");
  const gitIn =
    (cwd: string) =>
    (...args: string[]) =>
      execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
        cwd,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }).trim();
  const commitIn = (cwd: string, file: string, text: string, message: string) => {
    mkdirSync(dirname(join(cwd, file)), { recursive: true });
    writeFileSync(join(cwd, file), text);
    gitIn(cwd)("add", "--all");
    gitIn(cwd)("commit", "-q", "-m", message);
    return gitIn(cwd)("rev-parse", "HEAD");
  };
  gitIn(root)("init", "-q", "--bare", "-b", "main", origin);
  const maker = join(root, "maker");
  mkdirSync(maker);
  const make = gitIn(maker);
  make("init", "-q", "-b", "main");
  make("remote", "add", "origin", origin);
  const main = commitIn(
    maker,
    "src/core/pairing.ts",
    "export const pairing = 1;\n",
    "chore: start",
  );
  make("push", "-q", "origin", "main");
  const batch = commitIn(
    maker,
    "src/core/pairing.ts",
    "export const pairing = 2;\n",
    "fix: a batch member",
  );
  make("push", "-q", "origin", "HEAD:refs/heads/infinitary-batch/b1");
  const practice = commitIn(
    maker,
    "src/core/cards.ts",
    "export const cards = 1;\n",
    "fix: the change ahead in line",
  );
  make("push", "-q", "origin", "HEAD:refs/infinitary/practice/p1");
  make("checkout", "-q", "-b", "other", "main");
  commitIn(maker, "src/core/other.ts", "export const other = 1;\n", "fix: another batch");
  make("push", "-q", "origin", "HEAD:refs/heads/infinitary-batch/b2");
  const work = join(root, "work");
  gitIn(root)("clone", "-q", origin, work);
  const git = gitIn(work);
  const own = (file: string) =>
    commitIn(work, file, "export const own = 1;\n", "fix: the branch's own change");
  return { root, git, own, main, batch, practice };
}
