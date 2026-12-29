import type { BatchPullJob, BatchPullRun } from "./batch-pull.mjs";

type RunState = { status: string; run_attempt: number; run_started_at: string };
type Job = BatchPullJob & { run_attempt: number; runner_id: number | null };

export function batchNeedsWindowsPlaces(
  run: RunState,
  jobs: readonly Job[],
  now?: number,
): boolean;
export function batchesWaitingForWindows(
  runs: readonly (BatchPullRun & RunState & { id: number })[],
  repository: string,
  readJobs: (id: number) => Promise<readonly Job[]>,
): Promise<string[]>;
