import { z } from "zod";
import type { ActionLine } from "./actions";
import {
  type KeptFilesLength,
  type KeptFilesSaved,
  type KeptFilesView,
  keptFilesLengthSchema,
} from "./keptFiles";

// i18n-exempt: an operation's saved title, written in English like every catalog line's done
const KEPT_FOR: Record<KeptFilesLength, string> = {
  week: "for a week",
  "30-days": "for 30 days",
  "90-days": "for 90 days",
  year: "for a year",
  forever: "until removed",
};

/**
 * The catalog line for Keep a closed task's working files (INF-8658): the
 * same request Settings → General sends, on the captain's ask. Remove stays
 * the captain's (`actionCoverage.ts`): it deletes the kept files for good.
 */
export const keptFilesLines = {
  "kept-files": {
    area: "general",
    tier: "asked",
    change: "inf:retention:kept-files:set",
    current: "inf:retention:kept-files:get",
    value: z.strictObject({ length: keptFilesLengthSchema }),
    line: 'Set how long a closed task\'s working files (evidence, temporary folder, scratch) are kept after its close when asked: "week" (the default), "30-days", "90-days", "year" or "forever" (until the captain removes them). A shorter length deletes at once the kept files whose time it ends; goes says how many tasks\' files each length would delete now.',
    toRequest: (v) => [v.length],
    readValue: (c) => c as KeptFilesView,
    answers: (result) => {
      const { refused } = result as KeptFilesSaved;
      return refused === undefined ? undefined : { refused };
    },
    // i18n-exempt: an operation's saved title, written in English like every catalog line's done
    done: (v) => `working files kept ${KEPT_FOR[v.length as KeptFilesLength]}`,
  },
} as const satisfies Record<string, ActionLine>;
