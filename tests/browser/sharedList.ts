import type { ListedAbout, ListedAsk, ListedFound, ListedRow, Listing } from "@shared/listings";
import { newestListed } from "@shared/newestListed";
import {
  listedHistory,
  listedRow,
  moreBy,
  searchListed,
} from "../../src/core/plugins/listingSearch";

/** The public list as a home holds it, with what it knows of this person's copies. */
export type SharedList = {
  state: ListedFound["state"];
  readAt: number | null;
  listings: Listing[];
  added?: string[];
  blocked?: string[];
  mine?: string[];
  /** Added at an older version than the list's newest. */
  behind?: string[];
};

/**
 * What a home holding `list` answers `inf:settings:listings:find`: the app's
 * own search, with each row's state as given here. How a home tells those
 * states is `src/core/plugins/communityLists.integration.test.ts`'s.
 */
export function foundIn(list: SharedList, ask: ListedAsk): ListedFound {
  const { listings, ...page } = searchListed(list.listings, ask);
  return {
    ...page,
    state: list.state,
    readAt: list.readAt,
    rows: listings.map((one) => rowIn(list, one)),
  };
}

/** What the same home says of one of its listings beside a look (`inf:settings:listings:look`). */
export function aboutIn(list: SharedList, id: string): ListedAbout {
  const one = list.listings.find((listing) => listing.id === id);
  if (!one) throw new Error(`Nothing listed as ${id}`);
  return {
    row: rowIn(list, one),
    ...listedHistory(one),
    more: moreBy(list.listings, one).map((other) => rowIn(list, other)),
  };
}

function rowIn(list: SharedList, one: Listing): ListedRow {
  const has = (ids: string[] | undefined) => ids?.includes(one.id) ?? false;
  return {
    ...listedRow(one),
    ...(has(list.added) || has(list.behind) ? { added: true } : {}),
    ...(has(list.blocked) ? { blocked: true } : {}),
    ...(has(list.mine) ? { mine: true } : {}),
    ...(has(list.behind) ? { update: newestListed(one).version } : {}),
  };
}
