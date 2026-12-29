import { type RowScrub, rowScrub } from "../storage/outsideDataScrub";
import type { AppPlaceId } from "./livePlaces";
import { dueRule } from "./outsideDataFiles";
import { READ_HOUR_MS } from "./outsideReads";
import type { OutsideDue } from "./savedOutsideData";

/** A place no conversation keeps (`LIVE_PLACES`, by "app"), as `SavedOutsideData` has it cleaned. */
export type OutsidePlace = {
  /** Replaces what is due, asked each minute: a place dear to read says itself when it is read again. */
  sweep: (due: OutsideDue) => Promise<void>;
  /** Replaces what is due now, for one kind or for `every` one, and answers the conversations whose words changed. */
  delete: (due: OutsideDue, every: boolean) => Promise<ReadonlySet<string>>;
};

/** Every such place of the list, so one added there does not compile until it has its pass. */
export type OutsidePlaces = Readonly<Record<AppPlaceId, OutsidePlace>>;

/** How often rows dear to read are looked through, by the grain the days are counted in. */
export const ROWS_READ_EVERY_MS = READ_HOUR_MS;

/**
 * A place in the app's database, whose one writer replaces what is due in
 * its rows and answers the conversations they are of, or undefined while it
 * cannot read them yet: those, and rows a fault left, are looked at again at
 * the next sweep. It runs before anything waits, so a delete's rows change
 * before a turn can be handed one.
 */
export function rowPlace({
  now,
  everyMs = 0,
  rewrite,
}: {
  now: () => number;
  everyMs?: number;
  rewrite: (scrub: RowScrub) => ReadonlySet<string> | undefined;
}): OutsidePlace {
  let next = Number.NEGATIVE_INFINITY;
  const replace = async (due: OutsideDue) => {
    next = Number.NEGATIVE_INFINITY;
    const changed = rewrite(rowScrub(dueRule(due.kinds)));
    if (changed) next = now() + everyMs;
    return changed ?? new Set<string>();
  };
  return {
    sweep: async (due) => {
      if (now() >= next) await replace(due);
    },
    delete: replace,
  };
}
