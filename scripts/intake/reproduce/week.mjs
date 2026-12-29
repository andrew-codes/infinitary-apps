/**
 * The last seven days' reproductions against the runs the plan's limit stopped, from the lab's
 * results: what a decision on a larger plan rests on (docs/outside-intake.md, "Reproduced on GitHub").
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const WEEK = 7 * 86_400_000;

export function weekOf(entries, now) {
  const recent = entries.filter((entry) => now - Date.parse(entry.startedAt) < WEEK);
  const count = (status) => recent.filter((entry) => entry.status === status).length;
  return { started: recent.length, reproduced: count("reproduced"), limited: count("limited") };
}

export const weekLine = ({ started, reproduced, limited }) => `Reproduced on GitHub in the last 7 days: ${reproduced} of ${started} runs; ${limited} stopped by the plan's limit.`;

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { values } = parseArgs({ options: { results: { type: "string" } } });
  console.log(weekLine(weekOf(JSON.parse(readFileSync(values.results, "utf8")).entries, Date.now())));
}
