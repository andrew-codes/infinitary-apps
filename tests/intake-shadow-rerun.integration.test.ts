/**
 * The intake shadow's list and agent steps when a run is started again on GitHub, run for real
 * (docs/outside-intake.md, "On GitHub"): the workflow's own shell and values against a
 * stand-in Claude Code and GitHub's own record of such a run. The intent is INF-17301: starting only
 * a run's failed jobs again reuses the first attempt's list, so its agents ran batches the day's
 * ledger had not counted; and INF-17323: starting all its jobs again first deletes that ledger.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { OWN_RUN } from "./helpers/intakeArtifacts";
import { loadYamlFile, workflowString } from "./helpers/releaseWorkflows";

type Job = {
  name: string;
  outputs?: Record<string, string>;
  env?: Record<string, string>;
  steps: { id?: string; run?: string; env?: Record<string, string> }[];
};
const { jobs } = loadYamlFile(".github/workflows/intake-shadow.yml") as {
  jobs: Record<string, Job>;
};

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

/** Runs job `id`'s agent step in attempt `now` of a run whose list last ran in attempt `listed`. */
function agentStep(id: string, { listed, now }: { listed: number; now: number }) {
  const temp = mkdtempSync(join(tmpdir(), "intake-rerun-"));
  dirs.push(temp);
  const bin = join(temp, "claude-code/node_modules/.bin");
  for (const dir of [bin, join(temp, "in"), join(temp, "out"), join(temp, "checkout")])
    mkdirSync(dir, { recursive: true });
  writeFileSync(join(temp, "items.json"), "{}");
  writeFileSync(
    join(temp, "in/to-judge-1.json"),
    JSON.stringify({ groups: [[{ number: 330 }, { number: 350 }]] }),
  );
  const answer = JSON.stringify({ type: "result", num_turns: 1, result: '{"items":[]}' });
  writeFileSync(
    join(bin, "claude"),
    `#!/bin/sh\ncat >/dev/null\ntouch "${temp}/started"\necho '${answer}'\n`,
    { mode: 0o755 },
  );
  const known = {
    needs: {
      list: {
        outputs: {
          attempt: workflowString(jobs.list!.outputs!.attempt!, {
            github: { run_attempt: listed },
          }),
        },
      },
    },
    github: { run_attempt: now },
    matrix: { batch: { index: 1, items: "330,350" } },
    secrets: { CLAUDE_CODE_OAUTH_TOKEN: "plan-token" },
  };
  const job = jobs[id]!;
  const step = job.steps.find((s) => /shadow\/(agent|judge)\.mjs/.test(s.run ?? ""))!;
  const env = Object.entries({ ...job.env, ...step.env }).map(([k, v]) => [
    k,
    workflowString(v, known),
  ]);
  // A pipe from Node is a socket, on which bash reads the person's rc file and drops this PATH.
  const ran = spawnSync("bash", ["--norc", "-e", "-c", step.run!], {
    encoding: "utf8",
    env: {
      PATH: [dirname(process.execPath), process.env.PATH].join(delimiter),
      RUNNER_TEMP: temp,
      GITHUB_WORKSPACE: join(temp, "checkout"),
      GITHUB_RUN_ATTEMPT: String(now),
      ...Object.fromEntries(env),
    },
  });
  return { status: ran.status, said: ran.stdout, started: existsSync(join(temp, "started")) };
}

describe("an intake shadow run started again", { timeout: 20_000 }, () => {
  it.each(["read", "draft", "check", "judge"])(
    "starts the %s job's agent only in the attempt whose list counted its batch",
    (id) => {
      expect(agentStep(id, { listed: 1, now: 1 })).toMatchObject({ status: 0, started: true });
      // A new attempt that runs the list again, as after a list that failed.
      expect(agentStep(id, { listed: 2, now: 2 })).toMatchObject({ status: 0, started: true });
      // Re-run failed jobs: the new attempt reuses the first one's list.
      const failedOnly = agentStep(id, { listed: 1, now: 2 });
      expect(failedOnly.started).toBe(false);
      expect(failedOnly.status).not.toBe(0);
      expect(failedOnly.said).toMatch(/^::error::.*Start a new run/m);
    },
  );

  // GitHub's record on 2026-12-24 of a run of 2 batches whose failed jobs, then all its jobs, were
  // started again, as its third attempt's list read it: attempt, batch (0 for the list), made and
  // started. GitHub had by then deleted the run's ledger, and that list counted 2 batches, not 4.
  const RUN = 51556109002;
  const JOBS: [number, number, string, string][] = [
    [1, 0, "09:30:56", "09:31:19"],
    [1, 2, "09:31:35", "09:31:44"],
    [1, 1, "09:31:35", "09:31:41"],
    [2, 2, "09:33:13", "09:33:22"],
    [2, 0, "09:33:13", "09:31:19"],
    [2, 1, "09:33:19", "09:31:41"],
    [3, 0, "09:35:37", "09:35:41"],
  ];

  it("counts the batches of its earlier attempts when GitHub deleted their ledger", () => {
    const temp = mkdtempSync(join(tmpdir(), "intake-rerun-"));
    dirs.push(temp);
    const known = {
      github: { event_name: "issues", token: "" },
      inputs: { items: Array.from({ length: 40 }, (_, i) => i + 300).join(",") },
    };
    const recorded = JOBS.map(([run_attempt, index, made, started]) => ({
      name: workflowString(jobs[index ? "read" : "list"]!.name, {
        ...known,
        matrix: { batch: { index } },
      }),
      run_attempt,
      created_at: `2026-12-24T${made}Z`,
      started_at: `2026-12-24T${started}Z`,
    }));
    const github = join(temp, "github.mjs");
    writeFileSync(
      github,
      `const answers = {
  "/actions/artifacts": { artifacts: [] },
  "/actions/workflows/intake-shadow.yml/runs": { workflow_runs: [${JSON.stringify({ ...OWN_RUN, id: RUN, run_attempt: 3 })}] },
  "/actions/runs/${RUN}/jobs": { jobs: ${JSON.stringify(recorded)} },
};
globalThis.fetch = async (url) =>
  Response.json(answers[new URL(url).pathname.replace("/repos/infinitary-labs/infinitary-apps", "")]);
Date.now = () => Date.parse("2026-12-24T09:35:50Z");\n`,
    );
    const { steps } = jobs.list!;
    for (const step of [
      steps.find((s) => s.run?.includes("newest-artifact.mjs"))!,
      steps.find((s) => s.id === "list")!,
    ]) {
      const env = Object.entries(step.env!).map(([k, v]) => [k, workflowString(v, known)]);
      const ran = spawnSync("bash", ["--norc", "-e", "-c", step.run!], {
        encoding: "utf8",
        env: {
          PATH: [dirname(process.execPath), process.env.PATH].join(delimiter),
          NODE_OPTIONS: `--import=${pathToFileURL(github)}`,
          RUNNER_TEMP: temp,
          GITHUB_OUTPUT: join(temp, "output"),
          GITHUB_REPOSITORY: "infinitary-labs/infinitary-apps",
          GITHUB_RUN_ID: String(RUN),
          GITHUB_RUN_ATTEMPT: "3",
          ...Object.fromEntries(env),
        },
      });
      expect(ran.status, ran.stderr).toBe(0);
    }
    expect(readFileSync(join(temp, "output"), "utf8")).toMatch(/^batches=\[\{.*"index":2,/);
    expect(JSON.parse(readFileSync(join(temp, "list/ledger.json"), "utf8"))).toEqual({
      day: "2026-12-24",
      batches: 4,
      counted: [`${RUN}/1`, `${RUN}/3`],
    });
  });
});
