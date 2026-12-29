import { join } from "node:path";
import { type ShareAskFacts, shareVersion } from "@shared/listingShare";
import type { Listing } from "@shared/listings";
import { listingPath, listingText, REGISTRY_BRANCH } from "../../../scripts/registry/rules.mjs";
import type { Account, ListingPull, ShareGitHub } from "./shareGitHub";
import { blobOf, commitTree, fetchBranch, filesAt, pushCommit, remoteBranches } from "./shareTree";

/**
 * What the captain's click on a share does (docs/listing-share.md, "What the
 * click does"): the author's repository, their fork of the project, the
 * listing pull request and their acceptance, in that order. Each step first
 * reads whether it already happened, so a share stopped anywhere is finished
 * by running it again and nothing is made twice. What goes out is the commit
 * and listing the card showed, by git's own hash.
 */

export type PublishHost = {
  github: ShareGitHub;
  /** A share's own clock is its ask's, so running it again makes the same commit. */
  at: number;
  sleep: (ms: number) => Promise<void>;
};

/** What the card showed no longer holds, so the share needs a new draft and a new click. */
export class ShareChanged extends Error {}

/** GitHub makes a fork, and a new repository's address, a little after it answers. */
const READY_TRIES = 40;
const READY_EVERY_MS = 3_000;

export const listingBranch = (id: string) => `listing/${id}`;

export async function publishShare(share: ShareAskFacts, host: PublishHost): Promise<ListingPull> {
  const { github } = host;
  const account = await github.account();
  if (account.login !== share.login)
    // i18n-exempt: served to the crewmate as why the share stopped
    throw new ShareChanged(
      `the GitHub sign-in is ${account.login} now, and the card named ${share.login}`,
    );
  await agreed(share, host);
  await unlisted(share, account, host);
  const repositoryId =
    share.change === "list" ? await publishFiles(share, account, host) : share.listing.repositoryId;
  // i18n-exempt: served to the crewmate as why the share stopped
  if (repositoryId === undefined) throw new ShareChanged("the listing names no repository");
  const listing: Listing = { ...share.listing, repositoryId };
  const pull = await sendListing(share, listing, account, host);
  if (share.agreement && pull.state === "open") {
    await agreed(share, host);
    await github.accept(share.registry, pull.number, account);
  }
  return pull;
}

/** The tick accepted the words the card showed, and the project's check records whichever version stands when it reads the reply. */
async function agreed({ agreement, registry }: ShareAskFacts, { github }: PublishHost) {
  if (!agreement) return;
  const now = await github.agreement(registry);
  if (now.version !== agreement.version || now.text !== agreement.text)
    // i18n-exempt: served to the crewmate as why the share stopped
    throw new ShareChanged("the contributor agreement changed since the card was shown");
}

/**
 * Refuses, before anything is sent, a listing that changed since the card
 * was shown. A share run again after its pull request merged reads its own
 * listing there, which `sendListing` answers with that pull request.
 */
async function unlisted(
  share: ShareAskFacts,
  account: Account,
  { github }: PublishHost,
): Promise<void> {
  const { registry, listing, before } = share;
  const dir = join(share.dir, "registry.git");
  const tip = await fetchBranch(dir, registry, REGISTRY_BRANCH);
  const listed = (await filesAt(dir, tip)).get(listingPath(listing.id)) ?? null;
  if (listed === before) return;
  const pulls = await github.pulls(registry, account.login, listingBranch(listing.id));
  if (!pulls.some((pull) => pull.merged))
    // i18n-exempt: served to the crewmate as why the share stopped
    throw new ShareChanged(`the listing ${listing.id} changed since the card was shown`);
}

/** The author's repository holding the shown commit; answers GitHub's number for it. */
async function publishFiles(
  share: ShareAskFacts,
  account: Account,
  { github, sleep }: PublishHost,
): Promise<number> {
  const { repository, listing } = share;
  const commit = listing.versions.at(-1)?.commit;
  // i18n-exempt: served to the crewmate as why the share stopped
  if (!repository || !commit) throw new ShareChanged("the share holds no files");
  const fullName = `${account.login}/${repository.name}`;
  const bare = join(share.dir, `${repository.name}.git`);
  let held = await github.repository(fullName);
  if (!held && !repository.creates)
    // i18n-exempt: served to the crewmate as why the share stopped
    throw new ShareChanged(`${fullName} is gone since the card was shown`);
  held ??= await github.createRepository(repository.name, listing.description);
  if (held.private || held.owner.id !== account.id)
    // i18n-exempt: served to the crewmate as why the share stopped
    throw new ShareChanged(`${fullName} is not a public repository of ${account.login}`);
  if (listing.repositoryId !== undefined && held.id !== listing.repositoryId)
    // i18n-exempt: served to the crewmate as why the share stopped
    throw new ShareChanged(`${fullName} is another repository since the card was shown`);
  const branches = await ready(() => remoteBranches(bare, fullName), sleep);
  const tip = branches.get(repository.branch);
  if (tip === commit) return held.id;
  if (tip !== repository.parent || (repository.creates && branches.size > 0))
    // i18n-exempt: served to the crewmate as why the share stopped
    throw new ShareChanged(`${fullName} changed since the card was shown`);
  github.wrote = true;
  await pushCommit(bare, fullName, commit, repository.branch, repository.parent ?? "");
  return held.id;
}

/** The author's pull request into the registry branch, holding this listing alone. */
async function sendListing(
  share: ShareAskFacts,
  listing: Listing,
  account: Account,
  host: PublishHost,
): Promise<ListingPull> {
  const { github, sleep } = host;
  const { registry } = share;
  const dir = join(share.dir, "registry.git");
  const path = listingPath(listing.id);
  const bytes = Buffer.from(listingText(listing));
  const wanted = blobOf(bytes);
  const branch = listingBranch(listing.id);
  const pulls = await github.pulls(registry, account.login, branch);
  const holds = async (commit: string) => (await filesAt(dir, commit)).get(path) === wanted;

  const tip = await fetchBranch(dir, registry, REGISTRY_BRANCH);
  const listed = (await filesAt(dir, tip)).get(path) ?? null;
  if (listed === wanted) {
    // It already went through, before a stop kept its answer from the app.
    const merged = pulls.find((pull) => pull.merged);
    if (merged) return merged;
  }
  if (listed !== share.before)
    // i18n-exempt: served to the crewmate as why the share stopped
    throw new ShareChanged(`the listing ${listing.id} changed since the card was shown`);

  const fork = await github.fork(registry);
  const branches = await ready(() => remoteBranches(dir, fork), sleep);
  const there = branches.get(branch);
  if (there) await fetchBranch(dir, fork, branch);
  let head = there;
  if (!there || !(await holds(there))) {
    // i18n-exempt: public words on the project's pull request, which is in English
    head = await commitTree(
      dir,
      { parent: tip, files: [{ path, bytes }], keep: true },
      `${share.change === "withdraw" ? "Take back" : "List"} ${listing.id} ${shareVersion(listing)}`,
      account,
      host.at,
    );
    github.wrote = true;
    await pushCommit(dir, fork, head, branch, there ?? "");
  }
  const words = pullWords(share);
  const open = pulls.find((pull) => pull.state === "open");
  if (open) {
    if (open.title !== words.title) await github.rewordPull(registry, open.number, words);
    return open;
  }
  // Closed since this share opened it: its review answered, and a stopped share asks for no second one.
  const answered = pulls.find((pull) => pull.head === head && pull.openedAt >= host.at);
  return answered ?? github.openPull(registry, { ...words, head: `${account.login}:${branch}` });
}

/** The pull request's own words: the listing's facts, and nothing about the person or their computer. */
export function pullWords({ change, listing }: ShareAskFacts): { title: string; body: string } {
  const version = shareVersion(listing);
  if (change === "withdraw")
    // i18n-exempt: public words on the project's pull request, which is in English
    return {
      title: `Take back ${listing.id}`,
      body: `Takes back the ${listing.kind} ${listing.name}, listed from ${listing.repository}. Its author asked for this.`,
    };
  // i18n-exempt: public words on the project's pull request, which is in English
  return {
    title: `List ${listing.id} ${version}`,
    body: `Lists version ${version} of the ${listing.kind} ${listing.name}, from ${listing.repository}, under ${listing.license}.\n\nSent from Infinitary by its author.`,
  };
}

async function ready<T>(read: () => Promise<T>, sleep: PublishHost["sleep"]): Promise<T> {
  for (let tried = 1; ; tried++) {
    try {
      return await read();
    } catch (error) {
      if (tried >= READY_TRIES) throw error;
      await sleep(READY_EVERY_MS);
    }
  }
}
