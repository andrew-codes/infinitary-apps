/**
 * Keeps the labels that say whose turn each open outside issue and pull request is
 * (docs/outside-intake.md, "Whose turn it is"). The scripts that set them on an event
 * (scripts/triage-mark.mjs, scripts/intake-labels.mjs, scripts/failed-checks.mjs) can fail, run late
 * or run over each other; this reads every open item again, decides its turn from what happened on
 * it, and corrects the labels where they say another turn or none.
 *
 * It only adds and removes those labels: it comments on nothing and closes, approves and merges
 * nothing. The workflow that runs it (whose-turn.yml) checks out only this project's own scripts,
 * never a pull request's code.
 */

import { writeFileSync } from "node:fs";
import { removeLabel } from "./intake-labels.mjs";
import { lastAct, labelChanges, whoseTurn } from "./intake/whose-turn.mjs";
import { turnReader } from "./intake/turn-facts.mjs";

/** At most this many items relabeled in one run; the next run, half an hour later, takes the rest. */
export const MOST_CHANGES = 100;
const DAY = 24 * 60 * 60 * 1000;
const SIDES = [
  ["us", "Us"],
  ["author", "Its author"],
  ["anyone", "Anyone"],
];
const iso = (time) => (time === null ? null : new Date(time).toISOString());

/** One item with its turn and the label changes it needs. */
const decide = (item) => {
  const turn = whoseTurn(item.facts);
  return { ...item, turn, changes: labelChanges(item.labels, turn.turn) };
};
const needs = ({ changes }) => changes.add.length + changes.remove.length > 0;

/** The run page: how many items wait on each side and the one waiting longest, with numbers alone and no stranger's words. */
export function turnSummary({ items, corrected, failed, left, points, dryRun, now }) {
  const rows = SIDES.map(([side, name]) => {
    const waiting = items.filter((item) => item.turn.turn === side).sort((a, b) => a.turn.since - b.turn.since);
    const [oldest] = waiting;
    const days = oldest ? Math.floor((now - oldest.turn.since) / DAY) : 0;
    return `| ${name} | ${waiting.length} | ${oldest ? `#${oldest.number}, ${days} ${days === 1 ? "day" : "days"}` : "none"} |`;
  });
  const numbers = (list) => (list.length ? `${list.length}: ${list.map((each) => `#${each.number} (${each.to})`).join(", ")}` : "none");
  return [
    "| Whose turn | Items | Waiting longest |",
    "| --- | --- | --- |",
    ...rows,
    "",
    `${dryRun ? "Labels it would correct, in a run that writes nothing" : "Labels corrected"}: ${numbers(corrected)}.`,
    ...(left > 0 ? ["", `Left for the next run: ${left}.`] : []),
    ...(failed.length ? ["", `Not read or written: ${failed.map((number) => `#${number}`).join(", ")}.`] : []),
    "",
    `Query points spent on the list: ${points.spent}; left this hour: ${points.left}.`,
  ].join("\n");
}

/** What the intake list reads of each item (scripts/intake/owed-items.mjs), with when this run started reading. */
export const turnIndex = (items, readAt) => ({
  readAt: iso(readAt),
  items: items.map(({ number, head, facts, turn }) => ({
    number,
    turn: turn.turn,
    why: turn.why,
    since: iso(turn.since),
    head,
    actAt: iso(lastAct(facts)),
  })),
});

/**
 * Runs once, through actions/github-script's `github` client and `context`. `dryRun` writes no
 * label; `indexPath` is where the index goes.
 */
export async function recheckTurns({ github, context, core, dryRun = false, indexPath, crewmateLine, now = Date.now }) {
  const { owner, repo } = context.repo;
  const reader = turnReader({ github, owner, repo, crewmateLine });
  const readAt = now();
  const { items: read, failed: unread, points } = await reader.open();
  const items = read.map(decide);
  const wrong = items.filter(needs);
  const taken = wrong.slice(0, MOST_CHANGES);
  const corrected = [];
  const failed = unread.map(({ number }) => number);
  for (const { number, why } of unread) core.info(`#${number}: ${why}`);
  for (const { number } of taken) {
    try {
      // The list took a while to read, and an event may have set the labels since.
      const one = await reader.one(number);
      if (one === null) continue;
      const live = decide(one);
      items[items.findIndex((item) => item.number === number)] = live;
      if (!needs(live)) continue;
      if (!dryRun) {
        // Added first: a run that stops between the two leaves an item with a turn, never with none.
        if (live.changes.add.length > 0)
          await github.rest.issues.addLabels({ owner, repo, issue_number: number, labels: live.changes.add });
        for (const name of live.changes.remove) await removeLabel({ github, owner, repo, number, name });
      }
      corrected.push({ number, to: live.turn.turn });
    } catch (error) {
      core.info(`#${number}: ${error.message}`);
      failed.push(number);
    }
  }
  if (indexPath) writeFileSync(indexPath, JSON.stringify(turnIndex(items, readAt)));
  const left = wrong.length - taken.length;
  core.summary.addRaw(`${turnSummary({ items, corrected, failed, left, points, dryRun, now: readAt })}\n`);
  await core.summary.write();
  if (failed.length > 0) core.setFailed(`${failed.length} items could not be read or written; the next run tries them again.`);
  return { corrected, failed, left };
}
