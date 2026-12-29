import { type AddedListing, LISTING_WITHDRAWN_REASONS } from "@shared/addedItems";
import { type Listing, newerListed } from "@shared/listings";
import { z } from "zod";

/**
 * What the public list last said of an item added by its listing
 * (docs/personal-panels.md, "Updates and withdrawals"), kept on the item's
 * record so a stop holds across a restart and with no network. A read of the
 * list writes this and nothing else: it holds no file, commit or grant, so
 * nothing the list says can change what the item is.
 */
export const listingStateSchema = z.object({
  /** The newest version listed after the one added. */
  newer: z.string().optional(),
  /** The last version Activity named, which an older answer of the list does not forget. */
  told: z.string().optional(),
  withdrawn: z.enum(LISTING_WITHDRAWN_REASONS).optional(),
  /** `stopped` serves nothing until its owner turns it back on, whatever the list says next. */
  halt: z.enum(["stopped", "restarted"]).optional(),
  /** The one card about this stop went up. */
  asked: z.literal(true).optional(),
});

export type ListingState = z.infer<typeof listingStateSchema>;

/** The state after a read of the list, given the item's listing there, if it is there. */
export function afterRead(
  added: AddedListing,
  state: ListingState,
  listing: Listing | undefined,
): ListingState {
  // Another repository under the same id is another listing, which says nothing of this one.
  if (!listing || listing.repositoryId !== added.repositoryId)
    return { ...state, newer: undefined };
  const reason = listing.withdrawn?.reason;
  if (reason === "harmful")
    return { ...state, newer: undefined, withdrawn: reason, halt: state.halt ?? "stopped" };
  const { halt, asked, ...rest } = state;
  return {
    ...rest,
    newer: reason ? undefined : newerListed(listing, added.version),
    withdrawn: reason,
    // A stop outlives its mark; a restart does not, so a later harmful mark stops the item again.
    ...(halt === "stopped" ? { halt, asked } : {}),
  };
}

/** The state once its owner turned it back on: the harmful mark that stopped it no longer does. */
export function turnedOn(state: ListingState): ListingState {
  const { asked: _, ...rest } = state;
  return { ...rest, halt: "restarted" };
}
