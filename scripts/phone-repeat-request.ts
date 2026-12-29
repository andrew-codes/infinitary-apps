import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { requestMark } from "../.github/actions/replace-older-request/request-mark.mjs";
import { NO_PARTS_REQUEST_TITLES } from "./phone-last-pass.ts";
import { checkJobFailures, type RunJob } from "./phone-request-jobs.ts";

/**
 * Fix 4 of the Dec 22 daily velocity review (the captain's pick "Repo rule: phone requests refuse a repeat whole
 * request after a failure"): on a `tmp/` branch, a phone or Android request of no named parts is refused when the
 * branch's newest such request failed in its check jobs, since a retry after a repair names only the failed part and
 * device, and one with nothing to repair reruns the failed jobs (docs/testing.md, "A retry after a failed phone
 * request"). A task's own branch keeps its whole run at each final version, so this rule reads `tmp/` branches alone;
 * `sameHeadRefusal` reads every branch but main.
 *
 * `run-name` in each workflow gives a request of no named parts one of these titles, so one list of the branch's runs
 * finds them; a request of named parts, wait clocks, tools or the build alone keeps the workflow's own name.
 */
export const WHOLE_REQUEST_TITLES = {
  phone: NO_PARTS_REQUEST_TITLES,
  android: ["android · affected request", "android · whole request"],
} as const;

export type Check = keyof typeof WHOLE_REQUEST_TITLES;

export type RequestRun = {
  id: number;
  head_sha: string;
  display_title: string;
  status: string;
  conclusion: string | null;
  html_url?: string;
};
export type { RunJob };
/**
 * Why a request is refused: `tmp-failure` when a `tmp/` branch's newest whole request failed, at any version, and
 * `same-head` when an earlier request of the same inputs already checked this version, passed (no `failed` jobs) or
 * failed.
 */
export type Refusal = { rule: "tmp-failure" | "same-head"; run: RequestRun; failed: RunJob[] };

const FAILED = new Set(["failure", "timed_out"]);

/**
 * The newest of `candidates` that passed or failed in a check job, with those failed jobs. Cancelled runs and runs
 * that failed only in a request job are passed over, so a refused repeat leaves the earlier result in force.
 */
async function newestDecided(
  check: Check,
  candidates: readonly RequestRun[],
  readJobs: (run: number) => Promise<readonly RunJob[]>,
): Promise<{ run: RequestRun; failed: RunJob[] } | undefined> {
  for (const run of [...candidates].sort((a, b) => b.id - a.id)) {
    if (run.conclusion === "success") return { run, failed: [] };
    if (!FAILED.has(run.conclusion ?? "")) continue;
    const failed = checkJobFailures(check, await readJobs(run.id));
    if (failed.length) return { run, failed };
  }
  return undefined;
}

const earlierWhole = (check: Check, runs: readonly RequestRun[], current: number) => {
  const titles: readonly string[] = WHOLE_REQUEST_TITLES[check];
  return runs.filter((run) => run.id < current && run.status === "completed" && titles.includes(run.display_title));
};

/**
 * The `tmp/` rule: the newest whole request among `runs` that started before the run `current` and ended in a pass or
 * in a failed check job, a refusal when it failed and undefined when it passed or none is found.
 */
export async function repeatRefusal(
  check: Check,
  runs: readonly RequestRun[],
  current: number,
  readJobs: (run: number) => Promise<readonly RunJob[]>,
): Promise<Refusal | undefined> {
  const decided = await newestDecided(check, earlierWhole(check, runs, current), readJobs);
  return decided?.failed.length ? { rule: "tmp-failure", ...decided } : undefined;
}

/**
 * Fix 3 of the Dec 23 daily velocity review (the captain's pick "Repo rule: refuse a same-head whole phone request on
 * any branch"): on every branch but main, a whole request is refused when an earlier whole request of the branch at
 * the same version (`head`) with the same inputs passed or failed in a check job, since a pass is already that
 * version's proof and a failure is retried by rerunning its failed jobs (docs/testing.md, "A retry after a failed
 * phone request"). `marked` lists the runs holding this request's mark (request-mark.mjs), which names its branch and
 * inputs; it is read only when an earlier whole request at this version exists.
 */
export async function sameHeadRefusal(
  check: Check,
  runs: readonly RequestRun[],
  current: number,
  head: string,
  marked: () => Promise<ReadonlySet<number>>,
  readJobs: (run: number) => Promise<readonly RunJob[]>,
): Promise<Refusal | undefined> {
  const atHead = earlierWhole(check, runs, current).filter((run) => run.head_sha === head);
  if (!atHead.length) return undefined;
  const same = await marked();
  const decided = await newestDecided(check, atHead.filter((run) => same.has(run.id)), readJobs);
  return decided ? { rule: "same-head", ...decided } : undefined;
}

const SHOWN_JOBS = 4;

/** The refusal's words: the earlier run and its failed jobs, then the retries the rule allows. */
export function refusalLines(check: Check, refusal: Refusal, repository: string): string[] {
  const { run, failed } = refusal;
  const version = run.head_sha.slice(0, 10);
  const shown = failed.slice(0, SHOWN_JOBS).map((job) => job.name).join("; ");
  const named = failed.length > SHOWN_JOBS ? `${shown}; and ${failed.length - SHOWN_JOBS} more jobs` : shown;
  const retry = check === "phone"
    ? '`{"parts":"<the failed part>","device":"<the device it failed on>"}`'
    : '`{"parts":"<the failed part>"}`';
  const rerun = `POST /repos/${repository}/actions/runs/${run.id}/rerun-failed-jobs`;
  if (refusal.rule === "same-head" && !failed.length)
    return [
      `This branch's whole ${check} request run ${run.id} already passed ${version} with the same inputs, so it is this version's proof and nothing runs again.`,
      "Request the check again only at a new version (docs/testing.md, \"What a task branch requests\").",
    ];
  if (refusal.rule === "same-head")
    return [
      `This branch's whole ${check} request run ${run.id} already checked ${version} with the same inputs and failed in: ${named}.`,
      `With nothing to repair, rerun that run's failed jobs, which runs only the parts that did not pass: ${rerun}.`,
      `To look into one part at this version, request only it with ${retry}; its job log names the part.`,
      "A whole request runs again only at a new version (docs/testing.md, \"A retry after a failed phone request\").",
    ];
  return [
    `This tmp/ branch's last whole ${check} request, run ${run.id} at ${version}, failed in: ${named}.`,
    `After a repair, request only the failed part with ${retry}; its job log names the part.`,
    `With nothing to repair, rerun that run's failed jobs: ${rerun}.`,
    "The whole selection runs once at the final version on the task's own branch (docs/testing.md, \"A retry after a failed phone request\").",
  ];
}

// The request job waits on these reads before a phone Mac or an emulator is taken, so they end within this many seconds.
const DEADLINE_MS = 20_000;
const MAX_FAILED_READS = 5;

/**
 * What the guard step reads of its run: GitHub's `GITHUB_REF`, `GITHUB_SHA` and `GITHUB_RUN_ID`, and the step's
 * `BRANCH`, `SELECTION` and `LEAVE_OUT` (phone.yml, android.yml).
 */
export type GuardEnv = Readonly<Record<string, string | undefined>>;

/**
 * The guard as the step runs it, `read` answering a GitHub API path under the repository: the same-head rule on every
 * branch the step runs on, then the `tmp/` rule on a `tmp/` branch.
 */
export async function guardRequest(
  check: Check,
  env: GuardEnv,
  read: <T>(path: string) => Promise<T>,
): Promise<Refusal | undefined> {
  const query = new URLSearchParams({ branch: env.BRANCH ?? "", event: "workflow_dispatch", per_page: "100" });
  const { workflow_runs } = await read<{ workflow_runs: RequestRun[] }>(`/actions/workflows/${check}.yml/runs?${query}`);
  let reads = 0;
  const readJobs = async (run: number) => {
    if (++reads > MAX_FAILED_READS) return [];
    return (await read<{ jobs: RunJob[] }>(`/actions/runs/${run}/jobs?filter=latest&per_page=100`)).jobs;
  };
  const current = Number(env.GITHUB_RUN_ID);
  const mark = requestMark(check, env.GITHUB_REF ?? "", JSON.parse(env.SELECTION ?? "{}"), env.LEAVE_OUT);
  const marked = async () => {
    const marks = new URLSearchParams({ name: mark, per_page: "100" });
    const { artifacts } = await read<{ artifacts: { workflow_run?: { id?: number } }[] }>(`/actions/artifacts?${marks}`);
    return new Set(artifacts.map((artifact) => artifact.workflow_run?.id ?? 0));
  };
  const sameHead = await sameHeadRefusal(check, workflow_runs, current, env.GITHUB_SHA ?? "", marked, readJobs);
  if (sameHead || !(env.BRANCH ?? "").startsWith("tmp/")) return sameHead;
  return repeatRefusal(check, workflow_runs, current, readJobs);
}

async function main(): Promise<void> {
  const env = process.env;
  const check = env.CHECK as Check;
  if (!(check in WHOLE_REQUEST_TITLES)) throw new Error(`Unknown check: ${env.CHECK}`);
  const api = env.GITHUB_API_URL || "https://api.github.com";
  const repository = env.GITHUB_REPOSITORY ?? "";
  const signal = AbortSignal.timeout(DEADLINE_MS);
  const read = async <T>(path: string): Promise<T> => {
    const answer = await fetch(`${api}/repos/${repository}${path}`, {
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(env.RUNS_TOKEN ? { Authorization: `Bearer ${env.RUNS_TOKEN}` } : {}),
      },
      signal,
    });
    if (!answer.ok) throw new Error(`GitHub answered ${answer.status} for ${path}`);
    return (await answer.json()) as T;
  };
  let refusal: Refusal | undefined;
  try {
    refusal = await guardRequest(check, env, read);
  } catch (error) {
    // An unread record refuses nothing: the request runs, as it did before this guard.
    console.log(`::warning title=Earlier requests unread::Could not read this branch's ${check} runs (${(error as Error).message}), so this request runs.`);
    return;
  }
  if (!refusal) return;
  const lines = refusalLines(check, refusal, repository);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${lines.join("\n\n")}\n`);
  console.log(`::error title=Repeat whole request refused::${lines.join(" ")}`);
  process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
