import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { partFunctions, type SwiftFunction, swiftDeclarations, UI_TESTS } from "./affected-phone.ts";
import { phoneFileOwners } from "./phone-part-owners.ts";

// A file's owners are the parts whose journeys can break when it changes. Every-part ownership is kept for the launch
// path (scripts/phone-part-owners.ts), so this check is what stops a file taken off it from losing a part that drives
// it: a part whose journey names an accessibility identifier the file declares must own the file. Identifiers built
// at run time, labels and a caller's identifier passed into a view are not read, so it finds gaps, never proves none.

/** The string literals each part's journey code holds, from the declarations partFunctions says it runs. */
export function journeyStrings(tests: ReadonlyMap<string, string>): Map<string, Set<string>> | undefined {
  const declarations: SwiftFunction[] = [];
  for (const text of tests.values()) {
    const parsed = swiftDeclarations(text);
    if (!parsed) return undefined;
    declarations.push(...parsed);
  }
  const bodies = new Map<string, string[]>();
  for (const each of declarations) bodies.set(each.name, [...bodies.get(each.name) ?? [], each.body]);
  const strings = new Map<string, Set<string>>();
  for (const [part, names] of partFunctions(declarations)) {
    const held = new Set<string>();
    for (const name of names) for (const body of bodies.get(name) ?? [])
      for (const literal of body.matchAll(/"((?:[^"\\\n])+)"/g)) held.add(literal[1]!);
    strings.set(part, held);
  }
  return strings;
}

/** The literal accessibility identifiers a production Swift file declares. */
export const declaredIdentifiers = (source: string) =>
  [...new Set([...source.matchAll(/\.accessibilityIdentifier\(\s*"((?:[^"\\\n])+)"\s*\)/g)].map((each) => each[1]!))];

export type OwnerGap = { path: string; parts: string[]; identifiers: string[] };

/** Each production file whose identifiers a part's journey names while the part does not own the file. */
export function ownerGaps(
  files: ReadonlyMap<string, string>,
  strings: ReadonlyMap<string, ReadonlySet<string>>,
  owners: (path: string) => readonly string[] = phoneFileOwners,
): OwnerGap[] {
  const gaps: OwnerGap[] = [];
  for (const [path, source] of files) {
    const declared = declaredIdentifiers(source);
    const owning = new Set(owners(path));
    const named = [...strings].filter(([part, held]) => !owning.has(part) && declared.some((id) => held.has(id)));
    if (!named.length) continue;
    gaps.push({ path, parts: named.map(([part]) => part),
      identifiers: declared.filter((id) => named.some(([, held]) => held.has(id))) });
  }
  return gaps;
}

const PRODUCTION = /^ios\/.*\.swift$/;
const TEST_CODE = /\/(?:InfinitaryUITests|InfinitaryTests|Tests)\//;

/** The repository's UI test files and production Swift files, as `git ls-files` lists them under `root`. */
export function phoneSwiftFiles(root: string): { tests: Map<string, string>; production: Map<string, string> } {
  const paths = execFileSync("git", ["ls-files", "-z", "--", "ios/"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean);
  const read = (path: string) => [path, readFileSync(resolve(root, path), "utf8")] as const;
  return {
    tests: new Map(paths.filter((path) => path.startsWith(UI_TESTS) && path.endsWith(".swift")).map(read)),
    production: new Map(paths.filter((path) => PRODUCTION.test(path) && !TEST_CODE.test(path)).map(read)),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { tests, production } = phoneSwiftFiles(fileURLToPath(new URL("..", import.meta.url)));
  const strings = journeyStrings(tests);
  if (!strings) { console.error("The phone UI tests could not be read to check their files' owners."); process.exitCode = 1; }
  else for (const gap of ownerGaps(production, strings)) {
    console.error(`${gap.path} needs the parts whose journeys name ${gap.identifiers.join(", ")}: ${gap.parts.join(", ")} (scripts/phone-part-owners.ts).`);
    process.exitCode = 1;
  }
}
