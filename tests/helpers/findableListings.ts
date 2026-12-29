import { createHash } from "node:crypto";
import type { Listing } from "@shared/listings";

/**
 * A public list as long as asked, for what must hold at thousands of items:
 * names people would give, one author for about three items, one to four
 * versions listed in the order of their days, in the order the registry
 * writes its index (by id). The same length is always the same list.
 */

const SUBJECTS =
  "receipt standup changelog trip release test interview bill reading garden focus weather build clock budget meeting inbox invoice travel recipe workout habit sleep stock crypto news podcast video photo music diary contract tax rent grocery".split(
    " ",
  );
const PURPOSES =
  "filer notes writer planner checklist finder prep checker digest log timer strip watch clocks countdown list tracker board helper report".split(
    " ",
  );
const STYLES =
  "daily weekly quiet tiny family team night morning simple shared travel studio field home early late open plain quick slow small big garden city island winter summer spring autumn".split(
    " ",
  );
const LINES = [
  "Files receipts from your inbox into a spreadsheet you name.",
  "Turns merged changes into release notes in your own voice.",
  "Compares routes and stays for your dates, with prices.",
  "Your newest builds, with the ones that need a look first.",
  "Days left until the next release, and what still blocks it.",
];
const PEOPLE = ["sam", "ana", "mira", "jonas", "alex", "tess", "li-wen"];
const DAY_MS = 24 * 60 * 60 * 1000;
const FIRST_DAY = Date.UTC(2025, 0, 1);

const hex = (text: string) => createHash("sha1").update(text).digest("hex");
const number = (text: string) => Number.parseInt(hex(text).slice(0, 8), 16);
const day = (at: number) => new Date(FIRST_DAY + at * DAY_MS).toISOString().slice(0, 10);

export function findableListings(count: number): Listing[] {
  if (count > SUBJECTS.length * PURPOSES.length * (STYLES.length + 1))
    throw new Error("these words make no more names than that");
  return Array.from({ length: count }, (_, at): Listing => {
    const round = Math.floor(at / SUBJECTS.length);
    const subject = at % SUBJECTS.length;
    const style = STYLES[Math.floor(round / PURPOSES.length) - 1];
    const words = [
      ...(style ? [style] : []),
      SUBJECTS[subject],
      PURPOSES[(subject * 7 + round) % PURPOSES.length],
    ].join(" ");
    const id = words.replaceAll(" ", "-");
    const maker = number(`maker ${at}`) % Math.ceil(count / 3);
    const author = `${PEOPLE[maker % PEOPLE.length]}-${hex(String(maker)).slice(0, 4)}`;
    const kind = at % 3 === 0 ? "panel" : "runbook";
    const first = number(`first ${at}`) % 600;
    return {
      id,
      kind,
      name: `${words[0]?.toUpperCase()}${words.slice(1)}`,
      description: LINES[at % LINES.length] as string,
      author,
      repository: `https://github.com/${author}/${id}`,
      repositoryId: 700_000_000 + at,
      ...(at % 2 ? { folder: `${kind}s/${id}` } : {}),
      license: "MIT",
      versions: Array.from({ length: 1 + (at % 4) }, (_, version) => ({
        version: `1.${version}.0`,
        commit: hex(`${at}.${version}`),
        listedOn: day(first + version * 30),
      })),
    };
  }).sort((a, b) => (a.id < b.id ? -1 : 1));
}
