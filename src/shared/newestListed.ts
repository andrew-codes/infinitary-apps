import type { Listing } from "./listings";

/**
 * The version an add takes: the registry only ever adds one after the last
 * (scripts/registry/rules.mjs). Apart from the listing's schemas, which would ride into the phone's
 * Settings script with it.
 */
export function newestListed(listing: Listing): Listing["versions"][number] {
  return listing.versions[listing.versions.length - 1] as Listing["versions"][number];
}
