import {
  LISTED_EACH_ROWS,
  LISTED_ROWS,
  type ListedAsk,
  type Listing,
  sameLogin,
} from "@shared/listings";
import { newestListed } from "@shared/newestListed";

/**
 * The one search of the public list (docs/personal-panels.md, "Finding one"):
 * every window and the first mate's `community.listings` read ask it,
 * so the same words find the same items in the same order everywhere.
 *
 * With no words, the item first listed latest comes first, so a new version
 * never moves an item. With words, an item is found when it holds all of them,
 * or, when nothing does, as many as any holds come first; between equals, words
 * in the name come before the line, the line before the author or id, and then
 * the newest. An item's id settles what is left, so no two items tie.
 */

type Kind = Listing["kind"];

/** An item with the words it is found by, ready to compare. */
type Entry = {
  listing: Listing;
  /** The day it was first listed. */
  day: string;
  /** What a word is looked for in, from the closest place to the last. */
  places: readonly [name: string, line: string, rest: string];
};

/** Where an item stands in one search's order. */
type Rank = {
  /** How many of the words it holds. */
  held: number;
  /** The last of its places needed to hold them. */
  place: number;
  day: string;
  id: string;
};

/** Not withdrawn, newest first; made once for each reading of the list. */
const offeredOf = new WeakMap<readonly Listing[], readonly Entry[]>();

function offered(listings: readonly Listing[]): readonly Entry[] {
  const made = offeredOf.get(listings);
  if (made) return made;
  const entries = listings
    .filter((one) => !one.withdrawn)
    .map((listing): Entry => {
      const { id, name, description, author, versions } = listing;
      return {
        listing,
        day: versions[0]?.listedOn ?? "",
        places: [name.toLowerCase(), description.toLowerCase(), `${author} ${id}`.toLowerCase()],
      };
    })
    .sort((a, b) => inOrder(newestRank(a), newestRank(b)));
  offeredOf.set(listings, entries);
  return entries;
}

const newestRank = ({ day, listing }: Entry): Rank => ({ held: 0, place: 0, day, id: listing.id });

function inOrder(a: Rank, b: Rank): number {
  return (
    b.held - a.held ||
    a.place - b.place ||
    later(a.day, b.day) ||
    (a.id < b.id ? -1 : +(a.id > b.id))
  );
}

/** Days are written `2026-12-23`, so the later one is the greater text. */
const later = (a: string, b: string) => (a > b ? -1 : +(a < b));

function rankOf(entry: Entry, words: readonly string[]): Rank {
  const rank = newestRank(entry);
  for (const word of words) {
    const place = entry.places.findIndex((text) => text.includes(word));
    if (place < 0) continue;
    rank.held += 1;
    rank.place = Math.max(rank.place, place);
  }
  return rank;
}

const placeOf = ({ held, place, day, id }: Rank) => `${held}.${place}.${day}.${id}`;

/** A place as `placeOf` wrote it, which `listedAskSchema` admits no other form of. */
function rankAt(text: string): Rank {
  const [held, place, day = "", id = ""] = text.split(".");
  return { held: Number(held), place: Number(place), day, id };
}

export type ListedPage = {
  shared: Record<Kind, number>;
  found: Record<Kind, number>;
  listings: Listing[];
  next?: string;
};

export function searchListed(
  listings: readonly Listing[],
  { words: typed, kind, after, each }: Omit<ListedAsk, "read">,
): ListedPage {
  const all = offered(listings);
  const words = [...new Set(typed.toLowerCase().split(/\s+/).filter(Boolean))];
  const asked = kind ? all.filter(({ listing }) => listing.kind === kind) : all;
  const from = after === undefined ? undefined : rankAt(after);
  let ranked = asked.map((entry) => ({ entry, rank: rankOf(entry, words) }));
  if (words.length > 0) {
    ranked = ranked.filter(({ rank }) => rank.held > 0);
    // Someone reading on through the closest keeps them, though an item holding every word was
    // listed since.
    const readsClosest = from !== undefined && from.held < words.length;
    if (!readsClosest && ranked.some(({ rank }) => rank.held === words.length))
      ranked = ranked.filter(({ rank }) => rank.held === words.length);
    ranked.sort((a, b) => inOrder(a.rank, b.rank));
  }
  const found = ranked.map(({ entry }) => entry);
  const counts = { shared: perKind(all), found: perKind(found) };
  if (each) {
    const first = (one: Kind) =>
      found
        .flatMap(({ listing }) => (listing.kind === one ? [listing] : []))
        .slice(0, LISTED_EACH_ROWS);
    return { ...counts, listings: [...first("runbook"), ...first("panel")] };
  }
  // Continued from the last row's own place in the order, not a count of rows: a list read again
  // between two pages may have gained or lost items before it.
  const rest = from ? ranked.filter(({ rank }) => inOrder(from, rank) < 0) : ranked;
  const page = rest.slice(0, LISTED_ROWS);
  const last = page.at(-1);
  return {
    ...counts,
    listings: page.map(({ entry }) => entry.listing),
    ...(last && rest.length > page.length ? { next: placeOf(last.rank) } : {}),
  };
}

function perKind(entries: readonly Entry[]): Record<Kind, number> {
  const runbook = entries.reduce((sum, one) => sum + +(one.listing.kind === "runbook"), 0);
  return { runbook, panel: entries.length - runbook };
}

/** A found listing without its older versions, which no reader of a row needs. */
export function listedRow(listing: Listing) {
  const { id, kind, name, description, author, repository, folder, license } = listing;
  const { version, commit } = newestListed(listing);
  return {
    ...{ id, kind, name, description, author, repository, license },
    ...(folder === undefined ? {} : { folder }),
    version,
    commit,
  };
}

/** What an item's page says of its listing beyond the row: its versions newest first, and a withdrawal. */
export function listedHistory({ versions, withdrawn }: Listing) {
  return {
    versions: versions.map(({ version, listedOn }) => ({ version, listedOn })).reverse(),
    ...(withdrawn ? { withdrawn } : {}),
  };
}

/** The same author's other offered items, newest first. */
export function moreBy(listings: readonly Listing[], item: Listing): Listing[] {
  return offered(listings)
    .map(({ listing }) => listing)
    .filter((one) => one.id !== item.id && sameLogin(one.author, item.author));
}
