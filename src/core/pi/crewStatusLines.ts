import { cutText } from "@shared/textCut";
import type { CrewStatusEntry } from "./crewTools";

/** A fact's words on a line, with room for a duration and its cause. */
const FACT_CHARACTERS = 90;
const TITLE_CHARACTERS = 60;

/** Its turn is under way or about to be. */
const RUNNING = new Set(["running", "starting"]);
/** It stopped short of a turn somebody expected. */
// i18n-exempt: matches a served English status
const STOPPED_SHORT = new Set(["could not start", "interrupted"]);
/**
 * Its turn has not come: the tasks query lists these. Started work put back in the backlog is
 * not one, since its review, its crew's own stop and a refused card still wait on somebody.
 */
const NOT_STARTED = new Set(["queued"]);

function cut(text: string, max: number): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length <= max ? line : `${cutText(line, max - 1)}…`;
}

/**
 * What flags a crewmate or keeps it waiting, each named as the full state
 * names it, so a line's fact is found under its own field by task id.
 */
function facts(entry: CrewStatusEntry): string[] {
  const { cardRefused, gate, away, stalled, waiting, line, job, checkBack, hold } = entry;
  const { thread, review } = entry;
  const named: [string, string | undefined][] = [
    ["cardRefused", cardRefused && `${cardRefused.reason}, ${cardRefused.title}`],
    // i18n-exempt: matches the served English words of a stop its crew declared
    ["gate", gate?.startsWith("stopped by ") ? gate : undefined],
    ["away", away],
    ["stalled", stalled],
    ["waiting", waiting],
    ["line", line],
    ["job", job],
    ["checkBack", checkBack],
    ["hold", hold],
    // A pass waits on nobody; any other review state does.
    [
      "review",
      // i18n-exempt: matches a served English state
      review?.startsWith("review passed") && !review.includes(" only") ? undefined : review,
    ],
    // i18n-exempt: matches a served English line
    ["thread", thread?.endsWith("last from captain") ? thread.replace("thread: ", "") : undefined],
  ];
  return named.flatMap(([name, words]) =>
    words ? [`${name}: ${cut(words, FACT_CHARACTERS)}`] : [],
  );
}

/**
 * The whole crew as crew_status answers it with no task id: one line for each
 * crewmate that is running, flagged or waiting, and every other row counted by
 * its status. Every row's full state was over a million characters on a large
 * backlog (INF-17261), of which a first mate used a few rows.
 */
export function crewStatusLines(entries: readonly CrewStatusEntry[]): string {
  const lines: string[] = [];
  const counted = new Map<string, number>();
  for (const entry of entries) {
    const known = NOT_STARTED.has(entry.status) ? [] : facts(entry);
    if (!RUNNING.has(entry.status) && !STOPPED_SHORT.has(entry.status) && known.length === 0) {
      counted.set(entry.status, (counted.get(entry.status) ?? 0) + 1);
      continue;
    }
    const name = entry.key ? `${entry.key} (${entry.taskId})` : entry.taskId;
    lines.push(
      [`${name} ${entry.status}: ${cut(entry.title, TITLE_CHARACTERS)}`, ...known].join("; "),
    );
  }
  const rest = [...counted].map(([status, count]) => `${count} ${status}`);
  return [
    // i18n-exempt: served to the first mate in English
    `${lines.length} of ${entries.length} running, flagged or waiting${lines.length > 0 ? ":" : "."}`,
    ...lines,
    // i18n-exempt: served to the first mate in English
    ...(rest.length > 0 ? [`Not listed: ${rest.join(", ")}.`] : []),
    // i18n-exempt: served to the first mate in English
    "Read one task by its task id for its full state.",
  ].join("\n");
}
