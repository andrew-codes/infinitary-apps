import { z } from "zod";
import { currentLanguage, inLanguage, languageLocale } from "./current.ts";
import { formatList, formatTime } from "./format.ts";
import { SOURCE_LANGUAGE } from "./languages.ts";
import { MESSAGE_FILLS, MESSAGES, type MessageName } from "./messages.generated.ts";

/**
 * The app's own words saved as a fact (docs/i18n.md, "Saved facts"): a
 * catalog message by name and what it fills, worded in the language of
 * whoever shows it, when it is shown. The English sentence is saved beside
 * the fact, for a reader that words nothing itself, such as the phone, and
 * for a fact a later catalog no longer words.
 *
 * What a fact fills is a string shown as it is (a name, a key, words the
 * captain or the crew wrote), a count, a time of day worded where it is
 * shown, or another message with its own fills: one level deep, so the
 * shape stays plain data any reader can check. A list of the app's own names
 * fills a blank as such a message too (`saidList`), and so does a tally of
 * messages that each fill their own blanks (`saidTally`).
 */

/** A time of day, worded where it is shown ("3:12 PM"). */
export const saidTimeSchema = z.strictObject({ time: z.number() });
export type SaidTime = z.infer<typeof saidTimeSchema>;

const leafFillSchema = z.union([z.string(), z.number(), saidTimeSchema]);

/** A message filled only with strings, counts and times: what a fact may fill a blank with. */
export const saidPartSchema = z.strictObject({
  m: z.string(),
  a: z.record(z.string(), leafFillSchema).optional(),
});
export type SaidPart = z.infer<typeof saidPartSchema>;

export const saidSchema = z.strictObject({
  m: z.string(),
  a: z.record(z.string(), z.union([leafFillSchema, saidPartSchema])).optional(),
});
export type Said = z.infer<typeof saidSchema>;

type InputOf<N extends MessageName> =
  Parameters<(typeof MESSAGES)[N]> extends [infer I] ? I : undefined;

/** A blank's fill: a count stays a number; any other blank takes words, a time or a message. */
type FillsOf<N extends MessageName, Part> = {
  [K in keyof InputOf<N>]: InputOf<N>[K] extends number ? number : string | SaidTime | Part;
};

type Args<N extends MessageName, Part> = InputOf<N> extends undefined ? [] : [FillsOf<N, Part>];

/** A fact naming a catalog message, its fills checked against the message's own blanks. */
/* @__NO_SIDE_EFFECTS__ */
export function said<N extends MessageName>(m: N, ...args: Args<N, SaidPart>): Said {
  const [a] = args as [Said["a"]?];
  return a && Object.keys(a).length ? { m, a } : { m };
}

/**
 * The name a list fill carries in place of a message (`saidList`). No catalog
 * message can take it, since a message's name is a camelCase identifier.
 */
export const SAID_LIST = "[list]";

/** A message with no blanks. */
export type BareMessage = {
  [N in MessageName]: InputOf<N> extends undefined ? N : never;
}[MessageName];

/**
 * The app's own names worded as one list where the fact is shown: "the
 * checks and the cost limit" in English, the reader's own list in another
 * language (`formatList`). It is a message part named `SAID_LIST` whose
 * fills are the listed names under "0", "1" and on, and what a listed
 * message fills under its place and its blank's name ("1.name"), as a tally
 * keeps them, so it keeps the shape every reader already checks: a reader
 * from before has no message by that name and shows the English saved beside
 * the fact.
 */
export function saidList(
  items: readonly [BareMessage | SaidPart, ...(BareMessage | SaidPart)[]],
): SaidPart {
  return {
    m: SAID_LIST,
    a: numbered(items.map((item) => (typeof item === "string" ? { m: item } : item))),
  };
}

/** Each fact's name under its place, and what it fills under its place and its blank's name. */
function numbered<Fill>(
  parts: readonly { m: string; a?: Record<string, Fill> | undefined }[],
): Record<string, Fill | string> {
  const a: Record<string, Fill | string> = {};
  for (const [at, part] of parts.entries()) {
    a[String(at)] = part.m;
    for (const [blank, value] of Object.entries(part.a ?? {})) a[`${at}.${blank}`] = value;
  }
  return a;
}

/**
 * Each numbered part's words in the reader's language (`numbered`), or
 * undefined when there are none or any is one this catalog cannot word.
 */
function wordNumbered(fills: Said["a"]): string[] | undefined {
  const given = fills ?? {};
  const items: string[] = [];
  for (let at = 0; given[String(at)] !== undefined; at++) {
    const name = given[String(at)];
    if (typeof name !== "string") return undefined;
    const lead = `${at}.`;
    const own = Object.entries(given).flatMap(([key, value]) =>
      key.startsWith(lead) ? [[key.slice(lead.length), value] as const] : [],
    );
    const item = wordSaid(own.length ? { m: name, a: Object.fromEntries(own) } : { m: name });
    if (item === undefined) return undefined;
    items.push(item);
  }
  return items.length ? items : undefined;
}

/** A list fill in the reader's language, or undefined when it is empty or any of its items is not one this catalog words. */
function wordList(fills: Said["a"]): string | undefined {
  const items = wordNumbered(fills);
  return items && formatList(items);
}

/**
 * The name a tally fill carries in place of a message (`saidTally`). No
 * catalog message can take it, since a message's name is a camelCase
 * identifier.
 */
export const SAID_TALLY = "[tally]";

/**
 * Messages that each fill their own blanks with words, counts and times,
 * worded one after another with a middle dot between them where the fact is
 * shown, as the app tallies a reading ("3 passed · 1 failed"). A blank
 * takes it as a message part named `SAID_TALLY`: each message's name sits
 * under "0", "1" and on, and what it fills under its place and its blank's
 * name ("0.count"), so a fact holding counted items stays one level deep and
 * keeps the shape every reader already checks; a reader from before has no
 * message by that name and shows the English saved beside the fact.
 */
export function saidTally(parts: readonly SaidPart[]): SaidPart {
  return { m: SAID_TALLY, a: numbered(parts) };
}

/** A tally fill in the reader's language, or undefined when it is empty or any of its messages is one this catalog cannot word. */
function wordTally(fills: Said["a"]): string | undefined {
  return wordNumbered(fills)?.join(" · ");
}

/**
 * The name a fact carries in place of a message when it holds words a
 * runbook gave in each language rather than a catalog message (docs/i18n.md,
 * "Saved facts"): its fills are the words by language tag, English always
 * among them. No catalog message can take it, so a reader from before shows
 * the English saved beside the fact.
 */
export const SAID_WORDS = "[words]";

/** Words given in each language, worded where the fact is shown in that language, or in English. */
export function saidWords(byLanguage: Readonly<Record<string, string>>): SaidPart {
  return { m: SAID_WORDS, a: { ...byLanguage } };
}

/**
 * The name a fact carries in place of a message when it is a task note's own
 * fact opened with "Noted:" (`saidNoted`). No catalog message can take it,
 * since a message's name is a camelCase identifier.
 */
export const SAID_NOTED = "[noted]";

/**
 * A task note's fact opened with "Noted:" where it is shown. A note whose
 * blanks hold only words, counts and times fills `feedNoted`; one that fills a
 * blank with a message of its own would sit there two levels deep, so its name
 * and fills sit under "0" and "0.blank" of a fact named `SAID_NOTED`. That keeps
 * the shape every reader already checks and leaves a computer named in a blank
 * where `placesAs` finds it; a reader from before has no message by that name
 * and shows the English saved beside the fact.
 */
export function saidNoted(note: Said): Said {
  const part = saidPartSchema.safeParse(note);
  return part.success
    ? said("feedNoted", { text: part.data })
    : { m: SAID_NOTED, a: numbered([note]) };
}

/** A message to fill another fact's blank with: filled only with strings, counts and times. */
/* @__NO_SIDE_EFFECTS__ */
export function saidPart<N extends MessageName>(m: N, ...args: Args<N, never>): SaidPart {
  const [a] = args as [SaidPart["a"]?];
  return a && Object.keys(a).length ? { m, a } : { m };
}

function isMessage(name: string): name is MessageName {
  return Object.hasOwn(MESSAGES, name);
}

function fillOf(value: Said["a"] extends Record<string, infer V> | undefined ? V : never) {
  if (typeof value === "string" || typeof value === "number") return value;
  if ("time" in value) return formatTime(value.time, { hour: "numeric", minute: "2-digit" });
  if (value.m === SAID_LIST) return wordList(value.a);
  if (value.m === SAID_TALLY) return wordTally(value.a);
  return wordSaid(value);
}

/**
 * A fact in the process's own language, or undefined when this catalog
 * cannot word it - a message it no longer has, or a blank the fact never
 * filled - so the reader shows the English saved beside it.
 */
export function wordSaid(fact: Said | SaidPart): string | undefined {
  // A list or a tally can stand as a run's whole fact, such as the holds a
  // merge card's override passes, as well as fill a blank.
  if (fact.m === SAID_LIST) return wordList(fact.a);
  if (fact.m === SAID_TALLY) return wordTally(fact.a);
  if (fact.m === SAID_WORDS) {
    const words = fact.a?.[currentLanguage()] ?? fact.a?.[SOURCE_LANGUAGE];
    return typeof words === "string" ? words : undefined;
  }
  if (fact.m === SAID_NOTED) {
    const text = wordNumbered(fact.a)?.[0];
    return text === undefined ? undefined : MESSAGES.feedNoted({ text });
  }
  if (!isMessage(fact.m)) return undefined;
  const given = fact.a ?? {};
  const input: Record<string, string | number> = {};
  for (const blank of MESSAGE_FILLS[fact.m]) {
    const value = given[blank];
    if (value === undefined) return undefined;
    const filled = fillOf(value);
    if (filled === undefined) return undefined;
    input[blank] = filled;
  }
  const word = MESSAGES[fact.m] as (input: Record<string, string | number>) => string;
  return word(input);
}

/**
 * A fact's English, the sentence saved beside it. The annotation, here and
 * on `said` and `saidPart`, tells the bundler a call has no effect outside its
 * answer (the language it switches is put back), so a constant worded at load
 * that a bundle never reads, as in the preload, leaves the whole message
 * catalog out of that bundle.
 */
/* @__NO_SIDE_EFFECTS__ */
export function englishOf(fact: Said): string {
  return inLanguage(SOURCE_LANGUAGE, () => wordSaid(fact)) ?? "";
}

export type SaidLine = { text: string; said: Said };
export type VerbatimLine = { text: string; said: undefined };
export type ReaderLine = SaidLine | VerbatimLine;

export function verbatim(text: string): VerbatimLine {
  return { text, said: undefined };
}

/** Keep a newer writer's words if this catalog cannot reconstruct them. */
export function retainedLine(text: string, fact: Said | undefined): ReaderLine {
  return fact ? { text: englishOf(fact) || text, said: fact } : verbatim(text);
}

export function saidLine<F extends Said>(fact: F): { text: string; said: F } {
  return { text: englishOf(fact), said: fact };
}

export function wordedLine(line: { text: string; said?: Said | undefined }): string {
  if (!line.said) return line.text;
  return wordSaid(line.said) ?? line.text;
}

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
};
const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (char) => ESCAPES[char] ?? char);
const unescapeHtml = (text: string) =>
  text.replace(/&(amp|lt|gt|quot|#39);/g, (_, name: string) =>
    name === "amp" ? "&" : name === "lt" ? "<" : name === "gt" ? ">" : name === "quot" ? '"' : "'",
  );

/** The attribute that carries a fact on a run of the app's own words in a card's body. */
export const SAID_MARK = "data-inf-said";

/**
 * A run of the app's own words in a card's body: one element whose only
 * content is the fact's English, with the fact on its `data-inf-said`
 * attribute, so whoever draws the card words it in its own language
 * (`wordSaidMarks`) and a reader that does not shows the English.
 */
export function saidMark(fact: Said, tag = "span", attributes = ""): string {
  const extra = attributes ? ` ${attributes}` : "";
  return `<${tag}${extra} ${SAID_MARK}="${escapeHtml(JSON.stringify(fact))}">${escapeHtml(englishOf(fact))}</${tag}>`;
}

/**
 * A sentence of the app's own words: facts and words shown as they are, such
 * as a reviewer's note, worded one after another with a space between them,
 * its first letter a capital, as a tooltip or a line on rest reads them
 * (`saidSentence`, `saidTitle`).
 */
export type SaidSentence = readonly [SentencePart, ...SentencePart[]];
type SentencePart = Said | string;
const sentenceSchema = z.array(z.union([z.string(), saidSchema])).min(1);

/** The attribute that carries a sentence on an element whose only content is its English. */
export const SAID_SENTENCE_MARK = "data-inf-said-sentence";
/** The attribute, right after an element's `title`, that carries the sentence the title was worded from. */
export const SAID_TITLE_MARK = "data-inf-said-title";

/**
 * A sentence in the process's language, or undefined when this catalog
 * cannot word one of its facts, so the reader shows the English saved
 * beside it whole, never half in one language.
 */
export function wordSentence(parts: readonly SentencePart[]): string | undefined {
  const words: string[] = [];
  for (const part of parts) {
    const worded = typeof part === "string" ? part : wordSaid(part);
    if (worded === undefined) return undefined;
    words.push(worded);
  }
  const line = words.join(" ");
  return line.charAt(0).toLocaleUpperCase(languageLocale()) + line.slice(1);
}

/** A sentence's English, the words saved beside it. */
function sentenceEnglish(parts: SaidSentence): string {
  return inLanguage(SOURCE_LANGUAGE, () => wordSentence(parts)) ?? "";
}

/**
 * A sentence as an element's whole words: the English, with the sentence on
 * its `data-inf-said-sentence` attribute, so whoever draws the card words it
 * in its own language (`wordSaidBody`), as it does a `saidMark` run.
 */
export function saidSentence(parts: SaidSentence, tag = "span", attributes = ""): string {
  const extra = attributes ? ` ${attributes}` : "";
  return `<${tag}${extra} ${SAID_SENTENCE_MARK}="${escapeHtml(JSON.stringify(parts))}">${escapeHtml(sentenceEnglish(parts))}</${tag}>`;
}

/**
 * A `title` attribute worded from a sentence, for an element's start tag:
 * the English, then the sentence on `data-inf-said-title` right after it,
 * which `wordSaidBody` reads in that order. A run's own element
 * (`saidMark`, `saidSentence`) takes none, since the run is worded whole.
 */
export function saidTitle(parts: SaidSentence): string {
  return ` title="${escapeHtml(sentenceEnglish(parts))}" ${SAID_TITLE_MARK}="${escapeHtml(JSON.stringify(parts))}"`;
}

// One pass finds both kinds of run (a fact, or a sentence) and each worded
// title, in the order they sit, so the places after each move by what it grew.
const MARKED = new RegExp(
  `<([a-zA-Z][a-zA-Z0-9]*)(\\s[^>]*?)?\\s(${SAID_MARK}|${SAID_SENTENCE_MARK})="([^"]*)"([^>]*)>([^<]*)</\\1>` +
    `|\\stitle="([^"]*)" ${SAID_TITLE_MARK}="([^"]*)"`,
  "g",
);

/** What a run or a title holds, read back from the saved attribute, or undefined when it cannot be read. */
function readSaved<T>(raw: string, schema: z.ZodType<T>): T | undefined {
  try {
    const parsed = schema.safeParse(JSON.parse(unescapeHtml(raw)));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A card's body with each run of the app's own words (`saidMark`) worded in
 * the process's language. A run whose fact this catalog cannot read or
 * word keeps the English it was saved with.
 */
export function wordSaidMarks(body: string): string {
  return wordSaidBody(body).body;
}

/**
 * `wordSaidMarks`, with where each place in the saved body now sits, for
 * the offsets a card keeps into its body (its change bars): a place after
 * a worded run moves by as much as the run grew, and one inside it moves to
 * the run's start.
 */
export function wordSaidBody(saved: string): { body: string; at: (offset: number) => number } {
  if (!saved.includes(SAID_MARK)) return { body: saved, at: (offset) => offset };
  const moves: { from: number; to: number; grew: number }[] = [];
  let grown = 0;
  const body = saved.replace(
    MARKED,
    (
      whole,
      tag: string | undefined,
      before: string | undefined,
      mark: string | undefined,
      raw: string | undefined,
      after: string | undefined,
      inner: string | undefined,
      title: string | undefined,
      titleRaw: string | undefined,
      offset: number,
    ) => {
      if (title !== undefined && titleRaw !== undefined) {
        const parts = readSaved(titleRaw, sentenceSchema);
        const words = parts ? wordSentence(parts) : undefined;
        if (words === undefined) return whole;
        const worded = escapeHtml(words);
        const from = offset + whole.indexOf('"') + 1;
        grown += worded.length - title.length;
        moves.push({ from, to: from + title.length, grew: grown });
        return ` title="${worded}" ${SAID_TITLE_MARK}="${titleRaw}"`;
      }
      if (tag === undefined || raw === undefined || inner === undefined) return whole;
      const words =
        mark === SAID_SENTENCE_MARK
          ? (() => {
              const parts = readSaved(raw, sentenceSchema);
              return parts ? wordSentence(parts) : undefined;
            })()
          : (() => {
              const fact = readSaved(raw, saidSchema);
              return fact ? wordSaid(fact) : undefined;
            })();
      if (words === undefined) return whole;
      const worded = escapeHtml(words);
      const from = offset + whole.length - `</${tag}>`.length - inner.length;
      grown += worded.length - inner.length;
      moves.push({ from, to: from + inner.length, grew: grown });
      return `<${tag}${before ?? ""} ${mark}="${raw}"${after}>${worded}</${tag}>`;
    },
  );
  const at = (offset: number) => {
    let shift = 0;
    for (const move of moves) {
      if (offset < move.from) break;
      if (offset < move.to) return move.from + shift;
      shift = move.grew;
    }
    return offset + shift;
  };
  return { body, at };
}

/** The attribute on a card body's one empty element that carries the facts its title and buttons were saved from. */
export const CARD_WORDS_MARK = "data-inf-card-words";

/**
 * The facts a card's title and button labels were saved from, each beside
 * the English the card saved (`saidLine`), carried in its body as one empty
 * element, so whoever draws the card words them in its own language
 * (`wordedCardText`, and the phone's `PhoneWords.cardText`); a reader that
 * does not shows the English.
 */
export function cardWordsMark(facts: readonly Said[]): string {
  return `<template ${CARD_WORDS_MARK}="${escapeHtml(JSON.stringify(facts.map(saidLine)))}"></template>`;
}

const CARD_WORDS = new RegExp(`${CARD_WORDS_MARK}="([^"]*)"`);
const cardWordsSchema = z.array(z.strictObject({ text: z.string(), said: saidSchema }));

/**
 * The fact a card's saved title or button label was worded from, when its
 * body carries one for those words (`cardWordsMark`).
 */
export function cardTextSaid(text: string, body: string | undefined): Said | undefined {
  const raw = body?.includes(CARD_WORDS_MARK) ? CARD_WORDS.exec(body)?.[1] : undefined;
  if (raw === undefined) return undefined;
  try {
    const parsed = cardWordsSchema.safeParse(JSON.parse(unescapeHtml(raw)));
    return parsed.success ? parsed.data.find((entry) => entry.text === text)?.said : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A card's saved title or button label in the process's language, when its
 * body carries the fact it was saved from (`cardTextSaid`); otherwise, or
 * when this catalog cannot word that fact, the words as saved.
 */
export function wordedCardText(
  text: string,
  body: string | undefined,
  labelSaid?: SaidPart,
): string {
  const said = labelSaid ?? cardTextSaid(text, body);
  return said ? wordedLine({ text, said }) : text;
}
