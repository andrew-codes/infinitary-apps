import { servedNumber } from "@shared/i18n/format";
import { fencedSpans } from "@shared/outsideData";
import { parseServedInput } from "@shared/servedFrame";
import { taskKeysIn } from "@shared/taskKeys";
import { APP_COMMAND_TOOL_NAME } from "../axi/names";
import { formatServedLocalTime } from "../prompts/timeZone";
import { bareToolName } from "../storage/sessionReader";

/**
 * What a first mate's late turn leaves out (docs/orchestrator-contract.md,
 * "A late turn's cut"). A turn that starts an hour or more after the last
 * request finds no prompt cache on any provider, so the provider reads the
 * whole conversation at full price; the turn goes on in a cut copy instead.
 * Long tool answers and older app state become notes that name the tasks and
 * saved knowledge they named. Everything else stays as it was: the captain's
 * words, the first mate's own words and calls, crew reports, short answers,
 * the last summary and the last turns. Reports stay because cutting them saved
 * 6% and caused most of what the first mate then missed (INF-18652's live
 * check).
 *
 * This file decides on text alone. `claudeCutCopy.ts` and `piLateTurnCut.ts`
 * apply it to a saved conversation in each backend's own shape.
 */

/** The shortest gap from the last request's start to a turn that cuts: the hour Claude's cache lasts. */
export const LATE_TURN_MS = 60 * 60_000;

/** A tool answer longer than this goes. */
export const LONG_ANSWER_CHARS = 2_000;

/** How many of the last turns stay whole. */
export const WHOLE_TURNS = 3;

/** The least a cut must take off a turn's first request; a smaller one stays whole. */
export const CUT_LEAST_TOKENS = 25_000;

/** Characters a token holds in tool answers and app state, measured over the first mate's own requests (INF-18587). */
const CHARS_PER_TOKEN = 2.4;

/** The note in an earlier state's place. */
export function stateNote(body: string): string {
  // i18n-exempt: read by the first mate in its own conversation, never by a person
  return `[fm-op] The app left out this earlier copy of its state after a quiet spell; you read it then.${named(body)} The newest complete state later in this conversation stands in its place.`;
}

/** One character of a title: never a quote or a line end, nor the start of another entry, which an unpaired quote would run on into. */
const TITLE_CHAR = String.raw`(?![cf]-[a-z0-9]{6} (?:concept |finding |"))[^"\n]`;

/**
 * A title in quotes, up to the quote that closes it: quotes inside it come in
 * pairs, and `knowledge/render.ts` writes one of these after it. A quote right
 * after it ends the line of a quoted list, as older apps kept saved knowledge
 * in the state.
 */
const TITLE = String.raw`"((?:${TITLE_CHAR}|"(?:${TITLE_CHAR})*")+?)"(?= r\d| [[(]|[,;:"]|$)`;

/**
 * A saved knowledge entry as `knowledge/render.ts` writes it: a concept with
 * its title, or a finding with the title of the concept it is about. A
 * finding's status and a revision's reason can quote other words first, so
 * only its own `about` gives a title, never one of the next entry's.
 */
const KNOWLEDGE_ENTRY = new RegExp(
  String.raw`(?<![A-Za-z0-9_-])([cf]-[a-z0-9]{6}) (?:finding (?:r\d+ (?:(?!\) about )[^\n])*\) about ${TITLE}|(?=r\d|\[))|(?:concept )?(?:${TITLE}|(?=")))`,
  "gm",
);

/**
 * Every task and saved knowledge entry a text names, as a note's sentences.
 * The first mate looks for a thing by its key or title, and a note without it
 * reads as if the thing had never come up; a list that stops short left it
 * unsure of every task past the end (INF-18652's third live check). Words
 * from outside go whole, so a name inside them is not repeated.
 */
function named(text: string): string {
  let own = "";
  let at = 0;
  for (const span of fencedSpans(text)) {
    own += `${text.slice(at, span.start)}\n`;
    at = span.end;
  }
  // A command's answer escapes line ends and quotes, and the n of an escaped line end reads as part of the next word.
  own = (own + text.slice(at)).replace(/\\+[nrt]/g, "\n").replace(/\\+"/g, '"');
  // A time zone (UTC-08) and a year's month (2026-12) have a key's shape too.
  const keys = taskKeysIn(own, Number.POSITIVE_INFINITY).filter((key) => /[A-Z].*-[1-9]/.test(key));
  const entries = new Map<string, string>();
  for (const [, id = "", about, title = about] of own.matchAll(KNOWLEDGE_ENTRY))
    if (!entries.get(id)) entries.set(id, title ? ` "${title}"` : "");
  const saved = [...entries].map(([id, title]) => id + title);
  // i18n-exempt: read by the first mate in its own conversation, never by a person
  return `${keys.length > 0 ? ` It named ${keys.join(", ")}.` : ""}${saved.length > 0 ? ` It named saved knowledge ${saved.join(", ")}.` : ""}`;
}

/** The tool call an answer belongs to, as either backend keeps it. */
export type AnsweredCall = { name: string; input: unknown };

/** What a cut took off, in characters. */
export type CutTally = {
  removed: number;
  /** The longest state message met: about what the one fresh state sent with the turn adds back. */
  state: number;
};

export function newTally(): CutTally {
  return { removed: 0, state: 0 };
}

/** Whether the turn's request, with its fresh state added, gets enough smaller to be worth a cut. */
export function worthCutting(tally: CutTally): boolean {
  return (tally.removed - tally.state) / CHARS_PER_TOKEN >= CUT_LEAST_TOKENS;
}

/** The note a long answer goes for, or undefined when the answer stays: a short one, or one its note would not shorten. */
export function cutAnswer(
  call: AnsweredCall | undefined,
  answer: string,
  at: number,
  tally: CutTally,
): string | undefined {
  if (answer.length <= LONG_ANSWER_CHARS) return undefined;
  const note = answerNote(call, answer, at);
  if (note.length >= answer.length) return undefined;
  tally.removed += answer.length - note.length;
  return note;
}

/**
 * The note in a long answer's place. It says first that the answer was read,
 * since a model that finds only "left out" concludes it never saw it.
 */
function answerNote(call: AnsweredCall | undefined, answer: string, at: number): string {
  // i18n-exempt: read by the first mate in its own conversation, never by a person
  const ran = call ? `\`${commandName(call)}\`` : "this call";
  // i18n-exempt: read by the first mate in its own conversation, never by a person
  return `[You ran ${ran}${whenRan(at)} and read its whole answer, ${servedNumber(answer.length)} characters, in that turn.${named(answer)} The app has since put this note in the answer's place, after a quiet spell. What you said and did from it stands: never say you did not read it. For a detail you no longer hold, make the same call again.]`;
}

function whenRan(at: number): string {
  if (!Number.isFinite(at)) return "";
  return ` at ${formatServedLocalTime(at)}`;
}

/**
 * The tool, and for a command line its first two words: the call itself stays
 * whole just above the note, and its other words can come from outside.
 */
function commandName(call: AnsweredCall): string {
  const name = bareToolName(call.name);
  const line = (call.input as { command?: unknown } | null | undefined)?.command;
  if (name !== APP_COMMAND_TOOL_NAME || typeof line !== "string") return name;
  const words = /^\s*([a-z][a-z-]*)(?:\s+([a-z][a-z_-]*))?/.exec(line);
  return words ? [words[1], words[2]].filter(Boolean).join(" ") : name;
}

/** One stretch of an input's text and what stands in its place. */
export type TextEdit = { start: number; end: number; text: string };

/**
 * What goes from one input the app served: each state message. Every other
 * segment, the frame's own headers included, stays. Text that is no served
 * input is left whole.
 */
export function inputEdits(text: string, tally: CutTally): TextEdit[] {
  const edits: TextEdit[] = [];
  for (const segment of parseServedInput(text) ?? []) {
    if (segment.kind !== "context") continue;
    tally.state = Math.max(tally.state, segment.body.length);
    const edit = { start: segment.start, end: segment.end, text: stateNote(segment.body) };
    if (edit.text.length >= edit.end - edit.start) continue;
    tally.removed += edit.end - edit.start - edit.text.length;
    edits.push(edit);
  }
  return edits;
}

/**
 * An input's text blocks after its edits. Offsets run over the blocks joined
 * with nothing between them, as the frame reads them; an edit across blocks
 * puts its note in the first and takes the rest of the stretch from the
 * others. A block left with no text goes, since a provider refuses an empty one.
 */
export function editedBlocks(blocks: readonly string[], edits: readonly TextEdit[]): string[] {
  let from = 0;
  return blocks.map((block) => {
    const base = from;
    from += block.length;
    let out = "";
    let at = 0;
    for (const edit of edits) {
      const start = Math.max(edit.start - base, 0);
      const end = Math.min(edit.end - base, block.length);
      if (end <= start) continue;
      out += block.slice(at, start) + (edit.start >= base ? edit.text : "");
      at = end;
    }
    return out + block.slice(at);
  });
}

/**
 * Where the part that stays whole begins: the start of the last whole turn
 * but `WHOLE_TURNS - 1`, or undefined when the conversation has no turn
 * before those.
 */
export function wholeFrom(turnStarts: readonly number[]): number | undefined {
  return turnStarts.length > WHOLE_TURNS ? turnStarts.at(-WHOLE_TURNS) : undefined;
}
