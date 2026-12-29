/**
 * How the iPhone and Android choosers read which catalog messages a change to a generated words file changed
 * (docs/testing.md, "The phone check on request" and "The Android check on request"). Both apps bundle the same card
 * and panel hosts and card catalog file, so one reader serves both; each chooser then keeps the parts whose own code
 * calls a changed message.
 */

export type Hunk = { oldStart: number; removed: string[]; newStart: number; added: number };

/** Each file's hunks in a zero-context diff, by the path it had: its new one, or its old one when removed. */
export function diffHunks(diff: string): Map<string, Hunk[]> {
  const files = new Map<string, Hunk[]>();
  let hunks: Hunk[] | undefined;
  let hunk: Hunk | undefined;
  let removedFrom = "";
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) { hunks = undefined; hunk = undefined; continue; }
    if (!hunk && line.startsWith("--- ")) { removedFrom = line.slice(4).replace(/^a\//, ""); continue; }
    if (!hunk && line.startsWith("+++ ")) {
      const path = line.slice(4);
      hunks = [];
      files.set(path === "/dev/null" ? removedFrom : path.replace(/^b\//, ""), hunks);
      continue;
    }
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (header && hunks) {
      // With no added lines, the new side names the line the removed ones followed.
      const added = header[3] === undefined ? 1 : Number(header[3]);
      hunk = { oldStart: Number(header[1]), removed: [], newStart: Number(header[2]) + (added === 0 ? 1 : 0), added };
      hunks.push(hunk);
      continue;
    }
    if (hunk && line.startsWith("-")) hunk.removed.push(line.slice(1));
  }
  return files;
}

/** The file as it stood before the change, from the file after it and its zero-context hunks. */
export function before(after: string | undefined, hunks: Hunk[]): string {
  const lines = after === undefined || after === "" ? [] : after.split("\n");
  // Whole blocks are joined, never spread into a call: a rewritten bundle's hunk can hold over a hundred thousand
  // lines, more arguments than a call takes.
  const blocks: string[][] = [];
  let next = 0;
  for (const hunk of [...hunks].sort((a, b) => a.newStart - b.newStart)) {
    blocks.push(lines.slice(next, hunk.newStart - 1), hunk.removed);
    next = hunk.newStart - 1 + hunk.added;
  }
  return [...blocks, lines.slice(next)].flat().join("\n");
}

/** A side of a file's change: its text, and the 1-based lines the change added to it or removed from it. */
export type ChangedSide = { text: string; lines: number[] };

/** The file after the change with its added lines, then before it with its removed ones; undefined when unreadable. */
export function changedSides(diff: string | undefined, after: string | undefined, path: string): ChangedSide[] | undefined {
  const hunks = diff === undefined ? undefined : diffHunks(diff).get(path);
  if (!hunks || after === undefined) return undefined;
  return [
    { text: after, lines: hunks.flatMap((hunk) => Array.from({ length: hunk.added }, (_, at) => hunk.newStart + at)) },
    { text: before(after, hunks), lines: hunks.flatMap((hunk) => hunk.removed.map((_, at) => hunk.oldStart + at)) },
  ];
}

/**
 * The messages a change's lines word, from a reader answering each changed line's message, "" for a blank or comment
 * line and undefined for a line naming none; undefined when any line names none.
 */
export function changedMessages(
  sides: readonly ChangedSide[],
  lineMessages: (text: string, lines: readonly number[]) => (string | undefined)[],
): Set<string> | undefined {
  const messages = new Set<string>();
  for (const side of sides) for (const message of lineMessages(side.text, side.lines)) {
    if (message === undefined) return undefined;
    if (message) messages.add(message);
  }
  return messages;
}

/** A blank or comment line of any words file. */
export const quietLine = (line: string) => !line || /^(\/\/|\/\*|<!--)/.test(line);

/** A host's top-level declarations by their 1-based lines, a statement outside any named "". */
function hostDeclarations(lines: readonly string[]) {
  const declarations: { name: string; start: number; end: number }[] = [];
  for (const [at, line] of lines.entries()) {
    const name = /^ {2}(?:async\s+)?(?:function\*?|const|let|var|class)\s+([\w$]+)/.exec(line)?.[1];
    if (name) declarations.push({ name, start: at + 1, end: at + 1 });
    // A closing line ends the declaration before it; any other top-level statement belongs to none.
    else if (declarations.length && /^ {2}[}\])]/.test(line)) declarations.at(-1)!.end = at + 1;
    else if (/^ {0,2}\S/.test(line)) declarations.push({ name: "", start: at + 1, end: at + 1 });
  }
  return declarations;
}
const CATALOG_TABLES = ["MESSAGES", "MESSAGE_FILLS"];

/**
 * The message each changed line of a card or panel host (scripts/generate-phone-cards.ts) words: a line in a message's
 * function, or in a catalog table's entry for one.
 */
export const hostLines = (text: string, changed: readonly number[]) => bundleLines(text, changed, CATALOG_TABLES);

/**
 * The same for the card catalog file beside the hosts (PHONE_CARD_CATALOG), whose export, the namespace of every
 * message, lists one name per line as the tables do.
 */
export const catalogFileLines = (text: string, changed: readonly number[]) =>
  bundleLines(text, changed, [...CATALOG_TABLES, "messages_generated"]);

function bundleLines(text: string, changed: readonly number[], tables: readonly string[]): (string | undefined)[] {
  const lines = text.split("\n");
  const host = hostDeclarations(lines);
  const catalog = new Set(host.filter((each) => each.name === "MESSAGES")
    .flatMap((each) => lines.slice(each.start, each.end).map((line) => /^ {4}([\w$]+),?$/.exec(line)?.[1] ?? "")));
  return changed.map((line) => {
    const at = lines[line - 1]?.trim() ?? "";
    if (quietLine(at)) return "";
    const around = host.findLast((each) => each.start <= line);
    if (!around || around.end < line) return undefined;
    if (tables.includes(around.name)) return /^"?([\w$]+)"?(?:[,:]|$)/.exec(at)?.[1];
    return catalog.has(around.name) ? around.name : undefined;
  });
}

/** Whether a host's own code calls one of the messages: a name outside its function and the catalog's tables. */
export function hostCalls(text: string, messages: ReadonlySet<string>): boolean {
  const lines = text.split("\n");
  const skip = hostDeclarations(lines).filter((each) => messages.has(each.name) || CATALOG_TABLES.includes(each.name));
  const word = new RegExp(`(?<![\\w$])(?:${[...messages].map((name) => name.replaceAll("$", "\\$")).join("|")})(?![\\w$])`);
  return lines.some((line, at) => word.test(line) && !skip.some((each) => each.start <= at + 1 && each.end >= at + 1));
}
