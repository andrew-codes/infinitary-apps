import { automationTimes } from "@shared/automation";
import { formatDateTime } from "@shared/i18n/format";
import { MIN_INTERVAL_MINUTES, type ScheduleSpec } from "../storage/scheduleStore";
import { isTimeZone, localTimeZone, nextZonedFire, wallAt, zonedInstant } from "./calendar";

/**
 * A schedule's times, pure (docs/automation.md, "A rule"): what a save
 * checks, when a rule next runs, how many occurrences a late run folds in,
 * and the schedule in the first mate's words. The Scheduler acts on them.
 */
const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

/** Most occurrences a catch-up counts one by one before it stops counting. */
const MISSED_COUNT_CAP = 10_000;

export function validate(spec: ScheduleSpec, prompt: string, now: number): void {
  if (!prompt) throw new Error("The schedule needs a prompt.");
  if (spec.kind === "every" && spec.minutes < MIN_INTERVAL_MINUTES) {
    throw new Error(`Recurring schedules run at most every ${MIN_INTERVAL_MINUTES} minutes.`);
  }
  if (spec.kind === "daily" || spec.kind === "weekly") checkTimes(spec);
  if (
    spec.kind === "weekly" &&
    (spec.days.length === 0 ||
      spec.days.some((day) => !Number.isInteger(day) || day < 0 || day > 6))
  ) {
    throw new Error("Pick at least one day of the week.");
  }
  if ((spec.kind === "daily" || spec.kind === "weekly") && spec.timeZone !== undefined) {
    if (!isTimeZone(spec.timeZone)) {
      throw new Error(
        `"${spec.timeZone}" is not a time zone. Use a name such as America/Los_Angeles.`,
      );
    }
  }
  if (spec.kind === "once" && spec.at <= now) {
    throw new Error("A one-shot schedule needs a future time.");
  }
}

/** A calendar rule's times: each valid, each once, each the floor from the next. */
export function checkTimes(spec: Extract<ScheduleSpec, { kind: "daily" | "weekly" }>): void {
  const times = automationTimes(spec);
  // The floor below allows no more than this many; refusing a longer list
  // first keeps the checks after it from working through a huge one.
  if (times.length > (24 * 60) / MIN_INTERVAL_MINUTES) {
    throw new Error(`A schedule's times are at least ${MIN_INTERVAL_MINUTES} minutes apart.`);
  }
  if (
    times.some(
      (time) =>
        !Number.isInteger(time.hour) ||
        !Number.isInteger(time.minute) ||
        time.hour < 0 ||
        time.hour > 23 ||
        time.minute < 0 ||
        time.minute > 59,
    )
  ) {
    throw new Error("daily_at needs a valid HH:MM time.");
  }
  const clocks = times.map((time) => clockText(time.hour, time.minute));
  const repeated = clocks.find((clock, index) => clocks.indexOf(clock) !== index);
  if (repeated) throw new Error(`${repeated} is in the schedule twice; give each time once.`);
  // A day's times keep the floor a repeating rule has, the last one's gap to the next day's first included.
  const minutes = times.map((time) => time.hour * 60 + time.minute).sort((a, b) => a - b);
  const close = minutes.findIndex(
    (at, index) =>
      times.length > 1 &&
      (minutes[index + 1] ?? (minutes[0] ?? 0) + 24 * 60) - at < MIN_INTERVAL_MINUTES,
  );
  if (close >= 0) {
    throw new Error(
      `A schedule's times are at least ${MIN_INTERVAL_MINUTES} minutes apart; ${clocks.sort()[close]} is closer to the next.`,
    );
  }
}

/**
 * The same schedule written one way: a weekly rule's days sorted, each once,
 * and an empty list of further times left out, so it saves as a rule that
 * runs once a day.
 */
export function normalized(spec: ScheduleSpec): ScheduleSpec {
  if (spec.kind !== "daily" && spec.kind !== "weekly") return spec;
  const { alsoAt, ...once } = spec;
  const timed = alsoAt?.length ? { ...once, alsoAt } : once;
  return timed.kind === "weekly"
    ? { ...timed, days: [...new Set(timed.days)].sort((a, b) => a - b) }
    : timed;
}

/** Occurrences beyond the one that fires, folded in because `now` is late. */
export function missedOccurrences(spec: ScheduleSpec, due: number, now: number): number {
  if (spec.kind === "once" || spec.kind === "event") return 0;
  if (spec.kind === "every") return Math.max(0, Math.floor((now - due) / (spec.minutes * 60_000)));
  // A rule made before time zones keeps this computer's own clock, as its
  // next run does: count its occurrences by that clock, as it always was.
  if (spec.kind === "daily" && !spec.timeZone) {
    let missed = 0;
    for (let at = computeNextFire(spec, due); at <= now && missed < MISSED_COUNT_CAP; missed++) {
      at = computeNextFire(spec, at);
    }
    return missed;
  }
  // A calendar's days are not all the same length: walk them one by one,
  // resolving each day's times once. Times a spring clock change moves onto
  // the same instant are each an occurrence, so beyond the one that fires at
  // `due` they count as missed too.
  const zone = timeZoneOf(spec);
  const days = spec.kind === "weekly" ? spec.days : undefined;
  const times = automationTimes(spec);
  const first = wallAt(due, zone);
  let missed = -1;
  for (let ahead = 0; missed < MISSED_COUNT_CAP; ahead++) {
    const date = new Date(Date.UTC(first.year, first.month - 1, first.day + ahead));
    const day = {
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      day: date.getUTCDate(),
    };
    if (zonedInstant(day, 0, 0, zone) > now) break;
    if (days && !days.includes(date.getUTCDay())) continue;
    for (const time of times) {
      const at = zonedInstant(day, time.hour, time.minute, zone);
      if (at >= due && at <= now) missed++;
    }
  }
  return Math.min(Math.max(0, missed), MISSED_COUNT_CAP);
}

/** The zone a rule's times are read in: its own, or this computer's for one that keeps none. */
export function timeZoneOf(spec: ScheduleSpec): string {
  return (spec.kind === "daily" || spec.kind === "weekly") && spec.timeZone
    ? spec.timeZone
    : localTimeZone();
}

/** Pure: the first occurrence after `now`, an interval staying on its anchor. */
export function resumeFire(spec: ScheduleSpec, anchor: number, now: number): number {
  if (spec.kind === "every") {
    const period = spec.minutes * 60_000;
    return anchor > now ? anchor : anchor + (Math.floor((now - anchor) / period) + 1) * period;
  }
  return computeNextFire(spec, now);
}

/** Pure: the next fire strictly after `from`. */
export function computeNextFire(spec: ScheduleSpec, from: number): number {
  switch (spec.kind) {
    case "every":
      return from + spec.minutes * 60_000;
    case "weekly":
      return earliest(spec, (time) =>
        nextZonedFire(from, time.hour, time.minute, spec.timeZone, spec.days),
      );
    case "daily": {
      const { timeZone } = spec;
      if (timeZone)
        return earliest(spec, (time) => nextZonedFire(from, time.hour, time.minute, timeZone));
      // Made before time zones: this computer's clock, as it always was.
      return earliest(spec, (time) => {
        const next = new Date(from);
        next.setHours(time.hour, time.minute, 0, 0);
        if (next.getTime() <= from) {
          next.setDate(next.getDate() + 1);
        }
        return next.getTime();
      });
    }
    case "once":
      return spec.at;
    case "event":
      // An event rule has no time of its own: it looks on its cadence.
      return from;
  }
}

/** The schedule phrased for the feed and the context block. */
export function scheduleText(spec: ScheduleSpec): string {
  switch (spec.kind) {
    case "every":
      return `every ${spec.minutes} minutes`;
    case "daily":
      return `every day at ${clocksText(spec)}${spec.timeZone ? ` (${spec.timeZone})` : ""}`;
    case "weekly":
      return `every ${weekdaysText(spec.days)} at ${clocksText(spec)} (${spec.timeZone})`;
    case "once":
      return `once at ${formatDateTime(spec.at)}`;
    case "event":
      return `on each ${spec.event} from ${spec.integration}${spec.waitsFor ? `, only if "${spec.waitsFor}"` : ""}`;
  }
}

/** The first time after `from` among a calendar rule's times. */
function earliest(
  spec: Extract<ScheduleSpec, { kind: "daily" | "weekly" }>,
  next: (time: { hour: number; minute: number }) => number,
): number {
  return Math.min(...automationTimes(spec).map(next));
}

/** A calendar rule's times in order of the day: "09:00, 14:00 and 20:00". */
function clocksText(spec: Extract<ScheduleSpec, { kind: "daily" | "weekly" }>): string {
  const clocks = automationTimes(spec)
    .map((time) => clockText(time.hour, time.minute))
    .sort();
  return servedList(clocks);
}

export function clockText(hour: number, minute: number): string {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** "Sunday", "Monday and Thursday", "Monday, Wednesday and Friday". */
function weekdaysText(days: readonly number[]): string {
  const names = [...new Set(days)].sort((a, b) => a - b).map((day) => WEEKDAY_NAMES[day] ?? "");
  return servedList(names);
}

/** Words joined as the first mate reads them: "a", "a and b", "a, b and c". */
function servedList(items: readonly string[]): string {
  return items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : items.join("");
}

/**
 * A schedule as text that is the same for the same schedule whatever order
 * its keys came in: a saved rule and an edit of it build theirs differently.
 */
export function specKey(spec: ScheduleSpec): string {
  return JSON.stringify(spec, (_key, value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : value,
  );
}
