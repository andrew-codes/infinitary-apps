import { agoShown } from "@shared/ago";
import { currentLanguage } from "@shared/i18n/current";
import * as m from "@shared/i18n/messages.generated";
import type { ListedRefusal, Listing, ListingsView } from "@shared/listings";
import { DISCORD_INVITE_URL, STAR_PAGE_URL, X_PAGE_URL } from "@shared/releaseTracking";

/**
 * What Settings' Community lists and says, for the window's tab
 * (./CommunityLists.tsx, ./CommunityTab.tsx) and the phone's page
 * (./phonePages.ts) alike. The window's rows arrive already searched; the
 * phone holds the whole list, so `sharedItems` finds and orders its rows.
 */

export type SharedKind = Listing["kind"];

/** Rows the phone draws first of each kind, and how many its Show more adds. */
export const FIRST_ROWS = 6;
export const MORE_ROWS = 20;

/** The words typed in the find field, each of which an item has to hold. */
export function wordsAsked(text: string): string[] {
  return text.toLowerCase().split(/\s+/).filter(Boolean);
}

/** The items of a kind still shared that hold every word asked for, by name. */
export function sharedItems(
  listings: readonly Listing[],
  kind: SharedKind,
  asked: readonly string[],
): Listing[] {
  return listings
    .filter((one) => one.kind === kind && !one.withdrawn && matches(one, asked))
    .sort((a, b) => a.name.localeCompare(b.name, currentLanguage()));
}

function matches({ id, name, description, author }: Listing, words: readonly string[]): boolean {
  const own = `${id} ${name} ${description} ${author}`.toLowerCase();
  return words.every((word) => own.includes(word));
}

export function sharedKindName(kind: SharedKind): string {
  return kind === "runbook" ? m.communityRunbooks() : m.communityPanels();
}

/** What stands in for a kind's rows when it has none. `never` is a list no answer ever filled. */
export function noSharedItems(kind: SharedKind, never: boolean, asking: boolean): string {
  if (never) return asking ? m.communityReading() : m.communityNotRead();
  return kind === "runbook" ? m.communityNoRunbooks() : m.communityNoPanels();
}

/** Why the list may not be the newest, or null while it is. */
export function staleListWords(
  state: ListingsView["state"] | undefined,
  readAt: number | null,
  now: number,
): string | null {
  if (state === "unreadable") return m.communityUnreadable();
  if (state !== "out-of-reach") return null;
  return readAt === null
    ? m.communityOutOfReachNever()
    : m.communityOutOfReach({ ago: agoShown(readAt, now) });
}

/** Why an item is not shown or added. */
export function refusalWords(why: ListedRefusal): string {
  switch (why) {
    case "out-of-reach":
      return m.communityOutOfReachNever();
    case "unreadable":
      return m.communityUnreadable();
    case "unlisted":
    case "withdrawn":
      return m.communityWhyGone();
    case "moved":
      return m.communityWhyMoved();
    case "blocked":
      return m.settingsPolicyBlocked();
    case "unfetched":
      return m.communityWhyUnfetched();
    case "taken":
      return m.communityWhyTaken();
    case "unusable":
      return m.communityWhyUnusable();
  }
}

export type CommunityLink = {
  id: "github" | "discord" | "x";
  title: string;
  line: string;
  url: string;
  /** What a screen reader hears for a button that reads only Open. */
  name: string;
};

/** The project on GitHub with its star ask, its Discord and its account on X. */
export function communityLinks(starred: boolean): CommunityLink[] {
  return [
    {
      id: "github",
      title: m.settingsCommunityGitHub(),
      line: starred ? m.settingsCommunityGitHubStarred() : m.settingsCommunityGitHubAsk(),
      url: STAR_PAGE_URL,
      name: m.settingsCommunityGitHubOpen(),
    },
    {
      id: "discord",
      title: m.settingsCommunityDiscord(),
      line: m.settingsCommunityDiscordLine(),
      url: DISCORD_INVITE_URL,
      name: m.settingsCommunityDiscordOpen(),
    },
    {
      id: "x",
      title: m.settingsCommunityX(),
      line: m.settingsCommunityXLine(),
      url: X_PAGE_URL,
      name: m.settingsCommunityXOpen(),
    },
  ];
}
