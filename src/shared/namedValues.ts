import { AFTER_CODE } from "./writtenCodes.ts";

/**
 * The one owner of the values that follow a sensitive name: the names, and the forms a value follows one in
 * (`API_KEY=VALUE`, `token: VALUE`, `--api-key VALUE`). A crewmate's transcript and the diagnostics hide them
 * (`redactObserveText`, `src/core/observe/redact.ts`), and so does a shared card (`PrivateDetailFinder`).
 *
 * The phones' card pages read `privateDetails.ts` and find no named value, so their bundles leave the forms out.
 */

// Explicit best-effort enumeration, not a completeness claim. Values under
// these structural names are always hidden; adding names remains a judgment.
export const SENSITIVE_NAMES = [
  { normalized: "apikey", words: ["api", "key"], suffix: true },
  { normalized: "authorization", words: ["authorization"], suffix: true },
  { normalized: "accesstoken", words: ["access", "token"], suffix: true },
  { normalized: "refreshtoken", words: ["refresh", "token"], suffix: true },
  { normalized: "personalaccesstoken", words: ["personal", "access", "token"], suffix: true },
  { normalized: "csrftoken", words: ["csrf", "token"], suffix: true },
  { normalized: "xsrftoken", words: ["xsrf", "token"], suffix: true },
  { normalized: "token", words: ["token"], suffix: true },
  { normalized: "secretkey", words: ["secret", "key"], suffix: true },
  { normalized: "secret", words: ["secret"], suffix: true },
  { normalized: "password", words: ["password"], suffix: true },
  { normalized: "passwd", words: ["passwd"], suffix: true },
  { normalized: "passphrase", words: ["passphrase"], suffix: true },
  { normalized: "credential", words: ["credential"], suffix: true },
  { normalized: "credentials", words: ["credentials"], suffix: true },
  { normalized: "cookie", words: ["cookie"], suffix: true },
  { normalized: "sessionid", words: ["session", "id"], suffix: true },
  { normalized: "session", words: ["session"], suffix: true },
  { normalized: "privatekey", words: ["private", "key"], suffix: true },
  { normalized: "accesskey", words: ["access", "key"], suffix: true },
  { normalized: "signingkey", words: ["signing", "key"], suffix: true },
  { normalized: "connectionstring", words: ["connection", "string"], suffix: true },
  { normalized: "sshkey", words: ["ssh", "key"], suffix: true },
  { normalized: "encryptionkey", words: ["encryption", "key"], suffix: true },
  { normalized: "serviceaccountkey", words: ["service", "account", "key"], suffix: true },
  { normalized: "recoverycode", words: ["recovery", "code"], suffix: true },
  { normalized: "authentication", words: ["authentication"], suffix: false },
  { normalized: "oauth", words: ["oauth"], suffix: false },
  { normalized: "jwt", words: ["jwt"], suffix: false },
  { normalized: "otp", words: ["otp"], suffix: false },
  { normalized: "totp", words: ["totp"], suffix: false },
  { normalized: "auth", words: ["auth"], suffix: false },
  { normalized: "bearer", words: ["bearer"], suffix: false },
  { normalized: "csrf", words: ["csrf"], suffix: false },
  { normalized: "xsrf", words: ["xsrf"], suffix: false },
  { normalized: "dsn", words: ["dsn"], suffix: false },
  { normalized: "pat", words: ["pat"], suffix: false },
] as const;

/** What the redaction writes for a private key, before it reads the names. */
export const HIDDEN_PRIVATE_KEY = "[redacted key]"; // i18n-exempt: the diagnostics' own mark, English in every language

/**
 * Names whose value on a command line is mostly no secret: a conversation's name or a way to sign in.
 * After `:` or `=` they hide their value as every other name does.
 */
const OPEN_FLAG_NAMES: ReadonlySet<string> = /* @__PURE__ */ new Set([
  "session",
  "sessionid",
  "auth",
  "authentication",
]);

/** Every form a value follows a sensitive name in, built in one call that a bundle with no reader of it leaves out. */
function namedForms() {
  const sensitiveNamePattern = (suffix: boolean): string =>
    SENSITIVE_NAMES.filter((name) => name.suffix === suffix)
      .map((name) => name.words.join("[\\s_.-]*"))
      .join("|");
  const SUFFIX_NAME_PATTERN = sensitiveNamePattern(true);
  const WHOLE_NAME_PATTERN = sensitiveNamePattern(false);
  const KEY_CHARACTERS = "A-Za-z0-9._\\-";
  const B64TOKEN_CHARACTERS = `${KEY_CHARACTERS}~+/`;
  const BEARER_TOKEN_PATTERN = `[${B64TOKEN_CHARACTERS}]+=*`;
  const BEARER_VALUE_PATTERN = `Bearer\\s+${BEARER_TOKEN_PATTERN}`;
  const SENSITIVE_KEY_PATTERN =
    `(?<![${KEY_CHARACTERS}])["']?(?:` +
    `[A-Za-z0-9_.-]*(?:${SUFFIX_NAME_PATTERN})|` +
    `(?:[A-Za-z0-9]+[_.-])*(?:${WHOLE_NAME_PATTERN})` +
    `)["']?`;
  const QUOTED_VALUE_PATTERN = `"(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*'`;
  const SHELL_QUOTED_VALUE_PATTERN = `\\$(?:"(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*')`;
  const UNQUOTED_VALUE_PATTERN = `(?:\\\\.|[^\\s,'"}\\\\])+`;
  /** A name, a colon and the rest of its line, or one quoted value. */
  const header = new RegExp(
    `(?<lead>${SENSITIVE_KEY_PATTERN}\\s*:\\s*)(?<value>${QUOTED_VALUE_PATTERN}|[^\\r\\n]*)`,
    "gi",
  );
  /** A name, an equals sign and one value. An unquoted one ends at a space, and the key's mark holds one. */
  const assignment = new RegExp(
    `(?<lead>${SENSITIVE_KEY_PATTERN}\\s*=\\s*)` +
      `(?<value>${HIDDEN_PRIVATE_KEY.replace("[", "\\[")}|${BEARER_VALUE_PATTERN}|${SHELL_QUOTED_VALUE_PATTERN}|${QUOTED_VALUE_PATTERN}|${UNQUOTED_VALUE_PATTERN})`,
    "gi",
  );

  const flagNamePattern = (suffix: boolean): string =>
    SENSITIVE_NAMES.filter(
      (name) => name.suffix === suffix && !OPEN_FLAG_NAMES.has(name.normalized),
    )
      .map((name) => name.words.join("[_.-]*"))
      .join("|");
  const FLAG_NAME =
    `(?:[A-Za-z0-9_.-]*(?:${flagNamePattern(true)})|` +
    `(?:[A-Za-z0-9]+[_.-])*(?:${flagNamePattern(false)}))`;
  // A quote as a command, a list or JSON text inside JSON writes it: with any number of backslashes before it.
  const QUOTE = String.raw`\\*["']`;
  // Spaces, or a line a shell continues on the next one.
  const WORD_GAP = String.raw`(?:[ \t]*\\\r?\n[ \t]*|[ \t]+)`;
  const LIST_GAP = String.raw`(?:\s|\\+[nrt])*,(?:\s|\\+[nrt])*`;
  // A quoted value ends at its own quote, or with its line where the output was cut before that quote.
  const QUOTED_VALUE = String.raw`(?<open>${QUOTE})(?<quoted>(?:(?!\k<open>)(?:\\.|[^\\\r\n]))+)(?=\k<open>|[\r\n]|$)`;
  const BARE_VALUE = String.raw`(?<bare>\$\{[^{}\s]*\}|(?:\\.|[^\s'"\x60\\])+?(?=[.,;:)\]}]*(?:[\s'"\x60]|\\?$)))`;
  // A flag opens a word: the dash of "context-token", `${size}-token` or "`size`-token" opens none.
  const FLAG_START = String.raw`(?:${AFTER_CODE}|(?<![${KEY_CHARACTERS}\\)\]}])(?<![A-Za-z0-9]['"\x60]))`;
  const spacedFlag = new RegExp(
    String.raw`(?<lead>(?:${FLAG_START}--?${FLAG_NAME}(?<gap>${WORD_GAP})|\bsetenv[ \t]+${FLAG_NAME}[ \t]+))(?:${QUOTED_VALUE}|${BARE_VALUE})`,
    "gi",
  );
  const quotedFlag = new RegExp(
    String.raw`(?<lead>(?<flagQuote>${QUOTE})--?${FLAG_NAME}\k<flagQuote>(?:${LIST_GAP}|${WORD_GAP}))${QUOTED_VALUE}`,
    "gi",
  );
  const listedFlag = new RegExp(
    String.raw`(?<lead>^[ \t]*- (?<flagQuote>["']?)--?${FLAG_NAME}\k<flagQuote>[ \t]*\r?\n[ \t]*- )(?:${QUOTED_VALUE}|(?<bare>[^\s'"].*))`,
    "gim",
  );
  // The last @ before the path ends the password, which may hold one itself.
  const addressPassword =
    /(?<lead>\b[a-z][a-z0-9+.-]{0,30}:\/\/[^\s/?#:@"'`<>]*:)(?<bare>[^\s/?#"'`<>[\]]+)(?=@)/gi;
  const wholeFlag = new RegExp(`^--?${FLAG_NAME}$`, "i");

  // A --bearer flag's value may hold more than a token's characters, so the flag patterns hide it whole.
  const bearer = new RegExp(
    `(?<!(?:^|[\\s'"])--?)\\b(?<lead>Bearer\\s+)(?<value>${BEARER_TOKEN_PATTERN})`,
    "gi",
  );

  /** A whole name after which a colon mostly opens a sentence, as in "Your session: three files changed". */
  const sentenceName = new RegExp(
    `^["']?(?:${SENSITIVE_NAMES.filter((name) => OPEN_FLAG_NAMES.has(name.normalized))
      .map((name) => name.words.join("[\\s_.-]*"))
      .join("|")})["']?\\s*:\\s*$`,
    "i",
  );
  return {
    header,
    assignment,
    bearer,
    wholeFlag,
    sentenceName,
    /** The forms whose value stands apart from its name, in the order the redaction hides them. */
    spaced: [listedFlag, quotedFlag, spacedFlag, addressPassword],
  };
}
export const NAMED_FORMS = /* @__PURE__ */ namedForms();

/** Words a sentence, a usage line or a table of options puts after a flag's name. */
const WORDS_AFTER_A_FLAG: ReadonlySet<string> = /* @__PURE__ */ new Set(
  // i18n-exempt: words compared with what follows a flag, never shown
  (
    "a an and are as at but by can does for from if in is it must not of on or so that the then to was when " +
    "which will with without flag flags option options argument arguments value values string text"
  ).split(" "),
);

/** Whether what follows a sensitive flag is another flag, a stand-in for a value or plain words. */
export function standsForNoValue(value: string): boolean {
  return (
    // Another flag, a value an earlier pattern hid, or a command's substitution.
    /^(?:-|\[redacted|\$\(|`)/.test(value) ||
    /^<[^<>]*>$|^\$[A-Z_][A-Z0-9_]*$|^\$\{[^{}]*\}$|^[.…|=]+$/.test(value) ||
    WORDS_AFTER_A_FLAG.has(value.toLowerCase())
  );
}

/** Where a value stands in its text, the quotes around it left out. */
export type ValueRange = { start: number; end: number };

/** The value a match of a pattern above holds; undefined when what follows the name is no value. */
function spacedValue(match: RegExpMatchArray): ValueRange | undefined {
  const groups = match.groups ?? {};
  const value = groups.quoted ?? groups.bare ?? "";
  if (standsForNoValue(value)) return undefined;
  const start = (match.index ?? 0) + (groups.lead ?? "").length + (groups.open ?? "").length;
  const end = start + value.length;
  // A help table sets a flag's description apart by two spaces or more.
  if (
    (groups.gap?.length ?? 0) > 1 &&
    /^[A-Z]?[a-z]+$/.test(value) &&
    /^[,;:]? \S/.test((match.input ?? "").slice(end, end + 3))
  )
    return undefined;
  return { start, end };
}

/**
 * Every value `form` finds in `text`. The reading goes on right after each value, and inside a match that holds none: a
 * name that leads a sentence or a stand-in takes the rest of its line with it, where another name may stand.
 */
function valuesOf(
  text: string,
  form: RegExp,
  valueIn: (match: RegExpMatchArray) => ValueRange | undefined,
): ValueRange[] {
  const reader = new RegExp(form);
  const found: ValueRange[] = [];
  for (let match = reader.exec(text); match; match = reader.exec(text)) {
    const range = valueIn(match);
    if (range) found.push(range);
    reader.lastIndex = range?.end ?? match.index + 1;
  }
  return found;
}

/**
 * Every value that follows its flag as a word of its own, or an address's password, as `form`, one of
 * `NAMED_FORMS.spaced`, finds it. The redaction hides each form's values before it looks for the next form's.
 */
export function spacedValues(text: string, form: RegExp): ValueRange[] {
  return valuesOf(text, form, spacedValue);
}

/** A stand-in for a value after `:` or `=`: `<token>`, `$TOKEN`, `${TOKEN}`, `$(…)` or `…`. */
const STAND_IN = /^(?:<[^<>]*>|\$[A-Z_][A-Z0-9_]*|\$\{[^{}]*\}|\$\(.*|[.…|=]+)["'`.,;:)\]]*$/s;
/** What a sentence says after "bearer", which no token is. */
const BEARER_WORDS =
  /^(?:tokens?|headers?|auth|authentication|authorization|scheme|sign-in)[.,;:]?$/i;

/** A word that reads as made up: it mixes letters with digits, or holds a capital inside it. */
const MADE_UP = /[A-Za-z]\S*\d|\d\S*[A-Za-z]|[a-z][A-Z]/;

/** The value a name and its `:` or `=` lead, without the quotes around it. */
function joinedValue(match: RegExpMatchArray): ValueRange | undefined {
  const { lead = "", value = "" } = match.groups ?? {};
  const quoted = /^\$?(["'])(.*)\1$/s.exec(value);
  const words = quoted ? (quoted[2] ?? "") : value.trimEnd();
  if (!words || STAND_IN.test(words)) return undefined;
  if (!quoted && /\s/.test(words)) {
    const first = /^\S+/.exec(words)?.[0] ?? "";
    if (STAND_IN.test(first) || WORDS_AFTER_A_FLAG.has(first.toLowerCase())) return undefined;
    if (NAMED_FORMS.sentenceName.test(lead) && !MADE_UP.test(words)) return undefined;
  }
  const start =
    (match.index ?? 0) + lead.length + (quoted ? value.indexOf(quoted[1] ?? "") + 1 : 0);
  return { start, end: start + words.length };
}

const bearerValue = (match: RegExpMatchArray) =>
  BEARER_WORDS.test(match.groups?.value ?? "") ? undefined : joinedValue(match);

/** The parts of a style whose words can change without changing how the rest reads: strings and comments. */
const WRITTEN_IN_STYLE = /(["'])(?:\\.|(?!\1)[^\\\r\n])*\1|\/\*[\s\S]*?\*\//g;

/**
 * Every value that follows a sensitive name in `text`, for a reader that hides the value and keeps its name. They may
 * overlap. `style` says the text is a style, where a value counts as far as the string or comment it starts in.
 *
 * A card is written for people, so less counts as a value than in a transcript: no stand-in (`$TOKEN`), no sentence
 * after a name such as "session:", and none that opens with one of a sentence's common words.
 */
export function namedValues(text: string, style = false): ValueRange[] {
  const parts = Array.from(style ? text.matchAll(WRITTEN_IN_STYLE) : [], (match) => ({
    start: match.index,
    end: match.index + match[0].length - (match[1] ? 1 : 2),
  }));
  const kept =
    (valueIn: (match: RegExpMatchArray) => ValueRange | undefined) =>
    (match: RegExpMatchArray): ValueRange | undefined => {
      const range = valueIn(match);
      if (!range || !style) return range;
      const part = parts.find(({ start, end }) => start < range.start && range.start < end);
      return part && { start: range.start, end: Math.min(range.end, part.end) };
    };
  return [
    ...valuesOf(text, NAMED_FORMS.header, kept(joinedValue)),
    ...valuesOf(text, NAMED_FORMS.assignment, kept(joinedValue)),
    ...valuesOf(text, NAMED_FORMS.bearer, kept(bearerValue)),
    ...NAMED_FORMS.spaced.flatMap((form) => valuesOf(text, form, kept(spacedValue))),
  ];
}
