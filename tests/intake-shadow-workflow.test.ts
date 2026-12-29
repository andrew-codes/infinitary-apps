/**
 * The fences of GitHub's side of intake (docs/outside-intake.md, "On GitHub"; docs/public-ci.md,
 * "Intake"). The intent is the approved plan (INF-15909), its shadow part and its sending part
 * (INF-16041): it starts only on new issues, new comments, a timer and a manual start, never on a
 * pull request event or a pull request's code; every job runs on GitHub's hosted Ubuntu with no
 * cache; one job may write to issues and two may start the hand-off, all on main and none with
 * an agent or the plan's token, which only the agent steps of jobs in the intake environment name;
 * and the agents hold no shell, web or write tool.
 */

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  claudeArgs,
  claudeEnv,
  FORBIDDEN_TOOLS,
  ROLES,
  settingsFor,
} from "../scripts/intake/shadow/agent.mjs";
import { BATCHES_PER_RUN } from "../scripts/intake/shadow/list.mjs";
import { type Artifact, newestArtifact } from "../scripts/intake/shadow/newest-artifact.mjs";
import { artifactReader, OWN_RUN } from "./helpers/intakeArtifacts";
import { jobStarts, loadYamlFile } from "./helpers/releaseWorkflows";
import { sparseCheckoutGaps } from "./helpers/sparseCheckout";

type Step = {
  id?: string;
  if?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
};
type Job = {
  if?: string;
  needs?: string | string[];
  outputs?: Record<string, string>;
  "runs-on": string;
  environment?: string;
  permissions?: Record<string, string>;
  "timeout-minutes"?: number;
  strategy?: { "max-parallel"?: number; matrix?: unknown };
  steps: Step[];
};
const FILE = ".github/workflows/intake-shadow.yml";
const workflow = loadYamlFile(FILE) as {
  on: Record<string, unknown>;
  permissions: Record<string, string>;
  concurrency: { group: string; "cancel-in-progress": boolean };
  jobs: Record<string, Job>;
};
const jobs = Object.entries(workflow.jobs);
const handoff = loadYamlFile(".github/workflows/intake-handoff.yml") as typeof workflow;
const lab = loadYamlFile(".github/workflows/intake-lab.yml") as typeof workflow;
const allJobs = [...jobs, ...Object.entries(handoff.jobs), ...Object.entries(lab.jobs)];
const TOKEN = "secrets.CLAUDE_CODE_OAUTH_TOKEN";
const AGENT_JOBS = ["read", "draft", "check", "judge"];

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe("the intake shadow's workflow", () => {
  it("starts on new issues, new comments, a timer and a manual start, and nothing else", () => {
    expect(Object.keys(workflow.on).sort()).toEqual([
      "issue_comment",
      "issues",
      "schedule",
      "workflow_dispatch",
    ]);
    expect(workflow.on.issues).toEqual({ types: ["opened", "reopened"] });
    expect(workflow.on.issue_comment).toEqual({ types: ["created"] });
    expect(workflow.on.schedule).toEqual([{ cron: "7,37 * * * *" }]);
  });

  it("never checks out a pull request's code: every checkout is the default branch's own", () => {
    for (const [id, job] of allJobs) {
      for (const step of job.steps.filter((s) => s.uses?.startsWith("actions/checkout@"))) {
        expect(step.with?.ref, id).toBeUndefined();
        expect(step.with?.repository, id).toBeUndefined();
        expect(step.with?.["persist-credentials"], id).toBe(false);
      }
    }
  });

  it("runs every job on GitHub's hosted Ubuntu, with a time cap and no cache", () => {
    for (const [id, job] of allJobs) {
      expect(job["runs-on"], id).toBe("ubuntu-24.04");
      expect(job["timeout-minutes"], id).toBeGreaterThan(0);
      for (const step of job.steps) {
        expect(step.uses ?? "", id).not.toMatch(/^actions\/cache/);
        expect(step.with?.cache, id).toBeUndefined();
      }
    }
  });

  // The plan's sender answer: the workflow's bot posts, from a job that holds issue writes only.
  it("gives a write to the posting job and the two that start a hand-off alone, one scope each, on main alone", () => {
    const writes = allJobs.flatMap(([id, job]) =>
      Object.entries(job.permissions ?? {})
        .filter(([, level]) => level !== "read" && level !== "none")
        .map(([scope, level]) => `${id} ${scope}: ${level}`),
    );
    expect(writes).toEqual([
      "post issues: write",
      "hand-off actions: write",
      "read-lab actions: write",
    ]);
    expect(workflow.permissions).toEqual({ contents: "read" });
    expect(handoff.permissions).toEqual({ contents: "read" });
    for (const id of ["post", "hand-off"])
      expect(workflow.jobs[id]!.if, id).toContain("github.ref == 'refs/heads/main'");
    expect(lab.permissions).toEqual({ contents: "read" });
    expect(lab.jobs["read-lab"]!.if).toBe("${{ github.ref == 'refs/heads/main' }}");
  });

  // INF-16043: the lab can write nothing here, so this side reads it, on a timer of its own.
  it("starts a hand-off from the lab's reader only on news, and hands over without a lab it cannot read", () => {
    expect(Object.keys(lab.on).sort()).toEqual(["schedule", "workflow_dispatch"]);
    const start = lab.jobs["read-lab"]!.steps.find((step) => step.run?.includes("gh workflow run"));
    expect(start?.if).toBe("${{ steps.lab.outputs.news == 'true' }}");
    const read = handoff.jobs["hand-off"]!.steps.find((step) =>
      step.run?.includes("reproduce/lab.mjs"),
    ) as Step & { "continue-on-error"?: boolean };
    expect(read["continue-on-error"]).toBe(true);
  });

  it("posts only while the list says GitHub sends, and starts the hand-off only when something is owed", () => {
    expect(workflow.jobs.list!.outputs!.posts).toBe("${{ steps.list.outputs.posts }}");
    expect(workflow.jobs.post!.if).toContain("needs.list.outputs.posts == 'true'");
    expect(workflow.jobs["hand-off"]!.needs).toContain("post");
    expect(workflow.jobs["hand-off"]!.if).toContain("needs.post.outputs.owed == 'true'");
    expect(Object.keys(handoff.on)).toEqual(["workflow_dispatch"]);
  });

  it("names the plan's token only in the agent steps of jobs in the intake environment", () => {
    for (const [id, job] of jobs) {
      const naming = job.steps.filter((step) => JSON.stringify(step).includes(TOKEN));
      if (AGENT_JOBS.includes(id)) {
        expect(job.environment, id).toBe("intake-agents");
        expect(naming, id).toHaveLength(1);
        expect(naming[0]!.run, id).toMatch(
          /node scripts\/intake\/shadow\/(agent\.mjs --role (reader|drafter|checker)|judge\.mjs --groups)\b/,
        );
        expect(Object.keys(naming[0]!.env ?? {}), id).toEqual(["CLAUDE_CODE_OAUTH_TOKEN"]);
      } else {
        expect(job.environment, id).toBeUndefined();
        expect(naming, id).toEqual([]);
      }
    }
    expect(JSON.stringify(workflow).split(TOKEN)).toHaveLength(AGENT_JOBS.length + 1);
    expect(JSON.stringify([handoff, lab])).not.toContain("secrets.");
  });

  // INF-17917: the judge names the answers that fit an issue before any draft can lead it.
  it("gives the judge's job no draft: it downloads the picked digests alone", () => {
    const downloads = workflow.jobs.judge!.steps.filter((s) =>
      s.uses?.startsWith("actions/download-artifact@"),
    );
    expect(downloads.map((s) => s.with?.pattern)).toEqual([
      "intake-to-judge-${{ matrix.batch.index }}",
    ]);
    const picks = workflow.jobs.check!.steps.find(
      (s) => s.with?.name === "intake-to-judge-${{ matrix.batch.index }}",
    );
    expect(picks?.with?.path).toBe("${{ runner.temp }}/judge");
    const commands = workflow.jobs
      .check!.steps.filter((s) => s.run?.includes("$RUNNER_TEMP/judge"))
      .flatMap((s) =>
        s
          .run!.replace(/\\\n\s*/g, "")
          .trim()
          .split(/\n|;|&&/),
      );
    expect(commands.map((c) => c.trim().split(" ").slice(0, 2).join(" "))).toEqual([
      "mkdir -p",
      "node scripts/intake/shadow/judge-items.mjs",
    ]);
  });

  // The review of the shadow part: the gate's sparse checkout once left out a file its scripts
  // import, which only a run on GitHub would have shown.
  it("checks out every file each sparse job's scripts import", () => {
    for (const [id, job] of allJobs) {
      const sparse = sparseCheckoutGaps(job);
      if (!sparse) continue;
      expect(sparse.scripts.length, id).toBeGreaterThan(0);
      expect(sparse.gaps, id).toEqual([]);
    }
  });

  // Intent: a bot's comment starts a run whose list is skipped, and a failed cursor job would sit on
  // main's newest commit as a failed check (docs/forge.md, "A main failure's wake"); INF-17916: one
  // failed batch no longer keeps the run's finished ones from the cursor; and an old list's cursor,
  // kept again by Re-run failed jobs, would replace a newer run's.
  it("keeps the list's cursor after its own attempt's list ran, whichever batch failed", () => {
    const keep = workflow.jobs["keep-cursor"] as Job & { needs: string[]; if: string };
    expect(keep.needs).toEqual(["list", "read", "draft", "check", "judge", "gate", "post"]);
    const starts = (
      results: Record<string, string>,
      { listed = 1, now = 1, cancelled = false } = {},
    ) => {
      const needs = Object.fromEntries(
        keep.needs.map((id) => [id, { result: results[id] ?? "success", outputs: {} }]),
      );
      if (needs.list!.result === "success") needs.list!.outputs = { attempt: String(listed) };
      const failed = Object.values(needs).some((job) => job.result === "failure");
      return jobStarts(
        keep.if,
        { needs, github: { run_attempt: now } },
        { success: !failed && !cancelled, failure: failed, always: true, cancelled },
      );
    };
    expect(starts({})).toBe(true);
    for (const id of ["read", "draft", "check", "judge", "gate", "post"]) {
      expect(starts({ [id]: "failure" }), id).toBe(true);
      expect(starts({ [id]: "cancelled" }), id).toBe(true);
    }
    const none = {
      read: "skipped",
      draft: "skipped",
      check: "skipped",
      judge: "skipped",
      gate: "skipped",
      post: "skipped",
    };
    expect(starts(none)).toBe(true);
    expect(starts({ ...none, list: "skipped" })).toBe(false);
    expect(starts({ ...none, list: "failure" })).toBe(false);
    expect(starts({}, { cancelled: true })).toBe(false);
    expect(starts({}, { listed: 1, now: 2 })).toBe(false);
    expect(starts({}, { listed: 2, now: 2 })).toBe(true);
  });

  // A cursor is kept 2 days and a run whose list fails renews none, so after 2 days of those the
  // newest one has expired, and downloading it would fail every later list.
  it("takes the ledger and cursor only from artifacts that have not expired", async () => {
    const row = (id: number, created_at: string, expired: boolean) => ({
      id,
      created_at,
      expired,
      workflow_run: { id: 51540246865 },
    });
    const newest = (artifacts: Artifact[]) =>
      newestArtifact(
        artifactReader(artifacts, { runs: { 51540246865: OWN_RUN } }),
        "intake-shadow-cursor",
        "intake-shadow.yml",
      );
    const expired = row(17748559947, "2026-12-24T07:55:40Z", true);
    expect(await newest([expired])).toBeNull();
    expect((await newest([expired, row(17747039678, "2026-12-24T07:26:10Z", false)]))?.id).toBe(
      17747039678,
    );
  });

  // Intent: run 51522606652 counted 25 batches and failed each, since Claude Code could not start.
  it("checks that Claude Code starts, with no token, before the ledger counts a batch", () => {
    const steps = workflow.jobs.list!.steps;
    const at = (part: string) => steps.findIndex((step) => JSON.stringify(step).includes(part));
    const install = at("install-claude.sh");
    const check = at("start-check.mjs");
    const list = steps.findIndex((step) => step.id === "list");
    expect(list).toBeGreaterThanOrEqual(0);
    expect(install).toBeGreaterThan(list);
    expect(check).toBeGreaterThan(install);
    expect(at("list/ledger.json")).toBeGreaterThan(check);
    expect(steps[check]!.env).toBeUndefined();
    for (const id of ["draft", "check", "judge", "gate"])
      expect((workflow.jobs[id] as Job & { if: string }).if, id).toContain(
        "needs.list.result == 'success'",
      );
  });

  it("installs Claude Code with what it needs to start in every job that runs it", () => {
    for (const id of ["list", ...AGENT_JOBS]) {
      const steps = workflow.jobs[id]!.steps;
      const install = steps.findIndex((s) => s.run?.includes("shadow/install-claude.sh"));
      const run = steps.findIndex((s) => s.run?.includes("claude-code/node_modules/.bin/claude"));
      expect(install, id).toBeGreaterThanOrEqual(0);
      expect(run, id).toBeGreaterThan(install);
    }
  });

  it("reads at most 25 batches at once, and runs one list at a time", () => {
    for (const id of ["read", "draft", "check", "judge", "gate"])
      expect(workflow.jobs[id]!.strategy?.["max-parallel"], id).toBe(BATCHES_PER_RUN);
    expect(workflow.concurrency).toEqual({ group: "intake-shadow", "cancel-in-progress": false });
  });
});

describe("the shadow's agents", () => {
  it("give the reader no tool and the drafter, judge and checker file reads alone", () => {
    expect(ROLES.reader.tools).toEqual([]);
    expect(ROLES.drafter.tools).toEqual(["Read", "Glob", "Grep"]);
    expect(ROLES.judge.tools).toEqual(["Read", "Glob", "Grep"]);
    expect(ROLES.checker.tools).toEqual(["Read", "Glob", "Grep"]);
    for (const tool of ["Bash", "WebFetch", "WebSearch", "Write", "Edit", "Task"])
      expect(FORBIDDEN_TOOLS).toContain(tool);
  });

  it("start Claude Code with only the role's tools, refusing every other and loading no project settings", () => {
    for (const role of ["reader", "drafter", "judge", "checker"] as const) {
      const args = claudeArgs(role, { settingsFile: "/s.json", promptFile: "/p.md" });
      const flag = (name: string) => args[args.indexOf(name) + 1];
      expect(flag("--tools"), role).toBe(ROLES[role].tools.join(","));
      expect(flag("--disallowed-tools"), role).toBe(FORBIDDEN_TOOLS.join(","));
      expect(flag("--permission-mode"), role).toBe("dontAsk");
      expect(flag("--setting-sources"), role).toBe("user");
      expect(args, role).toContain("--strict-mcp-config");
    }
  });

  it("deny every forbidden tool and every folder outside the checkout, and never switch model on a flag", () => {
    const checkout = mkdtempSync(join(tmpdir(), "intake-checkout-"));
    dirs.push(checkout);
    const settings = settingsFor("drafter", checkout);
    expect(settings.permissions.defaultMode).toBe("dontAsk");
    expect(settings.permissions.allow).toEqual(["Read(./**)", "Glob", "Grep"]);
    for (const tool of FORBIDDEN_TOOLS) expect(settings.permissions.deny).toContain(tool);
    mkdirSync(join(checkout, "..", `${basename(checkout)}-runner-temp`));
    dirs.push(join(checkout, "..", `${basename(checkout)}-runner-temp`));
    expect(settingsFor("drafter", checkout).permissions.deny).toContain(
      `Read(/${checkout}-runner-temp/**)`,
    );
    expect(settings.switchModelsOnFlag).toBe(false);
  });

  it("hand Claude Code the plan's token and a scratch home, and none of the job's other variables", () => {
    const env = claudeEnv({ token: "plan-token", home: "/tmp/agent-home", path: "/usr/bin" });
    expect(Object.keys(env).sort()).toEqual([
      "CLAUDE_CODE_DISABLE_CLAUDE_MDS",
      "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC",
      "CLAUDE_CODE_OAUTH_TOKEN",
      "CLAUDE_CODE_SUBPROCESS_ENV_SCRUB",
      "CLAUDE_CONFIG_DIR",
      "DISABLE_AUTOUPDATER",
      "HOME",
      "LANG",
      "PATH",
    ]);
    expect(env).toMatchObject({
      CLAUDE_CODE_OAUTH_TOKEN: "plan-token",
      CLAUDE_CONFIG_DIR: "/tmp/agent-home/.claude",
      HOME: "/tmp/agent-home",
      PATH: "/usr/bin",
    });
    expect(() => claudeEnv({ token: "", home: "/tmp/agent-home" })).toThrow(
      /CLAUDE_CODE_OAUTH_TOKEN/,
    );
  });
});
