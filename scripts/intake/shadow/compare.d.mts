export type LocalReply = { number: number; createdAt: string; disposition: string };
export type Comparison = { number: number; actAt: string | null; outcome: string; shadow: string | null; local: string | null };
// biome-ignore lint/suspicious/noExplicitAny: decisions and usage records are the workflow's own JSON files.
type Json = any;
export function localReplies(comments: Json[], permissions: Record<string, string>, crewmateLine?: string): LocalReply[];
export function compareItem(decision: Json, replies: LocalReply[]): Comparison;
export function oneDecisionPerAct(decisions: Json[]): Json[];
export function usageReport(usages: Json[]): {
  items: number;
  reads: number;
  total: Record<string, number>;
  perItem: Record<string, number>;
  limitedAt: string | null;
  ranBeforeLimit: number;
};
export type HeldItem = { number: number; at?: string };
export function heldButPosted(decisions: Json[], held: HeldItem[]): number[];
export function heldUndecided(decisions: Json[], held: HeldItem[]): number[];
export function compareShadow(input: { gates: Json[]; usages: Json[]; replies: LocalReply[]; held?: HeldItem[] | null }): {
  rows: Comparison[];
  counts: Record<string, number>;
  /** Distinct items, where `agreement` is over their acts. */
  compared: number;
  agreement: number | null;
  held: { items: number; posted: number[]; undecided: number[] } | null;
  usage: ReturnType<typeof usageReport>;
};
