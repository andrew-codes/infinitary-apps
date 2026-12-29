/**
 * The release a person can get that holds an outside item's work (docs/outside-intake.md, "Thanked
 * on GitHub"): the earliest published desktop release, or the version the App Store offers for work
 * that reaches people only through the iPhone app. A phone tag is no proof: the store offered
 * version 0.29.0 while the tags already reached 0.37.0.
 */

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { findHoldingTags } from "./release-holds.mjs";

/** Apple's public lookup of the app, which needs no sign-in. */
export const STORE_LOOKUP = "https://itunes.apple.com/lookup?bundleId=com.getinfinitary.app&country=us";
const STORE_TIMEOUT_MS = 30_000;

export const DESKTOP = "desktop";
export const IPHONE = "iPhone";
export const ANDROID = "Android";

/** Files that ship in no app, which say nothing about where a change reaches people. */
const NO_APP = /^(?:docs|docs-site|tests|scripts|release-notes|\.github|\.claude)\//;

/**
 * The app a commit reaches people through, for a line that names none and for an outside pull
 * request. A change to both phone apps goes by the iPhone one, the only one with a public listing.
 */
export function appOfPaths(paths) {
  const shipped = paths.filter((path) => !NO_APP.test(path));
  if (shipped.length === 0 || !shipped.every((path) => /^(?:ios|android)\//.test(path))) return DESKTOP;
  return shipped.some((path) => path.startsWith("ios/")) ? IPHONE : ANDROID;
}

const git = (args, cwd) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/** The paths a commit changed against its first parent, so a merge commit's are its whole pull request's. */
const pathsOf = (commit, cwd) => git(["diff", "--name-only", "--no-renames", "-z", `${commit}^1`, commit, "--"], cwd).split("\0").filter(Boolean);

export const appOfCommit = (commit, cwd) => appOfPaths(pathsOf(commit, cwd));

/** The app a line's work reaches people through: the one it names, or its commit's. */
export const appOfLine = ({ commit, app }, cwd) => app ?? appOfCommit(commit, cwd);

/** What the App Store offers now, `{ version, releasedAt }`; null when it lists no version. */
export async function readStore(fetchImpl = fetch) {
  const response = await fetchImpl(STORE_LOOKUP, { signal: AbortSignal.timeout(STORE_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`The App Store answered ${response.status}`);
  const listed = (await response.json()).results?.[0];
  if (!/^\d+\.\d+\.\d+$/.test(listed?.version ?? "") || Number.isNaN(Date.parse(listed.currentVersionReleaseDate))) return null;
  return { version: listed.version, releasedAt: listed.currentVersionReleaseDate };
}

const holds = (tag, commit, cwd) => {
  try {
    git(["merge-base", "--is-ancestor", commit, `refs/tags/${tag}`], cwd);
    return true;
  } catch (error) {
    // 1 is git's "no"; a tag or commit it does not have, 128, is no answer.
    if (error.status === 1) return false;
    throw new Error(`git could not say whether ${tag} holds ${commit}`);
  }
};

/**
 * Where `work`, a list of `{ commit, app }`, is out: `{ release: { name, url, prerelease,
 * publishedAt } }`, or `{ waits }` saying what for. `releases` are the published ones
 * (`readReleases`) and `store` is `readStore`'s answer. Work in two apps is out once both are, and
 * the release named is the one people got last.
 */
export function publicRelease({ work, releases, store, repository, cwd }) {
  if (work.some(({ app }) => app === ANDROID)) return { waits: "Google Play, which has no public listing of the app" };
  const commitsFor = (app) => work.filter((each) => each.app === app).map(({ commit }) => commit);
  const found = [];
  const desktop = commitsFor(DESKTOP);
  if (desktop.length) {
    const held = findHoldingTags({ commits: desktop, cwd, fetch: false });
    if (!held.ok) throw new Error(held.error);
    const published = new Map(releases.map((release) => [release.tag, release]));
    const first = published.get(held.tags.find((tag) => published.has(tag)));
    if (!first) return { waits: "a published release that holds all of it" };
    found.push({ name: first.tag, url: first.url, prerelease: first.prerelease, publishedAt: first.publishedAt });
  }
  const phone = commitsFor(IPHONE);
  if (phone.length) {
    if (!store) return { waits: "the App Store, which lists no version" };
    const tag = `phone-v${store.version}`;
    if (!phone.every((commit) => holds(tag, commit, cwd))) return { waits: `the App Store, which offers ${store.version}` };
    found.push({
      name: `version ${store.version} for iPhone and iPad`,
      // A phone tag has no release of its own; GitHub shows the tag at this address.
      url: `https://github.com/${repository}/releases/tag/${tag}`,
      prerelease: false,
      publishedAt: store.releasedAt,
    });
  }
  return { release: found.reduce((last, each) => (Date.parse(each.publishedAt) > Date.parse(last.publishedAt) ? each : last)) };
}

async function main() {
  const { positionals } = parseArgs({ allowPositionals: true, options: {} });
  if (positionals.length === 0) {
    console.error("Usage: public-release.mjs <commit>...\nSays whether the version the App Store offers holds every commit.");
    process.exit(2);
  }
  const store = await readStore();
  const work = positionals.map((commit) => ({ commit, app: IPHONE }));
  console.log(JSON.stringify(publicRelease({ work, releases: [], store, repository: "infinitary-labs/infinitary-apps", cwd: process.cwd() }), null, 2));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(2);
  });
}
