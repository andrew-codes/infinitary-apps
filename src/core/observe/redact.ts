import { KEY_FORMATS } from "../../shared/keyFormats.ts";
import {
  HIDDEN_PRIVATE_KEY,
  NAMED_FORMS,
  SENSITIVE_NAMES,
  spacedValues,
  standsForNoValue,
  type ValueRange,
} from "../../shared/namedValues.ts";
import {
  type HiddenKind,
  type HiddenPiece,
  type HiddenText,
  originalOf,
  plainText,
  sliceHidden,
} from "./hiddenText.ts";

const SYSTEM_PROMPT_MARKERS = [
  "You are the first mate aboard Infinitary, the user's calm desktop first officer",
  "You are a crewmate: a background worker aboard Infinitary",
  "You are Firstmate 3000, the user's calm desktop first officer",
  "You are a crewmate: a background worker aboard Firstmate 3000",
];

const CREDENTIAL = "[redacted credential]";
// The issuer formats come from their one owner. The order matters: a label's
// pattern run before or after a format writes other words, and one run before
// the private key's takes only its BEGIN line, so no whole key is left to find
// and its body stays readable. The private key is the one format of many lines.
const API_KEY = "[redacted api key]";
const SECRET_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [KEY_FORMATS.privateKey, HIDDEN_PRIVATE_KEY],
  [KEY_FORMATS.anthropic, API_KEY],
  [KEY_FORMATS.openai, API_KEY],
  [KEY_FORMATS.xai, API_KEY],
  [KEY_FORMATS.github, "[redacted token]"],
  [KEY_FORMATS.githubPat, "[redacted token]"],
  [KEY_FORMATS.gitlab, "[redacted token]"],
  [KEY_FORMATS.atlassian, "[redacted token]"],
  [NAMED_FORMS.header, CREDENTIAL],
  [NAMED_FORMS.bearer, "Bearer [redacted]"],
  [NAMED_FORMS.assignment, CREDENTIAL],
  [KEY_FORMATS.awsKeyId, API_KEY],
  [KEY_FORMATS.slack, "[redacted token]"],
  [KEY_FORMATS.googleClientSecret, API_KEY],
  [KEY_FORMATS.googleApiKey, API_KEY],
];

const KEY_PATTERNS: ReadonlySet<RegExp> = new Set(Object.values(KEY_FORMATS));

/** The marks only a key in a known format gets. */
const KEY_MARKS: ReadonlySet<string> = new Set(
  SECRET_PATTERNS.flatMap(([pattern, mark]) => (KEY_PATTERNS.has(pattern) ? [mark] : [])),
);

/** The marks the redaction writes over a secret, as a text kept after it holds them. */
const MARKS = new RegExp(
  [...new Set([...SECRET_PATTERNS.map(([, mark]) => mark), CREDENTIAL])]
    .map((mark) => mark.replace(/[[\]]/g, "\\$&"))
    .join("|"),
  "g",
);

/** Where a text that was kept already redacted holds a mark. Its words alone cannot say what a mark was written over. */
export function marksIn(text: string): (ValueRange & { kind: HiddenKind })[] {
  if (!text.includes("[redacted")) return [];
  return Array.from(text.matchAll(MARKS), (match) => ({
    start: match.index,
    end: match.index + match[0].length,
    kind: KEY_MARKS.has(match[0]) ? "key" : "secret",
  }));
}

/**
 * `read` with `mark` over each of `ranges`, places in its text in order. A range over an earlier mark, or a part of
 * one, makes one piece of both, whose value is the words the first redaction read there.
 */
function markOver(
  read: HiddenText,
  ranges: readonly ValueRange[],
  mark: string,
  kind: HiddenKind,
): HiddenText {
  if (ranges.length === 0) return read;
  type Part = ValueRange & { piece?: HiddenPiece };
  const parts: Part[] = [
    ...ranges,
    ...read.hidden.map((piece) => ({ start: piece.start, end: piece.end, piece })),
  ].sort((a, b) => a.start - b.start || a.end - b.end);
  const groups: { start: number; end: number; parts: Part[] }[] = [];
  for (const part of parts) {
    const last = groups.at(-1);
    if (last && part.start < last.end) {
      last.end = Math.max(last.end, part.end);
      last.parts.push(part);
    } else groups.push({ start: part.start, end: part.end, parts: [part] });
  }
  let text = "";
  let at = 0;
  const hidden: HiddenPiece[] = [];
  for (const group of groups) {
    text += read.text.slice(at, group.start);
    const start = text.length;
    let from = group.start;
    for (const part of group.parts) {
      if (part.piece) continue;
      text += read.text.slice(from, part.start) + mark;
      from = part.end;
    }
    text += read.text.slice(from, group.end);
    at = group.end;
    const only = group.parts.length === 1 ? group.parts[0] : undefined;
    hidden.push({
      start,
      end: text.length,
      kind: only ? (only.piece?.kind ?? kind) : "secret",
      value: only?.piece?.value ?? originalOf(sliceHidden(read, group.start, group.end)),
    });
  }
  return { text: text + read.text.slice(at), hidden };
}

/**
 * Strip secrets and system prompts before anything Observe-shaped crosses
 * IPC. In-place replacements keep surrounding transcript readable, and each
 * one says what it was written over (`HiddenText`), for a reader that shows
 * one secret to the person who asks for it (docs/private-details.md). A
 * system prompt goes whole, and nothing says what it was.
 */
export function hideObserveText(text: string): HiddenText {
  if (!text) return plainText(text);
  for (const marker of SYSTEM_PROMPT_MARKERS) {
    if (text.includes(marker)) return plainText("[system prompt redacted]");
  }
  let read = plainText(text);
  for (const [pattern, mark] of SECRET_PATTERNS) {
    const ranges = Array.from(read.text.matchAll(pattern), (match) => ({
      start: match.index,
      end: match.index + match[0].length,
    }));
    read = markOver(read, ranges, mark, KEY_PATTERNS.has(pattern) ? "key" : "secret");
  }
  for (const form of NAMED_FORMS.spaced)
    read = markOver(read, spacedValues(read.text, form), CREDENTIAL, "secret");
  return read;
}

/** The text `hideObserveText` writes, for every reader that shows no secret. */
export function redactObserveText(text: string): string {
  return hideObserveText(text).text;
}

/**
 * The same redaction, applied to every string ANYWHERE in a value: nested
 * objects, arrays, and object keys alike.
 *
 * The offline exporters compose their output out of joined strings (an
 * evidence line, a rationale, a tally key), so redacting each input on its
 * way in cannot be the whole story - a credential can be assembled by the
 * join itself. Running this over a finished record is what makes "no
 * credential survives in any output field" a property of the output rather
 * than a claim about every call site. Key order is preserved so a record
 * still round-trips through JSON unchanged apart from the redaction.
 */
export function redactDeep<T>(value: T): T {
  return redactUnknown(value, false) as T;
}

const SENSITIVE_KEYS: ReadonlySet<string> = new Set(SENSITIVE_NAMES.map((name) => name.normalized));

function isSensitiveKey(key: string): boolean {
  const normalized = key.replace(/[^a-z0-9]/gi, "").toLowerCase();
  if (SENSITIVE_KEYS.has(normalized)) return true;
  const finalSegment = key
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .at(-1);
  return SENSITIVE_NAMES.some((name) =>
    name.suffix ? normalized.endsWith(name.normalized) : finalSegment === name.normalized,
  );
}

function redactUnknown(value: unknown, sensitive: boolean): unknown {
  if (sensitive) return CREDENTIAL;
  if (typeof value === "string") return redactObserveText(value);
  if (Array.isArray(value))
    return value.map((entry, index) => {
      const before: unknown = value[index - 1];
      return typeof before === "string" &&
        NAMED_FORMS.wholeFlag.test(before) &&
        typeof entry === "string" &&
        !standsForNoValue(entry)
        ? CREDENTIAL
        : redactUnknown(entry, false);
    });
  if (value && typeof value === "object") {
    if (value instanceof Date) return value;
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      out[redactObserveText(key)] = redactUnknown(entry, sensitive || isSensitiveKey(key));
    }
    return out;
  }
  return value;
}
