/**
 * The registry's nightly pass, with no model (docs/public-ci.md, "The registry"): marks the listings
 * whose repository or commit is gone, makes the index again from the listing files, and keeps the
 * day's adds (./adds.mjs). A wrong mark
 * withdraws a listing with no person, so only GitHub's or git's own word that something is missing
 * marks one: a question that got no answer marks nothing.
 */

import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { REGISTRY_LISTING } from "../intake-labels.mjs";
import { dayOf } from "../intake/shadow/day.mjs";
import { ADDS_PATH, nextAdds } from "./adds.mjs";
import {
  blobId,
  INDEX_NOTICE_BYTES,
  INDEX_PATH,
  indexText,
  inPages,
  listingPath,
  listingText,
  NEEDS_MAINTAINER,
  REGISTRY_BRANCH,
} from "./rules.mjs";
import { blobText, commitRegistry, registryAt } from "./settle.mjs";

/**
 * The most one night sends. A repository's workflows share an hourly allowance, and even GitHub's
 * standard one, 1,000 REST requests and 1,000 GraphQL points, leaves the others most of each.
 */
export const NIGHT_REQUESTS = 400;
/** What the read of `adds.json`, the last commit, and the size and flagged-days notices may still need of it. */
const KEPT_REQUESTS = 30;
/** The job has 30 minutes; the rest of them hold the clones still running and the last commit. */
const NIGHT_MS = 20 * 60_000;
/** GitHub takes about 0.06 seconds a repository and gives up on a query after 10. */
const BATCH = 50;
/** How many listings are looked at between two commits of what was found. */
const COMMIT_EVERY = 1_000;
const CLONES_AT_ONCE = 4;
/** One listing alone can fail a batch and each smaller part it is in, 7 in a row; after more, GitHub is asked whether it answers at all. */
const FAILURES_IN_A_ROW = 10;
/**
 * The day each listing was last looked at, by id. Written only on a night that could not look at the
 * whole list, since after a whole one any order is fair.
 */
export const CHECKED_PATH = "checked.json";

const newestCommit = (listing) => listing.versions.at(-1).commit;

/**
 * Whether a clone of the repository holds the commit, as the app's add fetches it. Null when git
 * could not answer, which says nothing about the commit and marks nothing.
 */
export async function commitServed(address, commit) {
  const run = promisify(execFile);
  const dir = await mkdtemp(join(tmpdir(), "infinitary-registry-"));
  // A partial clone would otherwise fetch a missing commit from the server by its id.
  const env = { ...process.env, GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0" };
  try {
    await run("git", ["clone", "--quiet", "--bare", "--filter=tree:0", "--", address, dir], { env, timeout: 120_000 });
    const asked = run("git", ["-C", dir, "cat-file", "--batch-check"], { env });
    asked.child.stdin.end(`${commit}\n`);
    const answer = (await asked).stdout.trim();
    if (answer === `${commit} missing`) return false;
    return answer.startsWith(`${commit} commit `) ? true : null;
  } catch {
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** GitHub stopped answering, so the night ends with what it has. */
class Stopped extends Error {}

const repositoryPart = ({ repository }, i, fields) => {
  const [owner, name] = new URL(repository).pathname.slice(1).split("/");
  return `r${i}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { ${fields} }`;
};

/** Looks at listings a batch at a time, sending while `room` answers true and starting batches and clones while `inTime` does. */
function looker({ gh, served, room, inTime }) {
  let failures = 0;

  const failed = async (error) => {
    if (error.limited) throw new Stopped(error.message);
    if (++failures < FAILURES_IN_A_ROW) return;
    // Neighbors GitHub cannot answer for fail as many in a row as an outage does, and a night that
    // ended at them would leave them the longest unchecked, so every later one would end there too.
    await gh.ask("{ rateLimit { remaining } }").catch(() => {
      throw new Stopped(error.message);
    });
    failures = 0;
  };

  /**
   * Each listing with the repository GitHub names for it, null where it names none. A batch that
   * fails is asked again in halves, so one listing GitHub cannot answer for hides no other.
   */
  async function repositories(batch) {
    if (!room() || !inTime()) return [];
    const parts = batch.map((listing, i) =>
      repositoryPart(
        listing,
        i,
        `databaseId isPrivate defaultBranchRef { target { oid } } object(oid: "${newestCommit(listing)}") { ... on Commit { committedDate } }`,
      ),
    );
    try {
      const data = await gh.ask(`{ ${parts.join(" ")} }`, { retry: false });
      failures = 0;
      return batch.map((listing, i) => ({ listing, repository: data[`r${i}`] ?? null }));
    } catch (error) {
      await failed(error);
      if (batch.length === 1) return [{ listing: batch[0], repository: null }];
      const half = Math.ceil(batch.length / 2);
      return [...(await repositories(batch.slice(0, half))), ...(await repositories(batch.slice(half)))];
    }
  }

  /**
   * The ids of listings whose commit is in its default branch's history, which a clone always holds.
   * The history is read at the commit's own second: comparing the two instead fails the whole query
   * for one commit that is elsewhere.
   */
  async function onDefaultBranch(found) {
    if (found.length === 0 || !room()) return new Set();
    const parts = found.map(({ listing, repository }, i) => {
      const at = JSON.stringify(repository.object.committedDate);
      return repositoryPart(
        listing,
        i,
        `defaultBranchRef { target { ... on Commit { history(since: ${at}, until: ${at}, first: 20) { nodes { oid } } } } }`,
      );
    });
    try {
      const data = await gh.ask(`{ ${parts.join(" ")} }`, { retry: false });
      failures = 0;
      const holds = ({ listing }, i) =>
        data[`r${i}`]?.defaultBranchRef?.target?.history?.nodes.some((node) => node.oid === newestCommit(listing));
      return new Set(found.filter(holds).map(({ listing }) => listing.id));
    } catch (error) {
      // A clone answers for each of them instead.
      await failed(error);
      return new Set();
    }
  }

  /** "gone" or "there" by the repository's number, which a rename keeps; "unknown" for no answer, null when not asked. */
  async function byNumber(listing) {
    if (!room()) return null;
    try {
      const repository = await gh.find(`/repositories/${listing.repositoryId}`);
      return !repository || repository.private ? "gone" : "there";
    } catch {
      return "unknown";
    }
  }

  /** Whether each listing of `batch` is gone, by id; one the night could not get to is left out. */
  return async function look(batch) {
    const gone = new Map();
    const toClone = [];
    const maybeBehind = [];
    for (const { listing, repository } of await repositories(batch)) {
      if (repository?.databaseId === listing.repositoryId && !repository.isPrivate) {
        if (repository.defaultBranchRef?.target?.oid === newestCommit(listing)) gone.set(listing.id, false);
        else if (repository.object?.committedDate) maybeBehind.push({ listing, repository });
        else toClone.push(listing);
        continue;
      }
      const answer = await byNumber(listing);
      if (answer === "there") toClone.push(listing);
      else if (answer) gone.set(listing.id, answer === "gone");
    }
    const held = await onDefaultBranch(maybeBehind);
    for (const { listing } of maybeBehind) {
      if (held.has(listing.id)) gone.set(listing.id, false);
      else toClone.push(listing);
    }
    const cloning = Array.from({ length: CLONES_AT_ONCE }, async () => {
      while (toClone.length > 0 && inTime()) {
        const listing = toClone.pop();
        gone.set(listing.id, (await served(listing.repository, newestCommit(listing))) === false);
      }
    });
    await Promise.all(cloning);
    return gone;
  };
}

/** Opens an issue for a maintainer, unless the registry already opened one with this title that is still in `state`. */
async function tellMaintainer(gh, { title, state, body }) {
  // Listing pull requests carry this label too, but their authors open those.
  const mine = `creator=${encodeURIComponent("github-actions[bot]")}&labels=${encodeURIComponent(REGISTRY_LISTING)}`;
  if ((await gh.get(`/{repo}/issues?state=${state}&${mine}&per_page=100`)).some((issue) => issue.title === title)) return;
  await gh.send("POST", "/{repo}/issues", { title, body: body.join("\n\n"), labels: [REGISTRY_LISTING, NEEDS_MAINTAINER] });
}

const mb = (count) => (count / 1024 / 1024).toFixed(1);

/** Said once: the index only grows. */
const indexSize = (bytes) => ({
  title: `The registry's index.json passed ${mb(INDEX_NOTICE_BYTES)} MB`,
  state: "all",
  body: [
    `\`index.json\` on the \`${REGISTRY_BRANCH}\` branch is ${mb(bytes)} MB. The app refuses one over 16 MB, and then nobody can add a shared panel or runbook.`,
    'Plan a smaller or split index before it gets there (`docs/public-ci.md`, "The registry"). This is said once.',
  ],
});

/** Said again while a flagged day still waits and no such issue is open. */
const addsFlagged = (days) => ({
  title: "The add counter flagged days for a maintainer",
  state: "open",
  body: [
    `The counter behind \`${ADDS_PATH}\` holds ${days} flagged ${days === 1 ? "day" : "days"}: an item's adds jumped far above its usual. The totals on the list count them.`,
    "The share service's operator command `adds` lists the flagged days, and `correct-adds` sets a day right, to the same number where it was right, which clears its flag. Then close this issue; while a flagged day still waits, the next night opens another.",
  ],
});

/**
 * One night: looks at the listings unchecked longest until every one is looked at, the requests or the
 * time run out, or GitHub stops answering; commits what it found as it goes. `left` counts the
 * listings another night looks at, and `stopped` says why GitHub ended this one. `adds` asks the
 * counter, and `addsKept` says why its answer changed nothing.
 */
export async function markGone({ gh, served = commitServed, adds = null, now = Date.now, requests = NIGHT_REQUESTS }) {
  const start = now();
  const before = gh.calls;
  const inTime = () => now() - start < NIGHT_MS;
  const room = () => gh.calls - before < requests - KEPT_REQUESTS;
  const known = new Map();
  const { listings, files } = await registryAt(gh, REGISTRY_BRANCH, known);
  const checkedBlob = files.get(CHECKED_PATH);
  const checked = checkedBlob
    ? JSON.parse(await blobText(gh, checkedBlob))
    : {};
  const order = ({ id }) => `${checked[id] ?? ""} ${id}`;
  const waiting = listings.filter((listing) => !listing.withdrawn).sort((a, b) => (order(a) < order(b) ? -1 : 1));

  const looked = new Set();
  /** The commit each gone listing named when it was looked at, by id. */
  const found = new Map();
  let unsaved = [];
  let indexBytes = 0;
  const save = async (written = {}) => {
    const names = unsaved.length > 10 ? `${unsaved.length} listings` : unsaved.join(", ");
    await commitRegistry(gh, {
      message: names ? `Mark ${names} as gone` : "Make the index and the adds again",
      change: async (at) => {
        const branch = await registryAt(gh, at, known);
        const changes = [];
        const marked = branch.listings.map((listing) => {
          // A version listed since it was looked at names another commit, which nothing has judged.
          if (listing.withdrawn || found.get(listing.id) !== newestCommit(listing)) return listing;
          const withdrawn = { ...listing, withdrawn: { reason: "gone" } };
          changes.push({ path: listingPath(listing.id), content: listingText(withdrawn) });
          return withdrawn;
        });
        const index = indexText(marked);
        indexBytes = Buffer.byteLength(index);
        for (const [path, content] of [[INDEX_PATH, index], ...Object.entries(written)])
          if (branch.files.get(path) !== blobId(content)) changes.push({ path, content });
        return changes.length > 0 ? changes : null;
      },
    });
    unsaved = [];
  };

  const look = looker({ gh, served, room, inTime });
  let stopped;
  for (const [i, batch] of inPages(waiting, BATCH).entries()) {
    if (!room() || !inTime()) break;
    try {
      for (const [id, gone] of await look(batch)) {
        looked.add(id);
        if (!gone) continue;
        found.set(id, newestCommit(batch.find((listing) => listing.id === id)));
        unsaved.push(id);
      }
    } catch (error) {
      if (!(error instanceof Stopped)) throw error;
      stopped = error.message;
      break;
    }
    if (unsaved.length > 0 && ((i + 1) * BATCH) % COMMIT_EVERY === 0) await save();
  }

  const left = waiting.filter(({ id }) => !looked.has(id)).length;
  const today = dayOf(now());
  const days = waiting.map(({ id }) => [id, looked.has(id) ? today : checked[id]]).filter(([, day]) => day);
  const written = left > 0 ? { [CHECKED_PATH]: `${JSON.stringify(Object.fromEntries(days), null, 1)}\n` } : {};
  let addsKept;
  let flagged = 0;
  if (adds) {
    const blob = files.get(ADDS_PATH);
    try {
      const answer = await adds();
      flagged = answer.flagged ?? 0;
      const { text, why } = nextAdds({ before: blob && (await blobText(gh, blob)), answer, listings });
      if (text) written[ADDS_PATH] = text;
      addsKept = why;
    } catch (error) {
      // What the night found is still to be saved.
      addsKept = error.message;
    }
  }
  await save(written);
  if (indexBytes >= INDEX_NOTICE_BYTES) await tellMaintainer(gh, indexSize(indexBytes));
  if (flagged > 0) await tellMaintainer(gh, addsFlagged(flagged));
  return { gone: [...found.keys()], looked: looked.size, left, requests: gh.calls - before, ...(stopped ? { stopped } : {}), ...(addsKept ? { addsKept } : {}) };
}
