/**
 * Which outside items an intake round owes a look, in batches (docs/outside-intake.md, "The list").
 * It reads only metadata the list step saved with `infinitary-forge-axi read --fields ... > file`:
 * numbers, times, logins, author associations, labels and comment counts, never an item's words;
 * and the items already in flight from the task record answers it saved (in-flight.mjs). It names
 * each GitHub read still to save as a whole command, since the list step never prints a saved file
 * and so cannot learn a time such as the oldest open item's filing to write a read's path itself.
 */

import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { decode } from "@toon-format/toon";
import { weekLine } from "./reproduce/week.mjs";
import { HANDOFF_LABELS, isRegistryItem, PR_WELCOME } from "../intake-labels.mjs";
import { readMethodTemplates } from "./draft-check.mjs";
import { inFlightFrom, readTaskAnswers } from "./in-flight.mjs";
import { isAutomation, isBotCrewReply, leftAlone, loginOf, mayWrite, WORKFLOW_BOT, WRITES } from "./outside.mjs";
import { GITHUB_HANDS_OVER, onGitHubsList, windowOf } from "./sending.mjs";
import { newestFirst } from "./shadow/newest-artifact.mjs";
import { CHECK_FAILS, WHY } from "./whose-turn.mjs";

export const BATCH_SIZE = 20;
/** GitHub's largest page; a saved page holding fewer items is a list's last. */
export const PAGE_SIZE = 100;

const ITEM_FIELDS = [
  "number",
  "created_at",
  "updated_at",
  "comments",
  "user.login",
  "user.type",
  "author_association",
  "labels.name",
  "pull_request.url",
];
const COMMENT_FIELDS = ["issue_url", "created_at", "user.login", "user.type", "author_association", "id"];
const PULL_FIELDS = ["number", "head.sha", "base.ref"];
const PUSH_FIELDS = ["workflow_runs.head_sha", "workflow_runs.created_at"];
const HOUR = 3_600_000;

const NEVER_LABEL = "waiting on author";
const ACCEPTED_LABEL = "accepted";

/**
 * How old GitHub's index of whose turn each item is may be: past it the recheck stopped running
 * (docs/outside-intake.md, "Whose turn it is"), and the round lists as it does without one.
 */
const TURNS_KEPT = 3 * HOUR;

/** "None today" still hears of a step that finished after the evening round or over a day with no round. */
const NEWS_LOOKBACK = 48 * HOUR;

const labelsOf = (item) => (item.labels ?? []).map((label) => (typeof label === "string" ? label : label.name));
const at = (iso) => Date.parse(iso);

/** The logins whose write access decides something and that have no saved permission yet. */
export function loginsToRead({ open = [], closed = [], comments = [], permissions = {} }) {
  const logins = new Set();
  for (const thing of [...open, ...closed, ...comments]) {
    const login = loginOf(thing);
    if (login && mayWrite(thing) && !(login in permissions)) logins.add(login);
  }
  return [...logins].sort();
}

const issueOf = (comment) => Number(String(comment.issue_url ?? comment.issue ?? "").match(/(\d+)$/)?.[1]);

const writerIn = (permissions) => (thing) => mayWrite(thing) && WRITES.has(permissions[loginOf(thing)]);

/** Why the list leaves an item out whatever its comments say, by its name in `skipped`; null when they decide. */
function neverListed(item, canWrite, base) {
  const labels = labelsOf(item);
  const why = leftAlone(item, { labels, canWrite: canWrite(item), base });
  return why !== "registry" && labels.includes(NEVER_LABEL) ? "waitingOnAuthor" : why;
}

/**
 * Labels under which every comment of the workflow account counts as the crew's, unread. On an open
 * issue that account writes only replies and the timer's reminder, which comes only after a crew
 * reply, so this never hides that a first reply is owed. `pr-welcome` stays on for as long as the
 * issue is open, so reading its reply would add a read for each such issue to every full sweep.
 */
const REPLIED_LABELS = [...HANDOFF_LABELS, PR_WELCOME];
const repliedByLabel = (item) => labelsOf(item).some((name) => REPLIED_LABELS.includes(name));

/**
 * The owed items in batches. `since` is when the previous round started, or null for the day's
 * first round, which reads every open item's comments. Returns the batches in order: items with
 * no crew reply first, oldest filed first, then the rest, accepted pull requests first and then
 * the item waiting longest since an outside account last acted.
 *
 * A comment marked `crewReply` is a reply GitHub's side posted, and counts as the crew's. `local`
 * is given by a local round alone, which shares the open issues with GitHub's side: `now`; `sends`,
 * whether GitHub's side hands over; `news`, items a finished step has something to say on, with when;
 * and `waiting`, items a live waiting task carries. Then an issue GitHub handed over is listed
 * until a waiting task carries it and again on news, on `unanswered` news whatever the crew replied
 * since, and, while GitHub hands over, an unlabeled one only once it left GitHub's list
 * (`onGitHubsList`); one labeled `pr-welcome`, which GitHub never takes, at once. `quiet` numbers
 * the items a round owed nothing and nothing moved since (`quietItems`), which no batch holds.
 *
 * `turns` is GitHub's newest index of whose turn each item is, or null: a pull request whose check
 * fails waits on its author through any reply the index read, and an edit or reopening that answered
 * the crew, which no other saved read shows, counts as an outside act.
 */
export function owedItems({
  since = null,
  open = [],
  closed = [],
  comments = [],
  permissions = {},
  pulls = [],
  pushes = [],
  inFlight = [],
  quiet = [],
  local = null,
  turns = null,
  batchSize = BATCH_SIZE,
}) {
  const missing = loginsToRead({ open, closed, comments, permissions });
  if (missing.length) throw new Error(`No saved permission for ${missing.join(", ")}: read each first`);
  const sinceMs = since === null ? null : at(since);
  const canWrite = writerIn(permissions);

  const byItem = new Map();
  for (const comment of comments) {
    const number = issueOf(comment);
    if (!Number.isInteger(number)) continue;
    if (!byItem.has(number)) byItem.set(number, []);
    byItem.get(number).push(comment);
  }
  const headOf = new Map(pulls.map((pull) => [pull.number, pull.head?.sha ?? pull.head_sha]));
  const pushTimes = new Map();
  for (const push of pushes) {
    const first = pushTimes.get(push.head_sha);
    if (first === undefined || at(push.created_at) < first) pushTimes.set(push.head_sha, at(push.created_at));
  }
  const flying = new Set(inFlight.map(Number));
  const resting = new Set(quiet);
  const rested = [];
  // The label follows a listing pull request's opening by some minutes; its base says so at once.
  const baseOf = new Map(pulls.map((pull) => [pull.number, pull.base?.ref ?? pull.base_ref]));
  const news = new Map();
  for (const { number, at: time } of local?.news ?? []) news.set(number, Math.max(news.get(number) ?? -Infinity, at(time)));
  const unanswered = new Set((local?.news ?? []).filter((item) => item.unanswered).map((item) => item.number));
  const waiting = new Set(local?.waiting ?? []);
  const turnNow = new Map((turns?.items ?? []).map((entry) => [entry.number, entry]));
  const skipped = { registry: 0, waitingOnAuthor: 0, canWrite: 0, automation: 0, inFlight: 0, unchanged: 0, ...(local ? { onGitHub: 0, quiet: 0 } : {}) };

  const fresh = [];
  const follow = [];
  /** Since when each open item has been owed an answer, by number. */
  const owedSince = {};
  const consider = (item, isClosed) => {
    const labels = labelsOf(item);
    const never = neverListed(item, canWrite, baseOf.get(item.number));
    if (never) return skipped[never]++;
    if (flying.has(item.number)) return skipped.inFlight++;
    if (!isClosed && resting.has(item.number)) {
      rested.push(item.number);
      return skipped.quiet++;
    }
    const seen = byItem.get(item.number) ?? [];
    const handedOver = HANDOFF_LABELS.some((name) => labels.includes(name));
    const replied = repliedByLabel(item);
    const fromGitHub = (c) => c.crewReply || (replied && loginOf(c) === WORKFLOW_BOT);
    // A bot's comment and the crew's own comments never move the item's clock.
    const crew = seen.filter((c) => fromGitHub(c) || (!isAutomation(c) && canWrite(c))).map((c) => at(c.created_at));
    const outside = seen.filter((c) => !isAutomation(c) && !canWrite(c)).map((c) => at(c.created_at));
    const head = headOf.get(item.number);
    if (item.pull_request && !isClosed && head && pushTimes.has(head)) outside.push(pushTimes.get(head));
    const turn = isClosed ? undefined : turnNow.get(item.number);
    const sameVersion = !item.pull_request || turn?.head === head;
    const readAll = outside.every((time) => time <= at(turns?.readAt));
    if (turn?.turn === "author" && CHECK_FAILS.has(turn.why) && sameVersion && readAll) return skipped.waitingOnAuthor++;
    if (turn?.why === WHY.answered && turn.actAt && (sinceMs === null || at(turn.actAt) >= sinceMs)) outside.push(at(turn.actAt));
    const newestCrew = crew.length ? Math.max(...crew) : null;
    const newestOutside = outside.length ? Math.max(...outside) : null;
    const created = at(item.created_at);
    if (isClosed) {
      const after = Math.max(newestCrew ?? -Infinity, at(item.closed_at));
      if (newestOutside !== null && newestOutside > after) follow.push({ number: item.number, key: newestOutside, act: newestOutside });
      else skipped.unchanged++;
      return;
    }
    // Every comment since `since` is seen, so an item filed since then, or any item on a full
    // sweep, with no crew comment seen has no crew reply at all.
    const wholeHistory = sinceMs === null || created >= sinceMs || Number(item.comments ?? 0) === 0;
    const newAct = newestOutside !== null && (newestCrew === null || newestOutside > newestCrew);
    const owedFrom =
      newestCrew === null && wholeHistory
        ? created
        : newAct
          ? Math.min(...outside.filter((time) => newestCrew === null || time > newestCrew))
          : null;
    if (owedFrom !== null) owedSince[item.number] = new Date(owedFrom).toISOString();
    if (local && !item.pull_request) {
      const entry = { number: item.number, key: newestOutside ?? created, act: Math.max(created, newestOutside ?? -Infinity) };
      const hasNews = news.has(item.number) && (newestCrew === null || news.get(item.number) > newestCrew);
      if (handedOver) {
        if (waiting.has(item.number) && !newAct && !hasNews && !unanswered.has(item.number)) return skipped.unchanged++;
        return newestCrew === null && wholeHistory ? fresh.push({ ...entry, key: created }) : follow.push(entry);
      }
      if (hasNews) return follow.push(entry);
      if (local.sends && !labels.includes(PR_WELCOME) && owedFrom !== null && onGitHubsList(owedSince[item.number], local.now)) return skipped.onGitHub++;
    }
    if (newestCrew === null && wholeHistory) {
      fresh.push({ number: item.number, key: created, act: Math.max(created, newestOutside ?? -Infinity) });
    } else if (newAct) {
      follow.push({ number: item.number, key: newestOutside, act: newestOutside });
    } else if (item.pull_request && labels.includes(ACCEPTED_LABEL)) {
      // Its runs waiting or finishing move no time the list reads, so the read looks each round.
      follow.push({ number: item.number, key: -Infinity, act: null });
    } else {
      skipped.unchanged++;
    }
  };
  for (const item of open) consider(item, false);
  const openNumbers = new Set(open.map((item) => item.number));
  for (const item of closed) if (!openNumbers.has(item.number)) consider(item, true);

  const order = (a, b) => a.key - b.key || a.number - b.number;
  const entries = [...fresh.sort(order), ...follow.sort(order)];
  const listed = entries.map((entry) => entry.number);
  const batches = [];
  for (let i = 0; i < listed.length; i += batchSize) batches.push(listed.slice(i, i + batchSize));
  // `acts`: each listed item's newest outside act as an ISO time, or null where no act moves it.
  const acts = Object.fromEntries(entries.map((e) => [e.number, e.act === null ? null : new Date(e.act).toISOString()]));
  return { since, listed: listed.length, noReply: fresh.length, fresh: fresh.map((entry) => entry.number), batches, skipped, rested, acts, owedSince };
}

/**
 * The entries of `quiet` (`roundsFrom`, in-flight.mjs) nothing moved on GitHub or in the record
 * since: an accepted pull request on its own, or an issue with the pull request that says it closes
 * it, both open. Each gets the `head` its conflicts with `main` are read from (`movedByMain`). An
 * item's `updated_at` moves with every push, comment, edited comment, label and leaving of draft; an
 * entry whose facts are missing is left out, so its item is listed.
 */
export function quietItems({ open = [], pulls = [], quiet = [], news = [] }) {
  const items = new Map(open.map((item) => [item.number, item]));
  const heads = new Map(pulls.map((pull) => [pull.number, pull.head?.sha ?? pull.head_sha]));
  return quiet.flatMap((entry) => {
    const item = items.get(entry.number);
    const pull = items.get(entry.holder ?? entry.number);
    const right = item?.pull_request ? entry.holder === null && labelsOf(item).includes(ACCEPTED_LABEL) : pull?.pull_request;
    const still = (thing) => at(thing.updated_at) < entry.since;
    const head = heads.get(pull?.number);
    if (!right || !head || !still(item) || !still(pull)) return [];
    if (news.some(({ number, at: time }) => number === entry.number && at(time) >= entry.since)) return [];
    return [{ ...entry, head }];
  });
}

/** Git's answer, or a rejection; `input` goes to its standard input. */
const git = (cwd, args, input = "") =>
  new Promise((done, fail) => {
    const child = execFile("git", args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }, (error, out) => (error ? fail(error) : done(out)));
    // A git that ends before it read everything closes the pipe; its exit already says why.
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });

/** Merges in one git process at a time, so a list of a hundred pull requests takes seconds. */
const MERGERS = 4;

/** The files each `COMMIT COMMIT` pair conflicts in, by pair. */
async function conflictsOf(cwd, pairs) {
  const found = new Map();
  const merge = async (part) => {
    if (!part.length) return;
    // For each pair: 1 or 0, the merged tree, each conflicting file, and an empty name.
    const names = (await git(cwd, ["merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", "--stdin"], `${part.join("\n")}\n`)).split("\0");
    let next = 0;
    for (const pair of part) {
      const end = names.indexOf("", next + 2);
      found.set(pair, names.slice(next + 2, end));
      next = end + 1;
    }
  };
  await Promise.all(Array.from({ length: MERGERS }, (_, i) => merge(pairs.filter((_pair, n) => n % MERGERS === i))));
  return found;
}

/** Of `files`, those git's attributes mark as generated, which conflict on every move and are written again at a merge. */
async function generatedOf(cwd, files) {
  if (!files.length) return new Set();
  const fields = (await git(cwd, ["check-attr", "-z", "--stdin", "linguist-generated"], files.join("\0"))).split("\0");
  return new Set(files.filter((_file, i) => ["set", "true"].includes(fields[i * 3 + 2])));
}

/**
 * The numbers of `items` that `main` moved: their pull request conflicts with it now in a file it
 * did not when the list that found nothing owed began, as when `main` got the same fix. Files both
 * sides changed with no conflict are no sign: each move of `main` shares one with most open pull
 * requests. `untold` numbers those git could not answer for, which count as moved.
 *
 * `main`'s own commit dates say where it was, since GitHub writes them as it merges.
 */
export async function movedByMain(items, cwd) {
  const every = new Set(items.map((item) => item.number));
  if (!items.length) return { moved: every, untold: every };
  const fetch = (commits) => git(cwd, ["fetch", "-q", "--no-tags", "--no-write-fetch-head", "origin", ...commits]);
  // One commit GitHub no longer serves refuses the whole fetch, so halves find it and bring the rest.
  const fetchServed = (commits) =>
    fetch(commits).catch(async () => {
      const half = Math.ceil(commits.length / 2);
      if (commits.length > 1) for (const part of [commits.slice(0, half), commits.slice(half)]) await fetchServed(part);
    });
  try {
    const main = (await git(cwd, ["ls-remote", "--exit-code", "origin", "refs/heads/main"])).split("\t")[0];
    await fetch([main]);
    const mainAt = new Map();
    for (const { since } of items) {
      if (!mainAt.has(since)) mainAt.set(since, (await git(cwd, ["rev-list", "-1", "--first-parent", `--before=${Math.floor(since / 1000)}`, main])).trim());
    }
    const behind = items.filter((item) => mainAt.get(item.since) !== main);
    if (!behind.length) return { moved: new Set(), untold: new Set() };
    const heads = [...new Set(behind.map((item) => item.head))];
    await fetchServed(heads);
    const missing = new Set((await git(cwd, ["cat-file", "--batch-check=%(objectname)"], `${heads.join("\n")}\n`)).split("\n").filter((line) => line.endsWith(" missing")).map((line) => line.split(" ")[0]));
    const untold = new Set(behind.filter((item) => missing.has(item.head) || !mainAt.get(item.since)).map((item) => item.number));
    const told = behind.filter((item) => !untold.has(item.number));
    const pairs = (commitOf, of) => [...new Set(of.map((item) => `${commitOf(item)} ${item.head}`))];
    const now = await conflictsOf(cwd, pairs(() => main, told));
    const clashing = told.filter((item) => now.get(`${main} ${item.head}`).length);
    const before = await conflictsOf(cwd, pairs((item) => mainAt.get(item.since), clashing));
    const fresh = (item) => {
      const old = new Set(before.get(`${mainAt.get(item.since)} ${item.head}`));
      return now.get(`${main} ${item.head}`).filter((file) => !old.has(file));
    };
    const generated = await generatedOf(cwd, [...new Set(clashing.flatMap(fresh))]);
    const moved = clashing.filter((item) => fresh(item).some((file) => !generated.has(file))).map((item) => item.number);
    return { moved: new Set([...moved, ...untold]), untold };
  } catch {
    return { moved: every, untold: every };
  }
}

const pacificDay = (time) => new Date(time).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles" });

/**
 * The pull requests no batch holds that still wait for the crew's review, which the list asks for
 * itself: none whose review is open, and none whose review ended today, since a version the
 * maintainer put off is asked about again only from the next day's first round.
 */
export const reviewsOwed = (items, reviews, { now, firstToday }) =>
  items
    .filter(({ number, review }) => review && !reviews.live.includes(number))
    .filter(({ number }) => firstToday || !(number in reviews.ended) || pacificDay(reviews.ended[number]) !== pacificDay(now))
    .map(({ number }) => number)
    .sort((a, b) => a - b);

/**
 * The listing with the items whose digest GitHub's side already wrote taken out of the read
 * batches, and one digest batch for each of the artifact's files: the same digest a read would
 * return, so its proposer starts at once. A digest older than the item's newest outside act is
 * stale, and that item is read again. `handoff` is null when no artifact could be read.
 */
export function splitDigests(listing, handoff, batchSize = BATCH_SIZE) {
  const known = new Map((handoff?.items ?? []).map((item) => [item.number, item]));
  const read = [];
  const byFile = new Map();
  for (const number of listing.batches.flat()) {
    const item = known.get(number);
    const fresh = item?.file && item.actAt && listing.acts[number] && at(item.actAt) >= at(listing.acts[number]);
    if (!fresh) read.push(number);
    else byFile.set(item.file, [...(byFile.get(item.file) ?? []), number]);
  }
  const batches = [];
  for (let i = 0; i < read.length; i += batchSize) batches.push(read.slice(i, i + batchSize));
  const digests = [...byFile].map(([file, items]) => ({ run: handoff.run, artifact: handoff.artifact, file, items }));
  return { ...listing, batches, digests };
}

/**
 * The comments of the workflow account whose first line can change what the round lists. Each costs
 * a GitHub read of its own from the task's fixed allowance, so one that cannot is never asked for:
 * on a pull request, on an issue the list leaves out anyway, under a label that already says the
 * issue was answered, or no newer than the newest reply of an account that can write, since only
 * the newest crew reply sets the clock. Right only once every permission `loginsToRead` names is saved.
 */
export function botCommentsToRead({ open = [], comments = [], permissions = {} }) {
  const canWrite = writerIn(permissions);
  const newestCrew = new Map();
  for (const item of open) if (!item.pull_request && !neverListed(item, canWrite) && !repliedByLabel(item)) newestCrew.set(item.number, -Infinity);
  for (const c of comments) {
    const number = issueOf(c);
    if (newestCrew.has(number) && canWrite(c)) newestCrew.set(number, Math.max(newestCrew.get(number), at(c.created_at)));
  }
  return comments.filter((c) => loginOf(c) === WORKFLOW_BOT && c.id && at(c.created_at) > (newestCrew.get(issueOf(c)) ?? Infinity)).map((c) => c.id);
}

/** One saved answer, as `infinitary-forge-axi read` prints it (TOON) or as JSON. */
export function parseSaved(text, file = "answer") {
  const trimmed = text.trim();
  let value;
  try {
    value = /^[[{]/.test(trimmed) ? JSON.parse(trimmed) : decode(trimmed);
  } catch (error) {
    throw new Error(`${file} is neither JSON nor a saved read: ${error.message}`);
  }
  if (value && !Array.isArray(value) && (value.ok === false || (value.status && value.status >= 300))) {
    throw new Error(`${file} holds a refused read (status ${value.status ?? "unknown"}): read it again`);
  }
  return value;
}

/** A comment's words in a saved read of its `body` field alone; a read that holds none throws, since it decides nothing. */
function savedWords(value) {
  const words = value?.body?.body ?? value?.body;
  if (typeof words !== "string") throw new Error("the saved read holds no comment body: read it again with the field body");
  return words;
}

/** How `infinitary-forge-axi read` prints an empty list in place of `[]`: `0 items`, `0 workflow_runs`. */
const NO_ITEMS = /^0 \w+$/;
const asList = (inner) => (Array.isArray(inner) ? inner : typeof inner === "string" && NO_ITEMS.test(inner) ? [] : undefined);

/** The list a saved read holds: a plain list, or a workflow runs answer's `workflow_runs`. */
function listOf(value, file) {
  if (Array.isArray(value)) return value;
  for (const key of ["items", "workflow_runs", "body"]) {
    const inner = value?.[key];
    const list = asList(inner) ?? (inner && typeof inner === "object" ? asList(inner.workflow_runs) : undefined);
    if (list) return list;
  }
  // Fields that matched nothing leave no list, as a runs read picked by head_sha does.
  const note = typeof value?.note === "string" ? ` (${value.note})` : "";
  throw new Error(`${file} holds no list${note}: read it again with the fields "The list" names`);
}

/**
 * Reads every saved answer in `dir`, sorted into what `owedItems` takes, by file name, with how
 * many items each saved page holds (`pages`). Given `refused`, a file that holds a refused read
 * or no list is named there and left unread instead of stopping the reading.
 */
export function readSaved(dir, refused) {
  const saved = { open: [], closed: [], comments: [], permissions: {}, pulls: [], pushes: [], pages: {}, handoff: {}, turns: {} };
  const crewReplies = new Set();
  for (const name of readdirSync(dir).sort()) {
    const kind = name.match(/^(open|closed|comments|pulls|pushes|permission|botcomment|handoff|turns)-(.+?)(?:\.\w+)?$/);
    if (!kind) continue;
    const file = `${kind[1]}-${kind[2]}`;
    if (kind[1] === "handoff" || kind[1] === "turns") {
      saved.pages[file] = 1;
      // One that cannot be read costs the round a read of each item it would have spared, never the round.
      saved[kind[1]][kind[2]] = readArtifact(kind[2], join(dir, name), kind[1] === "handoff" ? handoffIndex : turnsIndex);
      continue;
    }
    try {
      const value = parseSaved(readFileSync(join(dir, name), "utf8"), name);
      if (kind[1] === "permission") {
        saved.permissions[kind[2]] = value.permission ?? value.body?.permission ?? "none";
        saved.pages[file] = 1;
      } else if (kind[1] === "botcomment") {
        // Only whether it is the crew's reply is kept of its words.
        if (isBotCrewReply({ author: WORKFLOW_BOT, body: savedWords(value) }, readMethodTemplates().crewmateLine)) crewReplies.add(kind[2]);
        saved.pages[file] = 1;
      } else {
        const list = listOf(value, name);
        saved[kind[1]].push(...list);
        saved.pages[file] = list.length;
      }
    } catch (error) {
      if (!refused) throw error;
      refused.push({ file, reason: error.message });
    }
  }
  const { index, ...handoff } = newestMade(saved.handoff);
  saved.handoff = { ...handoff, index: index?.items ?? null, lab: index?.lab };
  saved.turns = newestMade(saved.turns);
  saved.comments = saved.comments.map((c) => (crewReplies.has(String(c.id)) ? { ...c, crewReply: true } : c));
  return saved;
}

/**
 * A reproduction on GitHub is news on its issue as a finished local step is. A first reply drafted
 * before the lab finished can go out after it and says nothing of it, so the news is `unanswered`
 * by any crew reply while the hand-off label, which only a marked reply takes off, is still on.
 */
export const labNews = (index) => (index ?? []).filter((item) => item.reproducedAt).map((item) => ({ number: item.number, at: item.reproducedAt, unanswered: true }));

const LAB_OFF = {
  paused: "Reproduction on GitHub is paused.",
  idle: "Reproduction on GitHub is off: GitHub turned its timer off after 60 days with no commit in the lab.",
};

/** What the list step's report says of the reproduce lab: that it is off every time, the week's count on Mondays. */
export function labLines(lab, { now, firstToday }) {
  if (!lab) return [];
  const monday = new Date(now).toLocaleDateString("en-US", { weekday: "long", timeZone: "America/Los_Angeles" }) === "Monday";
  return [...(LAB_OFF[lab.off] ? [LAB_OFF[lab.off]] : []), ...(monday && firstToday && lab.week ? [weekLine(lab.week)] : [])];
}

/** The newest artifact kept that a listed run of its workflow made: its run, its id and the saved index. */
function newestMade({ run: runs, artifact: artifacts, index }) {
  const newest = newestFirst(artifacts ?? []).find((row) => (runs ?? []).includes(row.workflow_run.id));
  return { run: newest?.workflow_run.id ?? null, artifact: newest?.id ?? null, index: index ?? null };
}

const handoffIndex = ({ items, lab }) => ({ items: items.filter((item) => Number.isInteger(item.number) && (item.file === null || /^digests-\d+\.json$/.test(item.file))), lab });
const turnsIndex = ({ readAt, items }) => (Number.isNaN(at(readAt)) ? null : { readAt, items: items.filter((item) => Number.isInteger(item.number)) });

/** One saved answer on the way to an artifact's index: its workflow's run ids, the artifacts by its name, or the unpacked index as `indexOf` takes it; null when it holds none. */
function readArtifact(step, path, indexOf) {
  try {
    const value = parseSaved(readFileSync(path, "utf8"), step);
    const listed = (key) => (value[key] ?? value.body?.[key] ?? []).filter?.((row) => Number.isInteger(row.id) && !row.expired) ?? [];
    if (step === "run") return listed("workflow_runs").map((row) => row.id);
    if (step === "artifact") return listed("artifacts");
    if (step !== "index" || typeof value.path !== "string" || !existsSync(value.path)) return null;
    return indexOf(JSON.parse(readFileSync(value.path, "utf8")));
  } catch {
    return null;
  }
}

/** A time as GitHub's query takes it, in UTC to the second, so no `+` offset reads as a space. */
const utc = (time) => new Date(time).toISOString().replace(/\.\d{3}Z$/, "Z");

/**
 * The GitHub reads "The list" saves that `dir` does not hold yet, in order, each with its file,
 * path and fields. `since` is when the previous round started, or null on the day's first round,
 * when comments are read from the oldest open item's filing, so that round sees every open item's
 * comments, and pushes from the hour a day before `now`. A list's next page is owed while its last
 * saved page is full; comments wait for the first open page on the day's first round, and the
 * permission reads wait for every item and comment page, since those name the logins, and the
 * reads of the workflow account's comments wait for every permission. With `handoff`, the hand-off
 * workflow's runs on `main` and the artifacts by its name are read too, then the index of the newest
 * artifact one of those runs made, since any run may upload an artifact by the same name. With
 * `turns`, the recheck's index of whose turn each item is comes the same way.
 */
export function readsToSave(saved, { repo, since = null, now = Date.now(), pageSize = PAGE_SIZE, handoff = false, turns = false }) {
  const pages = saved.pages ?? {};
  const base = `/repos/${repo}`;
  const reads = [];
  const want = (file, path, fields) => {
    if (!(file in pages)) reads.push({ file, path, fields });
  };
  /** Whether every page of a list is saved; the first page still to save is wanted. */
  const paged = (kind, pathOf, fields) => {
    for (let page = 1; ; page++) {
      const file = `${kind}-${page}`;
      if (!(file in pages)) {
        want(file, pathOf(page), fields);
        return false;
      }
      if (pages[file] < pageSize) return true;
    }
  };
  const openDone = paged(
    "open",
    (page) => `${base}/issues?state=open&sort=created&direction=asc&per_page=${pageSize}&page=${page}`,
    ITEM_FIELDS,
  );
  want("closed-1", `${base}/issues?state=closed&sort=updated&direction=desc&per_page=${pageSize}`, [
    ...ITEM_FIELDS,
    "closed_at",
  ]);
  const dayBefore = utc(Math.floor((now - 24 * HOUR) / HOUR) * HOUR);
  let commentsFrom = since === null ? undefined : utc(since);
  if (commentsFrom === undefined && "open-1" in pages) {
    const filed = (saved.open ?? []).map((item) => at(item.created_at)).filter((time) => !Number.isNaN(time));
    commentsFrom = filed.length ? utc(Math.min(...filed)) : dayBefore;
  }
  const commentsDone =
    commentsFrom !== undefined &&
    paged(
      "comments",
      (page) =>
        `${base}/issues/comments?since=${commentsFrom}&sort=created&direction=asc&per_page=${pageSize}&page=${page}`,
      COMMENT_FIELDS,
    );
  paged("pulls", (page) => `${base}/pulls?state=open&per_page=${pageSize}&page=${page}`, PULL_FIELDS);
  const pushesFrom = since === null ? dayBefore : utc(since);
  paged(
    "pushes",
    (page) =>
      `${base}/actions/workflows/check-file-flag.yml/runs?created=%3E%3D${pushesFrom}&per_page=${pageSize}&page=${page}`,
    PUSH_FIELDS,
  );
  if (openDone && "closed-1" in pages && commentsDone) {
    const logins = loginsToRead(saved);
    for (const login of logins) want(`permission-${login}`, `${base}/collaborators/${login}/permission`, ["permission"]);
    if (!logins.length) for (const id of botCommentsToRead(saved)) want(`botcomment-${id}`, `${base}/issues/comments/${id}`, ["body"]);
  }
  /** An artifact's index: the workflow's runs and the artifacts by its name, then the newest one's file. */
  const indexed = (kind, workflow, runs, name, file) => {
    const { run, artifact } = saved[kind] ?? {};
    want(`${kind}-run`, `${base}/actions/workflows/${workflow}/runs?branch=main&${runs}&per_page=100`, ["workflow_runs.id"]);
    want(`${kind}-artifact`, `${base}/actions/artifacts?name=${name}&per_page=100`, ["artifacts.id", "artifacts.expired", "artifacts.created_at", "artifacts.workflow_run.id"]);
    if (run && artifact && !(`${kind}-index` in pages))
      reads.push({ file: `${kind}-index`, command: `infinitary-forge-axi artifact --run-id ${run} --artifact-id ${artifact} --file ${file}` });
  };
  if (handoff) indexed("handoff", "intake-handoff.yml", "event=workflow_dispatch&status=success", "intake-handoff", "index.json");
  // Its timer alone: a run started by hand may be a dry run. A failed run counts too, since one that
  // passed over an item GitHub refused fails at its end with the index of every other item saved.
  if (turns) indexed("turns", "whose-turn.yml", "event=schedule&status=completed", "whose-turn", "turns.json");
  return reads;
}

/** A path as one shell word, quoted only when it holds more than path characters. */
const shellWord = (text) => (/^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`);

const USAGE = [
  "Usage: owed-items.mjs reads --dir DIR --repo OWNER/REPO --since <ISO time|none today>",
  "       owed-items.mjs in-flight --dir DIR --since <ISO time|none today>",
  "       owed-items.mjs batches --dir DIR --since <ISO time|none today> [--json]",
  "       owed-items.mjs logins --dir DIR",
].join("\n");

/**
 * An ISO day and clock, then its zone, or no zone before a parenthesis or the end. `UTC+8` names
 * another zone, so it is no match for `UTC`.
 */
const ISO_TIME =
  /^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d(?::\d\d(?:\.\d+)?)?)(?: ?(Z|UTC|GMT|[+-]\d\d:?\d\d)(?![\w+-])|(?=\s*(?:\(|$)))/i;
/**
 * A date that opens the value and names its year. `Date.parse` alone skips words it does not know
 * and supplies a missing year, so it reads a task key such as INF-12 as December 2001.
 */
const DATED =
  /^(?=.*\d{4})(?:\d|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|sun|mon|tue|wed|thu|fri|sat)[a-z]*\b)/i;

/**
 * The value of a list brief's "Previous round started:" line: null for "none today", else the time
 * in UTC, or undefined when it holds neither. Words after "none today" or after an ISO time are a
 * note, such as the earlier list's key, and an ISO time with no zone is in UTC, as the rule asks
 * for it. The intake replay scorer reads the line with this too, so a replay passes exactly the
 * values the list step can use.
 */
export function previousRound(value) {
  const text = value.trim();
  if (/^none today\b/i.test(text)) return null;
  const [, day, clock, zone = "Z"] = text.match(ISO_TIME) ?? [];
  const time = day ? at(`${day} ${clock} ${zone}`) : DATED.test(text) ? at(text) : Number.NaN;
  return Number.isNaN(time) ? undefined : utc(time);
}

function sinceOf(value) {
  if (!value) throw new Error("--since takes the brief's Previous round started time, or none today");
  const since = previousRound(value);
  if (since === undefined) {
    throw new Error(`--since ${value.trim()} is not a time with its date, such as 2026-12-24T09:56Z, or none today`);
  }
  return since;
}

/**
 * The open accepted items the crew owes work on, once every open page is saved; null before, so the
 * record is never asked about a part of them.
 */
const acceptedOwed = ({ open, pages }) => {
  const last = Object.keys(pages).filter((file) => file.startsWith("open-")).length;
  if (last === 0 || pages[`open-${last}`] >= PAGE_SIZE) return null;
  return open.filter((item) => labelsOf(item).includes(ACCEPTED_LABEL) && !labelsOf(item).includes(NEVER_LABEL) && !isRegistryItem(labelsOf(item))).map((item) => item.number);
};

/**
 * What the task record is asked for: news since the previous round, waiting tasks once an open issue
 * was handed over, on the day's first round which accepted items no live task names, and what
 * earlier rounds owed nothing once an open item could be one they named.
 */
const recordScope = (since, saved, now) => {
  const waitingTasks = saved.open.some((item) => labelsOf(item).some((name) => HANDOFF_LABELS.includes(name)));
  return {
    ...(since === null ? { accepted: acceptedOwed(saved) } : {}),
    newsSince: since === null ? utc(Math.floor((now - NEWS_LOOKBACK) / HOUR) * HOUR) : utc(since),
    waitingTasks,
    rounds: waitingTasks || saved.open.some((item) => item.pull_request && labelsOf(item).includes(ACCEPTED_LABEL)),
  };
};

const readCommand = (read, dir) =>
  `${read.command ?? `infinitary-forge-axi read --path ${shellWord(read.path)} ${read.fields.map((field) => `--fields ${field}`).join(" ")}`} > ${shellWord(join(dir, read.file))}`;

async function main() {
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals: true,
      options: {
        dir: { type: "string" },
        repo: { type: "string" },
        since: { type: "string" },
        "batch-size": { type: "string", default: String(BATCH_SIZE) },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (error) {
    console.error(`${error.message}\n${USAGE}`);
    process.exit(2);
  }
  const { values, positionals } = parsed;
  if (values.help) {
    console.log(USAGE);
    return;
  }
  const command = positionals[0] ?? "batches";
  if (!values.dir || !["batches", "reads", "logins", "in-flight"].includes(command)) {
    console.error(USAGE);
    process.exit(2);
  }
  const now = Date.now();
  try {
    if (command === "in-flight") {
      const flight = inFlightFrom(readTaskAnswers(values.dir), recordScope(sinceOf(values.since), readSaved(values.dir, []), now));
      if (flight.reads.length) {
        for (const read of flight.reads) {
          const rows = read.rows ? ` --out ${shellWord(resolve(values.dir, read.rows))}` : "";
          console.log(`${read.command}${rows} > ${shellWord(join(values.dir, read.file))}`);
        }
        return;
      }
      console.log(`In flight: ${flight.items.length} items from ${flight.tasks.length} live tasks; news on ${new Set(flight.news.map((entry) => entry.number)).size}.`);
      if (flight.unnamed.length) console.log(`Waiting tasks whose title names no item, so an issue one carries may be listed: ${flight.unnamed.join(", ")}`);
      return;
    }
    if (command === "reads") {
      if (!/^[\w.-]+\/[\w.-]+$/.test(values.repo ?? "")) {
        throw new Error("--repo takes OWNER/REPO, the GitHub repository the project lives in");
      }
      const since = sinceOf(values.since);
      // The commands it prints save into DIR, and a shell's `> FILE` makes no folder.
      mkdirSync(values.dir, { recursive: true });
      const refused = [];
      const saved = readSaved(values.dir, refused);
      const reads = readsToSave(saved, { repo: values.repo, since: windowOf(since), now, handoff: GITHUB_HANDS_OVER, turns: true });
      for (const { reason } of refused) console.log(`${reason.replace(/: read it again.*$/, "")}, so it counts as not saved.`);
      if (reads.length) {
        for (const read of reads) console.log(readCommand(read, values.dir));
        return;
      }
      console.log(`All ${Object.keys(saved.pages).length} GitHub reads are saved.`);
      return;
    }
    const saved = readSaved(values.dir);
    if (command === "logins") {
      const logins = loginsToRead(saved);
      console.log(logins.length ? logins.join("\n") : "No permission left to read.");
      return;
    }
    const since = sinceOf(values.since);
    const flight = inFlightFrom(readTaskAnswers(values.dir), recordScope(since, saved, now));
    const unsaved = readsToSave(saved, { repo: "OWNER/REPO", since: windowOf(since), now, handoff: GITHUB_HANDS_OVER, turns: true });
    const missing = [];
    if (flight.reads.length) {
      missing.push(
        `${flight.reads.length} task record reads are not saved, such as ${flight.reads[0].file}: run owed-items.mjs in-flight --dir DIR --since "${values.since.trim()}" and save each read it prints`,
      );
    }
    if (unsaved.length) {
      missing.push(
        `${unsaved.length} GitHub ${unsaved.length === 1 ? "read is" : "reads are"} not saved, such as ${unsaved[0].file}: run owed-items.mjs reads --dir DIR --repo OWNER/REPO --since "${values.since.trim()}" and save each read it prints`,
      );
    }
    if (missing.length) throw new Error(missing.join("\n"));
    const batchSize = Number(values["batch-size"]);
    const { run, artifact, index, lab } = saved.handoff;
    const local = { now, sends: GITHUB_HANDS_OVER, news: [...flight.news, ...labNews(index)], waiting: flight.waiting };
    const fresh = saved.turns.index && now - at(saved.turns.index.readAt) <= TURNS_KEPT ? saved.turns.index : null;
    const resting = quietItems({ ...saved, quiet: flight.quiet, news: local.news });
    const { moved, untold } = await movedByMain(resting, process.cwd());
    const quiet = resting.map((item) => item.number).filter((number) => !moved.has(number));
    const result = splitDigests(owedItems({ ...saved, turns: fresh, since: windowOf(since), inFlight: flight.items, quiet, local, batchSize }), index ? { run, artifact, items: index } : null, batchSize);
    // Only of what the batches left out for this alone: a live task may still hold the reply a review waits for.
    const reviews = reviewsOwed(resting.filter((item) => result.rested.includes(item.number)), flight.reviews, { now, firstToday: since === null });
    if (values.json) {
      console.log(JSON.stringify({ ...result, reviews }));
      return;
    }
    const s = result.skipped;
    console.log(
      `Listed ${result.listed} (${result.noReply} with no crew reply) in ${result.batches.length + result.digests.length} batches; not listed: ${s.waitingOnAuthor} waiting on author, ${s.canWrite} by accounts that can write, ${s.automation} by automation, ${s.inFlight} in flight, ${s.onGitHub} still with GitHub, ${s.quiet} unmoved since a round owed them nothing, ${s.unchanged} unchanged.`,
    );
    if (flight.roundsUnread) console.log("The record's earlier rounds could not be read, so items they owed nothing are listed again.");
    if (untold.size) console.log(`Git could not compare ${untold.size} items with main, so they are listed again: ${[...untold].join(", ")}`);
    for (const digest of result.digests) console.log(`Digest batch, run ${digest.run}, artifact ${digest.artifact}, file ${digest.file}: ${digest.items.join(", ")}`);
    for (const line of labLines(lab, { now, firstToday: since === null })) console.log(line);
    if (flight.unheld.length) console.log(`Accepted items no open task holds (${flight.unheld.length}): ${flight.unheld.join(", ")}`);
    result.batches.forEach((batch, i) => console.log(`Batch ${i + 1}: ${batch.join(", ")}`));
    if (reviews.length) console.log(`For the first mate: review ${reviews.map((number) => `#${number}`).join(", ")}`);
  } catch (error) {
    console.error(error.message);
    process.exit(2);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
