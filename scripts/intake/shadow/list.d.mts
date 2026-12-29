import type { GitHubReader } from "./github.mjs";
import type { OwedItems, Saved, SavedItem } from "../owed-items.mjs";
export const BATCHES_PER_RUN: number;
export const FULL_BATCH: number;
export const BATCHES_PER_DAY: number;
export const START_ITEMS: number;
export function batchShare(items: number): number;
export const DAY_ZONE: string;
export function dayOf(ms: number): string;
export type Ledger = { day: string; batches: number; counted?: string[] };
export function capBatches(
  batches: number[][],
  options: { ledger: Ledger | null; now: number },
): { start: number[][]; waiting: number; usedToday: number; ledger: Ledger };
export function rerunBatches(
  gh: Pick<GitHubReader, "readAll">,
  options: { now: number; run: number; attempt: number },
): Promise<Record<string, number>>;
export function recount(
  ledger: Ledger | null,
  started: Record<string, number>,
  options: { now: number; as: string },
): Ledger;
export const HANDOVERS_PER_RUN: number;
export function githubTakes<T extends Pick<OwedItems, "batches" | "fresh" | "acts" | "owedSince">>(
  listing: T,
  options: { open: SavedItem[]; now: number; batchSize?: number },
): T & { handOver: { number: number; actAt: string | null }[] };
export function readListMetadata(gh: GitHubReader, options: { since: string | null; now: number }): Promise<Omit<Saved, "turns">>;
export function manualBatches(items: string, batchSize: number): number[][];
