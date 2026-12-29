import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { requestMark } from "../.github/actions/replace-older-request/request-mark.mjs";
import type { RequestJob } from "./affected-phone.ts";
import type { PhoneJob } from "./phone-test-plan.ts";

/**
 * DOP-543's free fix (the captain's pick "Free fix and a fourth Mac"): a newer phone request on a branch replaces one
 * for an older version of it that differs only in `base` or `last_pass`, which the replace-older-request action keeps,
 * since its mark names both. Two such requests may choose different parts, so this compares what each one's chooser
 * dealt, and the older one ends only when the newer one runs all of it (docs/testing.md, "What a task branch requests").
 */
export type PhoneRequest = {
  run: number;
  /** The version it checks. */
  head: string;
  /** Its branch and every input but the ones `COMPARISON` and the step's `LEAVE_OUT` name. */
  mark: string;
  /** The version whose pass it counts on, so it leaves out the parts nothing reached since. */
  lastPass: string;
  /** What its chooser dealt; empty while its choice is unread. */
  jobs: readonly RequestJob[];
};

const COMPARISON = "base last_pass";

const holds = (wider: readonly string[] = [], narrower: readonly string[] = []) =>
  narrower.every((each) => wider.includes(each));

/** A pass that names `tests` runs them in its part's place, so only a pass of the whole part or of all of them covers it. */
const coversPass = (newer: PhoneJob, older: PhoneJob) =>
  newer.device === older.device && newer.part === older.part && newer.round === older.round &&
  (!newer.tests || (older.tests !== undefined && holds(newer.tests, older.tests))) && holds(newer.tools, older.tools);

/** Whether `newer` runs every pass and package test `older` runs. A request that runs any pass runs every package test. */
export function coversRequest(newer: readonly RequestJob[], older: readonly RequestJob[]): boolean {
  const passes = newer.flatMap((job) => job.passes);
  const packageTests = newer.flatMap((job) => job.packageTests ?? []);
  return older.every((job) =>
    job.passes.every((pass) => passes.some((each) => coversPass(each, pass))) &&
    (passes.length > 0 || holds(packageTests, job.packageTests)));
}

/**
 * The runs among a branch's `live` requests that a newer one replaces, oldest first. A request that dealt no job takes
 * no phone Mac and may be the pass a later one counts on, so it stays, as does one whose version a newer request that
 * stays names as its last pass.
 */
export function replacedRequests(live: readonly PhoneRequest[]): { run: number; by: number }[] {
  const staying: PhoneRequest[] = [];
  const replaced: { run: number; by: number }[] = [];
  for (const request of live.toSorted((a, b) => b.run - a.run)) {
    const by = request.jobs.length && !staying.some((newer) => newer.lastPass === request.head)
      ? staying.find((newer) => newer.head !== request.head && newer.mark === request.mark &&
          coversRequest(newer.jobs, request.jobs))
      : undefined;
    if (by) replaced.unshift({ run: request.run, by: by.run });
    else staying.push(request);
  }
  return replaced;
}

type Run = { id: number; head_sha: string; status: string; run_attempt: number };
type Artifact = { id: number; name: string };
type Placement = { since?: string; jobs?: RequestJob[] };
type Request = { ref: string; inputs: Record<string, unknown> };

/** The repository's API as the step reads it: a path's JSON, an artifact's one JSON file, and a run's cancel. */
export type PhoneRuns = {
  read: <T>(path: string) => Promise<T>;
  artifact: <T>(id: number) => Promise<T>;
  cancel: (run: number) => Promise<void>;
};

const PAGE = 100;

async function readRequest(run: Run, leaveOut: string, { read, artifact }: PhoneRuns): Promise<PhoneRequest | undefined> {
  const artifacts: Artifact[] = [];
  for (let page = 1; artifacts.length === (page - 1) * PAGE; page++)
    artifacts.push(...(await read<{ artifacts: Artifact[] }>(`/actions/runs/${run.id}/artifacts?per_page=${PAGE}&page=${page}`)).artifacts);
  const request = artifacts.find((each) => each.name.startsWith("phone-request-"));
  if (!request) return undefined;
  const choice = artifacts.find((each) => each.name === "phone-placement");
  const { ref, inputs } = await artifact<Request>(request.id);
  const placement = choice ? await artifact<Placement>(choice.id) : {};
  return {
    run: run.id, head: run.head_sha, mark: requestMark("phone", ref, inputs, `${leaveOut} ${COMPARISON}`),
    lastPass: placement.since ?? String(inputs.last_pass ?? ""), jobs: placement.jobs ?? [],
  };
}

/** What the step runs: reads the branch's live first-attempt requests and cancels each one a newer one replaces. */
export async function replaceOlderVersions(
  env: Readonly<Record<string, string | undefined>>,
  runs: PhoneRuns,
): Promise<{ run: number; by: number }[]> {
  const query = new URLSearchParams({ branch: env.BRANCH ?? "", event: "workflow_dispatch", per_page: String(PAGE) });
  const { workflow_runs } = await runs.read<{ workflow_runs: Run[] }>(`/actions/workflows/phone.yml/runs?${query}`);
  // A rerun keeps its place, as in the replace-older-request action.
  const live = workflow_runs.filter((run) => run.status !== "completed" && run.run_attempt === 1);
  const requests = await Promise.all(live.map((run) => readRequest(run, env.LEAVE_OUT ?? "", runs)));
  const replaced = replacedRequests(requests.filter((request) => request !== undefined));
  // This run, when a newer request replaces it, cancels itself last.
  const own = Number(env.GITHUB_RUN_ID);
  replaced.sort((a, b) => Number(a.run === own) - Number(b.run === own));
  for (const { run } of replaced) await runs.cancel(run);
  return replaced;
}

async function main(): Promise<void> {
  const env = process.env;
  const api = `${env.GITHUB_API_URL || "https://api.github.com"}/repos/${env.GITHUB_REPOSITORY}`;
  const ask = async (path: string, method = "GET") => {
    const answer = await fetch(`${api}${path}`, {
      method,
      headers: { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", Authorization: `Bearer ${env.RUNS_TOKEN}` },
      signal: AbortSignal.timeout(30_000),
    });
    // A run that ended between the reading and the cancel answers 409.
    if (!answer.ok && !(method === "POST" && answer.status === 409)) throw new Error(`GitHub answered ${answer.status} for ${path}`);
    return answer;
  };
  const folder = mkdtempSync(join(tmpdir(), "phone-older-version-"));
  try {
    const replaced = await replaceOlderVersions(env, {
      read: async <T>(path: string) => (await (await ask(path)).json()) as T,
      artifact: async <T>(id: number) => {
        const zip = join(folder, `${id}.zip`);
        writeFileSync(zip, Buffer.from(await (await ask(`/actions/artifacts/${id}/zip`)).arrayBuffer()));
        return JSON.parse(execFileSync("unzip", ["-p", zip], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })) as T;
      },
      cancel: async (run) => {
        console.log(`Cancelling run ${run}.`);
        await ask(`/actions/runs/${run}/cancel`, "POST");
      },
    });
    const lines = replaced.map(({ run, by }) => `Run ${run} checks an older version, and run ${by} runs every part it would, so it is cancelled.`);
    const words = lines.length ? lines.join("\n\n") : "No request for an older version of this branch is covered by a newer one.";
    console.log(words);
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${words}\n`);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
