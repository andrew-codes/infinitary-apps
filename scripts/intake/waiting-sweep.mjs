/**
 * What the day's first round asks for once GitHub has sent its thank-yous (docs/outside-intake.md,
 * "Thanked on GitHub"): to drop each waiting task whose item is thanked, and one round for the
 * finished ones GitHub could not answer. It reads only the task list and issue numbers the list step
 * saved, and prints only task keys and the reads still to save.
 */

import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { RELEASED } from "../intake-labels.mjs";
import { parseTaskAnswer, waitingRows } from "./in-flight.mjs";
import { isComplete, outsideIssueWork } from "./outside-issue.mjs";
import { ANDROID, appOfLine, IPHONE } from "./public-release.mjs";

const DAY = 86_400_000;
const PAGE = 100;
/** An item is swept daily, so a label older than this was swept long ago. */
const LABELED_WITHIN = 30 * DAY;
/** How long a whole set of lines is left to GitHub: a release comes within a day, and a run every four hours. */
const GITHUB_HAS = 3 * DAY;
const ROUND_SIZE = 20;
/** What the record says of a task filed on request once nothing holds it (docs/task-record.md). */
const READY = /^Waiting for the first mate['’]s go\b/;

const listOf = (value, file) => {
  const rows = Array.isArray(value) ? value : (value.items ?? value.result);
  if (Array.isArray(rows)) return rows;
  // An answer with no rows holds a sentence in place of the list.
  if (value.matching === 0 || value.total === 0 || /^0 items\b/.test(String(rows))) return [];
  throw new Error(`${file} holds no list: read it again`);
};

/**
 * The reads still to save, or what to ask: `{ reads }` or `{ drop, rounds, unnamed }`. `answers`
 * are the saved ones by file name, `work` is `outsideIssueWork` of main and `appOf` says which app a
 * line's work reaches people through (`appOfLine`).
 */
export function sweep(answers, { repo, now, work, appOf = appOfLine }) {
  const { rows: waiting, read } = waitingRows(answers, "sweep-waiting");
  if (read) return { reads: [read] };
  const thanked = new Set();
  // A day's start, so every read of one sweep asks for the same list.
  const since = `${new Date(now - LABELED_WITHIN).toISOString().slice(0, 10)}T00:00:00Z`;
  for (let page = 1; ; page++) {
    const file = `sweep-released-${page}`;
    if (!(file in answers)) {
      const path = `/repos/${repo}/issues?labels=${RELEASED}&state=closed&since=${since}&per_page=${PAGE}&page=${page}`;
      return { reads: [{ file, command: `infinitary-forge-axi read --path '${path}' --fields number --fields state` }] };
    }
    const rows = listOf(answers[file], file);
    for (const row of rows) if (row.state === "closed") thanked.add(Number(row.number));
    if (rows.length < PAGE) break;
  }

  const drop = [];
  const ready = [];
  const unnamed = [];
  for (const { key, title, waiting: why, status } of waiting) {
    if (status !== "open") continue;
    const numbers = new Set([...String(title).matchAll(/#(\d+)\b/g)].map((match) => Number(match[1])));
    const [number] = numbers;
    if (numbers.size === 1 && thanked.has(number)) {
      drop.push(key);
      continue;
    }
    if (!READY.test(String(why))) continue;
    if (numbers.size !== 1) unnamed.push(key);
    const lines = work.get(number)?.lines ?? [];
    const newest = Math.max(...lines.map((line) => Date.parse(line.committedAt)));
    const whole = numbers.size === 1 && !work.get(number)?.broken && isComplete(lines);
    const apps = whole ? lines.map((line) => appOf(line)) : [];
    // GitHub never answers Android work, and answers iPhone work whenever the App Store offers it.
    const gitHubHas = whole && !apps.includes(ANDROID) && (apps.includes(IPHONE) || now - newest < GITHUB_HAS);
    if (!gitHubHas) ready.push(key);
  }
  const rounds = Array.from({ length: Math.ceil(ready.length / ROUND_SIZE) }, (_, i) => ready.slice(i * ROUND_SIZE, (i + 1) * ROUND_SIZE));
  return { drop, rounds, unnamed };
}

const shellWord = (word) => `'${String(word).replaceAll("'", `'\\''`)}'`;

function main() {
  const { values } = parseArgs({ options: { dir: { type: "string" }, repo: { type: "string" }, ref: { type: "string", default: "origin/main" }, by: { type: "string" } } });
  if (!values.dir || !/^[A-Z][A-Z0-9]*-\d+$/.test(values.by ?? "") || !/^[\w.-]+\/[\w.-]+$/.test(values.repo ?? "")) {
    console.error("Usage: waiting-sweep.mjs --dir DIR --repo OWNER/REPO --by YOUR-KEY [--ref origin/main]\nPrints the next read to save; run it again after each until it prints what to ask for.");
    process.exit(2);
  }
  mkdirSync(values.dir, { recursive: true });
  const answers = {};
  for (const file of readdirSync(values.dir).filter((name) => /^sweep-(?:waiting|released)-\d+$/.test(name)))
    answers[file] = parseTaskAnswer(readFileSync(join(values.dir, file), "utf8"), file);
  const { reads, drop, rounds, unnamed } = sweep(answers, { repo: values.repo, now: Date.now(), work: outsideIssueWork({ ref: values.ref }) });
  if (reads) {
    for (const { file, command } of reads) console.log(`${command} > ${shellWord(join(values.dir, file))}`);
    return;
  }
  for (const key of drop) console.log(`For the first mate: drop ${key}, replaced by ${values.by}`);
  for (const keys of rounds) console.log(`For the first mate: round for ${keys.join(", ")}`);
  if (unnamed.length) console.log(`Waiting tasks whose title does not name one item: ${unnamed.join(", ")}`);
  if (!drop.length && !rounds.length) console.log("No waiting task to drop or answer.");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
