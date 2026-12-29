import { ANDROID_PARTS, type AndroidPartRow, journeyReach } from "./android-test-plan.ts";
import { PHONE_CARD_CATALOG } from "./phone-card-modules.ts";
import { catalogFileLines, changedMessages, changedSides, hostCalls, hostLines, quietLine } from "./words-diff.ts";

/**
 * Which journey parts a regenerated Android words file reaches (docs/testing.md, "The Android check on request"), as
 * the iPhone chooser reads its own (INF-6223's answer, the captain's "Run only the phone parts that read a changed
 * word"): the catalog's Kotlin messages and their fills, which scripts/generate-messages.ts writes, and the card and
 * panel hosts scripts/generate-phone-cards.ts bundles, with the card catalog file both read the whole catalog from. A
 * change to one reaches what a change to each file calling a changed message reaches: for the catalog file, each host
 * whose own code calls one, and a host's change reaches its own reach only when the host's code calls one. A message the app finds only by a name it reads at run time reaches no part here; the
 * release check runs every part.
 */
export const ANDROID_MESSAGES = "android/kit/src/main/kotlin/com/getinfinitary/kit/PhoneMessages.generated.kt";
export const ANDROID_MESSAGE_FILLS = "android/kit/src/main/resources/com/getinfinitary/kit/PhoneMessageFills.generated.tsv";
const ANDROID_HOSTS = /^android\/app\/src\/main\/assets\/cards\/\w+Host\.generated\.js$/;
/** The catalog file beside the hosts (INF-16784's part 2). */
export const ANDROID_CATALOG = `android/app/src/main/assets/cards/${PHONE_CARD_CATALOG}`;

export const androidWordsFile = (path: string) =>
  path === ANDROID_MESSAGES || path === ANDROID_MESSAGE_FILLS || path === ANDROID_CATALOG || ANDROID_HOSTS.test(path);

/** A source file the reader searches for calls: the app's and its tests' Kotlin and Java. */
export const androidSource = (path: string) => path.startsWith("android/") && /\.(kt|java)$/.test(path) && path !== ANDROID_MESSAGES;

/** The message each changed line of an Android words file words. */
function wordsLines(path: string, text: string, changed: readonly number[]): (string | undefined)[] {
  if (ANDROID_HOSTS.test(path)) return hostLines(text, changed);
  if (path === ANDROID_CATALOG) return catalogFileLines(text, changed);
  const lines = text.split("\n");
  return changed.map((line) => {
    const raw = lines[line - 1] ?? "";
    if (path === ANDROID_MESSAGE_FILLS) return raw === "" ? "" : /^([\w$]+)\t/.exec(raw)?.[1];
    const at = raw.trim();
    if (quietLine(at)) return "";
    return /^fun `?([\w$]+)`?\(/.exec(at)?.[1];
  });
}

/**
 * The message names a source may call: each member it calls or refers to (`PhoneMessages::name`) through `PhoneMessages`
 * or an import's other name for it, and each word it writes as a whole string, as a lookup by name would. Undefined when
 * it names `PhoneMessages` any other way, such as passing the object along or reading its class (`PhoneMessages::class`),
 * which can reach any message, so this reader cannot follow it.
 */
export function namesCalled(text: string): Set<string> | undefined {
  const names = ["PhoneMessages", ...[...text.matchAll(/^import\s+com\.getinfinitary\.kit\.PhoneMessages\s+as\s+(\w+)/gm)].map((each) => each[1]!)];
  const holder = `(?:${names.join("|")})`;
  const rest = text.replace(/^import\s+com\.getinfinitary\.kit\.PhoneMessages\b.*$/gm, "");
  const member = new RegExp(`\\b${holder}\\s*(?:\\.|::(?!\\s*class\\b))\\s*\`?([\\w$]+)\`?`, "g");
  // Prose in a comment may name the object; a call written in one still counts below.
  const code = rest.split("\n").filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line)).join("\n");
  if (new RegExp(`\\b${holder}\\b`).test(code.replace(member, ""))) return undefined;
  return new Set([...rest.matchAll(member), ...rest.matchAll(/"([\w$]+)"/g)].map((each) => each[1]!));
}

/**
 * The parts a change to an Android words file reaches. `diff` is the file's zero-context diff, `after` the file as the
 * change leaves it, `sources` the text of every file `androidSource` names and `hosts` each host's text as the change
 * leaves it (catalogHosts), which the catalog file's messages are called from. Undefined when the change cannot be
 * placed, so the file keeps its own reach: an unreadable diff, a line naming no message, a host whose code calls a
 * changed message, a catalog file with no host read, or a source naming `PhoneMessages` in a way this reader cannot
 * follow.
 */
export function androidWordsReach(
  diff: string | undefined,
  after: string | undefined,
  sources: ReadonlyMap<string, string>,
  path: string,
  hosts: ReadonlyMap<string, string> = new Map(),
  parts: readonly AndroidPartRow[] = ANDROID_PARTS,
): string[] | undefined {
  const sides = changedSides(diff, after, path);
  const messages = sides && changedMessages(sides, (text, lines) => wordsLines(path, text, lines));
  if (!sides || !messages) return undefined;
  if (!messages.size) return [];
  if (ANDROID_HOSTS.test(path)) return sides.some((side) => hostCalls(side.text, messages)) ? undefined : [];
  if (path === ANDROID_CATALOG) {
    if (!hosts.size) return undefined;
    return journeyReach([...hosts].filter(([, text]) => hostCalls(text, messages)).map(([host]) => host), parts).parts;
  }
  const callers: string[] = [];
  for (const [file, text] of sources) {
    const called = namesCalled(text);
    if (called === undefined) return undefined;
    if ([...messages].some((message) => called.has(message))) callers.push(file);
  }
  return journeyReach(callers, parts).parts;
}
