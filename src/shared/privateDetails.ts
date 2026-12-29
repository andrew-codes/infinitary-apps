import type { PrivateDetailKind } from "./cardLinks";
import { KEY_FORMATS } from "./keyFormats";
import { namedValues } from "./namedValues.ts";
import { plainQuotes } from "./searchText";
import { AFTER_CODE, TERMINAL_CODE } from "./writtenCodes.ts";

/**
 * The one list of private details the app finds in words (docs/private-details.md): file paths, computer names,
 * email and network addresses, keys in a format the app knows (`KEY_FORMATS`), and, for a shared card alone, values
 * that follow a sensitive name (`namedValues`). An explicit list, never a completeness claim: words in no form here are
 * not found, and text inside a picture never is.
 *
 * Each reader selects its own kinds from it. The Share panel hides every kind in a shared copy
 * (docs/card-links.md, "The Share panel"), /feedback refuses a draft holding emails, network addresses and keys
 * (docs/feedback.md, "The guard"), and the screen hides only what a viewer could use against the person: emails,
 * network addresses written as numbers and keys (`ON_SCREEN_KINDS`). It holds no Node module, so a window and a
 * card's page read the same patterns.
 */

const LETTER = String.raw`\p{L}\p{N}`;
const SEGMENT = `[${LETTER}_.@+%-]+`;
/** Stands for each character of a terminal's color code while paths are read (`asPathsRead`). No name holds one. */
const COLOR = "\\x00";
/**
 * While paths are read, a colon or a color code that a web address holds after its `://`, right before a slash or a
 * `~`, stands as one of these (`markAddresses`). Every path pattern reads them as a colon and a color code, through
 * `COLONS` and `COLORS`, except that no path starts after one (`AFTER_MARK`). Marked once in a pass over the text, an
 * address costs no pattern a look back to its word's start from each of its colons, which takes time growing with
 * the square of a long word's length.
 */
const ADDRESS_COLON = "\\x01";
const ADDRESS_COLOR = "\\x02";
/** A colon, or a color code's character, in a character class of a path pattern. */
const COLONS = `:${ADDRESS_COLON}`;
const COLORS = `${COLOR}${ADDRESS_COLOR}`;
/** A path never ends on the period or comma that ends its sentence. */
const NO_SENTENCE_END = `(?<![.,;${COLONS}!?])`;
/** A script's pattern, as in `{ dark:/night/.test(name) }`, is no path. */
const SCRIPT_PATTERN = String.raw`/[^/\s]+/[a-z]*\.(?:test|exec)\(`;
/** A home folder's start, the one path that starts inside a web address. */
const HOME_START = `(?:~|/Users|/home)/[${LETTER}_]`;
/**
 * A path right after a terminal's color code, or after a colon: a label's (`Log:/Users/sam`), a computer's
 * (`studio:/Users/sam`) or the one before each next folder of a list such as PATH. Inside a web address, whose port a
 * tool may print in bold, only a home folder starts one: right after `http:` or `https:` here, and after any later
 * colon or color code, which `markAddresses` marks.
 */
const AFTER_MARK = `(?<=[:${COLOR}])(?=[~/])(?!${SCRIPT_PATTERN})(?:(?<!\\bhttps?:)|(?=${HOME_START}))`;
/** Where a path may start: never inside an address, nor after a unit's sign (`20°/s`). */
const PATH_START = `(?:(?<![${LETTER}_${COLONS}/.~%°×${COLORS}-])|${AFTER_MARK})`;
const HOME = `${PATH_START}~/`;
/**
 * A color code inside a path, as a tool prints a folder and its file in two colors. One beside a space or a sentence's
 * sign is where the path's own color ends, and the path with it.
 */
const colorInside = (separator: string) =>
  `(?<!\\s)[${COLORS}]+(?=[_.@+%#$=-]*[${LETTER}]|${separator})`;

const oneOf = (...patterns: string[]) => `(?:${patterns.join("|")})`;

/**
 * How a path parts its names: `one` separator as a pattern, its `characters`, which no name holds, and the separator
 * that `closes` a name holding spaces.
 */
type Separator = { one: string; characters: string; closes: string };

/**
 * The names a path's `separator` parts: `folder`, one name with the separator before it, and `rest`, every name left.
 *
 * The separator after a folder's name closes it, so the name may hold single spaces ("Application Support") and nearly
 * any sign ("shop (old)", "a=b"). Nothing closes the last name, which ends at its first space or at a sign a sentence
 * puts after a path. A later separator must not pull a sentence's words into the path, so a folder's name never runs
 * across punctuation before a space, a bracket that opens in a later word and does not close, `&&` or the next path:
 * `~/shop, then docs/plan` and `~/shop (see docs/plan)` both end at `shop`.
 *
 * Each character fits one branch only, so a long text is never read twice from one start.
 */
function pathNames(
  { one, characters, closes }: Separator,
  afterBackslash: string,
): { folder: string; rest: string } {
  const ends = `(?:${HOME}|&&|(?<=\\p{Pe})\\.\\s|[\`<>|])`;
  const plain = `(?!${ends})[${LETTER}\\p{M}\\p{Pc}\\p{Cf}\\p{S}.@%&#*-]`;
  const brackets = `\\p{Ps}[^\\p{Ps}\\p{Pe}${characters}\\n"\`<>|]*\\p{Pe}`;
  const openBracket = `(?<![\\s${characters}])(?!${brackets})\\p{Ps}`;
  const color = colorInside(one);
  const goesOn = `(?!\\.+\\s)(?=${plain}|[\\p{Ps}\\p{Pe}])`;
  const sign = oneOf(
    plain,
    color,
    brackets,
    openBracket,
    `[!…\\p{Pe}](?:${goesOn}|(?=${one}))`,
    `(?<![\\s${characters}])[,;${COLONS}'’·–—]${goesOn}`,
    afterBackslash,
  );
  // A later word holds a letter or a number, or is a sign that joins two words of a name ("Fish & Chips"). An option's
  // value (`--out=/tmp/shop`) is a path of its own.
  const word = `(?=[^\\s${characters}]*[${LETTER}]|[_.@+%=&-]+[ ${characters}])(?:(?!=${one})${sign})+`;
  const folder = `${one}${sign}+(?:(?: ${word})+(?=${closes})|(?=${one}))`;
  // The sentence's own possessive stays out: `~/shop's plan`.
  const possessive = `['’]s?(?![${LETTER}_-]|\\.[${LETTER}])`;
  const lastSign = oneOf(
    color,
    `(?!${ends})[${LETTER}\\p{M}_.@+%=#$^~-]`,
    `[&,*](?!${HOME}|[A-Za-z][${COLONS}][\\\\/])(?=[${LETTER}])`,
    `\\*(?=\\.[${LETTER}])`,
    `\\p{Ps}[^\\p{Ps}\\p{Pe}${characters}\\s"\`<>|]*\\p{Pe}`,
    `(?:${openBracket}|[…\\p{Pe}])(?=[${LETTER}])`,
    `(?!${possessive})['’]`,
    afterBackslash,
  );
  const last = `${lastSign}+${NO_SENTENCE_END}`;
  return {
    folder,
    rest: oneOf(`(?:${folder})+${one}(?:${last})?`, `${one}${last}`),
  };
}

/** A sign or space a shell reads as part of a name after a backslash: `Application\ Support`. */
const SHELL_ESCAPE = `\\\\(?:[^${LETTER}\\s\\\\/"'\`]| |'(?=[${LETTER}]))`;
// Marked pure so that the phones' pages, which read this module and find no path, leave the path patterns out.
const NAMES = /* @__PURE__ */ pathNames({ one: "/", characters: "/", closes: "/" }, SHELL_ESCAPE);
/**
 * A Windows path's names. Code doubles each backslash, and a path may mix both slashes; a name with spaces ends only at
 * the slash the path began with, so of `C:\shop and docs/plan.md` the words after `shop` stay readable.
 */
const BACKSLASH_NAMES = /* @__PURE__ */ pathNames(
  { one: "[\\\\/]+", characters: "\\\\/", closes: "\\\\" },
  "(?!)",
);
// Here a backslash before a letter or a number parts two names, and any other is the shell's escape.
const FORWARD_NAMES = /* @__PURE__ */ pathNames(
  { one: `(?:/+|\\\\+(?=[${LETTER}]))`, characters: "\\\\/", closes: "/" },
  SHELL_ESCAPE,
);
/** Words and signs that end a drive's bare root, as in "copy it to C:/." */
const WORD_ENDS = `(?=[\\s"'\`),.;]|$)`;
/** The computer a network share is on. Two characters at least, so a line break code writes as `\\n` is none. */
const SHARE_HOST = `[${LETTER}][${LETTER}_.$@-]+`;
/** A share's path where `slash` is one backslash as the text writes it. */
const sharePath = (slash: string) =>
  `(?<![${LETTER}_\\\\])${slash}${slash}(?:\\?${slash}UNC${slash})?${SHARE_HOST}(?=${slash}(?!\\\\))${BACKSLASH_NAMES.rest}`;
/** The first name of a path from the root. */
const FIRST_NAME = `[${LETTER}_.@+%${COLORS}-]+`;
const COLOR_IN_ADDRESS = /* @__PURE__ */ colorInside("/");
const SHARE_PATH = /* @__PURE__ */ sharePath("\\\\");
const DOUBLED_SHARE_PATH = /* @__PURE__ */ sharePath("\\\\\\\\");
const PATHS = [
  new RegExp(`${PATH_START}~${NAMES.rest}`, "gu"),
  // From the root, two names at least, the first in plain letters: `f(x)/g(x)` and `/[a-z]+/g` are no paths.
  new RegExp(
    `(?:${PATH_START}|(?<=\\bfile[${COLONS}]//[${LETTER}.-]*))(?=/${FIRST_NAME}(?: ${FIRST_NAME})*/)${NAMES.folder}${NAMES.rest}`,
    "gu",
  ),
  // A bracket at the end is the sentence's; the pattern above takes one that closes inside the path.
  new RegExp(
    `\\b(?:file[${COLONS}]///?|(?:smb|cifs|afp|nfs)[${COLONS}]//)(?:[^\\s"'<>\`${COLORS}]|${COLOR_IN_ADDRESS})+(?<![.,;${COLONS}!?)\\]}])`,
    "gu",
  ),
  new RegExp(`\\b[A-Za-z]:(?=\\\\)(?:${BACKSLASH_NAMES.rest}|\\\\)`, "gu"),
  new RegExp(
    `\\b[A-Za-z]:${AFTER_MARK}(?:(?=/+[${LETTER}_.~$%@${COLORS}])${FORWARD_NAMES.rest}|/${WORD_ENDS})`,
    "gu",
  ),
  new RegExp(SHARE_PATH, "gu"),
  new RegExp(DOUBLED_SHARE_PATH, "gu"),
];
/**
 * Paths in someone's home folder, as a file about to be published may hold them
 * (`src/core/plugins/listingScan.ts`): `named` spells out a user's folder, a backslash doubled as code writes it
 * included, and `short` starts from `~`. Read as written, since source text has no sentences; never a part of an
 * address or of a relative path, such as `https://site.example/home/page`.
 */
export const PUBLISHED_HOME_PATHS = {
  named: [
    new RegExp(
      `(?<![${LETTER}_.@}$~/-])(?:file:\\/\\/)?/(?:Users|home)/(?!Shared/)${SEGMENT}`,
      "gu",
    ),
    new RegExp(
      String.raw`(?<![${LETTER}])[A-Za-z]:(?:\\{1,2}|/)Users(?:\\{1,2}|/)(?!Public)${SEGMENT}`,
      "gu",
    ),
  ],
  short: [new RegExp(`(?<![${LETTER}_.@}$~/-])~/${SEGMENT}`, "gu")],
} as const;
/** The characters of an email's name, before its @. */
const EMAIL_NAME = `[${LETTER}._%+-]`;
const EMAIL = String.raw`${EMAIL_NAME}+@[${LETTER}.-]+\.\p{L}{2,}`;
// An octet may carry leading zeros (`192.168.01.20`), as people and some tools write it.
const OCTET = String.raw`(?:25[0-5]|2[0-4]\d|[01]?\d?\d)`;
// An IPv6 address stands apart from words: no letter, digit or underscore touches it, so code such as `std::fs` or a
// style rule's `a::before` is never one. One colon after a word may lead it, as in `addr:fe80::1`; two never do.
const V6_BEFORE = String.raw`(?:(?<![\p{L}\p{N}_:])|(?<=[\p{L}\p{N}_]:)|${AFTER_CODE})`;
// A colon may end the sentence's clause after one ("answered on fe80::1: done"), never continue its groups.
const V6_AFTER = String.raw`(?![\p{L}\p{N}_]|:[\p{L}\p{N}_:])`;
/** IPv6 groups on either side of the `::` that leaves an address's zeros out. */
const V6_GROUPS = "[0-9A-Fa-f]{1,4}(?::[0-9A-Fa-f]{1,4})*";
const V6_SHORT = `${V6_BEFORE}${V6_GROUPS}::(?:${V6_GROUPS})?${V6_AFTER}`;
/** Network addresses written as numbers in full: IPv4 and IPv6 with all eight groups (IPv6 written short: `V6_SHORT`). */
const WHOLE_ADDRESSES = [
  new RegExp(String.raw`(?<![\d.])${OCTET}(?:\.${OCTET}){3}(?![\d.]*\d)`, "gu"),
  new RegExp(`${V6_BEFORE}(?:[0-9A-Fa-f]{1,4}:){7}[0-9A-Fa-f]{1,4}${V6_AFTER}`, "gu"),
];
/**
 * A computer's name on the local network, such as `studio-mac.local`: an address by name, a computer name on screen.
 * It may hold an underscore, as some computers' names and a key's form (`ghp_…`) do.
 */
const LOCAL_LABELS = String.raw`[${LETTER}_-]+(?:\.[${LETTER}_-]+)*`;
const LOCAL_NAMES = String.raw`\b${LOCAL_LABELS}\.(?:local|lan|internal|home\.arpa)\b`;
// The name ends where no letter, hyphen or further label follows; a sentence's period may.
const LOCAL_SUFFIX = String.raw`\.(?:local|lan|internal|home\.arpa)(?![${LETTER}-]|\.[${LETTER}])`;
/**
 * A network share's path written with slashes, as in `//nas/team/notes.md`. A computer's name with any other dot is a
 * web address without its scheme (`//cdn.example.com/app.js`).
 */
const SLASHED_SHARES = new RegExp(
  `(?<![${LETTER}_${COLONS}/.~%°×+-])//(?:[${LETTER}_.-]+@)?(?:[${LETTER}][${LETTER}_$-]+(?:${LOCAL_SUFFIX})?|(?:\\d{1,3}\\.){3}\\d{1,3})(?=/[${LETTER}_.$])${FORWARD_NAMES.rest}`,
  "gu",
);
/**
 * An email whose domain is no local network's name: `sam@studio-mac.local` is a user name on a computer, which the
 * screen leaves drawn (`SSH_ADDRESS`).
 */
const SCREEN_EMAIL = String.raw`${EMAIL_NAME}+@(?![${LETTER}.-]*${LOCAL_SUFFIX})[${LETTER}.-]+\.\p{L}{2,}`;
/**
 * A user name at a computer's local name, such as `sam@studio-mac.local`: drawn on screen, and refused by the
 * feedback guard as an email address, as every address with an @ is there.
 */
export const SSH_ADDRESS = new RegExp(`[${LETTER}._%+-]+@[${LETTER}.-]*${LOCAL_SUFFIX}`, "gu");

/**
 * One detail found. `named` marks a key found only by the name before it, such as `API_KEY=`: the words may be ordinary
 * ones, so its author may show it, as no one may show a key in a known format. `keys` holds the ranges of any other kind
 * that read as a key, which stay hidden when the detail is shown.
 */
export type FoundDetail = {
  kind: PrivateDetailKind;
  start: number;
  end: number;
  text: string;
  named?: true;
  keys?: readonly { start: number; end: number }[];
};

/** What a find is before it is told: a named value is told as a key (`FoundDetail.named`). */
type FoundKind = PrivateDetailKind | "named";

type Find<K extends string> = { kind: K; start: number; end: number };

function findAll<K extends string>(text: string, kind: K, patterns: readonly RegExp[]): Find<K>[] {
  return patterns.flatMap((pattern) =>
    Array.from(text.matchAll(pattern), (match) => ({
      kind,
      start: match.index,
      end: match.index + match[0].length,
    })),
  );
}

/**
 * A pattern read the way `findAll` reads one, from each place in turn, that reads a whole run of characters, such as
 * an email's name up to its @: from `starts`, the places where `pattern` may begin, it reads as far as `reach` goes.
 * Where it finds nothing it finds nothing from any later place `reach` covers, since that place reads part of the
 * same run, so the search goes on after the run. The finds are `findAll`'s; read from every place, a run of n
 * characters with no match, such as a long word of encoded text, takes time that grows with n squared.
 */
export type RunPattern = { pattern: RegExp; starts: RegExp; reach: RegExp };

const runPattern = (pattern: string, starts: string, reach: string): RunPattern => ({
  pattern: new RegExp(pattern, "uy"),
  starts: new RegExp(starts, "gu"),
  reach: new RegExp(reach, "uy"),
});

export function findRuns<K extends string>(
  text: string,
  kind: K,
  { pattern, starts, reach }: RunPattern,
): Find<K>[] {
  const finds: Find<K>[] = [];
  let next = 0;
  while (next <= text.length) {
    starts.lastIndex = next;
    const start = starts.exec(text)?.index;
    if (start === undefined) break;
    pattern.lastIndex = start;
    const match = pattern.exec(text);
    if (match) {
      finds.push({ kind, start, end: start + match[0].length });
      next = start + match[0].length;
    } else {
      reach.lastIndex = start;
      next = start + Math.max(1, reach.exec(text)?.[0].length ?? 0);
    }
  }
  return finds;
}

const EMAIL_RUNS = /* @__PURE__ */ runPattern(EMAIL, `(?=${EMAIL_NAME})`, `${EMAIL_NAME}+`);
const SCREEN_EMAIL_RUNS = /* @__PURE__ */ runPattern(
  SCREEN_EMAIL,
  `(?=${EMAIL_NAME})`,
  `${EMAIL_NAME}+`,
);
/** A local network name's start is a word's edge in its run of labels, so the search reads from each one. */
const LOCAL_NAME_RUNS = /* @__PURE__ */ runPattern(
  LOCAL_NAMES,
  String.raw`\b(?=[${LETTER}_-])`,
  LOCAL_LABELS,
);
/** An IPv6 address may begin after a colon that follows a word (`addr:fe80::1`), so after each of its groups too. */
const V6_SHORT_RUNS = /* @__PURE__ */ runPattern(
  V6_SHORT,
  `${V6_BEFORE}(?=[0-9A-Fa-f])`,
  V6_GROUPS,
);
/** The patterns read run by run, by the finder and by the screen (`ON_SCREEN_PATTERNS`). */
export const RUN_PATTERNS = {
  email: EMAIL_RUNS,
  screenEmail: SCREEN_EMAIL_RUNS,
  localName: LOCAL_NAME_RUNS,
  shortIpv6: V6_SHORT_RUNS,
};

const TERMINAL_CODES = /* @__PURE__ */ new RegExp(TERMINAL_CODE, "g");
/**
 * Line breaks and tabs as code writes them, right before a path. Before any other word one may be a Windows folder's
 * first letter (`C:\notes`), and before two backslashes a doubled one's whole name (`C:\\n\\notes`).
 */
const WRITTEN_BREAKS =
  /(?:\\+[nrt])+(?=~?\\*\/|[A-Za-z]:[\\/]|(?:file|smb|cifs|afp|nfs):\\*\/)|(?<!\\)(?:\\[nrt])+(?=\\\\)/g;

/** A web address from the letter before its `://` to the end of its word, where a quote or a bracket of HTML ends it. */
const WEB_ADDRESSES = /\w:\/\/[^\s"'<>`]*/g;
/** A colon or color code before a slash or `~`, where only a home folder starts a path inside a web address. */
const ADDRESS_MARKS = /* @__PURE__ */ new RegExp(`[:${COLOR}](?=[~/])(?!${HOME_START})`, "gu");

/**
 * `read` with each colon and color code a web address holds after its `://`, before a slash or a `~` that starts no
 * home folder, as `ADDRESS_COLON` and `ADDRESS_COLOR`. A character of either kind the text held itself becomes one no
 * pattern names, so it reads as it did before the marks. The scheme's own colon stays, as `AFTER_MARK` reads
 * `http:` and `https:` itself, and any other address may start right after it, as in `x://`.
 */
function markAddresses(read: string): string {
  const own = read.replaceAll("\x01", "\x03").replaceAll("\x02", "\x03");
  if (!own.includes("://")) return own;
  return own.replace(
    WEB_ADDRESSES,
    (address) =>
      address.slice(0, 3) +
      address.slice(3).replace(ADDRESS_MARKS, (mark) => (mark === ":" ? "\x01" : "\x02")),
  );
}

/**
 * `text` as its paths are read, and where a place in it stands in `text`: a color code is `COLOR`s, a written line
 * break is real ones, and a slash JSON writes as `\/` is a plain one. JSON writes every slash of a word that way, so a
 * word that also holds a plain one is a script's pattern (`/^\/api\/orders/`): code a card shows is no path, and stays
 * readable. Last, the colons of web addresses are marked (`markAddresses`).
 */
export function asPathsRead(text: string): { read: string; place: (at: number) => number } {
  const coded = text
    .replace(TERMINAL_CODES, (code) => "\x00".repeat(code.length))
    .replace(WRITTEN_BREAKS, (code) => "\n".repeat(code.length));
  if (!coded.includes("\\/")) return { read: markAddresses(coded), place: (at) => at };
  // Where in `read` each backslash left out stood, in order.
  const leftOut: number[] = [];
  const read = coded.replace(/[^\s"'`]+/g, (word, start: number) =>
    /(?<!\\)\//.test(word)
      ? word
      : word.replace(/\\+(?=\/)/g, (run, at: number) => {
          leftOut.push(...Array<number>(run.length).fill(start + at - leftOut.length));
          return "";
        }),
  );
  return {
    read: markAddresses(read),
    // Found by halves, as a long word of slashes JSON writes leaves out thousands and holds thousands of finds.
    place: (at) => {
      let low = 0;
      let high = leftOut.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if ((leftOut[middle] ?? at) < at) low = middle + 1;
        else high = middle;
      }
      return at + low;
    },
  };
}

/** The patterns of every path, read over `text` as `asPathsRead` gives it. */
export const PATH_PATTERNS: readonly RegExp[] = /* @__PURE__ */ PATHS.concat(SLASHED_SHARES);

/** Every path in `text`. */
export function findPaths(text: string): Find<"path">[] {
  const { read, place } = asPathsRead(text);
  return findAll(read, "path", PATH_PATTERNS).map(({ kind, start, end }) => ({
    kind,
    start: place(start),
    end: place(end),
  }));
}

/**
 * `finds`, in the order they appear, with those that overlap as one range that covers them all, so no part of an
 * address, a key or a name stays readable beside the other.
 */
function joinOverlaps<K extends string>(
  finds: readonly Find<K>[],
): { start: number; end: number; finds: Find<K>[] }[] {
  const joined: { start: number; end: number; finds: Find<K>[] }[] = [];
  for (const find of [...finds].sort((a, b) => a.start - b.start)) {
    const last = joined.at(-1);
    if (last && find.start < last.end) {
      last.end = Math.max(last.end, find.end);
      last.finds.push(find);
    } else joined.push({ start: find.start, end: find.end, finds: [find] });
  }
  return joined;
}

/** The lowest kind names finds hidden as one; a key only when nothing but the key is hidden. */
const RANK: Record<FoundKind, number> = {
  path: 0,
  email: 1,
  address: 2,
  computer: 3,
  key: 4,
  named: 5,
};

/**
 * The kind of finds hidden as one over `start` to `end`: the lowest rank, or a named value where it holds more than the
 * others, as a password holds a path's name, and where only an email runs into it, as an address's host does.
 */
function kindOf(start: number, end: number, finds: readonly Find<FoundKind>[]): FoundKind {
  const whole = (find: Find<FoundKind>) => find.start === start && find.end === end;
  const named = finds.filter(({ kind }) => kind === "named");
  const others = finds.filter(({ kind }) => kind !== "named");
  if (
    named.some(whole)
      ? !others.some(whole)
      : named.length > 0 && others.every(({ kind }) => kind === "email")
  )
    return "named";
  return others.reduce(
    (a, b) => (RANK[b.kind] < RANK[a.kind] ? b : a),
    others[0] ?? { kind: "named", start, end },
  ).kind;
}

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The pattern for any of `texts` however a card writes their apostrophes and quotes, for matching against text in
 * `plainQuotes` form. The longest comes first, so that one which starts another never leaves the other's end readable.
 * A script writes a straight apostrophe as `\'` inside its own quotes.
 */
export function writtenEitherWay(texts: readonly string[]): string {
  return [...new Set(texts.map(plainQuotes))]
    .sort((a, b) => b.length - a.length)
    .map((text) => escaped(text).replaceAll("'", String.raw`\\?'`))
    .join("|");
}

/**
 * The finder for one first mate's computers: their names as it knows them, each as a whole word in any case and with
 * its apostrophes and quotes written either way, curly or straight. macOS names a computer with a curly apostrophe,
 * and a keyboard types a straight one.
 */
export class PrivateDetailFinder {
  private readonly computers: RegExp | undefined;

  constructor(computerNames: readonly string[]) {
    const names = computerNames.map((name) => name.trim()).filter((name) => name.length >= 3);
    this.computers =
      names.length > 0
        ? new RegExp(
            `(?:(?<![${LETTER}])|${AFTER_CODE})(?:${writtenEitherWay(names)})(?![${LETTER}])`,
            "giu",
          )
        : undefined;
  }

  /**
   * Every private detail in `text`, in the order they appear; finds that overlap are one, hidden whole. An email and a
   * key that overlap are always a key: the Share panel lets its author show an email again, never a key. Any other kind
   * a key overlaps keeps its kind, its `keys` naming the parts that stay hidden: a folder such as `xai-demo` only looks
   * like a key, so its author can still show the rest of the path. `style` says the text is a style, where a named
   * value is hidden only inside a string or a comment.
   */
  find(text: string, style = false): FoundDetail[] {
    const keysAndEmails = joinOverlaps([
      ...findAll<"key" | "email">(text, "key", Object.values(KEY_FORMATS)),
      ...findRuns<"key" | "email">(text, "email", EMAIL_RUNS),
    ]).map(({ start, end, finds }): Find<PrivateDetailKind> => {
      const kind = finds.some((find) => find.kind === "key") ? "key" : "email";
      return { kind, start, end };
    });
    return joinOverlaps<FoundKind>([
      ...keysAndEmails,
      ...namedValues(text, style).map((range) => ({ kind: "named" as const, ...range })),
      ...findPaths(text),
      ...findAll<PrivateDetailKind>(text, "address", WHOLE_ADDRESSES),
      ...findRuns<PrivateDetailKind>(text, "address", V6_SHORT_RUNS),
      ...findRuns<PrivateDetailKind>(text, "address", LOCAL_NAME_RUNS),
      ...(this.computers
        ? findAll<PrivateDetailKind>(plainQuotes(text), "computer", [this.computers])
        : []),
    ]).map(({ start, end, finds }) => {
      const found = { start, end, text: text.slice(start, end) };
      const keys = finds.filter(({ kind }) => kind === "key");
      if (keys.some((key) => key.start === start && key.end === end))
        return { kind: "key", ...found };
      const kind = kindOf(start, end, finds);
      return {
        ...(kind === "named" ? { kind: "key", named: true } : { kind }),
        ...found,
        ...(keys.length > 0 ? { keys } : {}),
      };
    });
  }
}

/**
 * The kinds the screen hides (the captain's answer on what counts: "only information that when exposed can be used
 * to affect the user. like email, ip address, keys etc."): names, computer names, user names and folder paths stay
 * drawn, as does a network address by its local name.
 */
export type OnScreenKind = "email" | "address" | "key";

export type OnScreenDetail = { kind: OnScreenKind; start: number; end: number; text: string };

/**
 * The patterns the screen hides, as `onScreenDetails` reads them, finds that overlap hidden as one; a card's page reads
 * the same sources in its bridge (`FRAME_PRIVATE_SCRIPT`). Paths are not among them,
 * so an email or a key inside a path is hidden while the rest of the path stays drawn. A pattern with `runs` is read
 * run by run (`findRuns`), as a long word of encoded text would otherwise take seconds; the others are read from every
 * place.
 */
export const ON_SCREEN_PATTERNS: ReadonlyArray<{
  kind: OnScreenKind;
  pattern: RegExp;
  runs?: RunPattern;
}> = [
  ...Object.values(KEY_FORMATS).map((pattern) => ({ kind: "key" as const, pattern })),
  { kind: "email", pattern: SCREEN_EMAIL_RUNS.pattern, runs: SCREEN_EMAIL_RUNS },
  ...WHOLE_ADDRESSES.map((pattern) => ({ kind: "address" as const, pattern })),
  { kind: "address", pattern: V6_SHORT_RUNS.pattern, runs: V6_SHORT_RUNS },
];

/**
 * Whether `text` may hold a detail the screen hides: every on-screen pattern needs one of these, so text without
 * any is skipped unread, which keeps a long page's pass short. A test plants a sample of every `KEY_FORMATS` name
 * and every other on-screen kind to hold it to `ON_SCREEN_PATTERNS`.
 */
export const ON_SCREEN_HINT =
  /@|\d\.\d|[0-9A-Fa-f]:[0-9A-Fa-f:]|sk-|xai-|gh[opusr]_|github_pat_|glpat-|ATATT|-----BEGIN|AKIA|xox[abprs]-|GOCSPX-|AIza/;

/**
 * The details the screen hides in `text`, in the order they appear, none overlapping. The longest of finds hidden as
 * one names the kind: `xai-team@example.com` is an email, though its name reads as a key. Of two as long, the one that
 * starts first does.
 */
export function onScreenDetails(text: string): OnScreenDetail[] {
  if (!ON_SCREEN_HINT.test(text)) return [];
  return joinOverlaps(
    ON_SCREEN_PATTERNS.flatMap(({ kind, pattern, runs }) =>
      runs ? findRuns(text, kind, runs) : findAll(text, kind, [pattern]),
    ),
  ).map(({ start, end, finds }) => {
    const { kind } = finds.reduce((a, b) => (b.end - b.start > a.end - a.start ? b : a));
    return { kind, start, end, text: text.slice(start, end) };
  });
}
