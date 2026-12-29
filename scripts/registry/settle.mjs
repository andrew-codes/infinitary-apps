/**
 * The registry's writes on a listing pull request or a report (docs/public-ci.md, "The registry"),
 * with no model: `reserve` counts a review against the day's caps before it starts, and `settle`
 * answers once it is done, merging or withdrawing by writing the registry branch alone.
 */

import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { REGISTRY_LISTING } from "../intake-labels.mjs";
import { dayOf } from "../intake/shadow/day.mjs";
import { DETAILS_PATH, detailsText, readDetails, withItem, withoutPictures } from "./details.mjs";
import { fileAt, gitHub } from "./github.mjs";
import {
  AGREEMENT_STATUS,
  blobId,
  changeRefusals,
  commentBody,
  FAILED_REVIEWS,
  INDEX_PATH,
  indexText,
  inPages,
  isRegistryComment,
  listingPath,
  listingText,
  NEEDS_MAINTAINER,
  quoted,
  readRecord,
  recordVerdict,
  REGISTRY_BRANCH,
  replaceListing,
  reviewRoom,
  reviewVerdict,
} from "./rules.mjs";

const ITEM = (number) => `/{repo}/issues/${number}`;

async function registryComment(gh, number) {
  return (await gh.all(`${ITEM(number)}/comments?per_page=100`)).find(isRegistryComment) ?? null;
}

/** Writes the one comment on an item, and answers it: `record` is kept, `words` say where it stands now. */
async function keepComment(gh, number, comment, record, words) {
  const body = commentBody(record, words);
  if (comment?.body === body) return comment;
  if (!comment) return gh.send("POST", `${ITEM(number)}/comments`, { body });
  await gh.send("PATCH", `/{repo}/issues/comments/${comment.id}`, { body });
  return { ...comment, body };
}

/** Every review started on `day`, on any item: the caps' ledger is the registry's own comments. */
export async function reviewsOn(gh, day, now = Date.now()) {
  // A day in any zone began less than two days ago; `day` then picks its own.
  const since = new Date(now - 2 * 86_400_000).toISOString();
  const comments = await gh.all(`/{repo}/issues/comments?since=${since}&per_page=100`);
  return comments.filter(isRegistryComment).flatMap((comment) => readRecord(comment.body).reviews).filter((r) => r.day === day);
}

/** A pull request still the registry's to act on, or null: no job touches one based on another branch. */
async function registryPull(gh, number) {
  const pull = await gh.get(`/{repo}/pulls/${number}`);
  return pull.state === "open" && pull.base.ref === REGISTRY_BRANCH ? pull : null;
}

/**
 * Before a review: "review" once it is counted, "reused" when this version already has its verdict,
 * "wait" when the day's cap is spent. A report's version is the listed commit it reads again.
 */
export async function reserve({ gh, kind, number, checked, day }) {
  if (kind === "pull") {
    if (!(await registryPull(gh, number))) return "leave";
    await gh.send("POST", `${ITEM(number)}/labels`, { labels: [REGISTRY_LISTING] });
  }
  const comment = await registryComment(gh, number);
  const record = readRecord(comment?.body);
  if (reviewVerdict(record, checked.head)) return "reused";
  const room = reviewRoom(await reviewsOn(gh, day), { author: checked.author, day });
  if (!room.ok) {
    await keepComment(gh, number, comment, record, `Waiting for its review: ${room.why} It starts by itself once there is room.`);
    return "wait";
  }
  record.reviews.push({ day, author: checked.author, head: checked.head });
  await keepComment(gh, number, comment, record, "Its review is running.");
  return "review";
}

/** How many times a commit is tried when the branch moved under it, such as another listing merging first. */
const ATTEMPTS = 5;

/**
 * One commit on the registry branch, never another: the files `change` answers from the branch's
 * own state, on top of its newest commit. Losing a race reads that newer state and asks again.
 */
export async function commitRegistry(gh, { message, parents = [], change }) {
  for (let attempt = 1; ; attempt++) {
    const at = (await gh.get(`/{repo}/git/ref/heads/${REGISTRY_BRANCH}`)).object.sha;
    const files = await change(at);
    if (!files) return false;
    const base = (await gh.get(`/{repo}/git/commits/${at}`)).tree.sha;
    const tree = await gh.send("POST", "/{repo}/git/trees", {
      base_tree: base,
      tree: files.map((file) => ({ mode: "100644", type: "blob", ...file })),
    });
    const commit = await gh.send("POST", "/{repo}/git/commits", { message, tree: tree.sha, parents: [at, ...parents] });
    try {
      await gh.send("PATCH", `/{repo}/git/refs/heads/${REGISTRY_BRANCH}`, { sha: commit.sha, force: false });
      return true;
    } catch (error) {
      if (error.status !== 422 || attempt >= ATTEMPTS) throw error;
    }
  }
}

/** GitHub answers about 4,000 files asked for at once with a 502 after 10 seconds, and 250 within 2. */
const LISTINGS_PAGE = 250;

/** The text of one blob, whatever its size. */
export const blobText = async (gh, blob) =>
  Buffer.from((await gh.get(`/{repo}/git/blobs/${blob}`)).content, "base64").toString("utf8");

/** The entries of details.json among the branch's `files`, with `known` as `registryAt` takes it. */
export async function detailsAt(gh, files, known = new Map()) {
  const blob = files.get(DETAILS_PATH);
  if (blob && !known.has(blob)) known.set(blob, await blobText(gh, blob));
  return readDetails(blob && known.get(blob));
}

/** The blob or tree each name in one folder stands for. Part of a folder is never taken for the whole. */
export async function folderAt(gh, tree) {
  const answer = await gh.get(`/{repo}/git/trees/${tree}`);
  if (answer.truncated) throw new Error(`GitHub named only part of the files at ${tree}`);
  return new Map(answer.tree.map((entry) => [entry.path, entry.sha]));
}

/**
 * Each listing `index.json` holds, as the text of a file written by `listingText`, by that text's own
 * blob id. A file with that id holds that text, so one request stands for thousands of files, and a
 * file written another way, or changed by hand since, matches none and is read itself.
 */
async function textsInIndex(gh, blob) {
  const index = await blobText(gh, blob);
  let listings;
  try {
    ({ listings } = JSON.parse(index));
  } catch {
    // Someone's hand edit broke it, and it is about to be made again from the files.
  }
  return new Map((Array.isArray(listings) ? listings : []).map(listingText).map((text) => [blobId(text), text]));
}

/**
 * The branch at `ref`: every listing, and its top files' blobs by path. `known` keeps each listing
 * file's text by its blob, so reading a later commit with it asks only for the files that changed.
 */
export async function registryAt(gh, ref, known = new Map()) {
  const files = await folderAt(gh, ref);
  const folder = files.get("listings");
  if (!folder) return { files, listings: [] };
  const blobs = [...(await folderAt(gh, folder))].filter(([name]) => name.endsWith(".json")).map(([, blob]) => blob);
  const [owner, name] = gh.repository.split("/").map((part) => JSON.stringify(part));
  const unread = () => blobs.filter((blob) => !known.has(blob));
  if (unread().length > LISTINGS_PAGE && files.has(INDEX_PATH))
    for (const [blob, text] of await textsInIndex(gh, files.get(INDEX_PATH))) known.set(blob, text);
  for (const page of inPages(unread(), LISTINGS_PAGE)) {
    const asked = page.map((blob, i) => `b${i}: object(oid: "${blob}") { ... on Blob { text isTruncated } }`);
    const { repository } = await gh.ask(`{ repository(owner: ${owner}, name: ${name}) { ${asked.join(" ")} } }`);
    for (const [i, blob] of page.entries()) {
      const file = repository?.[`b${i}`];
      if (typeof file?.text !== "string" || file.isTruncated) throw new Error(`GitHub answered no listings at ${ref} for ${blob}`);
      known.set(blob, file.text);
    }
  }
  return { files, listings: blobs.map((blob) => JSON.parse(known.get(blob))) };
}

/**
 * Every listing file at `ref`, with `known` as `registryAt` takes it. The index is always made from
 * these files, so what a maintainer merges or edits on the branch by hand reaches it too.
 */
export const listingsAt = async (gh, ref, known) => (await registryAt(gh, ref, known)).listings;

async function merge(gh, pull, { listing, item }, takenBack) {
  const path = listingPath(listing.id);
  let refusals = [];
  const known = new Map();
  const merged = await commitRegistry(gh, {
    message: takenBack
      ? `Take back ${listing.id} (#${pull.number})`
      : `List ${listing.id} ${listing.versions.at(-1).version} (#${pull.number})`,
    // With the author's commit as a parent, GitHub reads the pull request as merged.
    parents: [pull.head.sha],
    change: async (at) => {
      const file = await fileAt(gh, path, pull.head.sha);
      const { files, listings } = await registryAt(gh, at, known);
      const changed = JSON.parse(file.text);
      // Judged against the branch as it is now: another pull request may have listed this id since.
      refusals = changeRefusals({
        id: listing.id,
        listing: changed,
        before: listings.find((each) => each.id === listing.id) ?? null,
        author: pull.user.login,
      });
      if (refusals.length > 0) return null;
      return [
        { path, sha: file.sha },
        { path: INDEX_PATH, content: indexText(replaceListing(listings, changed)) },
        ...(item ? [{ path: DETAILS_PATH, content: detailsText(withItem(await detailsAt(gh, files, known), item)) }] : []),
      ];
    },
  });
  return merged ? [] : refusals;
}

const bullets = (why) => why.map((each) => `- ${each}`).join("\n");

const failedReviews = (record, head) =>
  record.verdicts.filter((v) => v.head === head && v.result === "failed").length;

/**
 * A listing pull request's answer. `checked` is the check job's reading, and `review` the review
 * job's, or null where none ran. A take-back lists nothing new, so it needs no review.
 */
export async function settlePull({ gh, number, checked, review }) {
  const pull = await registryPull(gh, number);
  if (!pull || checked.head !== pull.head.sha) return "leave";
  const { head } = checked;
  let comment = await registryComment(gh, number);
  const record = readRecord(comment?.body);
  const say = async (words, verdict) => {
    if (verdict) recordVerdict(record, head, verdict);
    comment = await keepComment(gh, number, comment, record, words);
  };
  const label = () => gh.send("POST", `${ITEM(number)}/labels`, { labels: [REGISTRY_LISTING] });
  if (checked.action === "refused") {
    await label();
    // A review's refusal of this version stands; a check's is judged again on the next event.
    await say(`Not listed:\n${bullets(checked.why)}`, reviewVerdict(record, head) === "refused" ? undefined : "check-refused");
    return "refused";
  }
  const takenBack = checked.action === "takeback";
  if (takenBack) await label();
  else {
    const recorded = reviewVerdict(record, head);
    let given = recorded ?? review?.result;
    if (!recorded && review?.result === "failed") {
      recordVerdict(record, head, "failed");
      if (failedReviews(record, head) >= FAILED_REVIEWS) given = "refused";
    }
    if (given === "refused") {
      // A recorded refusal's comment already gives its reason.
      if (recorded !== "refused")
        await say(
          `Not listed: the review refused this version. ${quoted(review.reason)}\nA new version is reviewed again; to ask a maintainer to look, reply with /appeal.`,
          "refused",
        );
      return "refused";
    }
    if (given !== "pass") {
      // No review was counted, so the comment already says why it waits.
      if (!review) return "wait";
      await say(`Not listed yet: the review could not run (${quoted(review.reason)}). It is tried again by itself.`);
      return "wait";
    }
  }
  const statuses = await gh.all(`/{repo}/commits/${head}/statuses?per_page=100`);
  if (statuses.find((status) => status.context === AGREEMENT_STATUS)?.state !== "success") {
    await say("Passed. It lists once the Contributor License Agreement check passes.", "pass");
    return "wait";
  }
  // Written before the merge: a merge that fails is tried again without another review.
  await say("Passed. It is being listed.", "pass");
  const refusals = await merge(gh, pull, checked, takenBack);
  if (refusals.length > 0) {
    await say(`Not listed:\n${bullets(refusals)}`, "check-refused");
    return "refused";
  }
  await say(takenBack ? "Taken back." : "Listed.");
  return "merged";
}

/** A report's answer: only a harmful verdict withdraws, and a withdrawal only marks the listing. */
export async function settleReport({ gh, number, checked, review }) {
  const comment = await registryComment(gh, number);
  const record = readRecord(comment?.body);
  const say = async (words, result) => {
    if (result) recordVerdict(record, checked.head, result);
    await keepComment(gh, number, comment, record, words);
  };
  const forMaintainer = () => gh.send("POST", `${ITEM(number)}/labels`, { labels: [NEEDS_MAINTAINER] });
  const close = () => gh.send("PATCH", ITEM(number), { state: "closed", state_reason: "not_planned" });
  if (checked.action === "answered") {
    await say(`Nothing to review: ${checked.why}`, "answered");
    await close();
    return "answered";
  }
  if (checked.action === "refused") {
    await forMaintainer();
    await say(`A maintainer reads this report:\n${bullets(checked.why)}`, "unsure");
    return "maintainer";
  }
  if (!review) return "wait";
  if (review.result === "failed") recordVerdict(record, checked.head, "failed");
  const givenUp = review.result === "failed" && failedReviews(record, checked.head) >= FAILED_REVIEWS;
  if (review.result === "unavailable" || (review.result === "failed" && !givenUp)) {
    await say(`The review could not run (${quoted(review.reason)}). It is tried again by itself.`);
    return "wait";
  }
  if (review.result === "harmful") {
    const id = checked.listing.id;
    const known = new Map();
    await commitRegistry(gh, {
      message: `Withdraw ${id} as harmful (#${number})`,
      change: async (at) => {
        const listings = await listingsAt(gh, at, known);
        const listed = listings.find((each) => each.id === id);
        if (!listed || listed.withdrawn?.reason === "harmful") return null;
        const withdrawn = { ...listed, withdrawn: { reason: "harmful" } };
        return [
          { path: listingPath(id), content: listingText(withdrawn) },
          { path: INDEX_PATH, content: indexText(replaceListing(listings, withdrawn)) },
        ];
      },
    });
    await forMaintainer();
    await say(`Withdrawn as harmful. ${quoted(review.reason)}\nA maintainer takes a second look.`, "harmful");
    return "withdrawn";
  }
  if (review.result === "not-harmful" && checked.picture) {
    await forMaintainer();
    await say(`The review found no harm in the listed files. A maintainer looks at the picture. ${quoted(review.reason)}`, "unsure");
    return "maintainer";
  }
  if (review.result === "not-harmful") {
    await say(`The review found no harm in the listed files. ${quoted(review.reason)}`, "not-harmful");
    await close();
    return "kept";
  }
  await forMaintainer();
  await say(`The review is not sure, so nothing changes. A maintainer reads this report. ${quoted(review.reason)}`, "unsure");
  return "maintainer";
}

/** Why a take-down would leave a picture up, or take none; null when it takes one, or took it before. */
function takeDownRefusal(id, listed, entry) {
  if (!listed) return `no listing has the id ${JSON.stringify(id)}`;
  // The hourly start would read this version later and show its pictures.
  if (entry?.commit !== listed) return `the newest version of ${id} is not in ${DETAILS_PATH} yet. Start registry.yml with the id as details, then this again`;
  if (!entry.pictures?.length && !entry.takenDown) return `${id} lists no picture`;
  return null;
}

/**
 * Writes what the check read of a listed version into details.json, or takes an item's pictures out
 * of it. Neither touches the listing or the index.
 */
export async function settleDetails({ gh, checked }) {
  const down = checked.action === "pictures-down";
  const id = down ? checked.id : checked.item.id;
  const known = new Map();
  const wrote = await commitRegistry(gh, {
    message: down ? `Take down the pictures of ${id}` : `Read what ${id} holds`,
    change: async (at) => {
      const { files, listings } = await registryAt(gh, at, known);
      const items = await detailsAt(gh, files, known);
      // A version listed since the check read this one has been read by its own run.
      const listed = listings.find((each) => each.id === id)?.versions.at(-1).commit;
      if (!down && listed !== checked.item.commit) return null;
      const refusal = down && takeDownRefusal(id, listed, items.find((each) => each.id === id));
      if (refusal) throw new Error(`No picture was taken down: ${refusal}.`);
      const next = down ? withoutPictures(items, id) : withItem(items, checked.item);
      if (!next) return null;
      const content = detailsText(next);
      return files.get(DETAILS_PATH) === blobId(content) ? null : [{ path: DETAILS_PATH, content }];
    },
  });
  return wrote ? "written" : "nothing to change";
}

const readJson = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null);

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { pull: { type: "string" }, report: { type: "string" }, dir: { type: "string" } },
  });
  const [step] = positionals;
  const number = Number(values.pull || values.report);
  if (!["reserve", "settle"].includes(step) || !values.dir) {
    console.error("Usage: settle.mjs reserve|settle [--pull N|--report N] --dir DIR");
    process.exit(2);
  }
  const gh = gitHub({ repository: process.env.GITHUB_REPOSITORY, token: process.env.GITHUB_TOKEN });
  const kind = values.pull ? "pull" : "report";
  const checked = readJson(join(values.dir, "check.json"));
  // A review's verdict is one of the words ./review.mjs writes; its file is absent when none ran.
  const review =
    readJson(join(values.dir, "review.json")) ??
    (process.env.REVIEW_JOB === "failure" ? { result: "failed", reason: "the review job failed" } : null);
  if (!checked || checked.action === "done") return console.log(`Nothing to do: ${checked?.why ?? "no check"}.`);
  if (["details", "pictures-down"].includes(checked.action)) return console.log(await settleDetails({ gh, checked }));
  if (!number) throw new Error("A listing or a report is named by its number.");
  // The check job holds the listing for review; the merge reads the listing from GitHub again.
  const listing = readJson(join(values.dir, "input.json"))?.listing;
  if (step === "reserve") {
    const go = checked.action === "review" ? await reserve({ gh, kind, number, checked, day: dayOf(Date.now()) }) : "leave";
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `go=${go}\n`);
    return console.log(go);
  }
  const settle = kind === "pull" ? settlePull : settleReport;
  console.log(await settle({ gh, number, checked: { ...checked, listing }, review }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
