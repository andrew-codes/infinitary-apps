import { hideKeys, KEY_HIDDEN } from "../keyFormats";
import type { BrowserNode } from "./outline";
import { hideCodesAmongWords, namesCodes, PageCodes } from "./recoveryCodes";

/**
 * Words shaped like a key, which a signed-in task browser keeps from its
 * crewmate beside the known formats (docs/task-browser.md, "A signed-in
 * page"): a site may show a key it just made for the captain, such as a
 * developer console's new app keys, as plain text in no issuer's format.
 *
 * Only the words a page shows are judged here - text, names, values,
 * titles, a dialog's message. The addresses the browser reports, the
 * page's own and a link's, keep their own rule (bare, and a known format
 * hidden): they name pages the crewmate moves between and reports.
 *
 * A shape is a floor, never a claim: it tells no key from an identifier
 * shaped like one, so an id may read hidden, and a key that reads like
 * words, or sits under no label, may still read.
 */

/** A run a key is written in: letters, digits, and base64's, a URL encoding's and a token's own punctuation; never starting or ending with a full stop. */
const RUN = /[A-Za-z0-9+/=_%~-](?:[A-Za-z0-9+/=_%.~-]*[A-Za-z0-9+/=_%~-])?/g;

/**
 * An address written in the page's words: each piece between its slashes and
 * query marks is judged alone. The scheme's length is bounded because a site
 * chooses the text: unbounded, a long `a.a.a.a` takes time that grows with
 * the square of its length.
 */
const ADDRESS = /\b[a-z][a-z0-9+.-]{0,31}:\/\/[^\s"'<>]*/gi;
const ADDRESS_PIECE = /[^/?#&=]+/g;

/** Words that name a key, so a shorter run just after them is judged as one (`LABELLED_MIN`). */
const KEY_LABEL = /\b(?:keys?|secrets?|tokens?|passwords?|passcodes?|credentials?|bearer)\b/i;

/** Three small letters or more, after a capital or not: what names and file names are made of and random runs rarely hold. */
const WORD = /[A-Z]?[a-z]{3,}/g;

/** A run ending in a file's extension is a file's name. */
const FILE_NAME = /\.[A-Za-z][A-Za-z0-9]{0,4}$/;

const HEX = /^[0-9A-Fa-f-]+$/;

/**
 * The shortest run judged anywhere on the page, and the shortest just
 * after a key's label. A run under 20 characters anywhere is too often a
 * name or a code; a site labels the keys it shows, so 16 holds a 16-character
 * key there, such as a two-step setup key.
 */
const SHAPE_MIN = 20;
const LABELLED_MIN = 16;

/**
 * At or above this share of a run's letters in words, it reads as names
 * joined together (`getElementsByTagName2`, `deploy-bot-2024-production`):
 * about one made-up 20-character key in a hundred reaches it. Just after
 * a key's label, where a key is likelier, only a run nearly all words
 * reads, such as a token's own name: about one key in three thousand.
 */
const WORDY = 0.7;
const LABELLED_WORDY = 0.9;

function wordShare(run: string): number {
  const letters = run.replace(/[^A-Za-z]/g, "").length;
  if (letters === 0) return 0;
  let inWords = 0;
  for (const word of run.matchAll(WORD)) inWords += word[0].length;
  return inWords / letters;
}

/**
 * Whether a run reads as a key: anywhere, 20 characters or more mixing
 * capitals and small letters, few of them in words, and no file's name;
 * just after a key's label, 16 or more mixing letters with digits or
 * capitals with small letters the same way, or any hexadecimal run with
 * a digit and a letter.
 */
export function keyShaped(run: string, labelled = false): boolean {
  if (FILE_NAME.test(run)) return false;
  const upper = /[A-Z]/.test(run);
  const lower = /[a-z]/.test(run);
  const digit = /[0-9]/.test(run);
  if (labelled && run.length >= LABELLED_MIN) {
    if (HEX.test(run) && digit && (upper || lower)) return true;
    if ((digit && (upper || lower)) || (upper && lower)) return wordShare(run) < LABELLED_WORDY;
    return false;
  }
  return run.length >= SHAPE_MIN && upper && lower && wordShare(run) < WORDY;
}

/** Whether words name a key, as `API Key Secret` or `Bearer Token` do. */
export function namesKey(text: string): boolean {
  return KEY_LABEL.test(text);
}

function hideRuns(text: string, labelled: boolean): string {
  return text.replace(RUN, (run) => (keyShaped(run, labelled) ? KEY_HIDDEN : run));
}

/**
 * Words a page shows, as a signed-in browser's crewmate reads them: a key
 * in a known format, a run shaped like a key, and a recovery code, read as
 * `[key hidden]` in place, so the rest of the line still reads. `labelled`
 * when the words come just after a key's label; words that name a key judge
 * their own runs as labelled too, as in `API key: ...`. `codes` are those
 * the whole page lists, and whether words naming them stand close by; words
 * read alone, as a dialog's are, tell only their own.
 */
export function hidePageKeys(
  text: string,
  labelled = false,
  codes: { listed: PageCodes; near: boolean } = { listed: new PageCodes([text]), near: false },
): string {
  const near = labelled || namesKey(text);
  const known = codes.listed.hide(hideKeys(text));
  let out = "";
  let at = 0;
  for (const address of known.matchAll(ADDRESS)) {
    out += hideRuns(known.slice(at, address.index), near);
    out += address[0].replace(ADDRESS_PIECE, (piece) => hideRuns(piece, near));
    at = address.index + address[0].length;
  }
  out += hideRuns(known.slice(at), near);
  // Last: a code hidden inside a key would leave the rest too short to read as one.
  return codes.near || namesCodes(text) ? hideCodesAmongWords(out) : out;
}

/** How many pieces of text read before a node may hold its label: the label, and a button such as Copy between them. */
const LABEL_REACH = 2;

/**
 * The nodes whose words come just after a key's label, or another that
 * `names` tells, in the page's reading order: a node read while one of the
 * last two pieces of text is such a label, and what a piece of text holds
 * inside it. A container passes nothing down, so a label reaches only what
 * follows it closely.
 */
export function labelledNodes(
  nodes: readonly BrowserNode[],
  names: (text: string) => boolean = namesKey,
): Set<string> {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const children = new Set(nodes.flatMap((node) => node.childIds));
  const labelled = new Set<string>();
  const seen = new Set<string>();
  const recent: string[] = [];
  const visit = (id: string, inherited: boolean): void => {
    const node = byId.get(id);
    if (!node || seen.has(id)) return;
    seen.add(id);
    const near = inherited || recent.some(names);
    if (near) labelled.add(id);
    const text = node.role === "StaticText";
    for (const child of node.childIds) visit(child, text && near);
    if (text && node.name.trim()) {
      recent.push(node.name);
      if (recent.length > LABEL_REACH) recent.shift();
    }
  };
  for (const node of nodes) if (!children.has(node.id)) visit(node.id, false);
  return labelled;
}

/** How a page's words read, each judged by what the whole page says: the rule for one node's text. */
export type PageKeyRule = (node: BrowserNode, text: string) => string;

/**
 * `around` is what else the page says, which names and lists its recovery
 * codes too; a label there reaches none of these nodes, since what it stands
 * beside is not known.
 */
export function pageKeyRule(
  nodes: readonly BrowserNode[],
  around: readonly BrowserNode[] = [],
): PageKeyRule {
  const labelled = labelledNodes(nodes);
  const byCodes = labelledNodes(nodes, namesCodes);
  const texts = [...nodes, ...around].flatMap((node) => [node.name, String(node.value ?? "")]);
  const listed = new PageCodes(texts);
  return (node, text) =>
    hidePageKeys(text, labelled.has(node.id), { listed, near: byCodes.has(node.id) });
}

/**
 * Why a line's hidden words are not one whole key that can be moved
 * (`soleKeyIn`): it hides none, more than one, only part of a longer run or
 * of an address, one the page itself masks, or one with a break inside.
 */
export type KeyRefusal = "none" | "several" | "joined" | "address" | "masked" | "broken";

/** A line's one hidden key, and the line as a person reads it with that key hidden. */
export type SoleKey = { value: string; line: string };

/** `API_KEY=` at the start of a run hidden whole: the run is a setting, and the key is what follows. */
const SETTING = /^([A-Za-z_][A-Za-z0-9_.-]*)=(?=[^=])/;

/** The unbroken characters just before a key that say it starts there: a setting's `NAME=`, or a label's colon. */
const NAMED_BEFORE = /^["'“‘([{<]*([A-Za-z_][A-Za-z0-9_.-]*)["']?[=:]["']?$/;
const OPENS = /[\s"'“‘([{<>`]$/;
const CLOSES = /^(?:[\s"'”’)\]}<>`]|[,;.](?:[\s"'”’)\]}]|$))/;

/** How a page writes the part of a key it keeps back. */
const MASK = /\.\.|[…•*·●∙]|[xX]{6,}/;

const wordsOf = (name: string) =>
  name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_.-]+/g, " ");

function startsKey(before: string): boolean {
  if (before === "" || OPENS.test(before)) return true;
  const chunk = /\S+$/.exec(before)?.[0] ?? "";
  const named = NAMED_BEFORE.exec(chunk)?.[1];
  // A colon after anything but a key's own name may join two halves of one key, as `1234:AbC` does.
  return named !== undefined && (/=["']?$/.test(chunk) || namesKey(wordsOf(named)));
}

/**
 * The one whole key a line hides, read off `read`, the line as the page's
 * own rule answers it (`PageKeyRule`), so what moves is exactly what reads
 * `[key hidden]` and there is no second rule for what a key is. `before` and
 * `after` are what the page shows touching the line, with no space between:
 * a key split across two pieces of text is refused, never kept in part.
 */
export function soleKeyIn(
  text: string,
  read: string,
  touching: { before?: string; after?: string } = {},
): SoleKey | KeyRefusal {
  // The page wrote those words itself: which of them hides a key cannot be told.
  if (text.includes(KEY_HIDDEN)) return "none";
  const [before = "", after, more] = read.split(KEY_HIDDEN);
  if (after === undefined) return "none";
  if (more !== undefined) return "several";
  let value = text.slice(before.length, text.length - after.length);
  let lead = `${touching.before ?? ""}${before}`;
  const rest = `${after}${touching.after ?? ""}`;
  const setting = SETTING.exec(value);
  const inner = setting ? value.slice(setting[0].length) : value;
  const whole = `${/\S*$/.exec(lead)?.[0] ?? ""}${value}${/^\S*/.exec(rest)?.[0] ?? ""}`;
  if (whole.includes("://")) return "address";
  if (MASK.test(whole)) return "masked";
  if (/\s/.test(value)) return "broken";
  let kept = before;
  if (setting) {
    // Only a name in capitals, or one that names a key, says a run's `=` is a setting's.
    const name = setting[1] ?? "";
    if (!/^[A-Z][A-Z0-9_]*$/.test(name) && !namesKey(wordsOf(name))) return "joined";
    if (!startsKey(lead)) return "joined";
    value = inner;
    lead += setting[0];
    kept += setting[0];
  } else if (/=[^=]/.test(value)) return "joined";
  if (!startsKey(lead) || !(rest === "" || CLOSES.test(rest))) return "joined";
  return { value, line: `${kept}${KEY_HIDDEN}${after}` };
}
