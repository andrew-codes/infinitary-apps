/**
 * The registry's check job on a fresh checkout (docs/public-ci.md, "The registry"). The first
 * listing on GitHub stopped there: the job installs packages without the project's own install
 * step, whose compiled messages the listing check loads, and every working copy already holds them.
 */

import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { loadYamlFile, root } from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs";

type Step = { run?: string };

/** The working copy as a checkout would hold it: tracked files alone, beside installed packages. */
function freshCheckout() {
  const dir = scratchDir("registry-checkout");
  const kept = ["package.json", "tsconfig*.json", "src", "scripts", "resources/runbooks"];
  const files = execFileSync("git", ["ls-files", "-z", "--", ...kept], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  for (const file of files.split("\0").filter(Boolean)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    cpSync(join(root, file), join(dir, file));
  }
  symlinkSync(join(root, "node_modules"), join(dir, "node_modules"), "junction");
  return dir;
}

it("loads the app's listing check after the job's own steps", () => {
  const { jobs } = loadYamlFile(".github/workflows/registry.yml") as {
    jobs: { check: { steps: Step[] } };
  };
  const runs = jobs.check.steps.flatMap((step) => (step.run ? [step.run] : []));
  const install = runs.findIndex((run) => run.includes("install --frozen-lockfile"));
  const check = runs.findIndex((run) => run.includes("scripts/registry/check.ts"));
  expect(install).toBeGreaterThanOrEqual(0);
  expect(check).toBeGreaterThan(install);

  const dir = freshCheckout();
  const run = (command: string, ...args: string[]) =>
    execFileSync(command, args, { cwd: dir, encoding: "utf8" });
  for (const step of runs.slice(install + 1, check)) run("bash", "-e", "-c", step);

  const panel = join(scratchDir("registry-sample"), "tokyo-clock");
  cpSync(join(root, "tests/fixtures/personal-skills/tokyo-clock"), panel, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(panel, "manifest.json"), "utf8"));
  writeFileSync(
    join(panel, "manifest.json"),
    JSON.stringify({ ...manifest, name: "octocat", version: "1.0.0" }),
  );
  writeFileSync(join(panel, "LICENSE"), "MIT License\n");
  const answer = run(
    process.execPath,
    "--input-type=module",
    "-e",
    `const { appTools } = await import("./scripts/registry/check.ts");
     const { openModuleRunner } = await import("./scripts/moduleRunner.ts");
     const runner = await openModuleRunner();
     const { checkListing } = await appTools(runner);
     console.log(JSON.stringify(await checkListing({ folder: process.argv[1] })));
     await runner.close();`,
    panel,
  );
  expect(JSON.parse(answer)).toEqual({
    pass: true,
    kind: "panel",
    id: "tokyo-clock",
    version: "1.0.0",
  });
}, 60_000);
