import type { TurnFacts } from "./whose-turn.mjs";
export type TurnItem = { number: number; labels: string[]; head: string | null; facts: TurnFacts };
export type Points = { spent: number; left: number | null };
export const PAGE: Readonly<{ issues: number; pullRequests: number }>;
export function writers(script: { github: unknown; owner: string; repo: string }): (login: string) => Promise<boolean>;
export function turnReader(script: { github: unknown; owner: string; repo: string; crewmateLine?: string }): {
  open(): Promise<{
    items: TurnItem[];
    /** The items GitHub refused a read of. */
    failed: { number: number; why: string }[];
    points: Points;
  }>;
  one(number: number): Promise<TurnItem | null>;
};
