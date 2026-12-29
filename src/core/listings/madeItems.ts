import type { MineItem, MineStands, ShareItem } from "@shared/listingShare";
import { type Listing, sameLogin } from "@shared/listings";
import { newestListed } from "@shared/newestListed";
import type { TaskService } from "../tasks/taskService";
import type { ShareHost } from "./shareCommand";
import { shareMarker, TAKE_BACK_MARKER } from "./shareFromApp";

/**
 * Settings, Community's Mine as the home answers it (docs/listing-share.md,
 * "Mine"): each panel and runbook the person made, with how it stands in the
 * public list. This is the one owner of which listing is theirs.
 */

const sameItem = (listing: Listing, item: ShareItem): boolean =>
  listing.kind === item.kind && listing.id === item.id;

/**
 * The listing that is the person's own `item`: its kind and id are the item's
 * and its author is `login`, their github.com sign-in.
 */
export function ownListing(
  listings: readonly Listing[],
  item: ShareItem,
  login: string | undefined,
): Listing | undefined {
  if (!login) return undefined;
  return listings.find((one) => sameItem(one, item) && sameLogin(one.author, login));
}

const WITHDRAWN = { author: "taken-back", harmful: "harmful", gone: "gone" } as const;

function standing(
  listings: readonly Listing[] | null,
  item: ShareItem,
  login: string | undefined,
): { stands: MineStands; version?: string } {
  if (!listings) return { stands: "unread" };
  const own = ownListing(listings, item, login);
  if (own)
    return {
      stands: own.withdrawn ? WITHDRAWN[own.withdrawn.reason] : "shared",
      version: newestListed(own).version,
    };
  // With nobody signed in, a listing under the item's id may be theirs or another person's.
  const unsure = !login && listings.some((one) => sameItem(one, item));
  return { stands: unsure ? "signed-out" : "unshared" };
}

export async function madeItems(parts: {
  items: ShareHost["items"];
  login: ShareHost["login"];
  held: () => Promise<readonly Listing[] | null>;
  tasks: Pick<TaskService, "listLive" | "markersFinding" | "markersOf">;
}): Promise<MineItem[]> {
  const { tasks } = parts;
  const [items, listings] = await Promise.all([parts.items(), parts.held()]);
  const login = parts.login();
  const live = tasks.listLive().map((task) => task.id);
  return items.map(({ kind, id, name }) => {
    const item = { kind, id };
    const [task] = tasks.markersFinding(live, { marker: shareMarker(item) }).keys();
    return {
      ...item,
      name,
      ...standing(listings, item, login),
      ...(task === undefined
        ? {}
        : {
            open: tasks.markersOf(task).includes(TAKE_BACK_MARKER)
              ? ("take-back" as const)
              : ("share" as const),
          }),
    };
  });
}
