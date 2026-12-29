import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { seedFolder } from "../scripts/languageDebt";
import { seedsDrawn } from "../scripts/languageSites";
import { scratchDir } from "./helpers/scratchDirs";

// Batch #2592 added a seeded home, and its fix, measured from the batch's version, could not list the
// first screen's findings the batch's own run showed: that version held the seed, so it read as drawn.
it("counts a seed as drawn only once the default branch holds it", () => {
  const dir = scratchDir("infinitary-language-seeds-");
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=batch", "-c", "user.email=batch@localhost", ...args], {
      cwd: dir,
      env: {
        PATH: process.env.PATH,
        HOME: dir,
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
      },
      encoding: "utf8",
    }).trim();
  const addSeed = (seed: string) => {
    mkdirSync(join(dir, seedFolder), { recursive: true });
    copyFileSync(join(seedFolder, `${seed}.ts`), join(dir, seedFolder, `${seed}.ts`));
    git("add", "-A");
    git("commit", "-q", "-m", `test(crewmates): seed ${seed}`);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  const left = addSeed("crewmate-tab-files");
  git("checkout", "-q", "-b", "infinitary-batch/one");
  const batch = addSeed("crewmate-tab-scroll-up");
  expect([...seedsDrawn(left, dir)]).toEqual(["crewmate-tab-files"]);
  expect([...seedsDrawn(batch, dir)]).toEqual(["crewmate-tab-files"]);
  // Once the batch merges, the default branch holds the seed and its screen keeps the shrink-only rule.
  git("checkout", "-q", "main");
  git("merge", "-q", "--ff-only", batch);
  expect([...seedsDrawn(batch, dir)]).toEqual(["crewmate-tab-files", "crewmate-tab-scroll-up"]);
});
