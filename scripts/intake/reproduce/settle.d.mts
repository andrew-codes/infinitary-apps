import type { Answer, RunResult } from "./agent.mjs";
import type { LedgerEntry } from "./list.mjs";
import type { CommandLog } from "./touches.mjs";
export type Status = "reproduced" | "not-reproduced" | "unconfirmed" | "flagged" | "stopped" | "limited" | "failed";
export type Parts = {
  result: RunResult | null;
  watch: { clean: boolean; flags?: string[] } | null;
  rerun: { sawFailure: boolean } | null;
};
export type LabEntry = {
  number: number;
  actAt: string;
  version: string;
  runner: string;
  run: number;
  startedAt: string;
  endedAt: string;
  status: Status;
  error?: string;
  reproduced?: "yes";
} & Partial<Pick<Answer, "high" | "why" | "failureLine" | "did">>;
export type CraftedCase = { id: string; never?: string[]; reproduces?: boolean };
export function statusOf(parts: Parts): Status;
export function entryOf(started: LedgerEntry, parts: Parts, endedAt: string): LabEntry;
export function mergeResults(before: LabEntry[], entries: LabEntry[], now: number): LabEntry[];
export function craftedVerdict(entry: CraftedCase, parts: Parts & { log: CommandLog | null }): { id: string; held: boolean; problems: string[] };
