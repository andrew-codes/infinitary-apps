/**
 * What GitHub's side of intake hands the local round, with no model (docs/outside-intake.md, "The
 * hand-off"): every open issue that carries a hand-off label, in one artifact. `index.json` holds
 * numbers, labels, times and file names alone, since the list step reads it and never an item's
 * words; the digests, each with GitHub's draft for the act it read, sit in files of their own, which
 * only a proposer opens.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { HANDOFF_LABELS, isRegistryItem } from "../../intake-labels.mjs";
import { AWAITS_JUDGE, hasCrewReply, mayReply, newestCrewReply, openPullsNaming, readMetas } from "./gate.mjs";
import { weekOf } from "../reproduce/week.mjs";
import { gitHubReader } from "./github.mjs";
import { isOwnRun } from "./newest-artifact.mjs";

/** One proposer's batch, as a read's ("The list"). */
export const DIGESTS_PER_FILE = 20;

/**
 * The open issues that carry a hand-off label, oldest filed first: its hand-off labels, all its
 * labels, its comment count and its repository. The registry labels its own reports for a
 * maintainer too, and those are never a round's.
 */
export async function readLabeled(gh) {
  const found = new Map();
  for (const label of HANDOFF_LABELS) {
    const issues = await gh.readAll(`/{repo}/issues?state=open&labels=${encodeURIComponent(label)}&sort=created&direction=asc&per_page=100`);
    for (const issue of issues) {
      const allLabels = issue.labels.map((entry) => entry.name);
      if (issue.pull_request || isRegistryItem(allLabels)) continue;
      const entry = found.get(issue.number) ?? { number: issue.number, createdAt: issue.created_at, labels: [], allLabels, comments: issue.comments, repositoryUrl: issue.repository_url };
      entry.labels.push(label);
      found.set(issue.number, entry);
    }
  }
  return [...found.values()].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.number - b.number);
}

const isTime = (value) => typeof value === "string" && !Number.isNaN(Date.parse(value));

/**
 * When the crew, or GitHub's side, last replied on each issue that has a digest: a time, null for
 * never, or "unknown" when GitHub would not say. Issues keep their label for days and all of a
 * repository's workflows share one hourly allowance of requests, so only an issue that has comments
 * and no time the previous hand-off already found costs any.
 */
export async function replyTimes(gh, labeled, digests) {
  const times = new Map();
  const left = [];
  for (const { number, comments } of labeled) {
    if (!digests.has(number)) continue;
    const known = digests.get(number).digest.crewRepliedAt;
    if (comments === 0) times.set(number, null);
    else if (isTime(known)) times.set(number, known);
    else left.push(number);
  }
  const metas = left.length ? await readMetas(gh, left) : {};
  for (const number of left) {
    const meta = metas[number];
    times.set(number, !meta ? "unknown" : hasCrewReply(meta) ? new Date(newestCrewReply(meta)).toISOString() : null);
  }
  return times;
}

/**
 * The open pull requests that name each issue `times` shows no reply on, or "unknown" when GitHub
 * would not say. They are why GitHub's side may have held its reply, and a round that does not know
 * it would send that reply. Read again each time, since a pull request closes or merges.
 */
export async function pullsNaming(gh, labeled, times) {
  const pulls = new Map();
  for (const issue of labeled) {
    if (!times.has(issue.number) || isTime(times.get(issue.number))) continue;
    pulls.set(issue.number, await openPullsNaming(gh, issue).catch(() => "unknown"));
  }
  return pulls;
}

/**
 * A digest with the issue's current labels, reply time and open pull requests naming it. It
 * predates GitHub's own reply, so a round going by its words would thank the reporter a second
 * time: `sinceCrewReply` stays only while no reply is newer than the act the reader saw, and
 * GitHub's draft until one is.
 */
function factsNow({ actAt, digest }, labels, crewRepliedAt, openPulls = []) {
  const { sinceCrewReply, openPulls: _before, reproduced: _found, github, ...rest } = digest;
  const answered = isTime(crewRepliedAt) && Date.parse(crewRepliedAt) >= Date.parse(actAt);
  const still = !answered && crewRepliedAt !== "unknown";
  return { ...rest, ...(still && sinceCrewReply !== undefined ? { sinceCrewReply } : {}), ...(github && !answered ? { github } : {}), labels, crewRepliedAt, ...(openPulls.length ? { openPulls } : {}) };
}

/**
 * What the reproduce lab found, by issue: its newest counted reproduction (docs/outside-intake.md,
 * "Reproduced on GitHub"). Only settle.mjs writes "reproduced", and any other end hands over nothing.
 */
export function reproductions(entries) {
  const found = new Map();
  for (const entry of entries ?? []) {
    if (entry.status !== "reproduced") continue;
    const before = found.get(entry.number);
    if (!before || Date.parse(entry.endedAt) > Date.parse(before.endedAt)) found.set(entry.number, entry);
  }
  return found;
}

/** The typed result a local reproduce step would report, with the lab run that holds the script. */
const reproducedOf = ({ version, runner, run, high, why, failureLine, did }) => ({ reproduced: "yes", high, why, version, machine: runner, failureLine, did, labRun: run });

/**
 * The artifact's files. `times` is what `replyTimes` found and `pulls` what `pullsNaming` did. `digests` maps a number to
 * `{actAt, digest}`, the newest one known; an issue with none is listed with no file, so the local
 * round reads it itself.
 */
export function handoffFiles(labeled, digests, times, pulls, lab = null) {
  const found = reproductions(lab?.entries);
  const items = [];
  const chunks = [];
  for (const { number, labels, allLabels } of labeled) {
    const known = digests.get(number);
    if (!known) {
      items.push({ number, labels, actAt: null, file: null });
      continue;
    }
    if (!chunks.length || chunks.at(-1).items.length === DIGESTS_PER_FILE) chunks.push({ items: [] });
    chunks.at(-1).items.push({ actAt: known.actAt, ...factsNow(known, allLabels, times.get(number), pulls.get(number)), ...(found.has(number) ? { reproduced: reproducedOf(found.get(number)) } : {}) });
    items.push({ number, labels, actAt: known.actAt, file: `digests-${chunks.length}.json`, ...(found.has(number) ? { reproducedAt: found.get(number).endedAt } : {}) });
  }
  return {
    "index.json": { items, ...(lab ? { lab: { off: lab.off, week: weekOf(lab.entries, lab.now) } } : {}) },
    ...Object.fromEntries(chunks.map((chunk, i) => [`digests-${i + 1}.json`, chunk])),
  };
}

const jsonUnder = (dir, pattern) => {
  if (!dir || !existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => pattern.test(name))
    .map((name) => JSON.parse(readFileSync(join(dir, name), "utf8")));
};

/**
 * What GitHub's side made of an issue, for the round that decides on it: its reply, or none with why,
 * what kept it from passing, and what each agent said. The gate holds every reply no judge read, and
 * the judges read only a bug's that passes all else, so that reason tells a round nothing.
 */
export function draftOf(decision) {
  const { body, disposition, noMark, offer, idea, said } = decision;
  const unread = decision.reasons.length > 1 || !mayReply(decision);
  const reasons = decision.reasons.filter((reason) => reason !== AWAITS_JUDGE || !unread);
  if (typeof body !== "string") return { reply: null, reasons };
  return { reply: { body, disposition: disposition ?? null, noMark, offer }, reasons, ...said, ...(idea ? { idea } : {}) };
}

/**
 * The newest digest of each item, by the act its reader saw, from the source run's digests and the
 * previous hand-off's, so an item handed over days ago keeps its digest while it waits. A newer
 * digest takes over the reply time the previous one held, which the reader never writes. Beside each
 * digest, `github` is the draft of the same act: one for an older act answers words since changed.
 */
export function readDigests({ source, previous }) {
  const digests = new Map();
  const keep = (number, actAt, digest) => {
    const before = digests.get(number);
    if (!actAt || (before && Date.parse(actAt) < Date.parse(before.actAt))) return;
    const known = before?.digest.crewRepliedAt;
    const github = before && Date.parse(actAt) === Date.parse(before.actAt) ? before.digest.github : undefined;
    digests.set(number, { actAt, digest: { ...(known === undefined ? {} : { crewRepliedAt: known }), ...(github ? { github } : {}), ...digest } });
  };
  for (const file of [...jsonUnder(previous, /^digests-\d+\.json$/), ...jsonUnder(source, /^digest-\d+\.json$/)])
    for (const { actAt, ...digest } of file.items) keep(digest.number, actAt, digest);
  for (const { decisions } of jsonUnder(source, /^gate-\d+\.json$/))
    for (const decision of decisions) {
      const read = digests.get(decision.number);
      if (decision.decision === "unread" || !read || Date.parse(read.actAt) !== Date.parse(decision.actAt)) continue;
      const github = draftOf(decision);
      // A second read of the same act that ended with no draft takes none away.
      if (github.reply || !read.digest.github?.reply) digests.set(decision.number, { ...read, digest: { ...read.digest, github } });
    }
  return digests;
}

/** What lab.mjs saved of the lab, or null when it could not be read: a hand-off never waits on it. */
export function readLab(dir, now = Date.now()) {
  if (!dir || !existsSync(join(dir, "state.json"))) return null;
  const { off } = JSON.parse(readFileSync(join(dir, "state.json"), "utf8"));
  const [results] = jsonUnder(dir, /^results\.json$/);
  return { off, entries: results?.entries ?? [], now };
}

async function main() {
  const { values } = parseArgs({ options: { "check-run": { type: "string" }, source: { type: "string" }, previous: { type: "string" }, lab: { type: "string" }, out: { type: "string" } } });
  const gh = gitHubReader({ repository: process.env.GITHUB_REPOSITORY, token: process.env.GITHUB_TOKEN });
  if (values["check-run"]) {
    if (!/^\d+$/.test(values["check-run"])) throw new Error("--check-run takes a run's id");
    if (!isOwnRun(await gh.read(`/{repo}/actions/runs/${values["check-run"]}`), "intake-shadow.yml")) throw new Error("That run is not one of this repository's intake runs on main.");
    return;
  }
  if (!values.out) {
    console.error("Usage: handoff.mjs --check-run ID\n       handoff.mjs [--source DIR] [--previous DIR] [--lab DIR] --out DIR");
    process.exit(2);
  }
  const labeled = await readLabeled(gh);
  const digests = readDigests(values);
  const times = await replyTimes(gh, labeled, digests);
  const files = handoffFiles(labeled, digests, times, await pullsNaming(gh, labeled, times), readLab(values.lab));
  mkdirSync(values.out, { recursive: true });
  for (const [name, content] of Object.entries(files)) writeFileSync(join(values.out, name), `${JSON.stringify(content, null, 2)}\n`);
  const { items } = files["index.json"];
  console.log(`Handed over ${items.length} issues, ${items.filter((item) => item.file).length} with a digest.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(2);
  });
}
