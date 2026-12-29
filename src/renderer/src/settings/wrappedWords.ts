import {
  formatLanguageDate,
  formatNumber,
  formatNumberParts,
  formatUsd,
} from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type { RecordRefusal, UsageWrapped, UsageWrappedQuery } from "@shared/usageWrapped";
import {
  presentNumbers,
  type WrappedColors,
  type WrappedLook,
  type WrappedNumber,
} from "@shared/wrappedPicture";
import { dollars } from "./usageWords";

/**
 * Every word and number the Wrapped picture and its options print
 * (docs/usage.md, "Wrapped"), from the catalog in the app's language.
 */

/** Why the numbers could not be read, as the home gives it. */
export const REFUSAL_WORDS: Readonly<Record<RecordRefusal, string>> = {
  get slow() {
    return m.settingsUsageWrappedReasonSlow();
  },
  get stopped() {
    return m.settingsUsageWrappedReasonStopped();
  },
  get unopened() {
    return m.settingsUsageWrappedReasonUnopened();
  },
  get failed() {
    return m.settingsUsageWrappedReasonFailed();
  },
};

export const LOOK_WORDS: Readonly<Record<WrappedLook, string>> = {
  get tiles() {
    return m.settingsUsageWrappedLookTiles();
  },
  get ring() {
    return m.settingsUsageWrappedLookRing();
  },
  get orbit() {
    return m.settingsUsageWrappedLookOrbit();
  },
};

export const COLOR_WORDS: Readonly<Record<WrappedColors, string>> = {
  get space() {
    return m.settingsUsageWrappedColorsSpace();
  },
  get ember() {
    return m.settingsUsageWrappedColorsEmber();
  },
  get day() {
    return m.settingsUsageWrappedColorsDay();
  },
};

export const WRAPPED_PERIOD_WORDS: Readonly<Record<UsageWrappedQuery["period"], string>> = {
  get year() {
    return m.settingsUsageWrappedPeriodYear();
  },
  get "30d"() {
    return m.settingsUsageWrappedPeriod30d();
  },
  get all() {
    return m.settingsUsageWrappedPeriodAll();
  },
};

/** A number as the picture prints it: its label, its value, a unit drawn smaller, and a line under it. */
export type WrappedFigure = {
  number: WrappedNumber;
  label: string;
  value: string;
  unit?: string;
  note: string;
};

export function numberLabel(number: WrappedNumber): string {
  switch (number) {
    case "tasks":
      return m.wrappedLabelTasks();
    case "day":
      return m.wrappedLabelDay();
    case "cost":
      return m.wrappedLabelCost();
    case "course":
      return m.wrappedLabelCourse();
    case "hours":
      return m.wrappedLabelHours();
    case "peak":
      return m.wrappedLabelPeak();
    case "merged":
      return m.wrappedLabelMerged();
    case "run":
      return m.wrappedLabelRun();
    case "models":
      return m.wrappedLabelModels();
    case "calls":
      return m.wrappedLabelCalls();
    case "tokens":
      return m.wrappedLabelTokens();
  }
}

function numberNote(number: WrappedNumber): string {
  switch (number) {
    case "tasks":
      return m.wrappedNoteTasks();
    case "day":
      return m.wrappedNoteDay();
    case "cost":
      return m.wrappedNoteCost();
    case "course":
      return m.wrappedNoteCourse();
    case "hours":
      return m.wrappedNoteHours();
    case "peak":
      return m.wrappedNotePeak();
    case "merged":
      return m.wrappedNoteMerged();
    case "run":
      return m.wrappedNoteRun();
    case "models":
      return m.wrappedNoteModels();
    case "calls":
      return m.wrappedNoteCalls();
    case "tokens":
      return m.wrappedNoteTokens();
  }
}

/** A weekday's short name in the app's language, 0 for Sunday. */
export function weekdayName(weekday: number): string {
  // January 1, 2023 was a Sunday.
  return formatLanguageDate(new Date(2023, 0, 1 + weekday), { weekday: "short" });
}

/** A local day's (YYYY-MM-DD) month, short, in the app's language. */
export function monthName(date: string): string {
  const [year, month] = date.split("-").map(Number);
  return formatLanguageDate(new Date(year ?? 2000, (month ?? 1) - 1, 1), { month: "short" });
}

/** Crew time in hours: whole past ten, otherwise two significant digits, so a short record never reads 0. */
function hours(ms: number): string {
  const value = ms / 3_600_000;
  return value >= 10
    ? formatNumber(Math.round(value))
    : formatNumber(value, { maximumSignificantDigits: 2 });
}

/** An estimate as a short amount: $18.4K, $212, and under a cent never as $0. */
function shortDollars(usd: number): string {
  if (usd < 1) return dollars(usd);
  const compact = formatNumberParts(usd, {
    style: "currency",
    currency: "USD",
    notation: "compact",
    maximumFractionDigits: 1,
  });
  // German and Japanese shorten only far higher, where compact alone would keep a tenth: 1444,8 $.
  if (compact.some((part) => part.type === "compact"))
    return compact.map((part) => part.value).join("");
  return formatUsd(Math.round(usd));
}

/**
 * The figure for `number`, or undefined when the read has nothing for it.
 * presentNumbers alone decides presence, so the view's places and the drawn figures line up.
 */
export function wrappedFigure(
  number: WrappedNumber,
  read: UsageWrapped,
): WrappedFigure | undefined {
  if (!presentNumbers(read).has(number)) return undefined;
  const value = figureValue(number, read);
  if (value === undefined) return undefined;
  return { number, label: numberLabel(number), note: numberNote(number), ...value };
}

function figureValue(
  number: WrappedNumber,
  read: UsageWrapped,
): { value: string; unit?: string } | undefined {
  switch (number) {
    case "tasks":
      return read.finished === undefined ? undefined : { value: formatNumber(read.finished) };
    case "day":
      return read.bestDay === undefined ? undefined : { value: weekdayName(read.bestDay) };
    case "cost":
      return read.cost === undefined ? undefined : { value: shortDollars(read.cost) };
    case "course":
      return read.decisions
        ? {
            value: formatNumber(read.decisions.changed / read.decisions.made, {
              style: "percent",
            }),
          }
        : undefined;
    case "hours":
      return read.crewMs === undefined ? undefined : { value: hours(read.crewMs) };
    case "peak":
      return read.peakCrew === undefined ? undefined : { value: formatNumber(read.peakCrew) };
    case "merged":
      return read.merged === undefined ? undefined : { value: formatNumber(read.merged) };
    case "run":
      return read.longestRunDays === undefined
        ? undefined
        : {
            value: formatNumber(read.longestRunDays),
            unit: m.wrappedRunUnit({ count: read.longestRunDays }),
          };
    case "models":
      return { value: formatNumber(read.models.length) };
    case "calls":
      return read.decisions ? { value: formatNumber(read.decisions.made) } : undefined;
    case "tokens":
      return read.tokens === undefined
        ? undefined
        : { value: formatNumber(read.tokens, { notation: "compact", maximumFractionDigits: 1 }) };
  }
}

/** The figure as one phrase for a screen reader or a menu: "Longest run: 23 days". */
export function figurePhrase(figure: WrappedFigure): string {
  return m.wrappedFigurePhrase({
    label: figure.label,
    value: figure.unit ? `${figure.value} ${figure.unit}` : figure.value,
  });
}

/** The year the read was made in, for the picture's title. */
function yearOf(read: UsageWrapped): string {
  return formatNumber(new Date(read.at).getFullYear(), { useGrouping: false });
}

/** The picture's title: "My 2026", "My last 30 days" or "My crew so far". */
export function wrappedTitle(read: UsageWrapped): string {
  switch (read.query.period) {
    case "year":
      return m.wrappedTitleYear({ year: yearOf(read) });
    case "30d":
      return m.wrappedTitle30d();
    case "all":
      return m.wrappedTitleAll();
  }
}

/** The period alone, for Crew orbit's title: "2026", "Last 30 days" or "All time". */
export function wrappedWhen(read: UsageWrapped): string {
  if (read.query.period === "year") return yearOf(read);
  return WRAPPED_PERIOD_WORDS[read.query.period];
}

/**
 * The corner under the picture: "Wrapped 2026", or the dates its record
 * covers, each with its year when the two fall in different years.
 */
export function wrappedStamp(read: UsageWrapped): string {
  if (read.query.period === "year") return m.wrappedStampYear({ year: yearOf(read) });
  const from = read.firstDay ?? read.days[0]?.date;
  const to = read.lastDay ?? read.days.at(-1)?.date;
  if (!from || !to) return m.wrappedBrand();
  const years = from.slice(0, 4) !== to.slice(0, 4);
  const day = (date: string) => {
    const [year, month, dayOfMonth] = date.split("-").map(Number);
    return formatLanguageDate(new Date(year ?? 2000, (month ?? 1) - 1, dayOfMonth ?? 1), {
      month: "short",
      day: "numeric",
      ...(years ? { year: "numeric" as const } : {}),
    });
  };
  return m.wrappedStampRange({ from: day(from), to: day(to) });
}

/** What the saved file is called, before its extension. */
export function wrappedFileName(read: UsageWrapped): string {
  return read.query.period === "year" ? m.wrappedFileYear({ year: yearOf(read) }) : m.wrappedFile();
}
