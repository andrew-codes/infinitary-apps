/** A job as GitHub lists it, read by its steps. */
export type LookedJob = { steps?: readonly { name: string; conclusion?: string | null }[] };
/**
 * One check of a cut that passed only on a second look; the file and its first failure are null when its log could not
 * say. A second try on a new machine has no file, and its own page in `again`; `job` and `url` are then the first try's.
 */
export type SecondLook = { job: string; url: string; file: string | null; failure: string | null; again?: string };
type Repo = { owner: string; repo: string };
type Core = {
  info(text: string): void;
  notice(text: string): void;
  setOutput(name: string, value: string): void;
  setFailed(text: string): void;
  summary: { addRaw(text: string): { write(): Promise<unknown> } };
};
type Context = { repo: Repo; runId: number; ref: string; serverUrl: string };

/** The workflow a cut with a second look starts. */
export const SECOND_LOOK_WORKFLOW: string;
/** The step windows.yml's Windows-only tests end with once a file passed its confirm. */
export const WINDOWS_CONFIRM_STEP: string;
/** Each test file a job's log says passed only on its confirm, with its first failure as the log printed it. */
export function confirmedFiles(log: string): { file: string; failure: string }[];
/** Whether a job ran a confirm that passed, however the job itself ended. */
export function lookedTwice(job: LookedJob): boolean;
/** Every second look of a run, or with `attempt` only that attempt's own. */
export function readSecondLooks(read: Repo & { github: unknown; run: number; attempt?: number }): Promise<SecondLook[]>;
/** The second looks and second tries in one line, for the release's record; empty when there was none. */
export function recordLine(looks: readonly SecondLook[]): string;
/** What the record says when the second looks could not be read. */
export const UNREAD: string;
/** The second looks as a run's name carries them: as many as fit, then how many more. */
export function runNameChecks(looks: readonly SecondLook[], limit?: number): string;
/** The upload job's step: writes the output `record`. */
export function recordSecondLooks(script: {
  github: unknown;
  context: Pick<Context, "repo" | "runId">;
  core: Pick<Core, "info" | "setOutput">;
}): Promise<void>;
/** release.yml's second-look job: starts cut-second-look.yml when a check of this attempt passed only on a second look. */
export function startSecondLook(script: {
  github: unknown;
  context: Pick<Context, "repo" | "runId" | "ref">;
  core: Pick<Core, "info" | "notice">;
  cut: string;
  attempt: number;
}): Promise<void>;
/** cut-second-look.yml's job: names each second look of a cut's attempt, with its first failure. */
export function nameSecondLooks(script: {
  github: unknown;
  context: Pick<Context, "repo" | "serverUrl">;
  core: Pick<Core, "info" | "setFailed" | "summary">;
  cut: string;
  run: number;
  attempt: number;
}): Promise<void>;
