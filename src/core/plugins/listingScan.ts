import { KEY_FORMATS } from "@shared/keyFormats";
import { PUBLISHED_HOME_PATHS } from "@shared/privateDetails";
import type { TreeRefusal } from "./installTree";

/**
 * What a public listing refuses beyond what the app can add: a key or a
 * home-folder path left in a file, which everyone could then read, and no
 * licence, without which nobody may use it. A find names its file and line,
 * never its words, since the answer is printed in a public log.
 */

/**
 * Keys by their known formats. A private key counts from its first line
 * alone, so a key cut short or saved without its type is found too.
 */
const { privateKey: _whole, ...SERVICE_KEYS } = KEY_FORMATS;
const KEYS: readonly RegExp[] = [
  ...Object.values(SERVICE_KEYS),
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/g,
];

const LICENCE_FILE = /^(?:licen[cs]e|copying)(?:\.(?:md|txt))?$/i;

export type ScannedFile = { path: string; bytes: Buffer };

export function scanForListing(
  files: readonly ScannedFile[],
  kind: "panel" | "runbook",
): TreeRefusal[] {
  const found: TreeRefusal[] = [];
  for (const { path, bytes } of files) {
    const text = bytes.toString("utf8");
    const key = firstLine(text, KEYS);
    if (key)
      found.push({
        refusal: `line ${key} holds what reads as a secret key.`,
        file: path,
        fix: "Take it out, and replace that key where it was issued: the repository's history still holds it.",
      });
    // A picture's bytes can spell the three characters of a short path by chance.
    const home = firstLine(text, [
      ...PUBLISHED_HOME_PATHS.named,
      ...(bytes.includes(0) ? [] : PUBLISHED_HOME_PATHS.short),
    ]);
    if (home)
      found.push({
        refusal: `line ${home} holds a path in someone's home folder.`,
        file: path,
        fix: "Write the path without the home folder, or leave it out.",
      });
  }
  const licences = files.filter((file) => LICENCE_FILE.test(file.path));
  const filled = licences.some((file) => file.bytes.toString("utf8").trim());
  if (!filled) {
    const name = licences[0]?.path ?? (kind === "runbook" ? "LICENSE.txt" : "LICENSE");
    found.push({
      refusal: licences[0] ? `${name} is empty.` : "it has no licence file.",
      file: name,
      fix: `Put its licence's whole text in ${name} at the top of its folder.`,
    });
  }
  return found;
}

/** The line of the first match of any pattern, counted from 1. */
function firstLine(text: string, patterns: readonly RegExp[]): number | undefined {
  const starts = patterns.flatMap((pattern) => {
    const at = text.search(pattern);
    return at < 0 ? [] : [at];
  });
  if (starts.length === 0) return undefined;
  return text.slice(0, Math.min(...starts)).split("\n").length;
}
