/**
 * The registry's rules, with no network and no model (docs/public-ci.md, "The registry"): what a
 * listing pull request may change, how many reviews a day holds, when a listing merges, and what the
 * index and the bot's one comment on an item hold. The scripts that call GitHub decide nothing these
 * do not.
 */

import { createHash } from "node:crypto";
import { REGISTRY_BRANCH } from "../intake-labels.mjs";
import { PICTURES_CAP, pictureRefusal, pictureType } from "./pictures.mjs";

export { REGISTRY_BRANCH };
export const INDEX_PATH = "index.json";
/** The app refuses an index past 16 MB (src/core/plugins/listingIndex.ts), so a maintainer hears at half of it. */
export const INDEX_NOTICE_BYTES = 8 * 1024 * 1024;
export const AGREEMENT_STATUS = "Contributor License Agreement";
export const NEEDS_MAINTAINER = "needs maintainer";
/** "At most 3 an author and 60 in all a day": each review spends the intake plan's allowance. */
export const REVIEWS_PER_AUTHOR = 3;
export const REVIEWS_PER_DAY = 60;
/** "In doubt, refuse": a version whose review cannot run this often, a plan limit aside, stays unlisted. */
export const FAILED_REVIEWS = 3;
/** A listing file is a few hundred bytes a version; this is generous and keeps the index small. */
export const LISTING_BYTES_CAP = 20_000;
/** What one reading can hold whole; a bigger submission is refused, never read in part. */
export const REVIEW_CHARS_CAP = 300_000;

/** A submission's or a model's words as one line of code: no mention, link or markup of their own. */
export const quoted = (words) =>
  `\`${String(words ?? "")
    .replace(/[\s\p{Cc}\p{Cf}]+/gu, " ")
    .replaceAll("`", "'")
    .replaceAll("<", "‹")
    .slice(0, 600)}\``;

const LISTING_PATH = /^listings\/([a-z0-9]+(?:-[a-z0-9]+)*)\.json$/;

/** Whether `id` can name a listing file. */
export const isListingId = (id) => LISTING_PATH.test(listingPath(id));

export const listingPath = (id) => `listings/${id}.json`;

/** The one listing file a pull request changes, or why it may not merge. */
export function changedListing(files) {
  if (files.length !== 1)
    return { refusal: `It changes ${files.length} files. A listing pull request changes one file, listings/<id>.json.` };
  const [file] = files;
  const id = file.filename.match(LISTING_PATH)?.[1];
  if (!id) return { refusal: `It changes ${quoted(file.filename)}, which is not a listing file, listings/<id>.json.` };
  if (file.status !== "added" && file.status !== "modified")
    return { refusal: "A listing file is added or changed, never removed or renamed." };
  return { id, path: file.filename };
}

const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
const sorted = (value) => {
  if (Array.isArray(value)) return value.map(sorted);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])]));
};

/**
 * Why `listing` may not replace `before` (null for a new one) in a pull request by `author`, a login;
 * empty when it may. Both already fit the listing schema (src/shared/listings.ts). Which GitHub
 * account owns the repository is read from GitHub by the caller, not from either file.
 */
export function changeRefusals({ id, listing, before, author }) {
  const refusals = [];
  if (listing.id !== id) refusals.push(`Its id is ${quoted(listing.id)}; the file is named for ${quoted(id)}.`);
  if (listing.author.toLowerCase() !== author.toLowerCase())
    refusals.push("Its author is not the account that opened this pull request.");
  if (!before) {
    if (listing.withdrawn) refusals.push("A new listing cannot start withdrawn.");
    if (listing.versions.length !== 1) refusals.push("A new listing lists one version.");
    return refusals;
  }
  if (before.repositoryId !== listing.repositoryId)
    refusals.push(`${quoted(id)} is another listing: it points at a different repository. Choose another id.`);
  if (before.kind !== listing.kind) refusals.push("A listing keeps its kind.");
  if (before.withdrawn?.reason === "harmful")
    return [...refusals, "This listing was withdrawn as harmful. Only a maintainer changes it."];
  const kept = before.versions.every((version, i) => listing.versions[i] && same(version, listing.versions[i]));
  if (!kept) refusals.push("A listed version never changes and is never removed. Add a new version after the listed ones.");
  const added = listing.versions.length - before.versions.length;
  if (listing.withdrawn && listing.withdrawn.reason !== "author")
    refusals.push('An author withdraws a listing with the reason "author" alone.');
  if (added === 1) return refusals;
  // Taking a listing back adds no version and changes nothing else.
  const { withdrawn, ...rest } = listing;
  const { withdrawn: _was, ...listed } = before;
  if (added === 0 && withdrawn?.reason === "author" && !before.withdrawn && same(rest, listed)) return refusals;
  refusals.push("A change to a listing adds exactly one new version, or only takes the listing back.");
  return refusals;
}

/**
 * What the review reads of `files`, `{path, bytes}`: each as text, or whole as a picture when its
 * name claims one (./pictures.mjs); or why one cannot be read so. A picture goes on as base64.
 */
export function readFiles(files) {
  const texts = [];
  const pictures = [];
  let characters = 0;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for (const { path, bytes } of files) {
    characters += path.length;
    const type = pictureType(path);
    if (type) {
      const why = pictureRefusal(type, bytes);
      if (why) return { why: `${quoted(path)} ${why}` };
      pictures.push({ path, type, data: bytes.toString("base64") });
      continue;
    }
    let text;
    try {
      if (bytes.includes(0)) throw new Error("binary");
      text = decoder.decode(bytes);
    } catch {
      return { why: `${quoted(path)} is neither text nor a PNG, JPEG, GIF or WebP picture. The review reads nothing else.` };
    }
    characters += text.length;
    texts.push({ path, text });
  }
  if (characters > REVIEW_CHARS_CAP)
    return { why: `Its files hold more than ${REVIEW_CHARS_CAP.toLocaleString("en-US")} characters, more than one review reads whole.` };
  if (pictures.length > PICTURES_CAP) return { why: `It holds more than ${PICTURES_CAP} pictures, the most one review looks at.` };
  return { files: texts, pictures };
}

/** Whether another review may start for `author`, a numeric account id, on `day`. */
export function reviewRoom(reviews, { author, day }) {
  const today = reviews.filter((review) => review.day === day);
  if (today.length >= REVIEWS_PER_DAY) return { ok: false, why: `${REVIEWS_PER_DAY} reviews started today, the most a day holds.` };
  if (today.filter((review) => review.author === author).length >= REVIEWS_PER_AUTHOR)
    return { ok: false, why: `${REVIEWS_PER_AUTHOR} reviews started for this account today, the most a day holds.` };
  return { ok: true };
}

/** The index for the app to read: every listing, withdrawn ones included, by id, one a line. */
export function indexText(listings) {
  const ordered = listings.toSorted((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const lines = ordered.map((listing) => `\n${JSON.stringify(listing)}`);
  return `{"version":1,"listings":[${lines.join(",")}${lines.length > 0 ? "\n" : ""}]}\n`;
}

/** Git's id for a file holding `text`, which tells whether a file differs without reading it. */
export function blobId(text) {
  const bytes = Buffer.from(text);
  return createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
}

export const inPages = (all, size) =>
  Array.from({ length: Math.ceil(all.length / size) }, (_, i) => all.slice(i * size, (i + 1) * size));

export const listingText = (listing) => `${JSON.stringify(listing, null, 2)}\n`;

/** `listings` with `listing` in place of the one with its id. */
export const replaceListing = (listings, listing) => [...listings.filter((each) => each.id !== listing.id), listing];

/** The first line of the one comment the registry keeps on a listing pull request or a report. */
export const MARK = "<!-- registry-listing -->";
const BOT = "github-actions[bot]";
const REVIEW_LINE = /^<!-- registry-review day=(\d{4}-\d{2}-\d{2}) author=(\d+) head=([0-9a-f]{40}) -->$/;
const VERDICT_LINE = /^<!-- registry-verdict head=([0-9a-f]{40}) result=(pass|refused|harmful|not-harmful|unsure|check-refused|failed|answered) -->$/;

/** Only the workflow's own account writes as the bot with this first line, so no one else's words count. */
export const isRegistryComment = (comment) => comment.user?.login === BOT && comment.body?.split("\n")[0] === MARK;

/** The reviews and verdicts a registry comment records: whole lines only, so quoted words never count. */
export function readRecord(body) {
  const reviews = [];
  const verdicts = [];
  for (const line of String(body ?? "").split("\n")) {
    const review = line.match(REVIEW_LINE);
    if (review) reviews.push({ day: review[1], author: Number(review[2]), head: review[3] });
    const verdict = line.match(VERDICT_LINE);
    if (verdict) verdicts.push({ head: verdict[1], result: verdict[2] });
  }
  return { reviews, verdicts };
}

/** Where `head` stands now: the newest thing recorded about it. */
export const latestVerdict = (record, head) => record.verdicts.findLast((verdict) => verdict.head === head)?.result;

/** What a review settled about `head`; a check's refusal and a review that could not run settle nothing. */
export const reviewVerdict = (record, head) =>
  record.verdicts.findLast((v) => v.head === head && v.result !== "check-refused" && v.result !== "failed")?.result;

/** Adds to the record. A newer word ends an older check refusal; failed reviews are counted, so each stays. */
export function recordVerdict(record, head, result) {
  const stale = (v) => v.head === head && (v.result === "check-refused" || (v.result === result && result !== "failed"));
  record.verdicts = [...record.verdicts.filter((v) => !stale(v)), { head, result }];
}

/** The comment's body: its record, then what to tell the person now. */
export function commentBody({ reviews, verdicts }, words) {
  return [
    MARK,
    ...reviews.map((r) => `<!-- registry-review day=${r.day} author=${r.author} head=${r.head} -->`),
    ...verdicts.map((v) => `<!-- registry-verdict head=${v.head} result=${v.result} -->`),
    words,
  ].join("\n");
}

/** One answer of the report form, or null where it was left blank. */
function reportAnswer(body, label) {
  const lines = String(body ?? "").replaceAll("\r", "");
  const answer = lines.match(new RegExp(`^### ${label}\n+(?!### )([^\n]+)`, "m"))?.[1]?.trim();
  return answer && answer !== "_No response_" ? answer : null;
}

export function reportedId(body) {
  const answer = reportAnswer(body, "Listing");
  return answer && isListingId(answer) ? answer : null;
}

export const reportedVersion = (body) => reportAnswer(body, "Version");

/** The report form's own words for a report about a picture (.github/ISSUE_TEMPLATE/listing-report.yml). */
export const PICTURE_REASON = "Its picture is wrong or should not be shown";
export const reportsPicture = (body) => reportAnswer(body, "Reason") === PICTURE_REASON;
