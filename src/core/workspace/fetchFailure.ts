import type { FetchFailure, StatusFailure } from "@shared/folderRefresh";
import { keptText } from "../keptRecord";

/** How long git's kept line may be: enough for a ref, a lock's path and git's reason. */
const SAID_CHARS = 240;

/**
 * How a `git fetch` failed, from the fields `runGitProcess` sets on its
 * failure: `killed` once the time limit stopped it, and git's exit `code`,
 * which is 1 when the fetch could not write or prune a ref and 128 when git
 * could not fetch at all (`FetchFailure`).
 */
export function fetchFailureKind(caught: unknown): FetchFailure["kind"] {
  const failure = caught as { killed?: unknown; code?: unknown } | undefined;
  if (failure?.killed === true) return "timeout";
  if (failure?.code === 1) return "ref-update";
  if (failure?.code === 128) return "transport";
  return "other";
}

/**
 * A failed fetch as it may be kept on a task's record and served in a brief
 * (INF-14571): its kind, and git's own line, which can name the address with
 * a sign-in or a token in it, so both are taken out first. A git that said
 * nothing, as one the time limit stopped often has, keeps the kind alone.
 */
export function fetchFailure(caught: unknown): FetchFailure {
  const kind = fetchFailureKind(caught);
  const said = gitSaid(caught, kind === "other");
  return said ? { kind, said } : { kind };
}

/**
 * How `git status` failed on a project's folder (INF-14995), kept and served
 * as a fetch's line is: git's own line, or why git could not start, with any
 * sign-in in an address taken out.
 */
export function statusFailure(caught: unknown): StatusFailure {
  const said = gitSaid(caught, true);
  return said ? { said } : {};
}

/**
 * What the host said while it refused a push, from the lines git marks `remote:`, with any
 * sign-in taken out, or nothing when it said nothing. Git's own error line for such a push
 * says only that some refs failed, and where to.
 */
export function hostSaid(caught: unknown): string {
  const stderr = (caught as { stderr?: unknown } | undefined)?.stderr;
  const lines = (typeof stderr === "string" ? stderr : "")
    .split("\n")
    .flatMap((line) => /^remote:(.*)/.exec(line.trim())?.[1]?.trim() || []);
  return keptText(withoutSignIn(lines.join(" ")), SAID_CHARS);
}

/**
 * Git's own first error line from a failure `runGitProcess` rejected with,
 * or the reason SSH gave just before git's closing line for it, cut to
 * `SAID_CHARS` once any sign-in is taken out. With `ownWords`, the failure's
 * own message stands in when git wrote nothing, as when git could not start.
 */
function gitSaid(caught: unknown, ownWords: boolean): string {
  const failure = caught as { stderr?: unknown; message?: unknown } | undefined;
  const lines = (text: unknown) =>
    (typeof text === "string" ? text : "")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
  const stderr = lines(failure?.stderr);
  // A git that ran and said nothing fails with "Command failed: <its command>", which says nothing more.
  // i18n-exempt: Node's own words for a failed command, matched and never shown
  const own = lines(failure?.message).find((line) => !line.startsWith("Command failed:"));
  const first = stderr.findIndex((each) => /^(fatal|error):/.test(each));
  // Over SSH git always closes with this line, and SSH's own reason, such as a refused key or an
  // unknown host key, is the last line SSH or the host wrote before it.
  // i18n-exempt: git's own closing line for a failed remote program, matched and never shown
  const closing =
    first > 0 && /^fatal: Could not read from remote repository\./.test(stderr[first] ?? "");
  const line =
    (closing ? stderr[first - 1] : stderr[first]) ?? stderr[0] ?? (ownWords ? own : undefined);
  return line ? keptText(withoutSignIn(line), SAID_CHARS) : "";
}

/**
 * `text` with the sign-in of every address in it taken out: everything after
 * a URL's scheme up to the last `@` before a space, since a password git
 * echoes as given may hold a slash or a quote, and everything before the
 * last `@` ahead of the host in git's `user@host:path` form.
 */
function withoutSignIn(text: string): string {
  return text
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/)\S*@/gi, "$1")
    .replace(/(?<![^\s'"(])[^\s'"(]\S*@(?=[a-z0-9.-]+:)/gi, "");
}
