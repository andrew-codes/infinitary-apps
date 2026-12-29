export type TaskAnswer = Record<string, unknown>;
/** An item a round owed nothing, the pull request that holds it, whether its review is still owed, and since when a change on it counts. */
export type Quiet = { number: number; holder: number | null; review: boolean; since: number };
/** The crew's reviews of outside pull requests: those open, and when the others ended. */
export type Reviews = { live: number[]; ended: Record<number, number> };
/** One row of the record's lists, reads, rounds, finished steps and reviews; times in milliseconds, null while a review is open. */
export type RoundRow = {
  step: "list" | "read" | "round" | "finished" | "review";
  at: number | null;
  key: string;
  goal?: string | null;
  said_at?: number | null;
  line?: string | null;
  number?: number | null;
};
export type InFlight = {
  items: number[];
  tasks: { key: string; title: string; items: number[] }[];
  news: { number: number; at: string }[];
  waiting: number[];
  unnamed: string[];
  /** The accepted items asked about that no live task holds or names. */
  unheld: number[];
  quiet: Quiet[];
  reviews: Reviews;
  roundsUnread: boolean;
  /** `rows` names the file a read's `--out` writes beside its answer. */
  reads: { file: string; command: string; rows?: string }[];
};
export function roundsFrom(rows: RoundRow[]): { quiet: Quiet[]; reviews: Reviews };
export function parseTaskAnswer(text: string, file?: string): TaskAnswer;
export type TaskRow = { key: string; status: string; title: string; waiting?: string };
export function waitingRows(answers: Record<string, TaskAnswer | unknown[]>, file: string): { rows: TaskRow[]; read?: { file: string; command: string } };
export function inFlightFrom(answers: Record<string, TaskAnswer>, options?: { newsSince?: string | null; waitingTasks?: boolean; rounds?: boolean; accepted?: number[] | null }): InFlight;
export function readTaskAnswers(dir: string): Record<string, TaskAnswer>;
