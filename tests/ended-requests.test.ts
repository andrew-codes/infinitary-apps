import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  endRequest,
  type Git,
  landing,
  projectGit,
  type RequestedRun,
} from "../scripts/ended-requests.mjs";
import { combine } from "../src/core/batches/combine";
import type { BatchChange } from "../src/shared/batches";
import { AT, run as git, host, write } from "./helpers/combineHost";
import { githubScript, loadYamlFile, root } from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../src/core/utilityQos", async (importOriginal) =>
  (await import("./helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Integration budget (docs/test-cohorts.md): one project's two batches and each landing below are
// real git.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * Intent: the captain's "do we have jobs in the queue that are no longer needed? i thought we
 * fixed that" (Dec 25, 2026). A requested check that still waits is cancelled by itself once its
 * change merged or its task closed; never a run on main, a batch's, an alpha's or a release's, one
 * an open task still relies on, or one with a job at work (docs/testing/ended-requests.md). Two rules, each checked over every case below on the real script:
 *
 * 1. A branch reads as merged exactly when main holds everything it changes, whatever the batch did
 *    around it.
 * 2. A run is cancelled exactly when it is one of the four requested checks, on a merged task
 *    branch, asked for before the merge, with a job waiting and none at work.
 */

/** What became of a branch's change, and whether main then holds all of it. */
const FATES = {
  "merged as approved": true,
  "merged, then changed once more": false,
  "still waiting": false,
  "nothing of its own": false,
} as const;
type Fate = keyof typeof FATES;
type Case = {
  name: string;
  fate: Fate;
  /** Started from a practice version, which carries another task's change, instead of main. */
  rebuilt: boolean;
  /** It edits a file whose other lines another merged change edits. */
  shares: boolean;
  /** It writes a generated file the batch keeps its own copy of. */
  generated: boolean;
};
const BOTH = [false, true];
const CASES: Case[] = (Object.keys(FATES) as Fate[]).flatMap((fate) =>
  BOTH.flatMap((rebuilt) =>
    BOTH.flatMap((shares) => BOTH.map((generated) => ({ fate, rebuilt, shares, generated }))),
  ).map((one, n) => ({ ...one, name: `inf/${fate.replaceAll(/\W+/g, "-")}-${n}` })),
);

/** How main took the batch: a merge commit over its commits, or each written again on main's line. */
const LANDINGS = ["merge commit", "written again"] as const;
/** What main holds when its commit is read: the batch alone, or a later change of the same lines too. */
const LATER = BOTH;

const own = (name: string) => `src/${name.slice(4)}.ts`;
const shared = (name: string) => `src/shared/${name.slice(4)}.ts`;
const words = (name: string) => `docs/${name.slice(4)}.generated.js`;
const lines = (top: string, bottom: string) =>
  [top, ...Array.from({ length: 12 }, (_, n) => `// ${n}`), bottom, ""].join("\n");

type Project = {
  bare: string;
  heads: Map<string, string>;
  /** Main's version for each landing, before and after the later change. */
  mains: Map<string, string>;
  titles: Map<string, string>;
};
let project: Project;

/** One project whose main took a batch the app combined from the cases above that merged. */
async function build(): Promise<Project> {
  // The crewmates' own clocks: only the app writes a batch's commits at +0000.
  vi.stubEnv("TZ", "PST8");
  const at = host();
  const commit = (message: string, contents: Record<string, string>) => {
    for (const [path, text] of Object.entries(contents)) write(at.work, path, text);
    git(at.work, "add", "-A");
    git(at.work, "commit", "--quiet", "-m", message);
    return git(at.work, "rev-parse", "HEAD");
  };
  const push = (commit: string, ref: string) =>
    git(at.work, "push", "--quiet", "--force", "origin", `${commit}:${ref}`);
  const every = <Value>(path: (name: string) => string, value: (name: string) => Value) =>
    Object.fromEntries(CASES.map(({ name }) => [path(name), value(name)]));
  commit("chore: start the shared files", {
    ".gitattributes": "docs/*.generated.js linguist-generated\n",
    ...every(shared, () => lines("one", "two")),
    ...every(words, () => "0\n"),
  });
  const start = git(at.work, "rev-parse", "HEAD");
  push(start, "refs/heads/main");

  const change = (name: string, from: string, contents: Record<string, string>): BatchChange => {
    git(at.work, "checkout", "--quiet", "-B", name, from);
    // A change of one commit goes into its batch under the same words.
    const head = commit(`fix: ${name}`, contents);
    push(head, `refs/heads/${name}`);
    return { taskId: name, branch: name, head, title: `fix: ${name}`, body: "", at: 1_000 };
  };
  // Another task's change of each shared file's last line and each generated file, ahead in line.
  const other = change("inf/other", start, {
    ...every(shared, () => lines("one", "two, by the other change")),
    ...every(words, () => "written by the batch\n"),
  });
  const ahead = change("inf/ahead", start, { "src/parser.ts": "export const parse = 1;\n" });
  const combined = (changes: BatchChange[], minutes: number) =>
    combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes,
      at: AT + minutes * 60_000,
      regenerates: true,
    });
  const practice = await combined([ahead], 0);
  git(at.work, "fetch", "--quiet", at.home, practice.head);

  const heads = new Map<string, string>();
  const approved = CASES.flatMap(({ name, fate, rebuilt, shares, generated }) => {
    const from = rebuilt ? practice.head : start;
    if (fate === "nothing of its own") {
      push(from, `refs/heads/${name}`);
      heads.set(name, from);
      return [];
    }
    const made = change(name, from, {
      [own(name)]: "export const added = true;\n",
      ...(shares ? { [shared(name)]: lines("one, by this change", "two") } : {}),
      ...(generated ? { [words(name)]: "written by this change\n" } : {}),
    });
    heads.set(name, made.head);
    if (fate === "still waiting") return [];
    if (fate === "merged, then changed once more") {
      heads.set(name, commit("fix: one thing more", { [own(name)]: "export const added = 2;\n" }));
      push(made.head, "refs/heads/approved");
    }
    const onBatch = { head: practice.head, members: [{ taskId: ahead.taskId, head: ahead.head }] };
    return [{ ...made, ...(rebuilt ? { onBatch } : {}) }];
  });
  const batch = await combined([ahead, other, ...approved], 1);
  // Every approved change went in, so a branch read as not merged is the reading's own answer.
  expect(batch.leftOut).toEqual([]);
  // The branches that went on after their approval, as their tasks pushed them.
  for (const { name } of CASES) push(heads.get(name) as string, `refs/heads/${name}`);

  git(at.work, "fetch", "--quiet", at.home, batch.head);
  const mains = new Map<string, string>();
  for (const way of LANDINGS) {
    if (way === "merge commit") {
      git(at.work, "checkout", "--quiet", "-B", "landed", start);
      git(at.work, "merge", "--quiet", "--no-ff", "-m", "merge the approved changes", batch.head);
    } else {
      git(at.work, "checkout", "--quiet", "-B", "landed", batch.head);
      git(at.work, "rebase", "--quiet", "--force-rebase", "--onto", start, start);
    }
    mains.set(`${way} false`, git(at.work, "rev-parse", "HEAD"));
    const later = commit("fix: change the same lines again", {
      ...every(own, () => "export const added = 'later';\n"),
      ...every(shared, () => lines("one, later", "two, later")),
    });
    mains.set(`${way} true`, later);
  }
  for (const [n, main] of [...mains.values()].entries()) push(main, `refs/landed/${n}`);
  push(mains.get("merge commit false") as string, "refs/heads/main");
  const titles = new Map(approved.map(({ branch, title }) => [branch, title]));
  return { bare: at.bare, heads, mains, titles };
}

beforeAll(async () => {
  project = await build();
  vi.unstubAllEnvs();
});

const reader = (): Git =>
  projectGit({
    folder: join(scratchDir("infinitary-ended-requests-"), "git"),
    url: pathToFileURL(project.bare).href,
    token: "none",
  });

describe("whether main holds a branch's change", () => {
  for (const way of LANDINGS)
    for (const later of LATER)
      it(`reads every branch right after a batch landed by ${way}${later ? ", once a later change edited the same lines" : ""}`, () => {
        const at = reader();
        const main = project.mains.get(`${way} ${later}`) as string;
        at(["fetch", "--quiet", "origin", main, ...project.heads.values()]);
        const read = CASES.map(({ name, ...one }) => {
          const landed = landing(at, main, project.heads.get(name) as string);
          return {
            ...one,
            landed: landed && at(["log", "-1", "--format=%s", landed.commit]).trim(),
          };
        });
        expect(read).toEqual(
          CASES.map(({ name, ...one }) => ({
            ...one,
            landed: FATES[one.fate] ? `fix: ${name}` : null,
          })),
        );
      });
});

type Job = { name: string; status: string; conclusion?: string | null; labels?: string[] };
type Listed = { run: RequestedRun; jobs: Job[] };
const recorded = JSON.parse(
  readFileSync(join(root, "tests/fixtures/ended-requests/waiting-runs.json"), "utf8"),
) as Listed[];
const LEFT = 51657503813;

type WorkflowJob = {
  name: string;
  if?: string;
  "runs-on": string;
  permissions: Record<string, string>;
  steps: {
    uses?: string;
    run?: string;
    env?: Record<string, string>;
    with?: Record<string, unknown>;
  }[];
};
const workflow = loadYamlFile(".github/workflows/ended-requests.yml") as {
  on: Record<string, unknown>;
  jobs: Record<string, WorkflowJob>;
};
const job = workflow.jobs.end as WorkflowJob;

/** The workflow's own step on a project whose runs are `listed`, as GitHub runs it after a push to main or by hand. */
async function runWorkflow(
  listed: readonly Listed[],
  { dry = false, refuse }: { dry?: boolean; refuse?: { status: number } } = {},
) {
  const cancelled: number[] = [];
  const said: string[] = [];
  const github = {
    paginate: async (method: (asked: object) => Promise<unknown[]>, asked: object) => method(asked),
    rest: {
      actions: {
        // GitHub answers the runs of the event and the state asked for.
        listWorkflowRunsForRepo: async (asked: { event: string; status: string }) =>
          listed
            .map((each) => each.run)
            .filter((run) => run.event === asked.event && run.status === asked.status),
        listJobsForWorkflowRun: async ({ run_id }: { run_id: number }) =>
          listed.find((each) => each.run.id === run_id)?.jobs ?? [],
        cancelWorkflowRun: async ({ run_id }: { run_id: number }) => {
          cancelled.push(run_id);
          if (refuse) throw refuse;
        },
      },
    },
  };
  const folder = dirname(project.bare);
  const context = {
    serverUrl: pathToFileURL(dirname(folder)).href,
    repo: { owner: basename(folder), repo: basename(project.bare) },
    payload: { repository: { default_branch: "main" } },
  };
  const env = {
    ...process.env,
    GITHUB_WORKSPACE: root,
    RUNNER_TEMP: scratchDir("infinitary-ended-requests-run-"),
    TOKEN: "none",
    DRY: String(dry),
  };
  const step = job.steps.find((each) => each.uses?.startsWith("actions/github-script@"));
  await githubScript(String(step?.with?.script), [
    "github",
    "context",
    "core",
    "process",
    "require",
  ])(
    github,
    context,
    {
      info: (text: string) => said.push(text),
      summary: { addRaw: () => ({ write: async () => undefined }) },
    },
    { ...process, env },
    createRequire(import.meta.url),
  );
  return { cancelled, said };
}

/** The branch the recorded leftover ran on reads here as the case it was: rebuilt on a practice version, then merged. */
const MERGED = CASES.find((one) => one.fate === "merged as approved" && one.rebuilt)
  ?.name as string;
const OPEN = CASES.find((one) => one.fate === "still waiting")?.name as string;
const on = (branch: string, { run, jobs }: Listed): Listed => ({
  run: { ...run, head_branch: branch },
  jobs,
});
/** GitHub's reading of each run, with the leftover's branch merged and the other task's still open. */
const [leftover, started, waiting] = recorded as [Listed, Listed, Listed];

// The batch above was combined on Nov 11, 2026; the recorded runs were asked for on Dec 24 and 25.
const askedBeforeMerging = (listed: Listed): Listed => ({
  ...listed,
  run: { ...listed.run, created_at: new Date(AT - 3_600_000).toISOString() },
});

describe("a requested check left waiting by a merged change", () => {
  it("cancels the four iPhone jobs INF-17302 left in line, and leaves an open task's run", async () => {
    const { cancelled, said } = await runWorkflow([
      askedBeforeMerging(on(MERGED, leftover)),
      askedBeforeMerging(on(OPEN, waiting)),
    ]);
    expect(cancelled).toEqual([LEFT]);
    expect(said.at(-1)).toContain("freeing 4 waiting jobs");
  });

  it("cancels nothing when started by hand, and says what it would cancel", async () => {
    const { cancelled, said } = await runWorkflow([askedBeforeMerging(on(MERGED, leftover))], {
      dry: true,
    });
    expect(cancelled).toEqual([]);
    expect(said.at(-1)).toContain(`Would cancel run ${LEFT} (phone.yml)`);
  });

  it("passes over a run that ended first, and fails on any other refusal", async () => {
    const listed = [askedBeforeMerging(on(MERGED, leftover))];
    const { cancelled, said } = await runWorkflow(listed, { refuse: { status: 409 } });
    expect(cancelled).toEqual([LEFT]);
    expect(said).toHaveLength(2);
    expect(said[0]).toContain("0 left behind");
    await expect(runWorkflow(listed, { refuse: { status: 403 } })).rejects.toEqual({ status: 403 });
  });

  it("cancels exactly the runs the rule names, over every kind of run", async () => {
    // Five merged changes, so each kind of branch below differs from the first in its kind alone.
    const [merged, twin, checked, batched, deleted] = CASES.filter(
      (one) => one.fate === "merged as approved",
    ).map((one) => one.name) as [string, string, string, string, string];
    const ref = (branch: string) => `refs/heads/${branch}`;
    const move = (from: string, to: string) => {
      git(project.bare, "update-ref", ref(to), project.heads.get(from) as string);
      git(project.bare, "update-ref", "-d", ref(from));
    };
    git(project.bare, "branch", "inf/starts-from-a-merged-change", ref(twin));
    move(checked, "tmp/check-merged");
    move(batched, "infinitary-batch/12ab34cd");
    git(project.bare, "update-ref", "-d", ref(deleted));
    const branches = [
      merged,
      OPEN,
      twin,
      "inf/starts-from-a-merged-change",
      "tmp/check-merged",
      "infinitary-batch/12ab34cd",
      deleted,
      "main",
    ];
    const events = ["workflow_dispatch", "push", "pull_request", "schedule", "workflow_run"];
    const files = [
      ...["phone", "android", "journeys", "verify"],
      ...["release", "ios-release", "android-release", "app-store", "main", "ci", "batch-checks"],
    ];
    const states = ["completed", "queued", "waiting", "pending", "in_progress"];
    const jobs = [
      [],
      ...states.map((one) => [one]),
      ...states.flatMap((one, n) => states.slice(n).map((two) => [one, two])),
    ];
    let id = 0;
    const expected: number[] = [];
    const listed = branches.flatMap((branch) =>
      events.flatMap((event) =>
        files.flatMap((file) =>
          [-1, 1].flatMap((hours) =>
            jobs.map((statuses): Listed => {
              id += 1;
              if (
                branch === merged &&
                event === "workflow_dispatch" &&
                files.indexOf(file) < 4 &&
                hours < 0 &&
                statuses.some((status) => status !== "completed") &&
                !statuses.includes("in_progress")
              )
                expected.push(id);
              return {
                run: {
                  id,
                  path: `.github/workflows/${file}.yml`,
                  event,
                  status: "queued",
                  head_branch: branch,
                  created_at: new Date(AT + 60_000 + hours * 3_600_000).toISOString(),
                },
                jobs: statuses.map((status) => ({ name: "Phone checks", status })),
              };
            }),
          ),
        ),
      ),
    );
    expect(listed).toHaveLength(8 * 5 * 11 * 2 * 21);
    const { cancelled } = await runWorkflow(listed);
    expect(expected).toHaveLength(4 * 12);
    expect(cancelled.toSorted((one, two) => one - two)).toEqual(expected);
  });
});

describe("a requested check a task registers a stop for", () => {
  const address = (id: number) =>
    `https://github.com/infinitary-labs/infinitary-apps/actions/runs/${id}`;
  /** gh as it answers this project's recorded runs, with every write it is asked for. */
  const stopped = ({ run, jobs }: Listed) => {
    const writes: string[] = [];
    const project = "repos/infinitary-labs/infinitary-apps";
    const answers: Record<string, unknown> = {
      [project]: { default_branch: "main" },
      [`${project}/actions/runs/${run.id}`]: run,
      [`${project}/actions/runs/${run.id}/jobs?per_page=100`]: [{ jobs }],
    };
    endRequest(address(run.id), (args) => {
      const asked = args.at(-1) as string;
      if (args.includes("POST")) writes.push(asked);
      return JSON.stringify(answers[asked] ?? {});
    });
    return writes;
  };

  it("cancels a run whose jobs all wait, whatever became of its change", () => {
    for (const each of [leftover, waiting])
      expect(stopped(each)).toEqual([
        `repos/infinitary-labs/infinitary-apps/actions/runs/${each.run.id}/cancel`,
      ]);
  });

  it("leaves a run with a job at work, one that ended and one on main", () => {
    expect(started.jobs.some((each) => each.status === "in_progress")).toBe(true);
    expect(stopped(started)).toEqual([]);
    expect(stopped({ ...leftover, run: { ...leftover.run, status: "completed" } })).toEqual([]);
    expect(stopped(on("main", leftover))).toEqual([]);
  });

  it("refuses an address that names no run", () => {
    expect(() => endRequest("51657503813", () => "{}")).toThrow("Name the run by its address");
  });
});

describe("ended-requests.yml", () => {
  it("starts on every push to main, or by hand, and on nothing an outsider can start", () => {
    expect(workflow.on).toEqual({ push: { branches: ["main"] }, workflow_dispatch: null });
  });

  it("holds only the Actions write it needs, on GitHub's machines, and runs only main's script", () => {
    expect(Object.keys(workflow.jobs)).toEqual(["end"]);
    expect(job["runs-on"]).toBe("ubuntu-24.04");
    expect(job.permissions).toEqual({ contents: "read", actions: "write" });
    const checkouts = job.steps.filter((step) => step.uses?.startsWith("actions/checkout@"));
    expect(checkouts.map((step) => step.with)).toEqual([
      {
        "persist-credentials": false,
        "sparse-checkout": "scripts/ended-requests.mjs",
        "sparse-checkout-cone-mode": false,
      },
    ]);
    expect(job.steps.filter((step) => step.run)).toEqual([]);
  });
});
