/**
 * Which bugs the lab reproduces next (docs/outside-intake.md, "Reproduced on GitHub"), with no
 * model: the hand-off's issues labeled "needs reproduce", newest filed first, each once for each
 * outside act, within the day's cap. Each becomes a task file that holds only the digest's version,
 * steps and error text.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { dayOf } from "../shadow/day.mjs";

/** The reading, drafting and checking of new issues run on the same plan, so most of a day stays theirs. */
export const BUGS_PER_DAY = 12;
/** GitHub runs these side by side. */
export const BUGS_PER_RUN = 6;
/** A plan limit, a lost machine or a build that failed says nothing of the bug, so it is tried once more. */
export const TRIES = 2;
/** How long an entry stays: longer than GitHub keeps the hand-off's artifact, so none is tried again for being forgotten. */
export const KEEP_DAYS = 60;

export const RUNNERS = { linux: "ubuntu-24.04", mac: "macos-15", windows: "windows-2025" };
/** Ends that say something of the bug, so the same report is not tried again. */
const SETTLED = ["reproduced", "not-reproduced", "unconfirmed", "flagged", "stopped"];

/** The release tag a digest's version names, or null: only a tag that exists is ever checked out. */
export function tagOf(version, tags) {
  const named = String(version ?? "").match(/(?:^|[^\d.])v?(\d+\.\d+\.\d+(?:-alpha\.\d+)?)(?![\w.-]*\d)/)?.[1];
  return named && tags.includes(`v${named}`) ? `v${named}` : null;
}

/** The machine a report needs. One that names no system runs on Linux, the fenced one; a phone has none. */
export const runnerOf = (platform) => (platform ? (RUNNERS[platform] ?? null) : RUNNERS.linux);

/** What the agent is given of a digest: no title, author, label, number or address. */
export const taskOf = ({ version, steps, seen, expected, errors }) => ({ version, steps, seen, expected, errors });

const keyOf = (entry) => `${entry.number} ${entry.actAt}`;

/**
 * The bugs to start and the ledger that counts them. `items` are the hand-off's index entries,
 * `digests` its digests by number, `ledger` and `results` this workflow's own newest ones.
 */
export function pick({ items, digests, tags, ledger = [], results = [], now, run }) {
  const day = dayOf(now);
  const today = ledger.filter((entry) => dayOf(entry.startedAt) === day);
  // The plan's limit is shared with the reading, so once it stopped a run the day's rest is the reading's.
  const limited = results.some((entry) => entry.status === "limited" && dayOf(entry.endedAt) === day);
  const room = limited ? 0 : Math.max(0, Math.min(BUGS_PER_RUN, BUGS_PER_DAY - today.length));
  const settled = new Set(results.filter((entry) => SETTLED.includes(entry.status)).map(keyOf));
  const tries = new Map();
  for (const entry of ledger) tries.set(keyOf(entry), (tries.get(keyOf(entry)) ?? 0) + 1);
  const skipped = { settled: 0, noDigest: 0, noVersion: 0, noMachine: 0, later: 0 };
  const picked = [];
  // Numbers follow filing, so the highest is the newest.
  for (const item of [...items].sort((a, b) => b.number - a.number)) {
    if (!item.labels.includes("needs reproduce")) continue;
    const digest = digests.get(item.number);
    if (!digest || !digest.steps?.length) {
      skipped.noDigest++;
      continue;
    }
    const entry = { number: item.number, actAt: digest.actAt };
    if (settled.has(keyOf(entry)) || (tries.get(keyOf(entry)) ?? 0) >= TRIES) {
      skipped.settled++;
      continue;
    }
    const tag = tagOf(digest.version, tags);
    const runner = runnerOf(digest.platform);
    if (!tag) skipped.noVersion++;
    else if (!runner) skipped.noMachine++;
    else if (picked.length >= room) skipped.later++;
    else picked.push({ ...entry, id: String(item.number), tag, runner, build: true, task: taskOf(digest) });
  }
  const kept = ledger.filter((entry) => now - Date.parse(entry.startedAt) < KEEP_DAYS * 86_400_000);
  const started = picked.map(({ number, actAt, tag, runner }) => ({ number, actAt, tag, runner, run, startedAt: new Date(now).toISOString() }));
  return { picked, ledger: [...kept, ...started], skipped, limited };
}

const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const jsonIf = (path, otherwise) => (path && existsSync(path) ? json(path) : otherwise);

function main() {
  const { values } = parseArgs({
    options: { handoff: { type: "string" }, tags: { type: "string" }, ledger: { type: "string" }, results: { type: "string" }, crafted: { type: "string" }, only: { type: "string", default: "" }, out: { type: "string" } },
  });
  if (!values.out || (!values.crafted && (!values.handoff || !values.tags))) {
    console.error("Usage: list.mjs --handoff DIR --tags FILE [--ledger FILE] [--results FILE] --out DIR\n       list.mjs --crafted FILE --tags FILE [--only a,b] --out DIR");
    process.exit(2);
  }
  mkdirSync(join(values.out, "tasks"), { recursive: true });
  const tags = readFileSync(values.tags, "utf8").split("\n").map((line) => line.trim()).filter(Boolean);
  let picked;
  if (values.crafted) {
    const only = values.only.split(",").filter(Boolean);
    const newest = tags.filter((tag) => /^v\d+\.\d+\.\d+(-alpha\.\d+)?$/.test(tag)).at(-1);
    picked = json(values.crafted)
      .cases.filter((entry) => !only.length || only.includes(entry.id))
      .map(({ id, platform, build = false, task }) => ({ id, tag: tagOf(task.version, tags) ?? newest, runner: runnerOf(platform), build, task }));
  } else {
    const index = json(join(values.handoff, "index.json"));
    const digests = new Map();
    for (const file of new Set(index.items.map((item) => item.file).filter((name) => /^digests-\d+\.json$/.test(name ?? ""))))
      for (const digest of json(join(values.handoff, file)).items) digests.set(digest.number, digest);
    const listed = pick({ items: index.items, digests, tags, ledger: jsonIf(values.ledger, []), results: jsonIf(values.results, { entries: [] }).entries, now: Date.now(), run: Number(process.env.GITHUB_RUN_ID ?? 0) });
    picked = listed.picked;
    writeFileSync(join(values.out, "ledger.json"), `${JSON.stringify(listed.ledger, null, 2)}\n`);
    console.log(`Starting ${picked.length} bugs; ${Object.entries(listed.skipped).map(([why, count]) => `${why} ${count}`).join(", ")}${listed.limited ? "; the plan's limit stopped a run today" : ""}.`);
  }
  for (const bug of picked) writeFileSync(join(values.out, "tasks", `${bug.id}.json`), `${JSON.stringify(bug.task, null, 2)}\n`);
  const matrix = picked.map(({ id, tag, runner, build }) => ({ id, tag, runner, build }));
  if (process.env.GITHUB_OUTPUT) writeFileSync(process.env.GITHUB_OUTPUT, `bugs=${JSON.stringify(matrix)}\n`, { flag: "a" });
  else console.log(JSON.stringify(matrix));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
