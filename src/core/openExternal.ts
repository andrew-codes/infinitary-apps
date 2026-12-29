import { isSafeCardHref } from "@shared/linkify";

/**
 * Allowlist for the opens no card link asks for (sign-in pages, an
 * integration's pages, the host's own opens): any https, plus http loopback.
 * Broader than the window-open github host list; javascript:, file:, and
 * other schemes stay closed. A card's, thread's or record's link goes through
 * `opensFromCard`, which also takes listed private sites.
 */
export function isAllowedOpenExternalUrl(value: string): boolean {
  return isSafeCardHref(value);
}

/**
 * The window's gate on a link a card, a thread or a record asks to open
 * (`inf:app:open-external`): what `isAllowedOpenExternalUrl` takes, and
 * plain http to a name the captain's Private sites list covers, the list
 * read from the home only for such an address (`readSites`, the
 * `inf:browser:private-sites` read, on the home and from a view alike). A
 * list that cannot be read opens nothing more.
 */
export async function opensFromCard(
  value: string,
  readSites: () => Promise<readonly string[]>,
): Promise<boolean> {
  if (isSafeCardHref(value)) return true;
  if (!value.toLowerCase().startsWith("http:")) return false;
  let sites: readonly string[];
  try {
    sites = await readSites();
  } catch {
    return false;
  }
  return isSafeCardHref(value, sites);
}
