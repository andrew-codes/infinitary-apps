import type { WorkHours, WorkHoursWindow } from "@shared/workHours";
import { nextZonedFire, wallAt } from "../orchestrator/calendar";

/**
 * Whether a computer's work hours (`@shared/workHours`) are open at an
 * instant, and when they next open, read on the wall clock of the zone the
 * hours were saved with. Pure, on the platform's own time zone data.
 *
 * A window counts as the weekday it starts on: Monday 22:00 to 06:00 is
 * open from Monday 22:00 to Tuesday 06:00. The comparison is of wall-clock
 * minutes, so a daylight-saving day keeps the window's local times: a
 * window across the skipped hour opens at the first minute after it, and
 * the repeated hour of a fall-back night is inside a window both times.
 */

/** The weekday and minute of the day an instant reads in `zone`. */
function localMinute(at: number, zone: string): { weekday: number; minute: number } {
  const wall = wallAt(at, zone);
  return {
    weekday: new Date(Date.UTC(wall.year, wall.month - 1, wall.day)).getUTCDay(),
    minute: wall.hour * 60 + wall.minute,
  };
}

function windowOpen(window: WorkHoursWindow, weekday: number, minute: number): boolean {
  const yesterday = (weekday + 6) % 7;
  if (window.from < window.to)
    return window.days.includes(weekday) && minute >= window.from && minute < window.to;
  // Past midnight, or the whole day from `from` when `to` equals it.
  return (
    (window.days.includes(weekday) && minute >= window.from) ||
    (window.days.includes(yesterday) && minute < window.to)
  );
}

/** Whether the hours are open at `at`; no hours is any time. */
export function hoursOpen(hours: WorkHours | null | undefined, at: number): boolean {
  if (!hours) return true;
  const { weekday, minute } = localMinute(at, hours.zone);
  return hours.windows.some((window) => windowOpen(window, weekday, minute));
}

/**
 * The first instant at or after `at` the hours are open: `at` itself while
 * they are open, else the earliest window start after it. Null only for
 * hours that can never open, which the schema keeps from being saved.
 */
export function nextOpening(hours: WorkHours | null | undefined, at: number): number | null {
  if (hoursOpen(hours, at)) return at;
  if (!hours) return at;
  let best: number | null = null;
  for (const window of hours.windows) {
    let from = at;
    // A start the zone skips lands on the first minute after it, which may
    // already be past a short window's end that day: look a few starts on.
    for (let tries = 0; tries < 3; tries++) {
      const start = nextZonedFire(
        from,
        Math.floor(window.from / 60),
        window.from % 60,
        hours.zone,
        window.days,
      );
      if (hoursOpen(hours, start)) {
        if (best === null || start < best) best = start;
        break;
      }
      from = start;
    }
  }
  return best;
}
