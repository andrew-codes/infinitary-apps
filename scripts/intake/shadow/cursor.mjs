/**
 * The intake shadow's cursor (docs/outside-intake.md, "On GitHub"): from when the next
 * list reads, and which items the day's runs already read at which outside act. The list reads it;
 * the workflow's last job runs this file to keep the next one, from the batches that finished. That
 * job installs nothing, so this file imports nothing that needs a package.
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { GITHUB_HANDS_OVER, windowOf } from "../sending.mjs";
import { dayOf } from "./day.mjs";

/**
 * `since` for owed-items, from `cursor`, the newest one a run kept: its window start on the same
 * Pacific day, as `windowOf` widens it, or null on the day's first run, which reads every open item's
 * comments as the local day's first round does.
 */
export function sinceFrom(cursor, now, sends = GITHUB_HANDS_OVER) {
  return windowOf(cursor?.day === dayOf(now) ? (cursor.since ?? null) : null, sends);
}

/** Whether `kept`, an item's act time in a cursor, is `act` or newer; false when either is missing. */
const covers = (kept, act) => Date.parse(kept) >= Date.parse(act);

/**
 * The listing without the items an earlier run of the same Pacific day already read at the same
 * outside act: an item GitHub left unanswered would otherwise be read again every
 * half hour until the local round replies. An act older than the one read is no new one: a list
 * whose window stayed looks back a day for pushes, so a push it saw drops out of a later list. An
 * item with no act time is kept.
 */
export function dropAlreadyRead(listing, cursor, { now, batchSize = 20 }) {
  const read = cursor?.day === dayOf(now) ? (cursor.read ?? {}) : {};
  const keep = listing.batches.flat().filter((n) => !covers(read[n], listing.acts?.[n]));
  const batches = [];
  for (let i = 0; i < keep.length; i += batchSize) batches.push(keep.slice(i, i + batchSize));
  return { ...listing, batches, alreadyRead: listing.batches.flat().length - keep.length };
}

/**
 * The cursor to keep after a run that started the items `started`, of which `finished` went through
 * every step. `read` adds each finished item's act time. An item whose batch did not finish goes in
 * `failed` and is read once more; after a second failure at the same act it counts as read, so a
 * batch that always fails cannot use up the day's batches. The window moves to this run's start only
 * when the list read the metadata and left nothing to read, since a later window would not list a
 * waiting or failed item again. It also stays while `settled` is false, when the posting job failed:
 * an item it was to hand over with no agent is in no batch, so only the window lists it again.
 */
export function nextCursor(cursor, { now, listedMetadata, waiting, started, acts, finished, settled = true }) {
  const day = dayOf(now);
  const same = cursor?.day === day ? cursor : null;
  const read = { ...same?.read };
  const failed = { ...same?.failed };
  let again = false;
  for (const n of started) {
    const act = acts?.[n];
    if (!act) continue;
    if (finished.includes(n) || covers(failed[n], act)) read[n] = act;
    else {
      failed[n] = act;
      again = true;
    }
  }
  const moves = listedMetadata && waiting === 0 && !again && settled;
  return { day, since: moves ? new Date(now).toISOString() : (same?.since ?? null), read, failed };
}

/** The items of every batch whose gate result, a `gate-*.json` under `dir`, says it finished. */
export function finishedItems(dir) {
  // A run that starts no batch leaves no gate result, and then no folder.
  const names = existsSync(dir) ? readdirSync(dir).filter((name) => /^gate-\d+\.json$/.test(name)) : [];
  return names.map((name) => JSON.parse(readFileSync(join(dir, name), "utf8"))).flatMap((gate) => (gate.finished ? gate.batch : []));
}

function main() {
  const { values } = parseArgs({ options: { inputs: { type: "string" }, gates: { type: "string" }, post: { type: "string" }, out: { type: "string" } } });
  if (!values.inputs || !values.gates || !values.out) {
    console.error("Usage: cursor.mjs --inputs FILE --gates DIR [--post RESULT] --out FILE");
    process.exit(2);
  }
  const { cursor, ...run } = JSON.parse(readFileSync(values.inputs, "utf8"));
  // A posting job that failed or was stopped may have left any item unanswered. One it did answer or
  // label is owed nothing more, so the next list leaves it out by itself.
  const settled = values.post !== "failure" && values.post !== "cancelled";
  const finished = settled ? finishedItems(values.gates) : [];
  const next = nextCursor(cursor, { ...run, finished, settled });
  writeFileSync(values.out, `${JSON.stringify(next)}\n`);
  const unfinished = run.started.filter((n) => !finished.includes(n));
  console.log(`Read ${run.started.length - unfinished.length} of the ${run.started.length} items started; the next list reads since ${next.since ?? "none today"}.`);
  if (unfinished.length) console.log(`Not finished: ${unfinished.join(", ")}.`);
  const twice = unfinished.filter((n) => covers(next.read[n], run.acts[n]));
  if (twice.length) console.log(`Not finished twice, so left until a new outside act or the next Pacific day: ${twice.join(", ")}.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
