import { randomBytes } from "node:crypto";
import {
  type ListedAsk,
  type ListedFound,
  type ListedRow,
  listedAskSchema,
} from "@shared/listings";
import { fencedAnswer } from "@shared/outsideData";
import { z } from "zod";

/**
 * The first mate's read of the public list of shared panels and runbooks
 * (docs/personal-panels.md, "Finding one") through `app_state`: the search
 * every window asks (../plugins/listingSearch.ts), written for a model.
 * Anyone can write a listing's name and description, so every word of one
 * arrives between marks its writer could not forge, as data from outside
 * (docs/integrations.md, "Data from outside"), each held to its schema's
 * length. Which listing the captain means stays the first mate's judgment.
 */

export const LISTINGS_READ = "community.listings";
/** The label a listing's words are marked with. */
export const LISTINGS_FENCE = "shared-list";

export const listingSearchArgs = z.strictObject({
  text: z.string().max(80).optional(),
  kind: listedAskSchema.shape.kind,
  after: listedAskSchema.shape.after,
});

export const listingAsk = ({
  text = "",
  kind,
  after,
}: z.infer<typeof listingSearchArgs>): ListedAsk => ({
  words: text,
  ...(kind ? { kind } : {}),
  ...(after ? { after } : {}),
  read: "daily",
});

export function foundListings({ state, readAt, found, rows, next }: ListedFound, at: number) {
  const fence = { label: LISTINGS_FENCE, value: randomBytes(8).toString("hex"), at };
  return {
    // i18n-exempt: served to the first mate, a model, never shown
    ...(state === "ready" ? {} : { stale: STALE[state] }),
    readAt: readAt === null ? null : new Date(readAt).toISOString(),
    total: found.panel + found.runbook,
    ...(next === undefined
      ? {}
      : // i18n-exempt: served to the first mate, a model, never shown
        {
          more: "Not all of them: narrow them with text, or ask again with the last line's after.",
        }),
    ...(rows.length > 0
      ? {
          listings: fencedAnswer(
            [
              ...rows.map(row),
              // The place holds a listing's id, which its author chose, so it stays between the marks.
              ...(next === undefined ? [] : [JSON.stringify({ after: next })]),
            ].join("\n"),
            fence,
          ),
        }
      : {}),
  };
}

// i18n-exempt: served to the first mate, a model, never shown
const STALE = {
  "out-of-reach": "The list could not be read just now; this is the last reading.",
  unreadable: "This version of the app cannot read the newest list; this is the last reading.",
} as const;

/** The files' place is the add's own business, which takes an id alone. */
function row({ folder: _folder, commit: _commit, ...rest }: ListedRow): string {
  return JSON.stringify(rest);
}
