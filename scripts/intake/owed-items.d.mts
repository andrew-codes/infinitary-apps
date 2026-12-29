import type { Quiet, Reviews } from "./in-flight.mjs";
import type { LabOff } from "./reproduce/lab.mjs";
import type { Week } from "./reproduce/week.mjs";
import type { TurnIndex } from "../turn-labels.mjs";
export const BATCH_SIZE: number;
export const PAGE_SIZE: number;
export type SavedItem = {
  number: number;
  created_at: string;
  updated_at?: string;
  closed_at?: string;
  comments?: number;
  user?: { login?: string; type?: string };
  author_association?: string;
  labels?: ({ name: string } | string)[];
  pull_request?: { url?: string };
};
export type SavedComment = {
  id?: number;
  /** A reply GitHub's side of intake posted, which counts as the crew's. */
  crewReply?: boolean;
  issue_url?: string;
  issue?: number;
  user?: { login?: string; type?: string };
  author_association?: string;
  created_at: string;
};
export type Saved = {
  open?: SavedItem[];
  closed?: SavedItem[];
  comments?: SavedComment[];
  permissions?: Record<string, string>;
  pulls?: { number: number; head?: { sha?: string }; head_sha?: string; base?: { ref?: string }; base_ref?: string }[];
  pushes?: { head_sha: string; created_at: string }[];
  /** How many items each saved page holds, by file name; a saved permission counts 1. */
  pages?: Record<string, number>;
  /** GitHub's newest hand-off: its run, its artifact and the artifact's index; null where it holds none. */
  handoff?: { run?: number | null; artifact?: number | null; index?: HandoffIndexItem[] | null; lab?: LabNow | null };
  /** The recheck's newest index of whose turn each item is, the same way. */
  turns?: { run?: number | null; artifact?: number | null; index?: TurnIndex | null };
};
export type LabNow = { off: LabOff; week?: Week };
export type HandoffIndexItem = { number: number; actAt: string | null; file: string | null; reproducedAt?: string };
/** A read of GitHub by its path and fields, or a whole command. */
export type GithubRead = { file: string; path: string; fields: string[] } | { file: string; command: string };
/** What a finished step has to say on an issue; `unanswered` while its hand-off label is on, whatever the crew replied since. */
export type IssueNews = { number: number; at: string; unanswered?: true };
/** What only a local round knows, which shares the open issues with GitHub's side. */
export type LocalSide = { now: number; sends: boolean; news?: IssueNews[]; waiting?: number[] };
export type OwedItems = {
  since: string | null;
  listed: number;
  noReply: number;
  batches: number[][];
  skipped: { registry: number; waitingOnAuthor: number; canWrite: number; automation: number; inFlight: number; unchanged: number; onGitHub?: number; quiet?: number };
  /** The items left out only because a round owed them nothing. */
  rested: number[];
  /** The listed items with no crew reply. */
  fresh: number[];
  acts: Record<number, string | null>;
  /** Since when each open item has been owed an answer. */
  owedSince: Record<number, string>;
};
export function loginsToRead(saved: Saved): string[];
export function owedItems(input: Omit<Saved, "turns"> & { turns?: TurnIndex | null; since?: string | null; inFlight?: number[]; quiet?: number[]; local?: LocalSide | null; batchSize?: number }): OwedItems;
export function quietItems(input: Pick<Saved, "open" | "pulls"> & { quiet?: Quiet[]; news?: { number: number; at: string }[] }): (Quiet & { head: string })[];
export function movedByMain(items: { number: number; head: string; since: number }[], cwd: string): Promise<{ moved: Set<number>; untold: Set<number> }>;
export function reviewsOwed(items: Pick<Quiet, "number" | "review">[], reviews: Reviews, when: { now: number; firstToday: boolean }): number[];
export function splitDigests<T extends Pick<OwedItems, "batches" | "acts">>(
  listing: T,
  handoff: { run?: number | null; artifact?: number | null; items: HandoffIndexItem[] } | null,
  batchSize?: number,
): T & { digests: { run: number; artifact: number; file: string; items: number[] }[] };
export function labNews(index: HandoffIndexItem[] | null | undefined): IssueNews[];
export function labLines(lab: LabNow | null | undefined, when: { now: number; firstToday: boolean }): string[];
export function botCommentsToRead(saved: Saved): number[];
export function parseSaved(text: string, file?: string): unknown;
export function readSaved(dir: string, refused?: { file: string; reason: string }[]): Required<Saved>;
export function readsToSave(
  saved: Saved,
  options: { repo: string; since?: string | null; now?: number; pageSize?: number; handoff?: boolean; turns?: boolean },
): GithubRead[];
export function previousRound(value: string): string | null | undefined;
