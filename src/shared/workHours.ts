import { z } from "zod";

/**
 * The hours a computer takes work the app places on its own (docs/devices.md,
 * "Work hours"): one or more windows, each on some weekdays from one time
 * of day to another, read in the time zone saved with them. No hours means
 * any time. Only work the app chooses a computer for follows them; a
 * computer the captain names for a task, its parent or its project runs it
 * whatever the hours, and so does a captain's Start now.
 */

/** Minutes after local midnight, 0 to 1439. */
const minuteOfDaySchema = z.number().int().min(0).max(1439);

/**
 * One window. A window whose `to` is before its `from` runs past midnight
 * and counts as the day it starts on, so Monday 22:00 to 06:00 covers
 * Tuesday's early hours; `to` equal to `from` is the whole day from `from`.
 */
export const workHoursWindowSchema = z.strictObject({
  /** The weekdays it starts on, 0 for Sunday through 6 for Saturday, each once. */
  days: z
    .array(z.number().int().min(0).max(6))
    .min(1)
    .max(7)
    // i18n-exempt: a refusal the core sends the first mate in English; the editor never sends repeated days
    .refine((days) => new Set(days).size === days.length, "Each weekday once."),
  from: minuteOfDaySchema,
  to: minuteOfDaySchema,
});
export type WorkHoursWindow = z.infer<typeof workHoursWindowSchema>;

export const workHoursSchema = z.strictObject({
  /** An IANA time zone, the person's own when the hours were set; the core checks it is one. */
  zone: z.string().min(1).max(64),
  windows: z.array(workHoursWindowSchema).min(1).max(14),
});
export type WorkHours = z.infer<typeof workHoursSchema>;

// i18n-exempt: served text and saved titles read in English (`workHoursText`)
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function clock(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
}

/**
 * The hours in English for served text and an operation's saved title,
 * such as "every day from 02:00 to 08:00 (America/Los_Angeles)"; a window
 * shows its weekdays by name and its times on the 24-hour clock.
 */
export function workHoursText(hours: WorkHours): string {
  const windows = hours.windows.map((window) => {
    const days =
      window.days.length === 7
        ? // i18n-exempt: served text, as above
          "every day"
        : `on ${[...window.days]
            .sort((a, b) => a - b)
            .map((day) => DAY_NAMES[day])
            .join(", ")}`;
    // i18n-exempt: served text, as above
    return `${days} from ${clock(window.from)} to ${clock(window.to)}`;
  });
  return `${windows.join(" and ")} (${hours.zone})`;
}
