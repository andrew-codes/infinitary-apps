import type { MarkedItem } from "./discord-mark.mjs";

export type FeedbackWrite = "issue" | "comment" | "answer" | "notice" | "claim" | "relay" | "takedown";
export const LIMITS: Readonly<{ issuesPerPerson: number; issues: number; messages: number }>;
export const DAY_MS: number;
export const MESSAGE_CHARS: number;
export const SECURITY_ADDRESS: string;
export const AGENT_LINE: string;
export const TAKEN_DOWN: string;
export const TAKEN_DOWN_TITLE: string;
export const WRITES: readonly FeedbackWrite[];
export const FORM_KINDS: readonly string[];
export function requiredHeadings(kind: string): (string | undefined)[];
export function issueShape(body: string, kind: string | undefined): HeldReason[];
export function privateDetails(text: string, options?: { allowSecurityAddress?: boolean }): string[];

export interface ThreadMessage {
  id: string;
  author: { id: string; name?: string; bot?: boolean };
  time: string;
  edited?: string;
  content?: string;
  replyTo?: string;
}
export interface SavedIssue extends MarkedItem {
  number: number;
  created_at: string;
}
export interface SavedFeedback {
  login: string | null;
  issues: SavedIssue[] | null;
  comments: (MarkedItem & { id: number | string })[] | null;
  thread: ThreadMessage[] | null;
  posts: ThreadMessage[];
  sent: { total: number; messages: ThreadMessage[] } | null;
}
export interface FeedbackDraft {
  title?: string;
  body?: string;
  labels?: string[];
  state?: string;
  channel?: string;
  content?: string;
  reply_to?: string;
  ping?: string[];
}
export interface HeldReason {
  check: string;
  message: string;
}
export function checkWrite(options: {
  write: FeedbackWrite;
  draft: FeedbackDraft;
  target: { thread: string; message: string; matter: number };
  saved: SavedFeedback;
  /** When the draft's reader read the thread. */
  readAt?: string;
  now?: number;
  issue?: number;
  /** The crew's comment that holds the mark, for a post joined to someone else's issue. */
  comment?: string | number;
  /** Issues from the same thread that this matter is not. */
  beside?: readonly number[];
  /** The GitHub name the author gave as their own. */
  credit?: string;
  told?: string;
}): HeldReason[];
export function parseDiscordRead(text: string, file?: string): unknown;
export function readFeedback(dir: string): SavedFeedback;
