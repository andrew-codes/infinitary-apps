import type { WorkHours } from "@shared/workHours";
import { describe, expect, it } from "vitest";
import { hoursOpen, nextOpening } from "./workHours";

/**
 * A computer's work hours on the wall clock of their own zone (INF-16603's
 * approved plan, part 1: "unit tests for windows past midnight, weekdays
 * and daylight-saving days"). Every instant below is typed in UTC, worked
 * out from Los Angeles' offsets: UTC-8 in winter, UTC-7 in summer.
 */

const LA = "America/Los_Angeles";
const at = (iso: string) => Date.parse(iso);
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

describe("work hours", () => {
  it("opens a same-day window only between its times", () => {
    // The captain's MacBook: every day from 2 to 8 AM.
    const night: WorkHours = { zone: LA, windows: [{ days: EVERY_DAY, from: 120, to: 480 }] };
    expect(hoursOpen(night, at("2026-12-22T10:00:00Z"))).toBe(true); // 2:00 AM
    expect(hoursOpen(night, at("2026-12-22T15:59:00Z"))).toBe(true); // 7:59 AM
    expect(hoursOpen(night, at("2026-12-22T16:00:00Z"))).toBe(false); // 8:00 AM
    expect(hoursOpen(night, at("2026-12-22T17:21:00Z"))).toBe(false); // 9:21 AM
    // The next opening after 9:21 AM is 2:00 AM the next day.
    expect(nextOpening(night, at("2026-12-22T17:21:00Z"))).toBe(at("2026-12-23T10:00:00Z"));
    expect(nextOpening(night, at("2026-12-22T11:00:00Z"))).toBe(at("2026-12-22T11:00:00Z"));
  });

  it("counts a window past midnight to the weekday it starts on", () => {
    // Monday to Friday, 10 PM to 6 AM.
    const weeknights: WorkHours = {
      zone: LA,
      windows: [{ days: [1, 2, 3, 4, 5], from: 22 * 60, to: 6 * 60 }],
    };
    // Monday Dec 28, 11 PM: Monday's window.
    expect(hoursOpen(weeknights, at("2026-12-29T07:00:00Z"))).toBe(true);
    // Saturday Dec 26, 3 AM: Friday's window, still open.
    expect(hoursOpen(weeknights, at("2026-12-26T11:00:00Z"))).toBe(true);
    // Sunday Dec 27, 3 AM: Saturday has no window.
    expect(hoursOpen(weeknights, at("2026-12-27T11:00:00Z"))).toBe(false);
    // Monday Dec 28, 3 AM: Sunday has no window.
    expect(hoursOpen(weeknights, at("2026-12-28T11:00:00Z"))).toBe(false);
    // Saturday Dec 26, 6 AM: Friday's window has ended.
    expect(hoursOpen(weeknights, at("2026-12-26T14:00:00Z"))).toBe(false);
    // From Saturday morning the next opening is Monday 10 PM.
    expect(nextOpening(weeknights, at("2026-12-26T14:00:00Z"))).toBe(at("2026-12-29T06:00:00Z"));
  });

  it("reads only the weekdays a window names", () => {
    const weekends: WorkHours = {
      zone: LA,
      windows: [{ days: [0, 6], from: 9 * 60, to: 17 * 60 }],
    };
    // Wednesday Dec 23, noon.
    expect(hoursOpen(weekends, at("2026-12-23T20:00:00Z"))).toBe(false);
    // Saturday Dec 26, noon.
    expect(hoursOpen(weekends, at("2026-12-26T20:00:00Z"))).toBe(true);
    expect(nextOpening(weekends, at("2026-12-23T20:00:00Z"))).toBe(at("2026-12-26T17:00:00Z"));
  });

  it("opens at the earliest of several windows", () => {
    const two: WorkHours = {
      zone: LA,
      windows: [
        { days: [3], from: 20 * 60, to: 22 * 60 },
        { days: [3], from: 12 * 60, to: 13 * 60 },
      ],
    };
    // Wednesday Dec 23, 9 AM: noon comes before 8 PM.
    expect(nextOpening(two, at("2026-12-23T17:00:00Z"))).toBe(at("2026-12-23T20:00:00Z"));
  });

  it("is the whole day from its time when a window ends where it starts", () => {
    const allDay: WorkHours = { zone: LA, windows: [{ days: [2], from: 0, to: 0 }] };
    // Tuesday Dec 22, 11:59 PM, and Wednesday Dec 23, 12:00 AM.
    expect(hoursOpen(allDay, at("2026-12-23T07:59:00Z"))).toBe(true);
    expect(hoursOpen(allDay, at("2026-12-23T08:00:00Z"))).toBe(false);
  });

  it("keeps a window's local times across the night the clocks go forward", () => {
    // Sunday Mar 14, 2027: 2:00 AM PST becomes 3:00 AM PDT.
    const skipped: WorkHours = { zone: LA, windows: [{ days: EVERY_DAY, from: 120, to: 180 }] };
    // 1:30 AM PST: closed, and 2:00 to 3:00 never comes that night.
    expect(hoursOpen(skipped, at("2027-03-14T09:30:00Z"))).toBe(false);
    expect(hoursOpen(skipped, at("2027-03-14T10:00:00Z"))).toBe(false); // 3:00 AM PDT
    // So it opens next at 2:00 AM PDT on Monday.
    expect(nextOpening(skipped, at("2027-03-14T09:30:00Z"))).toBe(at("2027-03-15T09:00:00Z"));
    // A window across the skipped hour opens at its first minute.
    const across: WorkHours = { zone: LA, windows: [{ days: EVERY_DAY, from: 150, to: 240 }] };
    expect(nextOpening(across, at("2027-03-14T09:30:00Z"))).toBe(at("2027-03-14T10:00:00Z"));
    expect(hoursOpen(across, at("2027-03-14T10:59:00Z"))).toBe(true); // 3:59 AM PDT
  });

  it("is open both times through the hour the clocks go back", () => {
    // Sunday Nov 1, 2026: 1:00 to 2:00 AM happens in PDT, then again in PST.
    const repeated: WorkHours = { zone: LA, windows: [{ days: EVERY_DAY, from: 60, to: 120 }] };
    expect(hoursOpen(repeated, at("2026-11-01T08:30:00Z"))).toBe(true); // 1:30 AM PDT
    expect(hoursOpen(repeated, at("2026-11-01T09:30:00Z"))).toBe(true); // 1:30 AM PST
    expect(hoursOpen(repeated, at("2026-11-01T10:00:00Z"))).toBe(false); // 2:00 AM PST
  });

  it("reads hours in the zone saved with them, not this computer's", () => {
    const tokyo: WorkHours = {
      zone: "Asia/Tokyo",
      windows: [{ days: EVERY_DAY, from: 9 * 60, to: 10 * 60 }],
    };
    // 9:30 AM in Tokyo is 00:30 UTC.
    expect(hoursOpen(tokyo, at("2026-12-22T00:30:00Z"))).toBe(true);
    expect(hoursOpen(tokyo, at("2026-12-22T10:00:00Z"))).toBe(false);
  });

  it("is any time with no hours", () => {
    expect(hoursOpen(undefined, at("2026-12-22T17:21:00Z"))).toBe(true);
    expect(nextOpening(null, at("2026-12-22T17:21:00Z"))).toBe(at("2026-12-22T17:21:00Z"));
  });
});
