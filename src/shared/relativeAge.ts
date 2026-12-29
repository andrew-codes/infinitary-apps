import { formatNumber } from "./i18n/format.ts";
import * as m from "./i18n/messages.generated.ts";

/**
 * Relative age of a feed timestamp, as the activity trail and the
 * collapsed Activity panel print it, in the current language: now / 3m /
 * 2h / 1d in English. Its own module, so the panel library
 * (`@infinitary/ui`) exports it without the feed's authoring.
 */
export function feedRelativeAge(at: number, now = Date.now()): string {
  const age = relativeAge(at, now);
  if (age.unit === "now") return m.recordAgeShortNow();
  const count = formatNumber(age.count);
  if (age.unit === "m") return m.recordAgeShortMinutes({ minutes: count });
  if (age.unit === "h") return m.recordAgeShortHours({ hours: count });
  return m.recordAgeShortDays({ days: count });
}

/** `feedRelativeAge` as its unit and count, for a reader that words them itself. */
export function relativeAge(
  at: number,
  now = Date.now(),
): { unit: "now" } | { unit: "m" | "h" | "d"; count: number } {
  const seconds = Math.max(0, Math.floor((now - at) / 1_000));
  if (seconds < 60) return { unit: "now" };
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return { unit: "m", count: minutes };
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return { unit: "h", count: hours };
  return { unit: "d", count: Math.floor(hours / 24) };
}
