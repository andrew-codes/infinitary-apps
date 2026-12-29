import type { Points, TurnItem } from "./intake/turn-facts.mjs";
import type { Turn } from "./intake/whose-turn.mjs";
export const MOST_CHANGES: number;
export type TurnedItem = TurnItem & { turn: { turn: Turn; why: string; since: number } };
export type TurnIndex = {
  /** When the run started reading, as an ISO time. */
  readAt: string;
  items: {
    number: number;
    turn: Turn;
    why: string;
    since: string;
    /** A pull request's newest version, or null for an issue. */
    head: string | null;
    /** When its author last did anything, or null. */
    actAt: string | null;
  }[];
};
export function turnSummary(run: {
  items: TurnedItem[];
  corrected: { number: number; to: Turn }[];
  failed: number[];
  left: number;
  points: Points;
  dryRun: boolean;
  now: number;
}): string;
export function turnIndex(items: TurnedItem[], readAt: number): TurnIndex;
export function recheckTurns(script: {
  github: unknown;
  context: { repo: { owner: string; repo: string } };
  core: {
    info(line: string): void;
    setFailed(why: string): void;
    summary: { addRaw(text: string): unknown; write(): Promise<unknown> };
  };
  dryRun?: boolean;
  indexPath?: string;
  crewmateLine?: string;
  now?: () => number;
}): Promise<{ corrected: { number: number; to: Turn }[]; failed: number[]; left: number }>;
