import {
  type ListedAddAnswer,
  type ListedAsk,
  type ListedFound,
  type ListedLook,
  type ListedRow,
  type Listing,
  type ListingsView,
  sameLogin,
} from "@shared/listings";
import type { ManagedPolicy } from "@shared/managedPolicy";
import { ownListing } from "../listings/madeItems";
import type { ShareHost } from "../listings/shareCommand";
import { gitSourceOf, judgeSource, limitsSources } from "./installSources";
import type { ListingIndex } from "./listingIndex";
import { listedHistory, listedRow, moreBy, searchListed } from "./listingSearch";
import type { PluginInstaller } from "./pluginInstaller";
import type { PluginRecords } from "./pluginRecords";

/**
 * Settings, Community's lists as the home answers them
 * (docs/personal-panels.md, "In Community"): the public list with what this
 * home knows of each listing, a look at one and its Add. The installer owns
 * every fetch and add, so a press here and asking the first mate are one path.
 */
export type CommunityLists = {
  /** The whole list, as windows and phones from before `find` read it. */
  view: (fresh: boolean) => Promise<ListingsView>;
  /** A page of what a question finds, each row with how it stands here. */
  find: (ask: ListedAsk) => Promise<ListedFound>;
  /** The listings as last read, asking for nothing, or null when none ever were. */
  held: () => Promise<readonly Listing[] | null>;
  look: (id: string) => Promise<ListedLook>;
  add: (id: string) => Promise<ListedAddAnswer>;
};

export function communityLists({
  listings,
  installer,
  records,
  made,
  policy,
}: {
  listings: Pick<ListingIndex, "view" | "keptView" | "held">;
  installer: Pick<PluginInstaller, "addListed" | "lookListed" | "holdsListed">;
  records: Pick<PluginRecords, "view">;
  /** The captain's own items and github.com sign-in, which say whose a listing is. */
  made: Pick<ShareHost, "items" | "login">;
  policy?: () => ManagedPolicy;
}): CommunityLists {
  /** The address as listed: an add also judges where the person's git settings send it. */
  const blocks = (): ((listing: Listing) => boolean) => {
    const limits = policy?.();
    if (!limits || !limitsSources(limits)) return () => false;
    return (one) => !judgeSource(limits, [gitSourceOf(one.repository)]).allowed;
  };
  const rowsOf = async (listings: readonly Listing[]): Promise<ListedRow[]> => {
    const blocked = blocks();
    const login = made.login();
    // Their folders are read from disk, so only for a row that could be one of them.
    const mayOwn = login !== undefined && listings.some((one) => sameLogin(one.author, login));
    const items = mayOwn ? await made.items() : [];
    return listings.map((listing) => {
      const added = installer.holdsListed(listing);
      const update = added ? records.view(listing.id)?.update : undefined;
      return {
        ...listedRow(listing),
        ...(added ? { added: true } : {}),
        ...(update === undefined ? {} : { update }),
        ...(blocked(listing) ? { blocked: true } : {}),
        ...(items.some((item) => ownListing([listing], item, login)) ? { mine: true } : {}),
      };
    });
  };
  return {
    async view(fresh) {
      const view = await listings.view(fresh);
      const ids = (rows: ListingsView["listings"]) => rows.map((one) => one.id);
      return {
        ...view,
        added: ids(view.listings.filter((one) => installer.holdsListed(one))),
        blocked: ids(view.listings.filter(blocks())),
      };
    },
    async find({ read, ...ask }) {
      const {
        state,
        readAt,
        listings: all,
      } = read === undefined ? await listings.keptView() : await listings.view(read === "newest");
      const { listings: page, ...found } = searchListed(all, ask);
      return { state, readAt, ...found, rows: await rowsOf(page) };
    },
    held: () => listings.held(),
    async look(id) {
      const look = await installer.lookListed(id);
      // Read after the look, which asked for the list again.
      const all = (await listings.held()) ?? [];
      const listing = all.find((one) => one.id === id);
      if (!listing) return look;
      const [row, ...more] = await rowsOf([listing, ...moreBy(all, listing)]);
      return row ? { ...look, about: { row, more, ...listedHistory(listing) } } : look;
    },
    add: (id) => installer.addListed(id),
  };
}
