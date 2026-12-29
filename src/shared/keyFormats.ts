import { AFTER_CODE } from "./writtenCodes.ts";

/**
 * A key in the form `prefix` and `rest`: at a word's start, or right after a color code or a written line break, as
 * program output holds one. The prefix is looked for first, which keeps a long text's search short.
 */
const keyFormat = (prefix: string, rest: string) =>
  new RegExp(`(?=${prefix})(?:\\b|${AFTER_CODE})${prefix}${rest}`, "g");

/**
 * Key formats a service issues, each recognizable by its own prefix or
 * frame: the one owner the diagnostics redaction (`observe/redact.ts`), a
 * signed-in task browser (docs/task-browser.md, "A signed-in page"), a
 * shared card's private details (docs/card-links.md, "The Share panel") and
 * the details hidden on screen (docs/private-details.md) read. An explicit list, never
 * a completeness claim: a key in a format not here is not found, and adding
 * a format is a decision of its own each time (docs/secrets.md).
 *
 * Each pattern is global, for `String.replace`; never call `test` on one,
 * which keeps its place between calls.
 */
export const KEY_FORMATS = {
  anthropic: keyFormat("sk-ant-", "[A-Za-z0-9_-]+"),
  openai: keyFormat("sk-", "[A-Za-z0-9_-]{10,}"),
  xai: keyFormat("xai-", "[A-Za-z0-9_-]+"),
  // GitHub's sign-in shapes: the app's own OAuth sign-in (gho_), a user's
  // app sign-in (ghu_), a server's (ghs_), a refresh (ghr_), a personal one.
  github: keyFormat("gh[opusr]_", "[A-Za-z0-9]+"),
  githubPat: keyFormat("github_pat_", "[A-Za-z0-9_]+"),
  gitlab: keyFormat("glpat-", "[A-Za-z0-9_-]+"),
  // An Atlassian API token, Bitbucket's sign-in.
  atlassian: keyFormat("ATATT", "[A-Za-z0-9_=-]+"),
  // The type is optional: PKCS #8, which cloud consoles and openssl genpkey write, names none.
  privateKey: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  awsKeyId: keyFormat("AKIA", String.raw`[0-9A-Z]{16}\b`),
  slack: keyFormat("xox[abprs]-", "[A-Za-z0-9-]+"),
  // Google's OAuth client secret, which a person may bring to the Google
  // integration (docs/secrets.md).
  googleClientSecret: keyFormat("GOCSPX-", "[A-Za-z0-9_-]+"),
  // A Google API key is always AIza and 35 more characters; the exact length
  // keeps a word that only starts with AIza readable.
  googleApiKey: keyFormat("AIza", "[A-Za-z0-9_-]{35}(?![A-Za-z0-9_-])"),
} as const;
