import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { loadYamlFile, workflowValue } from "./helpers/releaseWorkflows.ts";
import { scratchDir } from "./helpers/scratchDirs";

/**
 * INF-8300: a merge batch's confirm of a failed browser test file stopped at
 * "Executable doesn't exist" before the file's first test, since the confirm
 * never installed the headless Chromium the browser layer draws the window
 * in, so the batch stopped on a confirm that never ran the test. The confirm
 * installs it when a browser test file or a journey that opens a browser of
 * its own failed, and only then. This runs the
 * action's own step in bash as GitHub Actions does, and reads which steps
 * then run.
 */

type Step = {
  id?: string;
  if?: string;
  uses?: string;
  run?: string;
  with?: Record<string, string>;
  "working-directory"?: string;
};
const { steps } = (
  loadYamlFile(".github/actions/batch-confirm/action.yml") as { runs: { steps: Step[] } }
).runs;
const at = (found: (step: Step) => boolean) => {
  const index = steps.findIndex(found);
  expect(index).toBeGreaterThanOrEqual(0);
  return index;
};

/** Whether the confirm of these failed files installs the browser layer's Chromium. */
function installsChromium(files: string): boolean {
  const decide = steps.find((step) => step.id === "browser")!;
  const install = steps.find((step) => step.uses?.endsWith("/.github/actions/browser-chromium"))!;
  const dir = scratchDir("infinitary-batch-confirm-");
  const output = join(dir, "output");
  writeFileSync(output, "");
  // The shell GitHub Actions gives a composite run step that names bash.
  const ran = spawnSync(
    "bash",
    ["--noprofile", "--norc", "-e", "-o", "pipefail", "-c", decide.run!],
    {
      cwd: dir,
      env: { PATH: process.env.PATH, FILES: files, GITHUB_OUTPUT: output },
      encoding: "utf8",
    },
  );
  expect(ran.status, ran.stderr).toBe(0);
  const outputs = Object.fromEntries(
    readFileSync(output, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split("=", 2)),
  );
  // A step with no condition always runs.
  return (
    install.if === undefined ||
    workflowValue(install.if, { steps: { [decide.id!]: { outputs } } }) === true
  );
}

it("installs the browser layer's Chromium when a failed file is a browser test file", () => {
  expect(installsChromium("tests/browser/card-find-step-refind.test.ts")).toBe(true);
  expect(
    installsChromium(
      "src/core/freeze/freezeRecorder.integration.test.ts tests/browser/card-resize.test.tsx card-questions.spec.ts",
    ),
  ).toBe(true);
});

// Full check run 51749572544: the Mac journeys job had no Chromium for the browser door's journeys.
it("installs it for every journey that opens a browser of its own", () => {
  const journeys = readdirSync("tests/e2e").filter(
    (name) =>
      name.endsWith(".spec.ts") &&
      readFileSync(join("tests/e2e", name), "utf8").includes("chromium.launch("),
  );
  expect(journeys).toContain("browser-door.spec.ts");
  for (const name of journeys) {
    expect(installsChromium(name), name).toBe(true);
    expect(installsChromium(`tests/batch.test.ts tests/e2e/${name}`), name).toBe(true);
  }
});

it("installs no Chromium when no failed file is a browser test file", () => {
  expect(installsChromium("tests/batch.test.ts")).toBe(false);
  expect(
    installsChromium(
      "src/core/freeze/freezeRecorder.integration.test.ts card-questions.spec.ts tests/e2e/knowledge-references.spec.ts",
    ),
  ).toBe(false);
  // A file whose name only mentions the browser layer is not in it.
  expect(
    installsChromium("src/core/axi/browserCommands.test.ts tests/browser-commands.test.ts"),
  ).toBe(false);
});

it("installs it with the Browser tests job's own action, after the dependencies and before the rounds", () => {
  const install = at((step) => step.uses?.endsWith("/.github/actions/browser-chromium") ?? false);
  const dependencies = at((step) => step.run?.startsWith("pnpm install") ?? false);
  const rounds = at((step) => step.run?.includes("scripts/batch-confirm.ts") ?? false);
  expect(dependencies).toBeLessThan(install);
  expect(install).toBeLessThan(rounds);
  // The same action, in the checkout the rounds run in.
  const browserTests = (
    loadYamlFile(".github/workflows/verify.yml") as {
      jobs: Record<string, { steps: Step[] }>;
    }
  ).jobs["linux-tests"]!.steps.find((step) =>
    step.uses?.endsWith("/.github/actions/browser-chromium"),
  )!;
  expect(steps[install]!.uses).toBe(browserTests.uses);
  expect(steps[install]!.with!["working-directory"]).toBe(steps[rounds]!["working-directory"]);
});
