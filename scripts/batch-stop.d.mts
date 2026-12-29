/** A job read only by its name and outcome, as GitHub lists a run's jobs. */
export type StopJob = { name: string; status: string; conclusion: string | null };
/** How the code checks' job name ends, at every level of a batch run's names. */
export const CODE_CHECKS: string;
/** How the watch job's own name ends. */
export const WATCH: string;
/** What a confirm job's name holds. */
export const CONFIRM: string;
/** What the last check job's name holds. */
export const PASSED: string;
/** What one reading of the run's jobs says of the code checks. */
export function codeChecksState(jobs: readonly StopJob[]): "failed" | "passed" | "running" | "absent";
/** What failed in the code checks, in words: each failed job's last name part and its failed steps. */
export function codeChecksFailure(
  jobs: readonly (StopJob & { steps?: readonly { name: string; conclusion: string | null }[] })[],
): string;
/** The test files a confirm's log says failed again, or none when no round failed or ran. */
export function confirmedAgain(log: string): string[];
/** The names of the step a job confirms its own failed test files in. */
export const JOB_CONFIRM_STEPS: readonly string[];
/** What a job's own confirm answered, or null when it ran none. */
export function ownConfirm(job: {
  steps?: readonly { name: string; conclusion?: string | null }[];
}): "passed" | "failed" | null;
/** The failed jobs of one reading whose confirm failed. */
export function failedConfirms<Job extends StopJob>(jobs: readonly Job[]): Job[];
/** Whether every job but the watch ended: `ended` with the last check job among them, `quiet` without it. */
export function runState(jobs: readonly StopJob[]): "running" | "quiet" | "ended";
/** What a rule found: the kind of stop, what failed in words, and its notice with jobs left to cancel and without. */
export type Stop = { kind: string; failed: string; notice: string; idle: string };
/** A watch's rule: when it stops, which jobs its stop cancels, when the run ended, and what it says when nothing stopped. */
export type StopRule = {
  stop(jobs: readonly (StopJob & { id?: number; completed_at?: string | null })[], read: unknown): Promise<Stop | null>;
  stops(kind: string, job: StopJob): boolean;
  state(jobs: readonly (StopJob & { id?: number; steps?: readonly { name: string }[] })[], read: ReadonlySet<number>): "running" | "quiet" | "ended";
  none: string;
};
/** The merge batch's rule: failed code checks, or a confirm that failed again. */
export const batch: StopRule;
/** What a cut's stop job's name holds. */
export const STOP_CUT: string;
/** How a cut's upload job's name ends, a publishing run's and a rehearsal's. */
export const UPLOAD: readonly string[];
/** How the name of release.yml's `published` job ends, which fails a run that published nothing with no job failed. */
export const NOTHING_PUBLISHED: string;
/** How the names of the cut's jobs that no stop enters end, beside the watch, its stops and the upload. */
export const CUT_UNSTOPPED: readonly string[];
/** What a second try's own name leads with, before its first try's. */
export const SECOND_TRY: string;
/** A check an alpha cut tries twice: its first try's own name, and a Linux check's matrix row. */
export type SecondTry = { name: string; system?: string; runner?: string; image?: string; label?: string };
/** The checks an alpha cut tries a second time on a new machine, by the call that runs both. */
export const SECOND_TRIES: Readonly<
  Record<"linux-x64" | "linux-arm64" | "mac-installer" | "mac-update", readonly SecondTry[]>
>;
/** The cut's failed jobs in one reading, the first to end first, by their last name part; with `secondTries`, no first try. */
export function cutFailures(
  jobs: readonly (StopJob & { completed_at?: string | null })[],
  secondTries?: boolean,
): string[];
/** Whether every job of a cut before its upload ended: `ended` once the upload or the `published` job is listed. */
export function cutState(jobs: readonly StopJob[]): "running" | "quiet" | "ended";
/** A cut's rule: the first job that failed or timed out. */
export const cut: StopRule;
/** An alpha cut's rule, a rehearsal's too: as `cut`, after the second try of a check that has one. */
export const alphaCut: StopRule;
/** The watch job: writes the output `stop`, the rule's kind of stop or `none`, and `failed` and `running` on a stop. */
export function watch(script: {
  github: unknown;
  context: unknown;
  core: unknown;
  everySeconds?: number;
  rule?: StopRule;
}): Promise<void>;
