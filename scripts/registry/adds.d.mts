import type { Listing } from "../../src/shared/listings.ts";

export type CounterAnswer =
  | { why: string; through?: undefined; flagged?: undefined; adds?: undefined }
  /** `flagged` counts the days whose adds jumped far above an item's usual and wait for a maintainer. */
  | { why?: undefined; through: string; flagged: number; adds: Map<string, { total: number; month: number }> };
export const ADDS_PATH: string;
export const COUNTER_ADDRESS: string;
export function roundedDown(count: number): number;
export function counterAdds(options?: { address?: string; fetchImpl?: typeof fetch }): Promise<CounterAnswer>;
export function nextAdds(night: {
  before: string | undefined;
  answer: CounterAnswer;
  listings: readonly Listing[];
}): { text: string | null; why?: string };
