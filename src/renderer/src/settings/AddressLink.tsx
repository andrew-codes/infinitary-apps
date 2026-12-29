import type { AddedItem } from "@shared/addedItems";
import { listedFilesPage } from "@shared/listings";
import "./communityLists.css";

/** Opens a page in the browser, from any of Community's tabs. */
export const openPage = (url: string) =>
  void window.infinitary.app.openExternal(url).catch(() => {});

/** A GitHub address drawn as a link, without its `https://`; `url` may name a page inside it. */
export function AddressLink({ address, url }: { address: string; url: string }) {
  return (
    <button
      type="button"
      className="fm-shared-link"
      data-shared-repository=""
      onClick={() => openPage(url)}
    >
      {address.replace("https://", "")}
    </button>
  );
}

const GITHUB_SOURCE = /^(https:\/\/github\.com\/[^/\s#?]+\/[^/\s#?]+)(?:\/(.+))?$/;

/**
 * The page of the files an added item came from: at the version added when
 * its listing named one, else its folder as it is now. Undefined for a
 * source with no page on GitHub, such as a folder or a package.
 */
export function addedPage({ source, commit }: AddedItem): string | undefined {
  const [, repository, folder] = GITHUB_SOURCE.exec(source) ?? [];
  if (!repository) return undefined;
  if (commit) return listedFilesPage(repository, commit, folder);
  // An address someone typed may end in a branch or a query, which is no folder.
  if (folder && /[#?]/.test(folder)) return undefined;
  return folder ? listedFilesPage(repository, "HEAD", folder) : repository;
}
