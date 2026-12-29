import { type ChecksSpan, checksLength, checksRestSaid, checksRestWords } from "@shared/checksSpan";
import { languageLocale } from "@shared/i18n/current";
import { formatNumber, formatTime } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { wordSaid } from "@shared/i18n/said";

/** `under 1m`, `15m` or `1h 05m`, in the same short units as the age that follows it (`feedRelativeAge`). */
function lengthWords(ms: number): string {
  const length = checksLength(ms);
  if (!length) return m.recordLengthUnderMinute();
  if (length.hours === undefined)
    return m.recordAgeShortMinutes({ minutes: formatNumber(length.minutes) });
  return m.recordLengthHoursMinutes({
    hours: formatNumber(length.hours),
    minutes: formatNumber(length.minutes, { minimumIntegerDigits: 2 }),
  });
}

/**
 * The checks' words with how long they have run or took, in the window's
 * language: `running for 15m`, `passed in 14m`, `failed after 9m`.
 */
export function checksTimed(checks: string, span: ChecksSpan, now: number): string {
  const fills = { checks, duration: lengthWords((span.finishedAt ?? now) - span.startedAt) };
  if (span.joint === "for") return m.uiTaskFactsChecksFor(fills);
  if (span.joint === "in") return m.uiTaskFactsChecksIn(fills);
  return m.uiTaskFactsChecksAfter(fills);
}

/** A character no words hold, standing where the state goes. */
const STATE_MARK = "\uE000";

/**
 * What `checksTimed` says around the state, for a row that cuts the state's
 * words and keeps the time whole: English puts all of it after the state,
 * Korean before it.
 */
export function checksTimeAround(span: ChecksSpan, now: number): { before: string; after: string } {
  const [before = "", after = ""] = checksTimed(STATE_MARK, span, now).split(STATE_MARK);
  return { before, after };
}

/**
 * What the checks' words show on rest, in the window's language: when the
 * first check started and when the app last read them, `Started 9:01 PM ·
 * read 9:13 PM`, as a merge card's strip says them (`checksRestSaid`);
 * either part left out where it is unknown.
 */
export function checksRest(span: ChecksSpan | null, readAt: number | null, now: number): string {
  if (readAt !== null) {
    const words = wordSaid(checksRestSaid(span, readAt, now)) ?? checksRestWords(span, readAt);
    return words.charAt(0).toLocaleUpperCase(languageLocale()) + words.slice(1);
  }
  if (!span) return "";
  return m.uiTaskFactsChecksStarted({
    started: formatTime(span.startedAt, { hour: "numeric", minute: "2-digit" }),
  });
}
