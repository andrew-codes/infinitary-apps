import type { GitHubReader } from "./github.mjs";
export const REQUIRED_STATUSES: string[];
// biome-ignore lint/suspicious/noExplicitAny: an item is GitHub's words, kept as JSON.
export function fetchItems(gh: GitHubReader, numbers: number[]): Promise<{ items: any[]; unread: { number: number; reason: string }[]; reads: number }>;
