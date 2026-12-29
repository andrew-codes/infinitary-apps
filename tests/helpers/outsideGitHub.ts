/**
 * The project's outside pull requests and their check runs on a GitHub in memory, shaped as GitHub's
 * API answers them, for the script that starts and reruns outside checks (scripts/intake/start-checks.mjs).
 * Its unit tests and its bounded check share it. A run nobody allowed reads `completed` with
 * `action_required` at attempt 1, and allowing it makes attempt 2, as GitHub recorded for the
 * project's own outside runs on Dec 27. After a write every read shows the run going with the old
 * attempt's number until its second read by id, as GitHub showed the run it allowed that day.
 */

import { readFileSync } from "node:fs";
import { SETTING_FILE } from "../../scripts/intake/sending.mjs";
import { REQUIRED } from "../../scripts/intake-labels.mjs";

export const project = { owner: "infinitary-labs", repo: "infinitary-apps" };
export const PROJECT = `${project.owner}/${project.repo}`;
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const NOW = Date.parse("2026-12-27T22:00:00Z");

export type Run = {
  id: number;
  name: string;
  workflow_id: number;
  path: string;
  event: string;
  status: string;
  conclusion: string | null;
  head_sha: string;
  head_branch: string;
  head_repository: { full_name: string } | null;
  repository: { full_name: string };
  created_at: string;
  run_attempt: number;
  run_started_at: string;
  updated_at: string;
  /** Who started its newest attempt. */
  triggering_actor: { login: string };
  /** When attempt 2 started, once there is one. */
  allowed_at?: string;
};
export type Pull = {
  number: number;
  state: string;
  draft: boolean;
  user: { login: string; type: string };
  labels: { name: string }[];
  base: { ref: string };
  head: { sha: string; ref: string; repo: { full_name: string } | null };
  changed_files: number;
};
export type Comment = { user: { login: string; type: string }; body: string; created_at: string };
export type World = {
  now: number;
  pulls: Pull[];
  runs: Run[];
  comments: Record<number, Comment[]>;
  files: Record<number, { filename: string; previous_filename?: string }[]>;
  /** The required statuses of each version, in REQUIRED's order. */
  states: Record<string, string[]>;
  /** The failed jobs of each run, by name. */
  jobs: Record<number, string[]>;
  permissions: Record<string, string>;
  setting: string;
  nextId: number;
};

const WORKFLOWS: Record<string, { id: number; path: string }> = {
  ci: { id: 1, path: ".github/workflows/ci.yml" },
  contributors: { id: 2, path: ".github/workflows/contributors.yml" },
  "docs-site": { id: 3, path: ".github/workflows/docs-site.yml" },
  batch: { id: 4, path: ".github/workflows/batch-pull-request.yml" },
  release: { id: 5, path: ".github/workflows/release.yml" },
  main: { id: 6, path: ".github/workflows/main.yml" },
};
export const iso = (ms: number) => new Date(ms).toISOString();
export const MAINTAINER = "maintainer";

export const emptyWorld = (): World => ({
  now: NOW,
  pulls: [],
  runs: [],
  comments: {},
  files: {},
  states: {},
  jobs: {},
  permissions: { [MAINTAINER]: "admin" },
  setting: readFileSync(new URL(`../../${SETTING_FILE}`, import.meta.url), "utf8"),
  nextId: 52_000_000_000,
});

/** Adds one run; an outside one starts waiting for approval unless `given` says otherwise. */
export function addRun(world: World, name: string, given: Partial<Run>): Run {
  const run: Run = {
    id: world.nextId++,
    name,
    workflow_id: WORKFLOWS[name]?.id ?? 99,
    path: WORKFLOWS[name]?.path ?? `.github/workflows/${name}.yml`,
    event: "pull_request",
    status: "completed",
    conclusion: "action_required",
    head_sha: "0".repeat(40),
    head_branch: "main",
    head_repository: { full_name: PROJECT },
    repository: { full_name: PROJECT },
    created_at: iso(world.now),
    run_attempt: 1,
    run_started_at: iso(world.now),
    updated_at: iso(world.now),
    triggering_actor: { login: MAINTAINER },
    ...given,
  };
  world.runs.push(run);
  return run;
}

/** Puts a new version on a pull request: its runs wait, and both required checks pass. */
export function addVersion(world: World, pull: Pull, sha: string, names = ["ci", "contributors"]) {
  pull.head.sha = sha;
  world.states[sha] = REQUIRED.map(() => "success");
  for (const name of names)
    addRun(world, name, {
      head_sha: sha,
      head_branch: pull.head.ref,
      head_repository: pull.head.repo,
    });
}

/** Opens an accepted outside pull request whose runs wait. */
export function addPull(
  world: World,
  number: number,
  login: string,
  { sha = number.toString(16).padStart(40, "a"), ref = `fix-${number}` } = {},
): Pull {
  const pull: Pull = {
    number,
    state: "open",
    draft: false,
    user: { login, type: "User" },
    labels: [{ name: "accepted" }],
    base: { ref: "main" },
    head: { sha, ref, repo: { full_name: `${login}/infinitary-apps` } },
    changed_files: 1,
  };
  world.pulls.push(pull);
  world.files[number] = [{ filename: "src/core/tasks/board.ts" }];
  world.comments[number] = [];
  addVersion(world, pull, sha);
  return pull;
}

export const say = (world: World, number: number, body: string, user = MAINTAINER, type = "User") =>
  world.comments[number]?.push({ user: { login: user, type }, body, created_at: iso(world.now) });

type Asked = Record<string, unknown>;
/**
 * GitHub's API over `world`. `onWrite` runs just before a write lands, `refuse` answers one with 403,
 * every write is kept in `writes`, each workflow started by name in `woke`, and `reads` counts the
 * requests.
 */
export function outsideGitHub(
  world: World,
  {
    onWrite = () => {},
    refuse = () => false,
  }: {
    onWrite?: (kind: "approve" | "rerun", run: Run) => void;
    refuse?: (kind: "approve" | "rerun", run: Run) => boolean;
  } = {},
) {
  const writes: string[] = [];
  const woke: { workflow: unknown; ref: unknown; inputs: unknown }[] = [];
  const reads = { count: 0 };
  /** The reads by id each run just written to still needs before it shows its new attempt's number. */
  const renumbering = new Map<number, number>();
  const shown = (run: Run) => ({
    ...run,
    run_attempt: run.run_attempt - (renumbering.has(run.id) ? 1 : 0),
  });
  const runs = (asked: Asked) =>
    world.runs
      .filter(
        (run) =>
          (!asked.status || run.status === asked.status || run.conclusion === asked.status) &&
          (!asked.head_sha || run.head_sha === asked.head_sha) &&
          (!asked.event || run.event === asked.event) &&
          (!asked.branch || run.head_branch === asked.branch) &&
          (!asked.created || run.created_at >= String(asked.created).slice(2, -1)) &&
          (!asked.workflow_id || run.path.endsWith(`/${asked.workflow_id}`)),
      )
      .toSorted((a, b) => b.id - a.id)
      .map(shown);
  const runOf = (id: unknown) => {
    const run = world.runs.find((each) => each.id === id);
    if (!run) throw Object.assign(new Error("Not Found"), { status: 404 });
    return run;
  };
  const go = (kind: "approve" | "rerun", id: unknown) => {
    const run = runOf(id);
    if (refuse(kind, run)) throw Object.assign(new Error("Forbidden"), { status: 403 });
    if (kind === "approve" && run.conclusion !== "action_required")
      throw Object.assign(new Error("This run is not waiting for approval"), { status: 403 });
    onWrite(kind, run);
    writes.push(`${kind} ${run.id}`);
    run.run_attempt += 1;
    run.status = "in_progress";
    run.conclusion = null;
    run.run_started_at = run.updated_at = iso(world.now);
    run.triggering_actor = { login: "github-actions[bot]" };
    if (run.run_attempt === 2) run.allowed_at = run.run_started_at;
    renumbering.set(run.id, 2);
    return { data: {} };
  };
  const pullOf = (number: unknown) => {
    const pull = world.pulls.find((each) => each.number === number);
    if (!pull) throw Object.assign(new Error("Not Found"), { status: 404 });
    return pull;
  };
  const github = {
    rest: {
      actions: {
        listWorkflowRunsForRepo: async (asked: Asked) => ({ data: runs(asked) }),
        listWorkflowRuns: async (asked: Asked) => ({
          data: Object.assign(runs(asked), { workflow_runs: runs(asked) }),
        }),
        listJobsForWorkflowRun: async ({ run_id }: Asked) => ({
          data: (world.jobs[run_id as number] ?? []).map((name, index) => ({
            id: index + 1,
            run_id,
            name,
            status: "completed",
            conclusion: "failure",
          })),
        }),
        getWorkflowRun: async ({ run_id }: Asked) => {
          const run = runOf(run_id);
          const left = (renumbering.get(run.id) ?? 1) - 1;
          if (left > 0) renumbering.set(run.id, left);
          else renumbering.delete(run.id);
          return { data: shown(run) };
        },
        getWorkflowRunAttempt: async ({ run_id }: Asked) => ({
          data: { run_started_at: runOf(run_id).allowed_at },
        }),
        createWorkflowDispatch: async ({ workflow_id, ref, inputs }: Asked) => {
          woke.push({ workflow: workflow_id, ref, inputs });
        },
        approveWorkflowRun: async ({ run_id }: Asked) => go("approve", run_id),
        reRunWorkflowFailedJobs: async ({ run_id }: Asked) => go("rerun", run_id),
      },
      issues: {
        listComments: async ({ issue_number }: Asked) => ({
          data: world.comments[issue_number as number] ?? [],
        }),
      },
      pulls: {
        list: async () => ({ data: world.pulls.filter((pull) => pull.state === "open") }),
        get: async ({ pull_number }: Asked) => ({ data: structuredClone(pullOf(pull_number)) }),
        listFiles: async ({ pull_number }: Asked) => ({
          data: world.files[pull_number as number] ?? [],
        }),
      },
      repos: {
        getContent: async (asked: Asked) => {
          if (asked.path !== SETTING_FILE || asked.ref !== "main")
            throw new Error(
              `Read ${String(asked.path)} at ${String(asked.ref)}, not the setting on main.`,
            );
          return { data: { content: Buffer.from(world.setting).toString("base64") } };
        },
        getCollaboratorPermissionLevel: async ({ username }: Asked) => ({
          data: { permission: world.permissions[username as string] ?? "read" },
        }),
        listCommitStatusesForRef: async ({ ref }: Asked) => ({
          data: (world.states[ref as string] ?? []).map((state, index) => ({
            context: REQUIRED[index],
            state,
          })),
        }),
      },
    },
    graphql: async (_query: string, { label }: Asked) => ({
      repository: {
        pullRequests: {
          nodes: world.pulls
            .filter(
              (pull) => pull.state === "open" && pull.labels.some((each) => each.name === label),
            )
            .map((pull) => ({
              number: pull.number,
              headRefOid: pull.head.sha,
              comments: { nodes: world.comments[pull.number] ?? [] },
            })),
          pageInfo: { hasNextPage: false, endCursor: null },
        },
      },
    }),
    paginate: async (list: (asked: Asked) => Promise<{ data: unknown[] }>, asked: Asked) => [
      ...(await list(asked)).data,
    ],
  };
  for (const group of Object.values(github.rest) as Record<
    string,
    (asked: Asked) => Promise<unknown>
  >[])
    for (const [name, call] of Object.entries(group))
      group[name] = (asked) => {
        reads.count += 1;
        return call(asked);
      };
  return { github, writes, woke, reads };
}
