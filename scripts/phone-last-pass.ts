import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkJobFailures, type RunJob } from "./phone-request-jobs.ts";

/**
 * Fix 4 of the daily velocity review (the captain's "After a pass, let a phone request find its last pass itself"): an
 * affected phone request on a branch that names no `last_pass` takes the version of the branch's newest affected request
 * that passed, so only the change's own edits since it choose its parts (docs/testing.md, "The phone check on request").
 * `phone.yml`'s `run-name` gives exactly such a request this title; any other run on the branch, one of named parts,
 * one device, wait clocks or tools, keeps the workflow's own name and is never taken as a pass.
 */
export const AFFECTED_REQUEST_TITLE = "phone · affected request";

export type PhoneRun = { id: number; head_sha: string; display_title: string; status: string; conclusion: string | null };

/**
 * The version of the newest passing affected request among `runs` that started before the run `current`, so a full
 * rerun of a request finds the pass its first attempt found. Undefined when none passed, which leaves the whole change
 * compared. With `named`, a request's own last pass, only a run of that version counts.
 */
export function lastPass(runs: readonly PhoneRun[], current: number, named?: string): { commit: string; run: number } | undefined {
  const passed = runs
    .filter((run) => run.id < current && (!named || run.head_sha === named) && run.display_title === AFFECTED_REQUEST_TITLE && run.status === "completed" &&
      run.conclusion === "success" && /^[0-9a-f]{40}$/.test(run.head_sha))
    .sort((a, b) => b.id - a.id)[0];
  return passed && { commit: passed.head_sha, run: passed.id };
}

/** The titles `phone.yml`'s `run-name` gives a request of no named parts on every device, or on one, or of every part;
 * the repeat guard reads the same pair (scripts/phone-repeat-request.ts). */
export const NO_PARTS_REQUEST_TITLES = [AFFECTED_REQUEST_TITLE, "phone · whole request"] as const;

/**
 * Fix 2 of the phone queue review (the captain's "a request after a failed one keeps the parts that passed, when edits
 * since reach none of them"): the newest request of no named parts among `runs` that started before the run `current`,
 * when it ended in a failure; undefined when the newest one passed or none is found. A cancelled run is passed over,
 * as the repeat guard passes it over, since a newer request replaced it before it ended, and so is a run that failed
 * only in a request job, such as the repeat guard's refusal, which ran no part and kept no passes, so the failure before
 * it keeps its passes. `readJobs` reads a failed run's jobs, at most a few runs.
 */
export async function lastFailure(
  runs: readonly PhoneRun[],
  current: number,
  readJobs: (run: number) => Promise<readonly RunJob[]>,
): Promise<{ commit: string; run: number } | undefined> {
  const titles: readonly string[] = NO_PARTS_REQUEST_TITLES;
  const decided = runs
    .filter((run) => run.id < current && titles.includes(run.display_title) && run.status === "completed" &&
      run.conclusion !== "cancelled" && run.conclusion !== "skipped")
    .sort((a, b) => b.id - a.id);
  let reads = 0;
  for (const run of decided) {
    if (!["failure", "timed_out"].includes(run.conclusion ?? "") || !/^[0-9a-f]{40}$/.test(run.head_sha)) return undefined;
    if (++reads > MAX_FAILED_READS) return undefined;
    if (checkJobFailures("phone", await readJobs(run.id)).length) return { commit: run.head_sha, run: run.id };
  }
  return undefined;
}

const MAX_FAILED_READS = 5;

// The request job waits on this read before a phone Mac is taken, so it ends within this many seconds.
const DEADLINE_MS = 20_000;

async function main(): Promise<void> {
  const env = process.env;
  const summary = (line: string) => { if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${line}\n`); };
  // A request of every part, or of named parts, compares nothing, and an explicit full request opts out this way.
  if (env.AFFECTED !== "true" || env.REQUESTED_PARTS) { console.log("commit="); return; }
  const api = env.GITHUB_API_URL || "https://api.github.com";
  const read = async (status: string) => {
    const query = new URLSearchParams({ branch: env.BRANCH ?? "", event: "workflow_dispatch", status, per_page: "100" });
    const answer = await fetch(`${api}/repos/${env.GITHUB_REPOSITORY}/actions/workflows/phone.yml/runs?${query}`, {
      headers: { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", Authorization: `Bearer ${env.RUNS_TOKEN}` },
      signal: AbortSignal.timeout(DEADLINE_MS),
    });
    if (!answer.ok) throw new Error(`GitHub answered ${answer.status}`);
    return ((await answer.json()) as { workflow_runs: PhoneRun[] }).workflow_runs;
  };
  const current = Number(env.GITHUB_RUN_ID);
  if (env.LAST_PASS) {
    // The named version stands whatever the record says; its run is what lets it keep a pass over worked-out files.
    console.log(`commit=${env.LAST_PASS}`);
    try {
      console.log(`run=${lastPass(await read("success"), current, env.LAST_PASS)?.run ?? ""}`);
    } catch (error) {
      console.error(`::warning title=Last pass's run unread::Could not read this branch's phone runs (${(error as Error).message}), so files worked out from merged code count as edited.`);
    }
    return;
  }
  const [passes, completed] = await Promise.allSettled([read("success"), read("completed")]);
  let found: ReturnType<typeof lastPass>;
  if (passes.status === "fulfilled") found = lastPass(passes.value, current);
  // An unread record finds no pass, so the whole change is compared, as before a pass.
  else console.error(`::warning title=Last pass unread::Could not read this branch's phone runs (${(passes.reason as Error).message}), so the whole change is compared.`);
  const readJobs = async (run: number) => {
    const answer = await fetch(`${api}/repos/${env.GITHUB_REPOSITORY}/actions/runs/${run}/jobs?filter=latest&per_page=100`, {
      headers: { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", Authorization: `Bearer ${env.RUNS_TOKEN}` },
      signal: AbortSignal.timeout(DEADLINE_MS),
    });
    if (!answer.ok) throw new Error(`GitHub answered ${answer.status} for run ${run}'s jobs`);
    return ((await answer.json()) as { jobs: RunJob[] }).jobs;
  };
  // An unread record finds no failed request, so every pass of the selection runs.
  let failed: Awaited<ReturnType<typeof lastFailure>>;
  let unread = completed.status === "rejected" ? (completed.reason as Error).message : "";
  if (completed.status === "fulfilled") {
    try {
      failed = await lastFailure(completed.value, current, readJobs);
    } catch (error) {
      unread = (error as Error).message;
    }
  }
  if (unread) console.error(`::warning title=Failed request unread::Could not read this branch's completed phone runs (${unread}), so no earlier pass is kept.`);
  if (passes.status === "fulfilled") summary(found
    ? `Last pass found on the branch: ${found.commit}, run ${found.run}.`
    : "No affected request passed on this branch before; the whole change is compared.");
  if (failed) summary(`The branch's newest request failed: run ${failed.run} at ${failed.commit}; the passes it kept or passed are kept where the change's own edits since then reach none of their parts.`);
  console.log(`commit=${found?.commit ?? ""}`);
  console.log(`run=${found?.run ?? ""}`);
  console.log(`failed=${failed?.commit ?? ""}`);
  console.log(`failed_run=${failed?.run ?? ""}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
