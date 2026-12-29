/** A workflow run as GitHub lists it, read by its id, file, event, branch, state and when it was asked for. */
export type RequestedRun = {
  id: number;
  path: string;
  event: string;
  status: string;
  head_branch: string | null;
  created_at: string;
};
/** Runs git with these arguments in the project's repository and answers what it printed. */
export type Git = (args: readonly string[]) => string;

/** The checks a task branch requests by hand whose newer request replaces an older one. */
export const REQUESTED: readonly string[];
/** Whether `run` is a check requested by hand on a task's or a diagnostic branch, the only kind ended here. */
export function requestedCheck(run: RequestedRun, defaultBranch: string): boolean;
/** Whether a run still has a job waiting and none at work. */
export function onlyWaiting(jobs: readonly { status: string }[]): boolean;
/** The commit of `main` that carries the change on the branch at `head`, and when it was made, or null. */
export function landing(git: Git, main: string, head: string): { commit: string; at: number } | null;
/** The runs whose branch's change main holds, each with the commit that landed it. */
export function leftBehind<Run extends RequestedRun>(read: {
  git: Git;
  main: string;
  runs: readonly Run[];
  heads: ReadonlyMap<string, string>;
}): { run: Run; commit: string }[];
/** The workflow's step: cancels the waiting requests of merged changes and answers their ids; `dry` cancels nothing. */
export function endRequests(script: {
  github: unknown;
  context: unknown;
  core: {
    info(text: string): void;
    summary: { addRaw(text: string): { write(): Promise<unknown> } };
  };
  git: Git;
  dry?: boolean;
}): Promise<number[]>;
/** Git in an empty repository of its own in `folder` whose origin is the project at `url`. */
export function projectGit(at: { folder: string; url: string; token: string }): Git;
/** The stop a task registers with its request: cancels the run at `address` when all its unfinished jobs still wait. */
export function endRequest(address: string, gh: (args: readonly string[]) => string): string;
