/**
 * The intake shadow's runs after one batch's reader gives no usable answer, run for real
 * (docs/outside-intake.md, "On GitHub"): every job of the workflow in its order, its own
 * shell, conditions and artifact names, against a stand-in GitHub and Claude Code. The intent is
 * INF-17916: run 51751984999 of 2026-12-25 had 1 of 25 readers answer with something that was not
 * JSON, and the runs after it read the other 24 batches again.
 */

import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { jobStarts, loadYamlFile, workflowString, workflowValue } from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs";

type Step = {
  id?: string;
  if?: string;
  uses?: string;
  run?: string;
  with?: Record<string, string>;
  env?: Record<string, string>;
};
type Job = {
  if: string;
  needs?: string | string[];
  outputs?: Record<string, string>;
  env?: Record<string, string>;
  strategy?: { matrix: { batch: string } };
  steps: Step[];
};
const { jobs } = loadYamlFile(".github/workflows/intake-shadow.yml") as {
  jobs: Record<string, Job>;
};

/** 25 open issues with no reply, new enough for GitHub's side, so two batches: 501 to 520 and 521 to 525. */
const ISSUES = Array.from({ length: 25 }, (_, i) => ({
  number: 501 + i,
  state: "open",
  title: "The task list has no filter by project",
  body: "Version 0.8.19. The menu shows every project's tasks.",
  created_at: `2026-12-25T07:${String(i + 10)}:00Z`,
  comments: 0,
  user: { login: "octo-reporter", type: "User" },
  author_association: "NONE",
  labels: [{ name: "needs triage" }],
}));
const SECOND_BATCH = "521,522,523,524,525";

/** An outside pull request the maintainer accepted, whose last word is the crew's. */
const ACCEPTED_PULL = {
  number: 412,
  state: "open",
  title: "Filter the task list by project",
  body: "Adds the filter.",
  created_at: "2026-12-20T09:00:00Z",
  comments: 1,
  user: { login: "octo-author", type: "User" },
  author_association: "CONTRIBUTOR",
  labels: [{ name: "accepted" }],
  pull_request: { url: "https://api.github.com/repos/infinitary-labs/infinitary-apps/pulls/412" },
};
const CREW_COMMENT = {
  issue_url: "https://api.github.com/repos/infinitary-labs/infinitary-apps/issues/412",
  created_at: "2026-12-21T09:00:00Z",
  user: { login: "octo-maintainer", type: "User" },
  author_association: "MEMBER",
  body: "Accepted: the review comes next.",
};

const github = (open: object[]) => `const issues = ${JSON.stringify(open)};
const answer = ({ pathname, searchParams }) => {
  const path = pathname.replace("/repos/infinitary-labs/infinitary-apps", "");
  if (path.startsWith("/actions/")) return { workflow_runs: [] };
  if (path.startsWith("/collaborators/octo-maintainer/")) return { permission: "write" };
  if (path.startsWith("/collaborators/")) return { permission: "none" };
  if (path === "/issues/comments") return ${JSON.stringify([CREW_COMMENT])};
  if (path === "/issues") return searchParams.get("state") === "open" ? issues : [];
  const issue = issues.find((i) => path === "/issues/" + i.number);
  return issue ?? [];
};
globalThis.fetch = async (url) => Response.json(answer(new URL(url)));
Date.now = () => Date.parse(process.env.STAND_IN_NOW);
`;

/** Claude Code: a reader whose items open with `bad` answers in words; every other role in JSON. */
const claude = (bad: string | null) => `#!${process.execPath}
const { readFileSync } = require("node:fs");
const input = readFileSync(0, "utf8");
const items = input.startsWith("{") ? JSON.parse(input).items : [];
const digest = items.map((item) => ({ number: item.number, kind: "issue", author: item.author,
  authorCanWrite: false, reading: "idea", problem: "Asks for a filter by project." }));
const answer = { items: digest, drafts: [], skipped: [], verdicts: [] };
const result = items[0]?.number === ${bad} ? "I could not finish the digest." : JSON.stringify(answer);
console.log(JSON.stringify({ type: "result", num_turns: 1, result }));
`;

/** What only a real runner can do: installing packages and starting the real Claude Code. */
const NOT_HERE = /npm install|install-claude\.sh|start-check\.mjs/;

/** The jobs a run finished, what its list started, and why each failed job failed. */
type Ran = { results: Record<string, string>; batches: string[]; said: string };

/**
 * Runs the workflow whole at `now`; `kept` holds the artifacts earlier runs left, by name. The job
 * `stopped` fails before it leaves anything, as at its time limit.
 */
function runWorkflow(
  kept: Map<string, string>,
  {
    now,
    bad,
    stopped,
    open = ISSUES,
  }: { now: string; bad: string | null; stopped?: string; open?: object[] },
) {
  const run = scratchDir("intake-run-");
  const artifacts = new Map<string, string>();
  const standIn = join(run, "github.mjs");
  writeFileSync(standIn, github(open));
  let said = "";

  /** One job for one batch, or for none; returns whether it passed and its outputs. */
  const runJob = (id: string, needs: object, batch: object | null) => {
    const temp = scratchDir("intake-job-");
    const checkout = join(temp, "checkout");
    for (const path of ["scripts/intake", "scripts/intake-labels.mjs", "scripts/triage-mark.mjs"])
      cpSync(path, join(checkout, path), { recursive: true });
    for (const path of ["docs/outside-intake.md", "STRATEGY.md"])
      cpSync(path, join(checkout, path));
    symlinkSync(resolve("node_modules"), join(checkout, "node_modules"));
    const bin = join(temp, "claude-code/node_modules/.bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "claude"), claude(bad), { mode: 0o755 });

    const job = jobs[id]!;
    const steps: Record<string, { outputs: Record<string, string> }> = {};
    const contexts = {
      needs,
      steps,
      matrix: { batch },
      github: { event_name: "schedule", token: "", run_attempt: 1 },
      inputs: { items: "" },
      runner: { temp },
      secrets: { CLAUDE_CODE_OAUTH_TOKEN: "plan-token" },
    };
    const text = (value: string) => workflowString(value, contexts);
    let passed = true;
    for (const step of job.steps) {
      const status = { success: passed, failure: !passed, always: true, cancelled: false };
      if (!jobStarts(step.if ?? "success()", contexts, status)) continue;
      const name = text(step.with?.name ?? step.with?.pattern ?? "");
      if (step.uses?.startsWith("actions/upload-artifact@")) {
        const from = text(step.with!.path!);
        if (!existsSync(from)) {
          passed &&= step.with!["if-no-files-found"] === "ignore";
          continue;
        }
        const saved = scratchDir("intake-artifact-");
        cpSync(from, statSync(from).isDirectory() ? saved : join(saved, basename(from)), {
          recursive: true,
        });
        artifacts.set(name, saved);
      } else if (step.uses?.startsWith("actions/download-artifact@")) {
        const pattern = new RegExp(`^${name.replaceAll("*", ".*")}$`);
        const found = [...artifacts].filter(([other]) => pattern.test(other));
        // A plain name that matches nothing fails the job; a pattern does not.
        if (!found.length && step.with!.name) passed = false;
        for (const [, saved] of found) cpSync(saved, text(step.with!.path!), { recursive: true });
      } else if (step.run?.includes("newest-artifact.mjs")) {
        // tests/intake-shadow-newest.integration.test.ts runs this step itself.
        for (const kind of ["ledger", "cursor"])
          if (kept.has(`intake-shadow-${kind}`))
            cpSync(kept.get(`intake-shadow-${kind}`)!, join(temp, `${kind}-in`), {
              recursive: true,
            });
      } else if (step.run && !NOT_HERE.test(step.run)) {
        const output = join(temp, "output");
        writeFileSync(output, "");
        const env = Object.entries({ ...job.env, ...step.env }).map(([k, v]) => [k, text(v)]);
        // A pipe from Node is a socket, on which bash reads the person's rc file and drops this PATH.
        const ran = spawnSync("bash", ["--norc", "-e", "-c", step.run], {
          cwd: checkout,
          encoding: "utf8",
          env: {
            PATH: [dirname(process.execPath), process.env.PATH].join(delimiter),
            NODE_OPTIONS: `--import=${pathToFileURL(standIn)}`,
            STAND_IN_NOW: now,
            RUNNER_TEMP: temp,
            GITHUB_WORKSPACE: checkout,
            GITHUB_OUTPUT: output,
            GITHUB_REPOSITORY: "infinitary-labs/infinitary-apps",
            GITHUB_RUN_ID: "51751984999",
            GITHUB_RUN_ATTEMPT: "1",
            ...Object.fromEntries(env),
          },
        });
        if (ran.status !== 0) said += ran.stderr;
        passed &&= ran.status === 0;
        const lines = readFileSync(output, "utf8").split("\n").filter(Boolean);
        if (step.id)
          steps[step.id] = {
            outputs: Object.fromEntries(
              lines.map((line) => [
                line.slice(0, line.indexOf("=")),
                line.slice(line.indexOf("=") + 1),
              ]),
            ),
          };
      }
    }
    const outputs = Object.entries(job.outputs ?? {}).map(([k, v]) => [k, text(v)]);
    return { passed, outputs: Object.fromEntries(outputs) };
  };

  const done: Record<string, { result: string; outputs: Record<string, string> }> = {};
  for (const [id, job] of Object.entries(jobs)) {
    const needs = Object.fromEntries([job.needs ?? []].flat().map((need) => [need, done[need]!]));
    const contexts = {
      needs,
      github: { event_name: "schedule", ref: "refs/heads/main", run_attempt: 1 },
    };
    const failure = Object.values(needs).some((need) => need.result === "failure");
    const success = Object.values(needs).every((need) => need.result === "success");
    if (!jobStarts(job.if, contexts, { success, failure, always: true, cancelled: false })) {
      done[id] = { result: "skipped", outputs: {} };
      continue;
    }
    if (id === stopped) {
      done[id] = { result: "failure", outputs: {} };
      continue;
    }
    const batches = job.strategy
      ? (workflowValue(job.strategy.matrix.batch, contexts) as object[])
      : [null];
    const ran = batches.map((batch) => runJob(id, needs, batch));
    const result = ran.every((one) => one.passed) ? "success" : "failure";
    done[id] = { result, outputs: ran[0]!.outputs };
  }
  for (const [name, saved] of artifacts) kept.set(name, saved);
  const batches = JSON.parse(done.list!.outputs.batches!) as { items: string }[];
  return {
    results: Object.fromEntries(Object.entries(done).map(([id, { result }]) => [id, result])),
    batches: batches.map((batch) => batch.items),
    said,
  } satisfies Ran;
}

describe("an intake shadow run whose reader gives one batch no usable answer", {
  timeout: 60_000,
}, () => {
  it("keeps the other batch as read, reads the failed one once more, then leaves it unread", () => {
    const kept = new Map<string, string>();
    const first = runWorkflow(kept, { now: "2026-12-25T08:02:52Z", bad: "521" });
    expect(first.batches).toHaveLength(2);
    expect(first.batches[1]).toBe(SECOND_BATCH);
    expect(first.said).toBe("The reader gave no answer: the answer is not one JSON object.\n");
    expect(first.results).toEqual({
      list: "success",
      read: "failure",
      draft: "success",
      check: "success",
      judge: "success",
      gate: "success",
      post: "success",
      "hand-off": "skipped",
      "keep-cursor": "success",
    });

    const second = runWorkflow(kept, { now: "2026-12-25T08:09:08Z", bad: "521" });
    expect(second.batches).toEqual([SECOND_BATCH]);
    expect(second.results.read).toBe("failure");

    const third = runWorkflow(kept, { now: "2026-12-25T08:33:32Z", bad: null });
    expect(third.batches).toEqual([]);
    expect(third.results["keep-cursor"]).toBe("success");
  });

  it("reads nothing again once the failed batch's second read answers", () => {
    const kept = new Map<string, string>();
    runWorkflow(kept, { now: "2026-12-25T08:02:52Z", bad: "521" });
    const second = runWorkflow(kept, { now: "2026-12-25T08:09:08Z", bad: null });
    expect(second.batches).toEqual([SECOND_BATCH]);
    const { "hand-off": handOff, ...ran } = second.results;
    // The posting step runs only on GitHub, so nothing here is owed a hand-off.
    expect(handOff).toBe("skipped");
    expect(Object.values(ran)).toEqual(Array(8).fill("success"));
    const third = runWorkflow(kept, { now: "2026-12-25T08:33:32Z", bad: null });
    expect(third.batches).toEqual([]);
  });

  // INF-17917: without the judges' readings the gate holds every issue, which decides nothing.
  it("reads a batch again whose judge was stopped", () => {
    const kept = new Map<string, string>();
    const first = runWorkflow(kept, {
      now: "2026-12-25T08:02:52Z",
      bad: null,
      stopped: "judge",
    });
    expect(first.results).toMatchObject({ judge: "failure", gate: "success" });
    const second = runWorkflow(kept, { now: "2026-12-25T08:09:08Z", bad: null });
    expect(second.batches).toEqual(first.batches);
    expect(second.batches).toHaveLength(2);
  });
});

// INF-17235's last look, Dec 26: an accepted pull request has no act that a run could count as read,
// so every run read about 51 of them again and the day's batches were used up by 3 AM.
describe("an intake run with the settings this version ships", { timeout: 60_000 }, () => {
  it("starts no batch for an accepted pull request with nothing new", () => {
    const open = [ACCEPTED_PULL, ...ISSUES.slice(0, 2)];
    const { batches, results } = runWorkflow(new Map(), {
      now: "2026-12-25T08:02:52Z",
      bad: null,
      open,
    });
    expect(results.list).toBe("success");
    expect(batches).toEqual(["501,502"]);
  });
});

// The approved sending part (INF-16041): a run whose posting job fails leaves the list's window where
// it was, so what that job did not answer or hand over is listed again.
describe("the cursor kept after the posting job", () => {
  const act = "2026-12-24T09:10:00Z";
  const started = "2026-12-25T08:33:32.000Z";
  const earlier = { day: "2026-12-25", since: "2026-12-25T08:02:52.000Z", read: {}, failed: {} };
  const keep = (post: string, items: number[]) => {
    const dir = scratchDir("intake-cursor-");
    const gates = join(dir, "gates");
    mkdirSync(gates);
    const inputs = join(dir, "cursor-inputs.json");
    const now = Date.parse(started);
    const acts = Object.fromEntries(items.map((n) => [n, act]));
    writeFileSync(
      inputs,
      JSON.stringify({
        cursor: earlier,
        now,
        listedMetadata: true,
        waiting: 0,
        started: items,
        acts,
      }),
    );
    if (items.length)
      writeFileSync(
        join(gates, "gate-1.json"),
        JSON.stringify({ batch: items, finished: true, decisions: [] }),
      );
    const out = join(dir, "cursor.json");
    const args = ["--inputs", inputs, "--gates", gates, "--post", post, "--out", out];
    const ran = spawnSync(process.execPath, ["scripts/intake/shadow/cursor.mjs", ...args], {
      encoding: "utf8",
    });
    expect(ran.stderr).toBe("");
    return JSON.parse(readFileSync(out, "utf8"));
  };

  it.each(["failure", "cancelled"])("lists the run's items again after its %s", (post) => {
    expect(keep(post, [412])).toEqual({ ...earlier, failed: { 412: act } });
    // Only hand-overs, which no batch holds.
    expect(keep(post, [])).toEqual(earlier);
  });

  it.each(["success", "skipped"])("moves on after its %s", (post) => {
    expect(keep(post, [412])).toEqual({
      ...earlier,
      since: started,
      read: { 412: act },
    });
  });
});
