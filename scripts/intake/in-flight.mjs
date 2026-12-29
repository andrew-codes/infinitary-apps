/**
 * What the task record says of outside items (docs/outside-intake.md, "The list"): which are
 * already in flight, which got news from a finished step, which wait on work of their own, and
 * which a round owed nothing; from the answers the list step saved with `infinitary-task-axi`. It
 * never prints a goal: a follow-up's goal can quote a stranger.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { decode } from "@toon-format/toon";

/**
 * The live tasks holding items, each marked `item:N` (docs/outside-intake.md, "The list").
 * `--status live`, since an idle task, such as a picks task waiting on its card, is not `open`.
 * A closed task's markers count in the live task its work moved to, so a picks or send task holds
 * the items of the follow-ups the first mate dropped with `replaced_by` naming it.
 * 25 to a page: a row lists every marker that found it, and a page past the answer's size comes
 * back with no rows at all.
 */
const ITEMS_READ = "infinitary-task-axi tasks --status live --marker-prefix item: --limit 25";
const ITEM_MARKER = /^item:(\d+)$/;
/** What a waiting task's goal and a step's goal hold whole. */
const WAITING_TEXT = "When the work ends";
const NEWS_TEXT = "Outside request (#";
/** Every issue's waiting task names this section of the method in its goal, as the thank-yous rule relies on. */
const WAITING_READ = `infinitary-task-axi tasks --status live --side-effect true --text "${WAITING_TEXT}" --limit 100`;
/** A step on an outside item opens its goal so ("The outside request first"). */
const NEWS_READ = (since) => `infinitary-task-axi tasks --status closed --text "${NEWS_TEXT}" --since ${since} --limit 100`;
/**
 * Which of `items` no live task names in its title or goal, by number or address. The record answers
 * the numbers alone, so no goal reaches a saved file. MATERIALIZED reads the live tasks once: read
 * again for each item, the query runs past the record's 2 seconds.
 */
const UNHELD_READ = (items) => {
  const named = ["#", "issues/", "pull/"].map((before) => `words GLOB '*${before}' || n.value || '[^0-9]*'`).join(" OR ");
  const live = "SELECT ' ' || title || ' ' || coalesce(goal, '') || ' ' AS words FROM v_tasks_v1 WHERE status NOT IN ('done','dropped')";
  return `infinitary-task-axi sql --query "WITH live AS MATERIALIZED (${live}) SELECT n.value AS item FROM json_each('[${items.join(",")}]') n WHERE NOT EXISTS (SELECT 1 FROM live WHERE instr(words, n.value) AND (${named})) ORDER BY n.value"`;
};
const NEWS_GOAL = /^Outside request \(#(\d+)\)/;
const CLOSED = new Set(["done", "dropped"]);
const ANSWER_FILE = /^(?:tasks-(?:items|waiting|news|unheld|rounds)-\d+|goal-[A-Z][A-Z0-9]*-\d+)$/;

/** Opens the line in which a round's report names the items it owes nothing ("Nothing owed" in the method). */
const NOTHING_OWED = "Nothing owed: ";
const ENTRY = /^#(\d+)(?: held by #(\d+)| (waits for review))?$/;
/**
 * The list's start counts this much earlier, since the record's times are this computer's and an
 * item's are GitHub's: a clock ahead of GitHub's by less hides no change.
 */
const CLOCK_MARGIN = 60_000;
/** An item's number in a goal, never the digits of a task key, a file name or a hash. */
const ITEM_NUMBER = /(?<!\w|[A-Za-z]-)\d+\b/g;
/** Where the rounds' rows go: an answer in the shell shows 8,000 characters, a file all of them. */
const ROUNDS_ROWS = "rounds-1.jsonl";
/**
 * Every list, read, round, finished step and review, newest first, each round with the line of its
 * newest report. One order for all of them, since an answer too large is cut at its end: a line
 * counts only with its list's row, and whatever could end it since then sorts before that row, a
 * live review with no end first of all.
 */
const ROUNDS_READ = (() => {
  const lists = "('Outside intake list','Outside intake read','Outside intake round')";
  const from = `substr(words, instr(words, char(10) || '${NOTHING_OWED}') + 1)`;
  return [
    `WITH t AS MATERIALIZED (SELECT task_id, key, title, status, created_at, closed_at, closed_reason, goal FROM v_tasks_v1 WHERE title IN ${lists} OR title LIKE 'Review outside pull request #%' OR goal LIKE '${NEWS_TEXT}%'),`,
    "said AS (SELECT t.task_id, max(e.at) AS at, char(10) || e.text || char(10) AS words FROM t CROSS JOIN v_task_events_v1 e ON e.task_id = t.task_id WHERE t.title = 'Outside intake round' AND t.status = 'done' AND e.kind = 'report' GROUP BY t.task_id),",
    `line AS (SELECT task_id, at, substr(${from}, 1, instr(${from}, char(10)) - 1) AS line FROM said WHERE instr(words, char(10) || '${NOTHING_OWED}'))`,
    `SELECT substr(t.title, 16) AS step, t.created_at AS at, t.key, CASE WHEN t.title <> 'Outside intake list' THEN t.goal END AS goal, line.at AS said_at, line.line, NULL AS number FROM t LEFT JOIN line USING (task_id) WHERE t.title IN ${lists}`,
    "UNION ALL SELECT 'review', closed_at, key, NULL, NULL, NULL, CAST(substr(title, 30) AS INTEGER) FROM t WHERE title LIKE 'Review outside pull request #%'",
    `UNION ALL SELECT 'finished', closed_at, key, NULL, NULL, NULL, CAST(substr(goal, ${NEWS_TEXT.length + 1}) AS INTEGER) FROM t WHERE goal LIKE '${NEWS_TEXT}%' AND status = 'done' AND coalesce(closed_reason, '') NOT IN ('merged','superseded')`,
    "ORDER BY 2 DESC NULLS FIRST",
  ].join(" ");
})();

/** One saved `infinitary-task-axi tasks` answer, decoded; an unreadable or refused one throws. */
export function parseTaskAnswer(text, file = "answer") {
  let value;
  try {
    value = decode(text.trim());
  } catch (error) {
    throw new Error(`${file} is not a saved infinitary-task-axi answer: ${error.message}`);
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${file} is not a saved infinitary-task-axi answer: read it again`);
  }
  if ("error" in value) throw new Error(`${file} holds a refused read (${value.error}): read it again`);
  return value;
}

/** A list answer's rows. With no match the answer's `tasks` is a sentence, not a list. */
function rowsOf(answer, file) {
  if (Array.isArray(answer.tasks)) return answer.tasks;
  if (answer.matching === 0 || answer.total === 0) return [];
  const said = typeof answer.result === "string" ? ` (${answer.result})` : "";
  throw new Error(`${file} holds no task list${said}: read it again from its first page`);
}

/**
 * Whether a row is past a list's whole-text finds: the search lists every task whose title or goal
 * holds the text before any that holds only some of its words, and `match.in` alone does not tell
 * them apart, since such a word find can sit in a goal too. A row with no `match`, from an app that
 * finds whole texts only, is never past them.
 */
function pastWhole(row, text) {
  if (text === undefined || !row?.match) return false;
  const held = `${row.title}\n${row.match.snippet ?? ""}`.toLowerCase();
  return !held.includes(text.toLowerCase());
}

/**
 * Every saved row of one list read, or with `text` only those holding it whole, as `{ rows, read }`;
 * `read` is the next page still to save, absent once all are.
 */
function savedRows(answers, file, first, text) {
  const limit = first.match(/--limit (\d+)$/)[1];
  const rows = [];
  let command = first;
  for (let page = 1; ; page++) {
    const name = `${file}-${page}`;
    if (!(name in answers)) return { rows, read: { file: name, command } };
    const answer = answers[name];
    const found = rowsOf(answer, name);
    rows.push(...found.filter((row) => !pastWhole(row, text)));
    if (!answer.next || pastWhole(found.at(-1), text)) return { rows };
    if (!/^[A-Za-z0-9_=-]+$/.test(String(answer.next))) throw new Error(`${name} holds a next page this script cannot name`);
    command = `infinitary-task-axi tasks --next ${answer.next} --limit ${limit}`;
  }
}

/** The live waiting tasks among the answers saved as `file`-1 on, as `savedRows` gives them. */
export const waitingRows = (answers, file) => savedRows(answers, file, WAITING_READ, WAITING_TEXT);

/** A goal answer's text, or null when the record holds no task by that key. */
function goalOf(answer, file) {
  if (answer.field === "goal" && typeof answer.value === "string") return answer.value;
  if (answer.matching === 0) return null;
  throw new Error(`${file} holds no goal: read it again with --field goal`);
}

/**
 * What the rounds' rows say: `quiet`, each item whose newest reading ended with a round that owed it
 * nothing, with what holds it and `since`, from when any change on it counts; and each pull
 * request's review, `live` or `ended` with when.
 *
 * `since` is the start of the list that led to the round, so what happened while it was read and
 * judged counts as a change. A line ends once a later read or round names the item, whatever that
 * one said, since it may have found an answer owed that never reached GitHub, and once a step on
 * the item finished.
 */
export function roundsFrom(rows) {
  const lists = rows.filter((row) => row.step === "list").map((row) => row.at);
  const readings = rows.filter((row) => row.step === "read" || row.step === "round");
  const readAt = new Map(readings.filter((row) => row.step === "read").map((row) => [row.key, row.at]));
  const named = new Map();
  for (const row of readings) {
    for (const [digits] of String(row.goal ?? "").matchAll(ITEM_NUMBER)) named.set(Number(digits), Math.max(named.get(Number(digits)) ?? 0, row.at));
  }
  const finished = new Map();
  const reviews = { live: [], ended: {} };
  for (const { step, number, at } of rows) {
    if (step === "finished") finished.set(number, Math.max(finished.get(number) ?? 0, at));
    else if (step === "review" && at === null) reviews.live.push(number);
    else if (step === "review") reviews.ended[number] = Math.max(reviews.ended[number] ?? 0, at);
  }
  const quiet = new Map();
  for (const row of readings.filter((reading) => reading.line).sort((a, b) => a.said_at - b.said_at)) {
    const reads = [...String(row.goal ?? "").matchAll(/[A-Z][A-Z0-9]*-\d+/g)].map(([key]) => readAt.get(key) ?? Infinity);
    const began = Math.min(row.at, ...reads);
    const listed = Math.max(...lists.filter((at) => at <= began));
    if (listed === -Infinity) continue;
    const since = listed - CLOCK_MARGIN;
    for (const entry of row.line.slice(NOTHING_OWED.length).trim().replace(/\.$/, "").split(/, */)) {
      const [, number, holder, review] = entry.match(ENTRY) ?? [];
      if (number) quiet.set(Number(number), { number: Number(number), holder: holder ? Number(holder) : null, review: review !== undefined, since, saidAt: row.said_at });
    }
  }
  const lasting = [...quiet.values()].filter(({ number, since, saidAt }) => (named.get(number) ?? 0) <= saidAt && (finished.get(number) ?? 0) < since);
  return { quiet: lasting.map(({ saidAt, ...item }) => item), reviews };
}

/**
 * The items in flight from the saved answers, keyed by file name: `tasks-<kind>-<page>` list reads
 * and `goal-<KEY>` goal reads. `reads` names each read still to save, in order.
 *
 * Given `newsSince`, an ISO time, `news` holds each item a step on it closed since then, with when;
 * a step that merged is left out, since the item hears of it when a release holds the work ("When
 * the work ends"), and so is one dropped or replaced, which found nothing. Given `waitingTasks`, `waiting` holds each item a live waiting task names in its
 * title, and `unnamed` the keys of those whose title names none. Given `accepted`, item numbers,
 * `unheld` holds each that no live task holds or names. Given `rounds`, `quiet` and `reviews` hold
 * what `roundsFrom` finds; its read never holds a round back, since without it the list only holds
 * more: `roundsUnread` is then true.
 */
export function inFlightFrom(answers, { newsSince = null, waitingTasks = false, accepted = null, rounds = false } = {}) {
  const reads = [];
  const asked = ({ rows, read }) => {
    if (read) reads.push(read);
    return rows;
  };
  const tasks = [];
  for (const row of asked(savedRows(answers, "tasks-items", ITEMS_READ))) {
    if (CLOSED.has(row.status)) continue;
    // A row without them would read as holding nothing, and its items would be listed again.
    if (!Array.isArray(row.matching_markers)) throw new Error(`${row.key}'s row in tasks-items holds no markers: read the list again`);
    const items = row.matching_markers.flatMap(({ marker }) => String(marker).match(ITEM_MARKER)?.[1] ?? []).map(Number);
    tasks.push({ key: row.key, title: row.title, items: [...new Set(items)].sort((a, b) => a - b) });
  }
  const waiting = new Set();
  const unnamed = [];
  if (waitingTasks) {
    for (const row of asked(waitingRows(answers, "tasks-waiting"))) {
      if (CLOSED.has(row.status)) continue;
      const numbers = [...String(row.title).matchAll(/#(\d+)\b/g)].map((m) => Number(m[1]));
      if (numbers.length) for (const n of numbers) waiting.add(n);
      else unnamed.push(row.key);
    }
  }
  const finished = newsSince === null ? [] : asked(savedRows(answers, "tasks-news", NEWS_READ(newsSince), NEWS_TEXT)).filter((row) => row.status !== "dropped" && row.closed_reason !== "merged" && row.closed_reason !== "superseded");

  const goal = (key) => {
    const name = `goal-${key}`;
    if (!(name in answers)) {
      if (!reads.some((read) => read.file === name)) reads.push({ file: name, command: `infinitary-task-axi tasks --key ${key} --field goal` });
      return undefined;
    }
    return goalOf(answers[name], name);
  };

  const news = [];
  for (const row of finished) {
    const number = Number(goal(row.key)?.match(NEWS_GOAL)?.[1]);
    if (Number.isInteger(number)) news.push({ number, at: row.updated_at ?? newsSince });
  }
  const items = [...new Set(tasks.flatMap((task) => task.items))].sort((a, b) => a - b);
  let unheld = [];
  if (accepted?.length) {
    const answer = answers["tasks-unheld-1"];
    if (!answer) reads.push({ file: "tasks-unheld-1", command: UNHELD_READ(accepted) });
    else {
      if (!Array.isArray(answer.rows) && answer.row_count !== 0) throw new Error("tasks-unheld-1 holds no rows: read it again");
      unheld = (Array.isArray(answer.rows) ? answer.rows : []).map((row) => Number(row.item)).filter((number) => accepted.includes(number) && !items.includes(number));
    }
  }
  const said = answers["tasks-rounds-1"];
  if (rounds && !said) reads.push({ file: "tasks-rounds-1", command: `infinitary-task-axi sql --query "${ROUNDS_READ}"`, rows: ROUNDS_ROWS });
  const { quiet, reviews } = roundsFrom((rounds && said?.rows) || []);
  return { items, tasks, unheld, news, waiting: [...waiting].sort((a, b) => a - b), unnamed, quiet, reviews, roundsUnread: rounds && !said?.rows, reads };
}

/** The rounds' rows, or none when the record refused the read or its file cannot be read. */
function roundsAnswer(dir) {
  try {
    const text = readFileSync(join(dir, ROUNDS_ROWS), "utf8");
    return { rows: text.split("\n").filter(Boolean).map((line) => JSON.parse(line)) };
  } catch {
    return { rows: null };
  }
}

/** Every saved task record answer in `dir`, decoded, by file name. */
export function readTaskAnswers(dir) {
  const answers = {};
  for (const name of readdirSync(dir).sort()) {
    if (!ANSWER_FILE.test(name)) continue;
    answers[name] = name === "tasks-rounds-1" ? roundsAnswer(dir) : parseTaskAnswer(readFileSync(join(dir, name), "utf8"), name);
  }
  return answers;
}
