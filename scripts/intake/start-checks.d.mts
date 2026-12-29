/** What both rules ask of a pull request and of GitHub's machines. */
export type SharedFacts = {
  on: boolean;
  open: boolean;
  outside: boolean;
  toMain: boolean;
  accepted: boolean;
  draft: boolean;
  /** Whether a batch or release of the project's own is on its way or running. */
  busy: boolean;
  /** Other outside versions whose runs have not ended. */
  othersRunning: number;
  /** Whether one of those is the same author's. */
  authorRunning: boolean;
};
export type StartFacts = SharedFacts & {
  pass: "passed" | "withdrawn" | "none";
  required: boolean;
  filesComplete: boolean;
  changesGitHub: boolean;
  sharedHead: boolean;
  /** Runs waiting to be allowed on the newest version. */
  waiting: number;
  /** Other outside versions whose checks started in the last 24 hours. */
  startedToday: number;
};
export type RerunFacts = SharedFacts & {
  askedForChanges: boolean;
  unfinished: boolean;
  conclusion: string | null;
  attempt: number;
  onlyMainFails: boolean;
};
export const AT_ONCE: number;
export const A_DAY: number;
export const RERUNS: number;
/** The hidden last line of a review's comment that passes one exact version. */
export function passMark(sha: string): string;
/** The version a comment passes, or null. */
export function readPass(body: string | null | undefined): string | null;
/** Why a version's waiting runs may not start, or null when they may. */
export function startVerdict(facts: StartFacts): string | null;
/** Why one ended run may not run its failed and cancelled jobs again, or null when it may. */
export function rerunVerdict(facts: RerunFacts): string | null;
/** Runs until nothing waits for room and no run it started is still going. */
export function startChecks(script: {
  github: unknown;
  context: unknown;
  core: {
    info(text: string): void;
    setFailed(why: string): void;
    summary: { addRaw(text: string): unknown; write(): Promise<unknown> };
  };
  pullNumber?: string;
  now?: () => number;
  pause?: (ms: number) => Promise<void>;
}): Promise<void>;
