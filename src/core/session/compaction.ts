import { AUTOMATIC_SUMMARY_TOKENS, type SummaryPoint } from "@shared/summaryPoint";
import type { SessionCompaction, SessionSpec } from "./session";

/** Captain’s INF-447 ruling: the app's own summary point, which Settings → Intelligence can change (INF-6693). */
export const SESSION_COMPACTION_TOKENS = AUTOMATIC_SUMMARY_TOKENS;

/**
 * The app's own summary rule (INF-6693), which every crewmate carries and the
 * first mate's own point rises from (`firstmateCompaction`): summarize at `SESSION_COMPACTION_TOKENS`, or
 * before a request would cross the model's first usable price step, where
 * every input token costs more, when that comes sooner. Claude sessions take
 * the same point through the client's own window (`claudeCompactionSettings`).
 */
export const SESSION_COMPACTION = {
  maxContextTokens: SESSION_COMPACTION_TOKENS,
  belowPriceStep: true,
} as const satisfies SessionCompaction;

/**
 * Automatic's rule for a session spared `unservedTokens` tokens of tool text by
 * running the app's tools as commands (`unservedToolTokens`): its point comes
 * that much sooner, so it summarizes after the same work as when the tools
 * filled its context, and keeps its smaller start on every call (INF-9709's
 * plan, part summary-point). A price step is a price on the tokens actually sent, so it
 * stays where it is.
 */
export function automaticCompaction(unservedTokens: number): SessionCompaction {
  if (unservedTokens <= 0) return SESSION_COMPACTION;
  return { ...SESSION_COMPACTION, maxContextTokens: SESSION_COMPACTION_TOKENS - unservedTokens };
}

/** The room the first mate keeps above its reload under Automatic (INF-17701's plan, the captain's pick). */
export const FIRSTMATE_SUMMARY_ROOM_TOKENS = 250_000;

/** The highest point Automatic gives the first mate, however large its reload (the same plan). */
export const FIRSTMATE_SUMMARY_CEILING_TOKENS = 500_000;

/**
 * How far the first mate's point moves before a Claude conversation opens
 * again to take it (the same plan): a reopen makes the next turn wait for the
 * client to start.
 */
export const FIRSTMATE_SUMMARY_REOPEN_TOKENS = 25_000;

/**
 * Automatic's rule for the first mate, whose conversation starts each stretch
 * with its whole context sent again: the `reload` measured after its last
 * summary or fresh start plus a fixed room, so a large crew leaves as much
 * room for work as a small one. `floor` is Automatic's rule for what the seat
 * is served, which stands until a reload is measured and is never gone under.
 */
export function firstmateCompaction(
  reload: number | undefined,
  floor: SessionCompaction,
): SessionCompaction {
  const least = floor.maxContextTokens;
  if (reload === undefined || least === undefined) return floor;
  const point = Math.min(reload + FIRSTMATE_SUMMARY_ROOM_TOKENS, FIRSTMATE_SUMMARY_CEILING_TOKENS);
  return { ...floor, maxContextTokens: Math.max(least, point) };
}

/**
 * The rule for the person's Settings choice: Automatic is the app's own rule
 * for what the session was served (`automatic`); a number is a ceiling that
 * wins over price steps (the captain's answer on INF-6693's plan), and stays
 * as the person set it; each model's limit states nothing, so Pi's trigger
 * and the Claude client's own window apply.
 */
export function summaryCompaction(
  point: SummaryPoint,
  automatic: SessionCompaction = SESSION_COMPACTION,
): SessionCompaction {
  if (point === "automatic") return automatic;
  if (point === "model") return {};
  return { maxContextTokens: point };
}

/**
 * The rule a spec carries now: a live one is read at each Pi prompt and when
 * a Claude session attaches, so a changed setting reaches a conversation
 * already open.
 */
export function compactionNow(
  compaction: SessionSpec["compaction"],
): SessionCompaction | undefined {
  return typeof compaction === "function" ? compaction() : compaction;
}

/**
 * The tokens a rule lets a conversation reach on a model whose input price
 * rises at `steps`: its ceiling, or the lowest step less `reserve` when that
 * comes sooner. A step counts only when that trigger sits a reserve above
 * `kept`, what a summary keeps; below it every request would summarize again.
 */
export function compactionTrigger(
  compaction: SessionCompaction | undefined,
  steps: readonly number[],
  kept: number,
  reserve: number,
): number | undefined {
  const below = compaction?.belowPriceStep
    ? steps.filter((step) => step - reserve > kept + reserve)
    : [];
  const limits = [
    ...(compaction?.maxContextTokens === undefined ? [] : [compaction.maxContextTokens]),
    ...(below.length > 0 ? [Math.min(...below) - reserve] : []),
  ];
  return limits.length > 0 ? Math.min(...limits) : undefined;
}
