import { setTimeout as sleep } from "node:timers/promises";
import { performance } from "node:perf_hooks";
import { BATCH_PULL_CHECKS, BATCH_PULL_RUN, isBatchPullRun } from "./batch-pull.mjs";

const LIVE = ["requested", "queued", "pending", "waiting", "in_progress"];
const WINDOWS = `${BATCH_PULL_CHECKS}Merge batch · Windows installer`;
const PATHS = `${BATCH_PULL_CHECKS}Merge batch · Read the Windows-relevant files`;
const BUILD = `${WINDOWS} / Merge batch · Build the Windows installer`;
const FRESH = `${WINDOWS} / Merge batch · `;
const STOP = `${BATCH_PULL_CHECKS}Merge batch · Stop after `;

// GitHub can leave a run queued with no jobs for good and refuse to cancel it.
// A real batch also lists none at first: the batch runs read in December
// 2026 took at most 47 seconds, and one replacing an older version waits for that
// run's cancellation, so ten minutes leaves room for both.
const FIRST_JOB_MS = 10 * 60_000;

const ended = ({ status }) => status === "completed";
const endedWithoutSuccess = (job) => ended(job) && job.conclusion !== "success";

export function batchNeedsWindowsPlaces(run, jobs, now = Date.now()) {
  if (!LIVE.includes(run.status)) return false;
  // run_started_at is the attempt's own start; created_at stays the first attempt's.
  if (!jobs.length && now - Date.parse(run.run_started_at) >= FIRST_JOB_MS) return false;
  // The stop fan-out may cancel the build before the fresh job rows exist.
  if (
    jobs.some(
      (job) =>
        job.run_attempt === run.run_attempt &&
        job.name.startsWith(STOP) &&
        job.name.endsWith("(windows-build)") &&
        job.conclusion !== "skipped",
    )
  )
    return false;
  if (run.status !== "in_progress") return true;
  if (jobs.some((job) => job.name === WINDOWS && ended(job))) return false;
  if (jobs.some((job) => job.name === PATHS && endedWithoutSuccess(job))) return false;

  const build = jobs.find((job) => job.name === BUILD);
  if (build && endedWithoutSuccess(build)) return false;
  // GitHub's latest reading carries forward jobs not repeated on a partial
  // rerun. A fresh rebuild still needs its own two journey assignments.
  if (build && !ended(build)) return true;
  const fresh = jobs.filter(
    (job) =>
      job.name.startsWith(FRESH) &&
      job.name.endsWith(" (fresh Windows 11)") &&
      job.run_attempt >= (build?.run_attempt ?? 1),
  );
  return (
    new Set(
      fresh
        .filter((job) => ended(job) || (job.status === "in_progress" && job.runner_id > 0))
        .map(({ name }) => name),
    ).size < 2
  );
}

export async function batchesWaitingForWindows(runs, repository, readJobs) {
  const live = new Map();
  for (const run of runs) {
    if (LIVE.includes(run.status) && isBatchPullRun(run, repository)) live.set(run.id, run);
  }
  const waiting = [];
  for (const run of live.values()) {
    if (batchNeedsWindowsPlaces(run, await readJobs(run.id)))
      waiting.push(`${run.id}/${run.run_attempt}`);
  }
  return waiting;
}

const POLL_MS = 30_000;
const WAIT_MS = 34 * 60_000;

export async function waitForBatchWindows({ github, context, core }) {
  const end = performance.now() + WAIT_MS;
  const repo = context.repo;
  const repository = `${repo.owner}/${repo.repo}`;
  const actions = github.rest.actions;
  while (performance.now() < end) {
    try {
      const lists = await Promise.all(
        LIVE.map((status) =>
          github.paginate(actions.listWorkflowRuns, {
            ...repo,
            workflow_id: BATCH_PULL_RUN.split("/").at(-1),
            event: "pull_request",
            status,
            per_page: 100,
          }),
        ),
      );
      const waiting = await batchesWaitingForWindows(lists.flat(), repository, (run_id) =>
        github.paginate(actions.listJobsForWorkflowRun, {
          ...repo,
          run_id,
          filter: "latest",
          per_page: 100,
        }),
      );
      if (!waiting.length) {
        core.info(
          "No batch still needs to start a fresh Windows 11 check; entering the usual queue.",
        );
        return;
      }
      core.info(`Waiting for the fresh Windows 11 checks of batch runs ${waiting.join(", ")}.`);
    } catch (error) {
      core.warning(
        `Could not read the batch queue (${error.status ?? error.name}); will poll until the wait limit.`,
      );
    }
    const remaining = end - performance.now();
    if (remaining > 0) await sleep(Math.min(POLL_MS, remaining));
  }
  core.warning("The Windows 11 batch wait reached its time limit; entering the usual queue.");
}
