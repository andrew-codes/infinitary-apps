/**
 * The fences of the registry's workflows (docs/public-ci.md, "The registry"). The intent is the
 * approved registry plan's repo part (INF-17153, filed as INF-17176): one workflow from main on
 * pull_request_target "for the registry base alone", which "never checks out or runs submitted
 * files"; a check "with no secret"; a review "in the intake-agents environment with the intake
 * shadow's no-tools reader", "Claude Opus 5.5, no fallback"; all on GitHub's hosted runners.
 */

import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { claudeArgs, settingsFor } from "../scripts/intake/shadow/agent.mjs";
import { PICTURES_MEASURED_WITH } from "../scripts/registry/pictures.mjs";
import { REVIEWER } from "../scripts/registry/review.mjs";
import { loadYamlFile, read, workflowValue } from "./helpers/releaseWorkflows";

type Step = {
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
};
type Job = {
  concurrency?: Record<string, unknown>;
  "runs-on": string;
  environment?: string;
  permissions?: Record<string, string>;
  steps: Step[];
};
type Workflow = {
  on: Record<string, { branches?: string[] } | null>;
  permissions: Record<string, string>;
  env?: Record<string, string>;
  jobs: Record<string, Job>;
};

const load = (name: string) => loadYamlFile(`.github/workflows/${name}.yml`) as unknown as Workflow;
const listing = load("registry");
const upkeep = load("registry-upkeep");
const jobs = [...Object.entries(listing.jobs), ...Object.entries(upkeep.jobs)];
const writes = (job: Job) =>
  Object.entries(job.permissions ?? {})
    .filter(([, access]) => access === "write")
    .map(([name]) => name);

describe("the registry's workflows", () => {
  it("start from a pull request on the registry base alone, and the upkeep on none", () => {
    expect(Object.keys(listing.on)).toEqual(["pull_request_target", "workflow_dispatch"]);
    expect(listing.on.pull_request_target?.branches).toEqual(["registry"]);
    expect(Object.keys(upkeep.on).filter((event) => event.startsWith("pull_request"))).toEqual([]);
  });

  it("run every job on GitHub's hosted Ubuntu, with no cache and nothing of the pull request checked out", () => {
    for (const [, job] of jobs) {
      expect(job["runs-on"]).toBe("ubuntu-24.04");
      for (const step of job.steps) {
        expect(step.uses ?? "").not.toContain("actions/cache");
        expect(step.uses ?? "").not.toContain("./.github/actions/pnpm");
        if (step.uses?.startsWith("actions/checkout@")) {
          expect(step.with?.ref).toBeUndefined();
          expect(step.with?.repository).toBeUndefined();
          expect(step.with?.["persist-credentials"]).toBe(false);
        }
      }
    }
  });

  it("give the sign-in to the review step alone, in a job of the intake environment that writes nothing", () => {
    const named = jobs.filter(([, job]) => JSON.stringify(job).includes("secrets."));
    expect(named.map(([name]) => name)).toEqual(["review"]);
    const reviewJob = listing.jobs.review as Job;
    expect(reviewJob.environment).toBe("intake-agents");
    expect(writes(reviewJob)).toEqual([]);
    const steps = reviewJob.steps.filter((step) => JSON.stringify(step).includes("secrets."));
    expect(steps.map((step) => step.run?.split(" ").slice(0, 2))).toEqual([
      ["node", "scripts/registry/review.mjs"],
    ]);
  });

  it("give the check no write, and a branch write to the answer and the nightly mark alone", () => {
    expect(listing.permissions).toEqual({ contents: "read" });
    expect(upkeep.permissions).toEqual({ contents: "read" });
    expect(writes(listing.jobs.check as Job)).toEqual([]);
    expect(
      jobs.filter(([, job]) => writes(job).includes("contents")).map(([name]) => name),
    ).toEqual(["settle", "gone"]);
  });

  it("pins the Claude Code the picture caps were measured on", () => {
    expect(
      listing.env?.CLAUDE_CODE_VERSION,
      "This version may shrink, re-encode or drop pictures the caps let through. Measure again before moving it: send pictures at the caps through it to a local stand-in Messages API (ANTHROPIC_BASE_URL), compare the image blocks received with the files, answer 400 once to see the error message a dropped picture leaves, then update scripts/registry/pictures.mjs.",
    ).toBe(PICTURES_MEASURED_WITH);
  });

  it("review with the intake shadow's Claude Code, on Claude Opus 5.5 with no tool and no other model", () => {
    expect(listing.env?.CLAUDE_CODE_VERSION).toBe(load("intake-shadow").env?.CLAUDE_CODE_VERSION);
    const args = claudeArgs(REVIEWER, { settingsFile: "s.json", promptFile: "p.md" });
    expect(args.slice(args.indexOf("--model"), args.indexOf("--model") + 4)).toEqual([
      "--model",
      "claude-opus-5-5",
      "--tools",
      "",
    ]);
    expect(args).not.toContain("--fallback-model");
    const settings = settingsFor(REVIEWER, "/tmp/review");
    expect(settings.permissions.allow).toEqual([]);
    expect(settings.switchModelsOnFlag).toBe(false);
  });

  it("start everything that waits by the hour, and after an agreement check only what waited for it", () => {
    const step = (upkeep.jobs.sweep as Job).steps.at(-1);
    expect(step?.run).toBe('node scripts/registry/upkeep.mjs "$START"');
    const start = (event_name: string) =>
      workflowValue(step?.env?.START ?? "", { github: { event_name } });
    expect(start("workflow_run")).toBe("agreed");
    expect(start("schedule")).toBe("sweep");
    expect(start("workflow_dispatch")).toBe("sweep");
  });

  it("count reviews one job at a time, keeping every one that waits", () => {
    expect((listing.jobs.reserve as Job).concurrency).toEqual({
      group: "registry-review-count",
      "cancel-in-progress": false,
      queue: "max",
    });
  });

  // A job that checks out `scripts` alone installs nothing, so every module its scripts load must be there.
  it("give each job that checks out part of the project all its scripts load", () => {
    let walked = 0;
    for (const [name, job] of [...jobs, ...Object.entries(load("intake-shadow").jobs)]) {
      const sparse = job.steps.find((step) => step.with?.["sparse-checkout"])?.with?.[
        "sparse-checkout"
      ];
      if (typeof sparse !== "string") continue;
      const kept = sparse.split("\n").filter(Boolean);
      const runs = job.steps.map((step) => step.run ?? "").join("\n");
      const installed = [...runs.matchAll(/npm install [^\n]*? (@?[\w/.-]+)@\d/g)].map(
        (found) => found[1],
      );
      const queue = [...runs.matchAll(/node (scripts\/[\w/.-]+\.mjs)/g)].map(
        (found) => found[1] as string,
      );
      const seen = new Set<string>();
      while (queue.length > 0) {
        const file = queue.pop() as string;
        if (seen.has(file)) continue;
        seen.add(file);
        expect(
          kept.some((path) => file === path || file.startsWith(`${path}/`)),
          `${name}: ${file}`,
        ).toBe(true);
        for (const [, from, bare] of read(file).matchAll(
          /^(?:import|export)\b[^"';]*?from "([^"]+)";|^import "([^"]+)";/gm,
        )) {
          const loaded = (from ?? bare) as string;
          if (loaded.startsWith(".")) queue.push(join(dirname(file), loaded));
          else if (!loaded.startsWith("node:"))
            expect(installed, `${name}: ${file} loads ${loaded}`).toContain(loaded);
        }
        walked++;
      }
    }
    expect(walked).toBeGreaterThan(10);
  });
});
