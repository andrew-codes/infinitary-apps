/**
 * The list step of GitHub's side of intake, with no model (docs/outside-intake.md, "On GitHub"):
 * it reads the same metadata "The list" names, decides the owed items with owed-items.mjs, and
 * caps how many batches one run and one day start.
 */

import { existsSync, mkdirSync, readFileSync, appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { HANDOFF_LABELS, PR_WELCOME } from "../../intake-labels.mjs";
import { readMethodTemplates } from "../draft-check.mjs";
import { isBotCrewReply } from "../outside.mjs";
import { loginsToRead, owedItems } from "../owed-items.mjs";
import { GITHUB_HANDS_OVER, onGitHubsList } from "../sending.mjs";
import { dropAlreadyRead, sinceFrom } from "./cursor.mjs";
import { DAY_ZONE, dayOf } from "./day.mjs";
import { gitHubReader } from "./github.mjs";
import { isOwnRun } from "./newest-artifact.mjs";

/** At most 25 batches read at once, the plan's bound; one run starts no more than it can run at once. */
export const BATCHES_PER_RUN = 25;
/** Items in a full batch, which "The list" splits by. */
export const FULL_BATCH = 20;
/**
 * The most of the plan one day uses, in full batches: 60 of 20 is 1,200 item reads, about eight
 * times an ordinary day's 150 looks. A smaller batch counts as the share `batchShare` gives it.
 */
export const BATCHES_PER_DAY = 60;
/**
 * What starting a batch costs before its first item, in items: each of its agents reads its own
 * instructions and files whatever the batch holds. At 5 a lone issue counts as 0.24 of a full batch.
 * Twelve new issues, each run alone, cost 0.14 of one on average, and 0.23 where a judge read them,
 * so a day of lone issues uses no more of the plan than a day of full batches.
 */
export const START_ITEMS = 5;
export { DAY_ZONE, dayOf };

/** Hand-overs that need no agent: a label each, so one run labels no more than a round can read. */
export const HANDOVERS_PER_RUN = 50;

/** What a batch of `items` items uses of the plan, as a share of a full one. */
export const batchShare = (items) => (START_ITEMS + items) / (START_ITEMS + FULL_BATCH);

/**
 * How many of `batches` this run starts, in their order: no more than one run's cap, and no more
 * than the day's cap leaves after `ledger` (the full batches' worth earlier runs started on its
 * day). Returns the batches to start, how many wait for a later run, and the ledger to keep.
 */
export function capBatches(batches, { ledger, now }) {
  const day = dayOf(now);
  const usedToday = ledger?.day === day ? Number(ledger.batches) || 0 : 0;
  const start = [];
  let used = usedToday;
  for (const batch of batches.slice(0, BATCHES_PER_RUN)) {
    // Whole thousandths, or adding shares up all day would drift from their true sum.
    const after = Math.round(1000 * (used + batchShare(batch.length))) / 1000;
    if (after > BATCHES_PER_DAY) break;
    used = after;
    start.push(batch);
  }
  return {
    start,
    waiting: batches.length - start.length,
    usedToday,
    ledger: { ...(ledger?.day === day ? ledger : {}), day, batches: used },
  };
}

/**
 * The batches started today by each attempt of the runs started again, by `<run>/<attempt>`. Re-run
 * all jobs deletes a run's artifacts, its ledger among them, but GitHub keeps every attempt's jobs.
 * An outside pull request's run of an edited copy of this workflow is listed too, with any job names
 * it likes, so only this workflow's own runs on main count.
 * Throws when GitHub does not show attempt `attempt` of run `run` among the runs read, as for one
 * made before yesterday: no later list could find what it starts.
 */
export async function rerunBatches(gh, { now, run, attempt }) {
  // From yesterday's date, for a first attempt that waited past midnight; the same all day, so a run
  // that may start batches today stays in every later list's sight.
  const since = new Date(Date.parse(dayOf(now)) - 86_400_000).toISOString().slice(0, 10);
  const runs = await gh.readAll(
    `/{repo}/actions/workflows/intake-shadow.yml/runs?created=${encodeURIComponent(`>=${since}`)}&per_page=100`,
    { key: "workflow_runs" },
  );
  if (attempt > 1 && !runs.some((r) => r.id === run && r.run_attempt === attempt))
    throw new Error(
      `Not started: GitHub's runs since ${since} do not show attempt ${attempt} of this one, so its batches could go uncounted. Start a new run instead, with Run workflow on this workflow's page: it lists and counts again.`,
    );
  const started = {};
  for (const { id } of runs.filter((r) => r.run_attempt > 1 && isOwnRun(r, "intake-shadow.yml"))) {
    const jobs = await gh.readAll(`/{repo}/actions/runs/${id}/jobs?filter=all&per_page=100`, { key: "jobs" });
    const lists = jobs.filter((job) => job.name.endsWith("List owed items"));
    for (const list of lists) {
      // Re-run failed jobs copies the list it reuses into the new attempt, with the start it had;
      // agent.mjs starts no agent there.
      const copied = lists.some((l) => l.run_attempt < list.run_attempt && l.started_at === list.started_at);
      const reads = jobs.filter((job) => job.run_attempt === list.run_attempt && /Read batch \d+$/.test(job.name));
      if (!copied && reads.length && dayOf(Date.parse(reads[0].created_at)) === dayOf(now))
        started[`${id}/${list.run_attempt}`] = reads.length;
    }
  }
  return started;
}

/**
 * The day's ledger for the list of attempt `as`, with the batches of `started` it leaves out, each
 * as a full one, since GitHub keeps no word of how many items a job read: `counted` names each
 * attempt it holds, so none is added twice. A run started again runs its own commit's list, which
 * may be too old to keep `counted`; its attempts are then added again, which can only stop the day
 * early.
 */
export function recount(ledger, started, { now, as }) {
  const day = dayOf(now);
  const { batches = 0, counted = [] } = ledger?.day === day ? ledger : {};
  const lost = Object.keys(started).filter((attempt) => !counted.includes(attempt));
  return {
    day,
    batches: lost.reduce((sum, attempt) => sum + started[attempt], batches),
    counted: [...counted, ...lost, as],
  };
}

/**
 * What GitHub's side takes of a listing while it hands over: an open issue with no crew reply and no
 * hand-off label, until the local rounds may list it (`onGitHubsList`). `handOver` names each open
 * issue owed a later reply, which only the local round gives, so it is labeled with no agent run.
 * Pull requests, closed items and older issues are the local round's with no word from GitHub. So is an issue labeled `pr-welcome`:
 * a later reply there may carry no mark, which would leave a hand-off label on for good.
 */
export function githubTakes(listing, { open, now, batchSize = FULL_BATCH }) {
  const byNumber = new Map(open.map((item) => [item.number, item]));
  const fresh = new Set(listing.fresh);
  const take = [];
  const handOver = [];
  for (const number of listing.batches.flat()) {
    const item = byNumber.get(number);
    if (!item || item.pull_request) continue;
    if ((item.labels ?? []).some((label) => [...HANDOFF_LABELS, PR_WELCOME].includes(typeof label === "string" ? label : label.name))) continue;
    if (!onGitHubsList(listing.owedSince[number], now)) continue;
    if (fresh.has(number)) take.push(number);
    else handOver.push({ number, actAt: listing.acts[number] });
  }
  const batches = [];
  for (let i = 0; i < take.length; i += batchSize) batches.push(take.slice(i, i + batchSize));
  return { ...listing, batches, handOver: handOver.slice(0, HANDOVERS_PER_RUN) };
}

/** Reads "The list"'s metadata through `gh`, a `gitHubReader`, into what `owedItems` takes. */
export async function readListMetadata(gh, { since, now }) {
  const open = await gh.readAll("/{repo}/issues?state=open&sort=created&direction=asc&per_page=100", { maxPages: 50 });
  const closed = await gh.read("/{repo}/issues?state=closed&sort=updated&direction=desc&per_page=100");
  const oldest = open.reduce((min, item) => (min && min < item.created_at ? min : item.created_at), null);
  const commentsSince = since ?? oldest ?? new Date(now).toISOString();
  const comments = await gh.readAll(
    `/{repo}/issues/comments?since=${encodeURIComponent(commentsSince)}&sort=created&direction=asc&per_page=100`,
    { maxPages: 100 },
  );
  const pulls = await gh.readAll("/{repo}/pulls?state=open&per_page=100");
  const pushSince = since ?? new Date(now - 86_400_000).toISOString();
  const pushes = await gh.readAll(
    `/{repo}/actions/workflows/check-file-flag.yml/runs?created=${encodeURIComponent(`>=${pushSince}`)}&per_page=100`,
    { key: "workflow_runs" },
  );
  const { crewmateLine } = readMethodTemplates();
  const marked = comments.map((comment) => (isBotCrewReply(comment, crewmateLine) ? { ...comment, crewReply: true } : comment));
  const saved = { open, closed, comments: marked, pulls, pushes, permissions: {} };
  for (const login of loginsToRead(saved)) {
    const answer = await gh.read(`/{repo}/collaborators/${encodeURIComponent(login)}/permission`);
    saved.permissions[login] = answer.permission ?? "none";
  }
  return saved;
}

/** Item numbers a manual start names, in their order, at most one batch each 20. */
export function manualBatches(items, batchSize) {
  const numbers = [...new Set(String(items).split(/[\s,#]+/).filter(Boolean).map(Number))];
  if (numbers.some((n) => !Number.isInteger(n) || n <= 0)) throw new Error(`Not item numbers: ${items}`);
  const batches = [];
  for (let i = 0; i < numbers.length; i += batchSize) batches.push(numbers.slice(i, i + batchSize));
  return batches;
}

async function main() {
  const { values } = parseArgs({
    options: {
      out: { type: "string" },
      ledger: { type: "string" },
      cursor: { type: "string" },
      items: { type: "string", default: "" },
    },
  });
  if (!values.out) {
    console.error("Usage: list.mjs --out DIR [--ledger FILE] [--cursor FILE] [--items 12,34]");
    process.exit(2);
  }
  const now = Date.now();
  const gh = gitHubReader({ repository: process.env.GITHUB_REPOSITORY, token: process.env.GITHUB_TOKEN });
  const readJson = (file) => (file && existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null);
  const cursor = readJson(values.cursor);
  const run = Number(process.env.GITHUB_RUN_ID);
  const attempt = Number(process.env.GITHUB_RUN_ATTEMPT);
  const started = await rerunBatches(gh, { now, run, attempt });
  const manual = Boolean(values.items.trim());
  let listing;
  if (manual) {
    const batches = manualBatches(values.items, FULL_BATCH);
    listing = { since: "manual", listed: batches.flat().length, noReply: null, batches, skipped: null, acts: {}, alreadyRead: 0 };
  } else {
    const since = sinceFrom(cursor, now);
    const saved = await readListMetadata(gh, { since, now });
    const owed = owedItems({ ...saved, since });
    listing = dropAlreadyRead(GITHUB_HANDS_OVER ? githubTakes(owed, { open: saved.open, now }) : owed, cursor, { now });
  }
  const ledger = recount(readJson(values.ledger), started, { now, as: `${run}/${attempt}` });
  const capped = capBatches(listing.batches, { ledger, now });
  mkdirSync(values.out, { recursive: true });
  const result = { ...listing, batches: capped.start, waiting: capped.waiting, usedToday: capped.usedToday, reads: gh.calls };
  writeFileSync(join(values.out, "list.json"), `${JSON.stringify(result, null, 2)}\n`);
  writeFileSync(join(values.out, "ledger.json"), `${JSON.stringify(capped.ledger)}\n`);
  const inputs = { cursor, now, listedMetadata: !manual, waiting: capped.waiting, started: capped.start.flat(), acts: listing.acts };
  writeFileSync(join(values.out, "cursor-inputs.json"), `${JSON.stringify(inputs)}\n`);
  const matrix = capped.start.map((batch, i) => ({ index: i + 1, items: batch.join(",") }));
  const posts = GITHUB_HANDS_OVER && (matrix.length > 0 || (listing.handOver ?? []).length > 0);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `batches=${JSON.stringify(matrix)}\nposts=${posts}\n`);
  const s = listing.skipped;
  console.log(
    `Listed ${listing.listed} since ${listing.since ?? "none today"}, ${listing.alreadyRead} already read at the same act today; starting ${capped.start.length} batches, ${capped.waiting} waiting for a later run (${capped.usedToday} full batches' worth started earlier today, of ${BATCHES_PER_DAY}); ${gh.calls} reads.`,
  );
  for (const [again, count] of Object.entries(started)) console.log(`Run started again: attempt ${again} started ${count} of today's batches.`);
  if (s) console.log(`Not listed: ${s.registry} for the registry, ${s.waitingOnAuthor} waiting on author, ${s.canWrite} by accounts that can write, ${s.automation} by automation, ${s.unchanged} unchanged.`);
  capped.start.forEach((batch, i) => console.log(`Batch ${i + 1}: ${batch.join(", ")}`));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(2);
  });
}
