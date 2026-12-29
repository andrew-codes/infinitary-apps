export interface DiscordMark {
  thread: string;
  message: string;
  matter: number;
  /** What already went back to the thread: `question:COMMENT`, `outcome:COMMENT` or `release:TAG`. */
  told: string[];
}
export interface MarkedItem {
  body?: string | null;
  user?: { login?: string } | null;
  labels?: readonly (string | { name: string })[];
}
export function isToldKey(key: string): boolean;
export function writeDiscordMark(mark: Omit<DiscordMark, "told"> & { told?: readonly string[] }): string;
export function readDiscordMark(body: string | null | undefined): DiscordMark | null;
export function isFromDiscord(issue: MarkedItem, login: string): boolean;
export function trustedMark(issue: MarkedItem, login: string): DiscordMark | null;
export function trustedCommentMark(comment: MarkedItem, login: string): DiscordMark | null;
