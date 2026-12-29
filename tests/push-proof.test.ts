import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkCommands } from "../scripts/check.ts";
import { fullCheckSteps, type Step } from "../scripts/check-changed.ts";
import { ciJobs } from "./helpers/releaseWorkflows";

/**
 * Intent: INF-16644's answer, the captain's pick "Start the move" with "The
 * branch check's code checks on GitHub": a push's proof is the code checks
 * job of its branch check, not a local `pnpm check:changed` (docs/testing.md,
 * "A push's proof"). That holds only while the job runs every step of the
 * local check that can fail, so a step added to either side without the other
 * fails here. The fixture is the real ci.yml, package.json and adherence
 * config, read as GitHub Actions and ESLint read them.
 */
const scripts = JSON.parse(readFileSync("package.json", "utf8")).scripts as Record<string, string>;
/** A stand-in for the commit the branch left main at; the steps name it as given. */
const BASE = "1111111111111111111111111111111111111111";
const RENDERER_FILE = "src/renderer/src/accounts/AccountSpend.tsx";

function codeChecks(...args: Parameters<typeof ciJobs>): string[] {
  return ciJobs(...args).find((job) => job.id === "code-checks")?.runs ?? [];
}

/** The commands a package.json script runs, as `node scripts/check.ts` splits them. */
const commands = (script: string) =>
  checkCommands(scripts[script] ?? "").map((words) => words.join(" "));

/** The code checks run that does a check:changed step's work on a push, if any. */
function coveringRun(step: Step, runs: readonly string[]): string | undefined {
  const own = [step.command, ...step.args].join(" ");
  const found = (run: string, holds: boolean) => (runs.includes(run) && holds ? run : undefined);
  switch (step.label) {
    case "adherence":
      return undefined;
    case "biome":
      return found(
        "pnpm check",
        commands("check").includes("biome check --diagnostic-level=error ."),
      );
    case "typecheck":
      return found("pnpm typecheck", commands("typecheck").includes(own));
    case "release notes":
      return found('bash scripts/release-notes-change.sh origin/main "$CHANGE_BASE"', true);
    // The branch check's own base for a change started on another change's version.
    case "size headroom":
      return found(own.replace(BASE, '"$SIZE_BASE"'), true);
    case "phone contract":
      return found(own.replace(BASE, '"$CHANGE_BASE"'), true);
    default:
      return found("pnpm check", step.command === "node" && commands("check").includes(own));
  }
}

describe("a push's proof", () => {
  it("is the branch check's code checks, which run every step of check:changed but the adherence lint", () => {
    const steps = fullCheckSteps({
      files: [RENDERER_FILE, "scripts/check-changed.ts", "docs/testing.md"],
      base: BASE,
      committed: true,
      check: scripts.check ?? "",
    });
    const runs = codeChecks("push");
    expect(steps.map((step) => step.label)).toContain("typecheck");
    expect(runs).toContain("pnpm check");
    const uncovered = steps.filter((step) => !coveringRun(step, runs)).map((step) => step.label);
    expect(uncovered).toEqual(["adherence"]);
  });

  // The one step a push's code checks leave out never fails a check: every
  // rule the adherence config sets on a renderer file warns or is off, and a
  // renderer file that breaks two of them exits the real step with status 0.
  it("leaves out only the adherence lint, whose rules only warn", () => {
    const [adherence] = fullCheckSteps({
      files: [RENDERER_FILE],
      base: BASE,
      committed: true,
      check: "",
    }).filter((step) => step.label === "adherence");
    if (!adherence) throw new Error("check:changed runs no adherence step on a renderer file");
    const options = adherence.args.filter((arg) => arg !== RENDERER_FILE);
    const config = spawnSync(adherence.command, [...options, "--print-config", RENDERER_FILE], {
      encoding: "utf8",
    });
    expect(config.status, config.stderr).toBe(0);
    const rules = (
      JSON.parse(config.stdout) as { rules: Record<string, number | [number, ...unknown[]]> }
    ).rules;
    const severities = Object.values(rules).map((rule) => (Array.isArray(rule) ? rule[0] : rule));
    expect(severities).toContain(1);
    expect(severities.filter((severity) => severity !== 0 && severity !== 1)).toEqual([]);
    const lint = spawnSync(
      adherence.command,
      [...options, "--stdin", "--stdin-filename", "src/renderer/src/push-proof-probe.tsx"],
      {
        encoding: "utf8",
        input:
          'export const Probe = () => <div style={{ color: "#ff0000", padding: "12px" }} />;\n',
      },
    );
    expect(lint.stdout).toMatch(/0 errors, 2 warnings/);
    expect(lint.status, lint.stdout + lint.stderr).toBe(0);
  });

  // A branch built on a batch's or practice version runs only the release
  // notes check and pnpm check of its code checks, so a repair that needs the
  // typecheck asks a plain ci.yml request (docs/testing.md, "A conflict
  // repair's gate"), which runs it whatever the branch is built on.
  it("comes from a plain ci.yml request on a branch whose check skips its typecheck", () => {
    const onBatch = codeChecks(
      "push",
      undefined,
      undefined,
      "2222222222222222222222222222222222222222",
    );
    expect(onBatch).toContain("pnpm check");
    expect(onBatch).not.toContain("pnpm typecheck");
    const requested = codeChecks("workflow_dispatch", false);
    expect(requested).toEqual(
      expect.arrayContaining(["pnpm typecheck", "pnpm check", "pnpm lint:adherence"]),
    );
  });
});
