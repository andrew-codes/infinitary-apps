import type { ReportCalls, TaskDelivery } from "../storage/taskRecordTypes";

/** How many report calls that woke nobody a wake names in a line each; the rest are a count. */
export const UNHEARD_LINES = 3;

/** The report calls a wake names beside its own report, newest last. */
export type UnheardReports = { lines: { at: number; summary: string }[]; more: number };

/** A saved report call as `TaskTurns.holdReport` keeps it. */
export type HeldCall = { at: number; text: string; summary: string };

/**
 * The record of one more report call. It keeps one id past the lines a wake
 * shows, since the newest call is often that wake's own report.
 */
export function withReportCall(kept: ReportCalls | undefined, eventId: number): ReportCalls {
  const { made, heard, newest } = kept ?? { made: 0, heard: 0, newest: [] };
  return { made: made + 1, heard, newest: [...newest, eventId].slice(-(UNHEARD_LINES + 1)) };
}

/**
 * The calls made since the last wake the first mate took, up to the wake's
 * own: `call` is the number of the call the wake carries, undefined for a
 * wake on a turn's closing words, which carries none. A call that said the
 * same `words` as the wake is left out, since the wake says them. A call
 * whose event the timeline no longer holds stays in the count.
 */
export function unheardReports(
  kept: ReportCalls | undefined,
  call: number | undefined,
  words: string,
  read: (eventId: number) => HeldCall | undefined,
): UnheardReports | undefined {
  if (!kept) return undefined;
  const last = call === undefined ? kept.made : call - 1;
  let unheard = Math.max(0, last - kept.heard);
  const first = kept.made - kept.newest.length + 1;
  const lines: UnheardReports["lines"] = [];
  for (const [index, eventId] of kept.newest.entries()) {
    const number = first + index;
    if (number <= kept.heard || number > last) continue;
    const held = read(eventId);
    if (held?.text === words) unheard -= 1;
    else if (held) lines.push({ at: held.at, summary: held.summary });
  }
  if (unheard === 0) return undefined;
  const shown = lines.slice(-UNHEARD_LINES);
  return { lines: shown, more: unheard - shown.length };
}

/**
 * What a delivered report wake clears: every call up to the one it carried,
 * and the ended hold it named, unless a later turn ended another one since.
 */
export function afterReportHeard(
  delivery: Pick<TaskDelivery, "reportCalls" | "endedHold"> | null | undefined,
  told: { call: number; holdEndedAt?: number },
): Pick<TaskDelivery, "reportCalls" | "endedHold"> | undefined {
  const calls = delivery?.reportCalls;
  const hold = delivery?.endedHold;
  const heard = calls ? Math.max(calls.heard, Math.min(told.call, calls.made)) : 0;
  const clearsHold = hold !== undefined && hold.at === told.holdEndedAt;
  if ((!calls || heard === calls.heard) && !clearsHold) return undefined;
  return {
    ...(calls ? { reportCalls: { ...calls, heard } } : {}),
    ...(clearsHold ? { endedHold: undefined } : {}),
  };
}
