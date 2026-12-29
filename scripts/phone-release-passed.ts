/**
 * A phone release's memory of its own phone checks (docs/ios.md, "TestFlight releases"): the upload job refuses every
 * rerun, so another try at a commit is a new run, which reads here whether an earlier run already passed them all.
 *
 *   GITHUB_REPOSITORY=<owner/name> SOURCE_COMMIT=<id> RUNS_TOKEN=<token> node scripts/phone-release-passed.ts
 *
 * Prints that run's id, or nothing, which leaves the checks to run.
 */
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { legacyJobName } from "./ci-job-names.mjs";
import type { Run } from "./phone-order.ts";

type Job = { name: string; conclusion: string | null };

/** The phone check jobs a release's call dealt, by each one's place among them. */
export function dealtPhoneJobs<J extends Job>(jobs: readonly J[]): { job: J; place: number; of: number }[] {
  return jobs.flatMap((job) => {
    const deal = /^Phone checks \/ Phone checks \(job (\d+) of (\d+)/.exec(legacyJobName(job.name));
    return deal ? [{ job, place: Number(deal[1]), of: Number(deal[2]) }] : [];
  });
}

/** How many jobs the check was dealt, when these are every one of them once; otherwise 0. */
export function wholeDeal(dealt: readonly { place: number; of: number }[]): number {
  const of = dealt[0]?.of ?? 0;
  const places = new Set(dealt.map((each) => each.place));
  const whole = dealt.length === of && places.size === of
    && dealt.every((each) => each.of === of && each.place >= 1 && each.place <= of);
  return whole ? of : 0;
}

/**
 * The first of these runs that built `source` and whose jobs hold a whole deal that passed. `jobsOf` gives each job's
 * newest attempt, so a failed job rerun to a pass counts. A run's own conclusion is not read: the run whose checks
 * passed is usually one that failed afterwards. Passes spread across runs never add up to one.
 */
export async function passedPhoneRun(
  runs: readonly Run[],
  jobsOf: (run: Run) => Promise<readonly Job[]>,
  source: string,
): Promise<Run | undefined> {
  for (const run of runs) {
    if (run.head_sha !== source) continue;
    const dealt = dealtPhoneJobs(await jobsOf(run));
    if (wholeDeal(dealt) && dealt.every((each) => each.job.conclusion === "success")) return run;
  }
  return undefined;
}

async function main() {
  const { GITHUB_REPOSITORY: repo, SOURCE_COMMIT: source, RUNS_TOKEN: token, GITHUB_STEP_SUMMARY: summary } = process.env;
  if (!repo || !source || !token) return;
  const api = `${process.env.GITHUB_API_URL || "https://api.github.com"}/repos/${repo}/actions`;
  const read = async <T>(path: string): Promise<T> => {
    const response = await fetch(`${api}${path}`, {
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${path}`);
    return (await response.json()) as T;
  };
  // An unread record is no pass: the checks run again, which costs time and risks nothing.
  try {
    const { workflow_runs } = await read<{ workflow_runs: Run[] }>(
      `/workflows/ios-release.yml/runs?branch=main&event=workflow_dispatch&head_sha=${source}&per_page=100`,
    );
    const passed = await passedPhoneRun(
      workflow_runs,
      async (run) => (await read<{ jobs: (Job & { id: number })[] }>(`/runs/${run.id}/jobs?per_page=100`)).jobs,
      source,
    );
    if (!passed) return;
    console.log(passed.id);
    if (summary) appendFileSync(summary, `The phone checks already passed on ${source} in TestFlight run ${passed.id}, so none run again.\n`);
  } catch (error) {
    console.error(`::warning::Earlier phone checks could not be read, so every one runs: ${error instanceof Error ? error.message : String(error)}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
