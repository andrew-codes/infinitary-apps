import { execFileSync } from "node:child_process";

/**
 * What the branch check's kept proofs share (scripts/journey-status.ts,
 * scripts/linux-package-status.ts, scripts/job-order-status.ts): GitHub's
 * reads and writes, and the fetch of an earlier proved version.
 */

export type Status = { context: string; state: string; description?: string | null; target_url?: string | null };
export type Run = { id: number; head_sha: string; conclusion: string | null; html_url: string };

/** The run's own token and repository, and one call of GitHub's API with them. */
export function githubApi() {
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!token || !repo) throw new Error("GITHUB_TOKEN and GITHUB_REPOSITORY name where the status goes");
  const url = `${process.env.GITHUB_API_URL ?? "https://api.github.com"}/repos/${repo}`;
  const call = async (method: string, path: string, body?: unknown): Promise<unknown> => {
    const request = () =>
      fetch(`${url}${path}`, {
        method,
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Bearer ${token}`,
          "x-github-api-version": "2022-11-28",
          ...(body ? { "content-type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    // Every call reads, or sets one status, so asking again changes nothing
    // twice. It asks again after a connection the server closed while a
    // proved version was weighed, and after a server error, which GitHub
    // answers on run lists several times a week, waiting 1, 4 and 9 seconds
    // as journeys.yml's github-script steps do.
    for (let attempt = 1; ; attempt++) {
      const response = await request().catch((error: unknown) => error);
      const failed = response instanceof Response ? response.status >= 500 : true;
      if (failed && attempt <= 3) {
        await new Promise((done) => setTimeout(done, attempt * attempt * 1000));
        continue;
      }
      if (!(response instanceof Response)) throw response;
      if (!response.ok) throw new Error(`${method} ${path} answered ${response.status}: ${await response.text()}`);
      return response.json() as Promise<unknown>;
    }
  };
  return { token, call };
}

export function statusApi(context: string, workflow: string) {
  const { token, call } = githubApi();
  return {
    token,
    status: async (sha: string) => {
      const read = (await call("GET", `/commits/${sha}/status?per_page=100`)) as { statuses?: Status[] };
      return read.statuses?.find((status) => status.context === context);
    },
    post: (sha: string, state: "success", description: string, target?: string) =>
      call("POST", `/statuses/${sha}`, {
        state,
        context,
        // GitHub refuses a description past 140 characters.
        description: description.slice(0, 140),
        ...(target ? { target_url: target } : {}),
      }),
    // The plain list, filtered here: GitHub's search by result has answered no
    // run while the plain list held passing ones (INF-850).
    passingRequests: async (branch: string) => {
      const read = (await call(
        "GET",
        `/actions/workflows/${workflow}/runs?branch=${encodeURIComponent(branch)}&event=workflow_dispatch&per_page=30`,
      )) as { workflow_runs?: Run[] };
      return (read.workflow_runs ?? []).filter((run) => run.conclusion === "success");
    },
  };
}

/** Fetch a version the branch no longer holds, such as one from before a rebase; false when GitHub no longer serves it. */
export function fetchVersion(root: string, version: string, token: string): boolean {
  const run = (args: string[], env?: NodeJS.ProcessEnv) =>
    execFileSync("git", args, { cwd: root, env, stdio: ["ignore", "ignore", "pipe"] });
  try {
    run(["cat-file", "-e", `${version}^{commit}`]);
    return true;
  } catch {
    try {
      run(["fetch", "-q", "--no-tags", "origin", version], tokenEnv(token));
      return true;
    } catch {
      return false;
    }
  }
}

/** The token rides one git command alone, never the saved config, as the branch checkout's does. */
export function tokenEnv(token: string): NodeJS.ProcessEnv {
  const auth = Buffer.from(`x-access-token:${token}`).toString("base64");
  const server = process.env.GITHUB_SERVER_URL ?? "https://github.com";
  return {
    ...process.env,
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: `http.${server}/.extraheader`,
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${auth}`,
  };
}
