import * as m from "@shared/i18n/messages.generated";
import { cutText } from "@shared/textCut";
import { escapeCardText } from "./cardText";

/**
 * A call's input as an approval card's row shows it (docs/integrations.md,
 * "The rules"): the one drawing for every action of every connection. It
 * reads only a value's form, never a name, so a tool nobody has met draws as
 * a known one does: fields by name, a list as its items, text that holds
 * fields as those fields, and anything else as it was given.
 */

/** Past this many characters, or two lines, a value folds under its start. */
const LONG_CHARS = 160;
const LONG_LINES = 2;
/** Enough of a folded value to fill the two lines the frame's stylesheet shows (`.inf-ask-start`) at a card's widest. */
const START_CHARS = 320;
/** Deeper than this a value is drawn as its JSON text, so no input can nest a card without end. */
const DEEPEST = 8;
// i18n-exempt: markup, no words
const BODY = ' class="inf-ask-input" data-inf-call-body';

/**
 * `row` marks the texts it folds (`data-inf-fold`), so one the captain
 * opened stays open when another row joins the card; without it, as on a
 * card of one call, every value shows whole.
 */
export function inputLines(input: string, row?: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(input);
  } catch {
    return `<pre${BODY}>${textValue(input, row)}</pre>`;
  }
  const fields = fieldsOf(parsed);
  if (fields.length > 0) return `<dl${BODY}>${drawFields(fields, row, 1)}</dl>`;
  if (Array.isArray(parsed) && parsed.length > 0)
    return `<ul${BODY}>${drawItems(parsed, row, 1)}</ul>`;
  return `<pre${BODY}>${value(parsed, row, 0)}</pre>`;
}

/** An object's fields; none for a list, a scalar or an empty object. */
function fieldsOf(given: unknown): [string, unknown][] {
  return given !== null && typeof given === "object" && !Array.isArray(given)
    ? Object.entries(given)
    : [];
}

function drawFields(fields: [string, unknown][], path: string | undefined, depth: number): string {
  return fields
    .map(
      ([name, given], index) =>
        `<dt>${escapeCardText(name)}</dt><dd>${value(given, under(path, index), depth)}</dd>`,
    )
    .join("");
}

function drawItems(items: unknown[], path: string | undefined, depth: number): string {
  return items
    .map((given, index) => `<li>${value(given, under(path, index), depth)}</li>`)
    .join("");
}

/** A value's place by its order in the input, so a fold's mark stays short whatever the fields are called. */
function under(path: string | undefined, index: number): string | undefined {
  return path === undefined ? undefined : `${path}/${index}`;
}

function value(given: unknown, path: string | undefined, depth: number): string {
  if (typeof given === "string") {
    const held = depth < DEEPEST ? heldFields(given) : [];
    return held.length > 0
      ? `<dl>${drawFields(held, path, depth + 1)}</dl>`
      : textValue(given === "" ? '""' : given, path);
  }
  if (depth < DEEPEST) {
    const fields = fieldsOf(given);
    if (fields.length > 0) return `<dl>${drawFields(fields, path, depth + 1)}</dl>`;
    if (Array.isArray(given) && given.length > 0)
      return `<ul>${drawItems(given, path, depth + 1)}</ul>`;
  }
  return textValue(JSON.stringify(given), path);
}

/**
 * The fields a text holds as JSON. Only a text its fields give back whole
 * counts: one with a name twice, or a number JSON would round, is drawn as
 * given, since its fields alone would hide what the call sends.
 */
function heldFields(text: string): [string, unknown][] {
  if (!text.trimStart().startsWith("{")) return [];
  try {
    const parsed: unknown = JSON.parse(text);
    const given = text.replace(/("(?:[^"\\]|\\.)*")|\s+/g, "$1");
    return given === JSON.stringify(parsed) ? fieldsOf(parsed) : [];
  } catch {
    return [];
  }
}

function textValue(text: string, fold: string | undefined): string {
  const lines = text.split("\n");
  if (fold === undefined || (text.length <= LONG_CHARS && lines.length <= LONG_LINES))
    return escapeCardText(text);
  // Run together, so a greeting and its blank line leave room for the words after them.
  const whole = text.replace(/\s+/g, " ").trim();
  const start = cutText(whole, START_CHARS).trimEnd();
  return [
    `<details class="inf-ask-long" data-inf-fold="${escapeCardText(fold)}"><summary>`,
    `<span class="inf-ask-start">${escapeCardText(start)}${start === whole ? "" : "…"}</span>`,
    `<span class="inf-ask-all">${escapeCardText(m.cardAskShowAll({ count: [...text].length }))}</span>`,
    `<span class="inf-ask-less">${escapeCardText(m.cardAskedShowLess())}</span>`,
    `</summary><div>${escapeCardText(text)}</div></details>`,
  ].join("");
}
