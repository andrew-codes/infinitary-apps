import { describe, expect, it } from "vitest";
import { BitbucketForge } from "./providers/bitbucket/bitbucketForge";
import { GitHubForge } from "./providers/github/githubForge";
import { GitLabForge } from "./providers/gitlab/gitlabForge";

// The task's intent: a cancelled run counts as replaced only by a newer run
// of the same workflow on the same branch, on GitHub, GitLab and Bitbucket
// (docs/forge.md, "The run watch"). The times are those of a real run on a
// pushed branch that the next push cancelled 30 seconds after it started.
// A run started by hand on the default branch is never followed to another
// run there, since any task's request may have started that one (INF-20308).

const STARTED = "2026-12-25T22:51:36Z";
const ENDED = "2026-12-25T23:01:28Z";
const NEXT = "2026-12-25T23:00:58Z";
const BRANCH = "inf/state-four-limits";

type Listed = {
  id: number;
  created: string;
  branch?: string;
  /** Another workflow: GitHub's workflow, GitLab's source, Bitbucket's selector. */
  other?: true;
  fork?: true;
  /** Started by hand: GitHub's dispatch, GitLab's API, Bitbucket's manual trigger. */
  byHand?: true;
};

type Host = {
  name: string;
  one: (id: number) => string;
  /** The repository's own path, whose answer names `main` as its default branch. */
  repo: string;
  defaultBranch: unknown;
  /** The path of the list the reader asks, without its query. */
  list: string;
  json: (run: Listed, cancelled: boolean) => unknown;
  page: (runs: unknown[]) => unknown;
  forge: (fetcher: typeof fetch) => {
    workflows?: {
      newerRun(id: number): Promise<{ id: number; name: string } | undefined>;
    };
  };
};

const REPO = { owner: "octo", name: "field-notes", dir: "" };

const HOSTS: Host[] = [
  {
    name: "GitHub",
    one: (id) => `/repos/octo/field-notes/actions/runs/${id}`,
    repo: "/repos/octo/field-notes",
    defaultBranch: { default_branch: "main" },
    list: "/repos/octo/field-notes/actions/workflows/415405409/runs",
    json: (run, cancelled) => ({
      id: run.id,
      name: "ci",
      workflow_id: 415405409,
      head_sha: "a".repeat(40),
      head_branch: run.branch ?? BRANCH,
      event: run.byHand ? "workflow_dispatch" : "push",
      head_repository: { id: run.fork ? 77 : 1464393445 },
      run_attempt: 1,
      status: cancelled ? "completed" : "in_progress",
      conclusion: cancelled ? "cancelled" : null,
      html_url: `https://github.com/octo/field-notes/actions/runs/${run.id}`,
      created_at: run.created,
      run_started_at: run.created,
      updated_at: ENDED,
    }),
    page: (runs) => ({ total_count: runs.length, workflow_runs: runs }),
    forge: (fetcher) =>
      new GitHubForge(
        { kind: "github", host: "github.com", ...REPO },
        {
          token: async () => "key",
          apiBaseUrl: "https://host.test",
          fetch: fetcher,
        },
      ),
  },
  {
    name: "GitLab",
    one: (id) => `/projects/octo%2Ffield-notes/pipelines/${id}`,
    repo: "/projects/octo%2Ffield-notes",
    defaultBranch: { default_branch: "main" },
    list: "/projects/octo%2Ffield-notes/pipelines",
    json: (run, cancelled) => ({
      id: run.id,
      sha: "a".repeat(40),
      ref: run.branch ?? BRANCH,
      status: cancelled ? "canceled" : "running",
      source: run.other ? "schedule" : run.byHand ? "api" : "push",
      web_url: `https://gitlab.com/octo/field-notes/-/pipelines/${run.id}`,
      created_at: run.created,
      started_at: run.created,
      finished_at: cancelled ? ENDED : null,
    }),
    page: (runs) => runs,
    forge: (fetcher) =>
      new GitLabForge(
        { kind: "gitlab", host: "gitlab.com", ...REPO },
        {
          token: async () => "key",
          apiBaseUrl: "https://host.test",
          fetch: fetcher,
        },
      ),
  },
  {
    name: "Bitbucket",
    one: (id) => `/repositories/octo/field-notes/pipelines/${id}`,
    repo: "/repositories/octo/field-notes",
    defaultBranch: { mainbranch: { name: "main" } },
    list: "/repositories/octo/field-notes/pipelines",
    json: (run, cancelled) => ({
      uuid: `{${run.id}}`,
      build_number: run.id,
      state: cancelled
        ? { name: "COMPLETED", result: { name: "STOPPED" } }
        : { name: "IN_PROGRESS", stage: { name: "RUNNING" } },
      target: {
        type: "pipeline_ref_target",
        ref_type: "branch",
        ref_name: run.branch ?? BRANCH,
        commit: { hash: "a".repeat(40) },
        selector: run.other
          ? { type: "custom", pattern: "nightly" }
          : { type: "branches", pattern: "inf/*" },
      },
      trigger: {
        type: run.byHand ? "pipeline_trigger_manual" : "pipeline_trigger_push",
      },
      created_on: run.created,
      completed_on: cancelled ? ENDED : null,
    }),
    page: (runs) => ({ values: runs }),
    forge: (fetcher) =>
      new BitbucketForge(
        { kind: "bitbucket", host: "bitbucket.org", ...REPO },
        {
          token: async () => "key",
          apiBaseUrl: "https://host.test",
          fetch: fetcher,
        },
      ),
  },
];

const CANCELLED: Listed = { id: 57, created: STARTED };

function newerRun(
  host: Host,
  others: Listed[],
  listStatus = 200,
  cancelled: Listed = CANCELLED,
  repoStatus = 200,
) {
  const fetcher = (async (input: RequestInfo | URL) => {
    const { pathname } = new URL(String(input instanceof Request ? input.url : input));
    if (pathname === host.one(57)) return Response.json(host.json(cancelled, true));
    if (pathname === host.repo && repoStatus === 200) return Response.json(host.defaultBranch);
    if (pathname === host.list && listStatus === 200)
      return Response.json(
        host.page([...others, cancelled].map((run) => host.json(run, run.id === 57))),
      );
    return Response.json({ message: "unavailable" }, { status: 503 });
  }) as typeof fetch;
  const workflows = host.forge(fetcher).workflows;
  if (!workflows) throw new Error(`${host.name} reads no workflows`);
  return workflows.newerRun(57);
}

describe.each(HOSTS)("the run that took a cancelled run's place on $name", (host) => {
  it("is the newest one of its workflow and branch", async () => {
    const newer = await newerRun(host, [
      { id: 59, created: "2026-12-25T23:01:43Z" },
      { id: 58, created: NEXT },
    ]);
    expect(newer?.id).toBe(59);
  });

  it("is none when only this run, an older one or another branch's stands there", async () => {
    expect(await newerRun(host, [])).toBeUndefined();
    expect(await newerRun(host, [{ id: 56, created: NEXT }])).toBeUndefined();
    expect(await newerRun(host, [{ id: 58, created: NEXT, branch: "main" }])).toBeUndefined();
  });

  it("is none when the newer run had gone on beside it for over ten minutes", async () => {
    const beside = { id: 58, created: "2026-12-25T22:51:27Z" };
    expect(await newerRun(host, [beside])).toBeUndefined();
    expect((await newerRun(host, [{ ...beside, created: "2026-12-25T22:51:28Z" }]))?.id).toBe(58);
  });

  it("fails, rather than answering none, when the list cannot be read", async () => {
    await expect(newerRun(host, [{ id: 58, created: NEXT }], 503)).rejects.toThrow();
  });

  it("is none for a run started by hand on the default branch, beside another such run", async () => {
    const onMain = { branch: "main", byHand: true as const };
    const mine = { ...CANCELLED, ...onMain };
    expect(await newerRun(host, [{ id: 58, created: NEXT, ...onMain }], 200, mine)).toBeUndefined();
  });

  it("follows a run started by hand on the task's own branch, and a push's run on the default branch", async () => {
    const own = { ...CANCELLED, byHand: true as const };
    const next = { id: 58, created: NEXT, byHand: true as const };
    expect((await newerRun(host, [next], 200, own))?.id).toBe(58);
    const pushed = { ...CANCELLED, branch: "main" };
    expect(
      (await newerRun(host, [{ id: 58, created: NEXT, branch: "main" }], 200, pushed))?.id,
    ).toBe(58);
  });

  it("fails when the default branch cannot be read for a run started by hand", async () => {
    const mine = { ...CANCELLED, branch: "main", byHand: true as const };
    const next = {
      id: 58,
      created: NEXT,
      branch: "main",
      byHand: true as const,
    };
    await expect(newerRun(host, [next], 200, mine, 503)).rejects.toThrow();
  });
});

it("leaves out a fork's branch of the same name on GitHub", async () => {
  const [github] = HOSTS as [Host];
  expect(await newerRun(github, [{ id: 58, created: NEXT, fork: true }])).toBeUndefined();
});

it.each(HOSTS.slice(1))("leaves out a run of another kind on $name", async (host) => {
  expect(await newerRun(host, [{ id: 58, created: NEXT, other: true }])).toBeUndefined();
});
