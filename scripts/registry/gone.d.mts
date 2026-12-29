import type { CounterAnswer } from "./adds.mjs";
import type { GitHub } from "./github.mjs";

export const NIGHT_REQUESTS: number;
export const CHECKED_PATH: string;
export function commitServed(address: string, commit: string): Promise<boolean | null>;
export function markGone(options: {
  gh: GitHub;
  served?: (address: string, commit: string) => Promise<boolean | null>;
  adds?: (() => Promise<CounterAnswer>) | null;
  now?: () => number;
  requests?: number;
}): Promise<{ gone: string[]; looked: number; left: number; requests: number; stopped?: string; addsKept?: string }>;
