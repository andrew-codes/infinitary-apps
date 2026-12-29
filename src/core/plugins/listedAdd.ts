import type { AddedListing } from "@shared/addedItems";
import { type Said, said } from "@shared/i18n/said";
import type { ListedVersion, NotListed } from "./listingIndex";

/**
 * An add by a public listing (docs/personal-panels.md, "Adding a listed
 * one"): the git place its index entry names, held to that entry's one
 * commit, and the words for each way it is refused. The listing's own name
 * and description go nowhere from here: what the card says of an item is
 * read from its files.
 */

export type ListedAdd = {
  added: AddedListing;
  kind: "panel" | "runbook";
  /** The one commit the index lists for `added.version`. */
  commit: string;
};

export function listedAdd({ listing, version }: ListedVersion) {
  const { id, kind, author, repository, repositoryId, folder } = listing;
  return {
    source: "git" as const,
    spec: `${repository}#${version.commit}`,
    listed: {
      added: {
        id,
        version: version.version,
        author,
        repositoryId,
        ...(folder === undefined ? {} : { folder }),
      },
      kind,
      commit: version.commit,
    } satisfies ListedAdd,
  };
}

/** What the fetched files are, against what their listing says: undefined when they agree, else why not. */
export function notAsListed(
  { added, kind }: ListedAdd,
  item: { id: string; kind: "panel" | "runbook"; version: string | null },
): string | undefined {
  if (item.id === added.id && item.kind === kind && item.version === added.version)
    return undefined;
  // i18n-exempt: a tool answer the first mate words for the person.
  return `its files are the ${item.kind} "${item.id}" ${item.version}, not the ${kind} "${added.id}" ${added.version} its listing names.`;
}

// i18n-exempt: tool answers served to the first mate, a model, which words them for the person.
const NOT_LISTED: Record<NotListed, (id: string) => string> = {
  "out-of-reach": () =>
    "the list of shared panels and runbooks could not be read, so nothing from it can be added now. Try again once this computer is online.",
  unreadable: () =>
    "this version of Infinitary cannot read the list of shared panels and runbooks. An update to Infinitary may.",
  unlisted: (id) =>
    `nothing is listed under "${id.slice(0, 80)}". Name a listing by its id alone, as the list shows it.`,
  withdrawn: (id) => `"${id}" was withdrawn from the list, so it can no longer be added.`,
  moved: (id) =>
    `the listing "${id}" now names other files for a version already listed, which never changes. Nothing was changed.`,
};

export function notListedWords(why: NotListed, id: string): string {
  return NOT_LISTED[why](id);
}

/** The note a click leaves when the index no longer lists what its card showed, worded where it is shown. */
export function goneAtClick(title: string, why: NotListed): Said {
  switch (why) {
    case "out-of-reach":
    case "unreadable":
      return said("feedAddListingUnread", { title });
    case "withdrawn":
      return said("feedAddListingWithdrawn", { title });
    case "unlisted":
    case "moved":
      return said("feedAddListingMoved", { title });
  }
}
