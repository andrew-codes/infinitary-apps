import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { PHONE_MESSAGES_PATH } from "./generate-messages.ts";
import { catalogHosts, HOST_MODULES, hostCodeReach, PHONE_CARD_CATALOG } from "./phone-card-modules.ts";
import { holdsPhoneFiles, phoneVersion, writtenPhoneFiles } from "./phone-files.ts";
import { PACKAGE_TEST_FIXTURES, PART_OWNERS, phoneFileOwners, SHARED_FILE_OWNERS } from "./phone-part-owners.ts";
import { bridgeValues, workedOutHosts } from "./phone-worked-out.ts";
import { commentOnly } from "./source-comments.ts";
import { before, catalogFileLines, changedMessages, changedSides, diffHunks, hostCalls, hostLines, quietLine } from "./words-diff.ts";
import {
  dealPhonePasses, PHONE_CORE_PARTS, PHONE_DEVICES, PHONE_JOURNEY, PHONE_PART_TIMES, PHONE_PARTS, type PhoneDealtJob, type PhoneDevice,
  type PhoneJob, type PhonePassTimes, partDevices, partIdentifier, partTimes, PHONE_STORE_TEST, phonePassName, phonePasses,
  phoneToolEntry, readPhonePasses,
} from "./phone-test-plan.ts";

export { partTimes };
export { before, diffHunks, type Hunk } from "./words-diff.ts";

// INF-79 / INF-136: the captain requested the native gate on phone/shared-contract PRs.
// Include the captain's approved gate setup inputs, not broad shared/core/package changes.
const INPUTS = [
  "ios/", "scripts/generate-phone-cards.ts", "scripts/generate-phone-contract.ts", "scripts/phone-contract-shapes.ts",
  ".github/workflows/phone.yml", "scripts/test-phone.ts", "tests/helpers/phoneHome.ts", "tests/helpers/phoneKeyboard.ts",
  "scripts/phone-checks.ts", "scripts/phone-failure-logs.ts", "scripts/phone-activity.ts", "scripts/phone-simulator.ts",
  // INF-1645: the one Xcode and iOS simulator every Mac's phone check uses.
  "scripts/phone-pin.json",
  // Writes the phone's generated files, which the chooser compares between two versions.
  "scripts/phone-files.ts",
  ".github/actions/phone-files/action.yml",
  // INF-1596: the sweep of earlier runs' simulators and scratch folders at the gate's start.
  "scripts/phone-leftovers.ts",
  // INF-5387 piece 1: the deadline of every command the gate runs.
  "scripts/phone-deadlines.ts",
  // INF-19681: the line a part that passed too near its time limit fails at on a branch's request.
  "scripts/near-limit.ts",
  // INF-6039's plan, part 1: the build a check's first job shares with its other jobs, and the gate's check of it.
  "scripts/phone-build.ts",
  // Outside issue #1308: the gate's check that every required @rpath load of the built app reaches a file in it.
  "scripts/phone-bundle-loads.ts",
  // INF-1066: native geometry generation and the scene journey's real home fixture.
  "scripts/generate-phone-scene.ts", "tests/helpers/phoneScene.ts", "scripts/phone-recording.ts",
  "tests/helpers/phoneLogs.ts", "tests/helpers/phoneStacks.ts", "tests/helpers/phoneWebContent.ts",
  // INF-1936 / INF-2185: edits to the runner's diagnostics must select their simulator consumer too.
  "scripts/phone-guest-observer.ts", "tests/helpers/phoneWebStacks.ts", "tests/helpers/phoneGuestLaunches.ts",
  "tests/helpers/phoneLauncherLog.ts", "tests/helpers/phoneLookupWait.ts", "tests/helpers/phoneProxyLaunches.ts",
  // INF-662: each device's own test home in the one build's test plan.
  "scripts/phone-test-plan.ts",
  // INF-1242: the rest of what the launcher loads on every part - the Photos wait, the failure timers and load clock,
  // the scratch folders, the module runner, the CI-mode and heavy-run guards and the Duo's hinge helper - and what it
  // reads: each part's recorded work, the hinge helper's source, the Face ID helper's source (INF-7013) and the library
  // photo a part chooses (test-phone.ts's LIBRARY_PHOTO). tests/phone-ci.test.ts holds every module the launcher loads
  // to this list.
  "tests/helpers/phonePhotos.ts", "tests/helpers/budgets.ts", "tests/helpers/loadClock.ts", "tests/helpers/scratchDirs.ts",
  "tests/helpers/runScratchFolders.ts", "scripts/moduleRunner.ts", "scripts/checks-mode.ts", "scripts/heavy-run-place.ts",
  "scripts/phone-hinge.ts", "scripts/phone-hinge.m", "scripts/phone-face-id.m", "scripts/phone-work.json",
  "release-notes/pictures/activity-settles-setting-runs-light.png",
  // INF-4241 piece 3: the recorded part times the gate shares a device's parts out by.
  "scripts/phone-part-times.json",
  // INF-2625: the phone check's test home answers the phone's crewmates and first mate through the journey stand-in,
  // its crew scripts, its models.json and the request readers it answers by.
  "tests/e2e/mockProvider.ts", "tests/e2e/crewScripts.ts", "tests/e2e/mockModels.ts", "tests/e2e/providerRequest.ts",
  // INF-2928 piece 3: the test home's Backlog row for a long press and a swipe, and the talk parts' task and its tags.
  "tests/helpers/phoneRowMoves.ts",
  // A fixture-only change must select the task-list update checks.
  "tests/helpers/phoneTaskFixtures.ts",
  // INF-1242: the test home's Google sign-in stand-in.
  "tests/helpers/phoneGoogle.ts",
  // INF-3563: the script the phone's Settings pages are built by, and the test home's accounts, rules and usage.
  "scripts/generate-phone-settings.ts", "tests/helpers/phoneSettings.ts",
  // INF-3830 piece 2: the test home's fixture panel and the controls the Panels part asks of it.
  "tests/helpers/phonePanels.ts", "tests/fixtures/phone-panels/phone-tally/", "tests/fixtures/phone-panels/phone-shy/",
  // The panels-folded part's stand-in panels, whose headers the phone shows collapsed (INF-19387).
  "tests/fixtures/phone-panels/phone-survey/", "tests/fixtures/phone-panels/phone-runners/",
  // The panels-files part's fixture panel, which keeps a file for the phone to show.
  "tests/fixtures/panel-files/reports/",
  // INF-4207 piece 9: the test home's computer that keeps a copy, which the take-over part asks to take over.
  "tests/helpers/phoneTakeOver.ts",
  // INF-4794: the test home's stand-in push relay, which the push part's pushes pass through.
  "tests/helpers/phonePushRelay.ts",
  // INF-5265: the homes part's second computer, which the test home starts in a process of its own.
  "tests/helpers/phoneSecondHome.ts", "tests/helpers/phoneSecondHomeProcess.ts",
  // INF-5608's plan, piece 2: the cards-carried part's card and what reached the computer from its choice.
  "tests/helpers/phoneCarried.ts",
  // INF-7521's plan, parts 2 and 3: the sent-rows part's pictures and pastes, and the gate on each picture's read.
  "tests/helpers/phoneSentRows.ts",
  // The call part's stand-in voice and the live voice model its computer has picked.
  "tests/helpers/phoneCall.ts", "tests/helpers/liveVoiceHome.ts", "src/core/call/voiceStandIn.ts",
  "tests/e2e/scenarios/callFinished.ts",
  // INF-2820 piece 2: the project-filter part's three projects.
  "tests/helpers/phoneProjectFilter.ts",
  // INF-7399: the new cards "N new" walks and the switch that refuses their sightings.
  "tests/helpers/phoneNewCards.ts",
  // The typeface the test home holds to keep a body undrawn, in the swipe part's late cards and the new cards walk.
  "tests/helpers/phoneLateFontCards.ts",
  // INF-6865: the cards-revised-scroll part's long card, revised in place.
  "tests/helpers/phoneRevisedCard.ts",
  // INF-18817: the same part's approval card, which a waiting call joins while it is read.
  "tests/helpers/phoneApprovalCard.ts",
  "tests/helpers/phoneSwipeFixture.ts",
  // INF-7472: the scene-drift part's crew and cards.
  "tests/helpers/phoneSceneDrift.ts",
  // INF-6476: the test home's removal, which many parts start from and the weak-link part's removal check reads.
  "tests/helpers/phoneRemove.ts",
  // What the test home's core reads from its process.
  "tests/helpers/phoneHomeEnv.ts",
] as const;
// INF-827 (the captain's "skip changes to unused setup"): the device gates never run this
// chooser or scripts/phone-test-home.ts, so they are not inputs. The chooser runs before the
// gates and is checked on Linux by its own unit tests; the test home is for local work only.
// INF-524: the device gates' virtual Mac path, used only while PHONE_VIRTUAL_MAC switches it on.
const VIRTUAL_MAC = ["scripts/virtual-mac/phone.sh", "scripts/virtual-mac/phone-job.sh", "scripts/virtual-mac/vm.sh"] as const;

// INF-496: the phone and the computer come from the same pull request, so a new contract
// version number (a first-number change included) reaches the phone only as this one line.
// docs/contract.json alone is not an input; its other effects arrive as other lines here.
export const GENERATED_CONTRACT = "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneContract.generated.swift";
const VERSION_LINE = /^[+-]\s*public static let version = /;

/** True when a zero-context diff of the generated file changes only its version line. */
export function versionOnly(diff: string | undefined): boolean {
  if (diff === undefined) return false;
  const changed = diff.split("\n").filter((line) => /^[+-]/.test(line) && !/^(\+\+\+|---) /.test(line));
  return changed.length > 0 && changed.every((line) => VERSION_LINE.test(line));
}

const matches = (inputs: readonly string[], path: string) =>
  inputs.some((input) => input.endsWith("/") ? path.startsWith(input) : path === input);

export function phoneDecision(
  paths: readonly string[] | undefined,
  generatedDiff?: string,
  { virtualMac = false }: { virtualMac?: boolean } = {},
): { run: boolean; reasons: string[] } {
  if (!paths) return { run: true, reasons: ["The change could not be read; run the native gate."] };
  const inputs = virtualMac ? [...INPUTS, ...VIRTUAL_MAC] : INPUTS;
  const reasons = paths.filter((path) =>
    path === GENERATED_CONTRACT && versionOnly(generatedDiff) ? false : matches(inputs, path));
  return { run: reasons.length > 0, reasons };
}

// INF-3379 (the captain's "Let the generated contract and card words files reach only the parts that read the
// changed entries"): every part owns these two generated files, but a change to one reaches only the files that
// read what it changed, and so only those files' owners.
export const GENERATED_CARD_WORDS = "ios/Infinitary/InfinitaryApp/PhoneCardWords.generated.swift";
export const GENERATED_ENTRIES = [GENERATED_CONTRACT, GENERATED_CARD_WORDS] as const;

type GeneratedMember = { type: string; names: string[]; isCase: boolean; start: number; end: number };
type GeneratedType = { name: string; start: number; end: number; members: GeneratedMember[] };
const MEMBER = /^\s*(?:(?:public|private|fileprivate|internal|static|nonisolated|@\w+)\s+)*(let|var|func|case|init|subscript|struct|enum|class|typealias)\b\s*(.*)$/;

/** The generated file's top-level types and their members, each by its 1-based lines; undefined for any shape this
 * reader does not know, such as a nested type or a line outside every type. */
export function generatedMembers(source: string): GeneratedType[] | undefined {
  const lines = blankSwift(source).split("\n");
  const types: GeneratedType[] = [];
  let depth = 0;
  let type: GeneratedType | undefined;
  for (const [at, line] of lines.entries()) {
    const number = at + 1;
    if (depth === 0 && line.trim()) {
      const header = /^(?:public\s+|internal\s+)?(?:enum|struct)\s+([A-Za-z_]\w*)\b[^{]*\{\s*$/.exec(line);
      if (!header) return undefined;
      type = { name: header[1]!, start: number, end: number, members: [] };
      types.push(type);
    } else if (depth === 1 && line.trim() && line.trim() !== "}") {
      const member = MEMBER.exec(line);
      if (!member) return undefined;
      const isCase = member[1] === "case";
      const names = isCase
        ? member[2]!.split(",").map((each) => /^`?([A-Za-z_]\w*)`?/.exec(each.trim())?.[1]).filter((name): name is string => Boolean(name))
        : [/^`?([A-Za-z_]\w*)`?/.exec(member[2]!)?.[1] ?? member[1]!];
      type!.members.push({ type: type!.name, names, isCase, start: number, end: number });
    } else if (depth >= 1 && type?.members.length && line.trim()) type.members.at(-1)!.end = number;
    for (const char of line) depth += "{[(".includes(char) ? 1 : "}])".includes(char) ? -1 : 0;
    if (depth < 0) return undefined;
    if (depth === 0 && type && line.includes("}")) { type.end = number; type = undefined; }
  }
  return depth === 0 ? types : undefined;
}

/**
 * The parts a change to a generated file reaches: the owners of each Swift file that reads a changed entry, where a
 * changed static member is read by a file naming both its type and its name, and a changed case or type by a file
 * naming the type or one of its cases. `diff` is the file's zero-context diff and `after` the file as the change
 * leaves it; `sources` maps every other Swift file to its text. Undefined when the change cannot be placed, so every
 * part keeps the file: an unreadable diff, an unknown shape, a line outside every type, or a reader nobody owns.
 */
export function generatedReach(
  diff: string | undefined, after: string | undefined, sources: ReadonlyMap<string, string>,
  generated: string,
): string[] | undefined {
  const hunks = diff === undefined ? undefined : diffHunks(diff).get(generated);
  if (!hunks || after === undefined) return undefined;
  const sides = [
    { text: after, lines: hunks.flatMap((hunk) => Array.from({ length: hunk.added }, (_, at) => hunk.newStart + at)) },
    { text: before(after, hunks), lines: hunks.flatMap((hunk) => hunk.removed.map((_, at) => hunk.oldStart + at)) },
  ];
  const members = new Map<string, Set<string>>();
  const types = new Map<string, Set<string>>();
  for (const side of sides) {
    const read = generatedMembers(side.text);
    if (!read) return undefined;
    const code = blankSwift(side.text).split("\n");
    const raw = blankSwift(side.text, true).split("\n");
    const changed: GeneratedMember[] = [];
    const wholeType = (type: GeneratedType) => {
      const cases = types.get(type.name) ?? new Set<string>();
      for (const member of type.members) if (member.isCase) for (const name of member.names) cases.add(name);
      types.set(type.name, cases);
    };
    for (const line of side.lines) {
      if (!code[line - 1]?.trim()) continue;
      const type = read.find((each) => each.start <= line && each.end >= line);
      if (!type) return undefined;
      const member = type.members.find((each) => each.start <= line && each.end >= line);
      if (!member || member.isCase) wholeType(type);
      else changed.push(member);
    }
    // A member that reads a changed member of the generated file changes with it.
    for (let grew = true; grew;) {
      grew = false;
      for (const type of read) for (const member of type.members) {
        if (member.isCase || changed.includes(member)) continue;
        const text = raw.slice(member.start - 1, member.end).join("\n");
        if (changed.some((each) => (each.type === type.name || new RegExp(`\\b${each.type}\\b`).test(text)) &&
          each.names.some((name) => new RegExp(`\\b${name}\\b`).test(text)))) { changed.push(member); grew = true; }
      }
    }
    for (const member of changed) {
      const names = members.get(member.type) ?? new Set<string>();
      for (const name of member.names) names.add(name);
      members.set(member.type, names);
    }
  }
  const reached = new Set<string>();
  for (const [path, text] of sources) {
    if (path === generated) continue;
    const code = blankSwift(text, true);
    const word = (name: string) => new RegExp(`\\b${name}\\b`).test(code);
    const reads = [...members].some(([type, names]) => word(type) && [...names].some(word)) ||
      [...types].some(([type, cases]) => word(type) || [...cases].some((name) => new RegExp(`\\.${name}\\b`).test(code)));
    if (!reads) continue;
    // The UI tests drive the app from outside and cannot read its types; an app-hosted test runs where partReach
    // runs its file.
    if (path.startsWith(UI_TESTS)) continue;
    const owners = hostedTest(path) ? appTestParts(path) : phoneFileOwners(path);
    if (!owners.length) return undefined;
    for (const part of owners) reached.add(part);
  }
  return [...reached];
}

// INF-6223's answer (the captain's "Run only the phone parts that read a changed word"): every part owns the phone's
// generated messages and their string files, and the card and panels parts own the card and panel hosts and the catalog
// file both read the whole catalog from; a change to them reaches only the parts whose code calls a changed message: the
// owners of each Swift file naming it through `PhoneMessages`, and a host's owners when the host's own code calls it. A
// message the phone words only from a saved fact, by its name at run time, reaches no part here; the release check runs
// every part.
const PHONE_STRINGS = /^ios\/Infinitary\/InfinitaryKit\/Sources\/InfinitaryKit\/Resources\/[\w-]+\.lproj\/Localizable\.strings(dict)?$/;
// The hosts scripts/generate-phone-cards.ts bundles.
const PHONE_HOSTS = /^ios\/Infinitary\/InfinitaryApp\/CardAssets\/\w+Host\.generated\.js$/;
/** The catalog file the generator writes beside the hosts: the catalog the hosts read (INF-16784's part 2). */
export const PHONE_CATALOG = `ios/Infinitary/InfinitaryApp/CardAssets/${PHONE_CARD_CATALOG}`;
/** A file scripts/generate-phone-cards.ts bundles, which reaches a part through a host's own code. */
const bundled = (path: string) => PHONE_HOSTS.test(path) || path === PHONE_CATALOG;
export const phoneWordsFile = (path: string) =>
  path === PHONE_MESSAGES_PATH || PHONE_STRINGS.test(path) || bundled(path);

/**
 * The message each changed line of a phone words file words, "" for a blank or comment line, undefined for a line
 * naming no message.
 */
function wordsLines(path: string, text: string, changed: readonly number[]): (string | undefined)[] {
  if (PHONE_HOSTS.test(path)) return hostLines(text, changed);
  if (path === PHONE_CATALOG) return catalogFileLines(text, changed);
  const lines = text.split("\n");
  return changed.map((line) => {
    const at = lines[line - 1]?.trim() ?? "";
    if (quietLine(at)) return "";
    if (path === PHONE_MESSAGES_PATH)
      return /^public static func `?(\w+)`?\(/.exec(at)?.[1] ?? /^"(\w+)": /.exec(at)?.[1];
    if (!path.endsWith("dict")) return /^"(\w+)" = /.exec(at)?.[1];
    // A plural message is the dictionary after its name, two spaces in.
    for (let each = line; each >= 1; each--) {
      const name = /^ {2}<key>(\w+)<\/key>$/.exec(lines[each - 1]!)?.[1];
      if (name) return name;
      if (/^\S/.test(lines[each - 1]!)) return undefined;
    }
    return undefined;
  });
}

/**
 * The parts a change to a phone words file reaches: the owners of each Swift file calling a changed message through
 * `PhoneMessages`; for a host, its owners when its own code calls one; and for the catalog file, the owners of each host
 * in `hosts` (each host's text as the change leaves it) whose own code calls one. `diff` is the file's zero-context
 * diff, `after` the file as the change leaves it and `sources` every other Swift file's text. A bundle's line naming
 * no message reaches `codeReach` (hostCodeReach) when it is given. Undefined when the change cannot be placed, so
 * every part keeps the file: an unreadable diff, any other line naming no message, or a reader nobody owns.
 */
export function wordsReach(
  diff: string | undefined, after: string | undefined, sources: ReadonlyMap<string, string>, path: string,
  codeReach?: readonly string[], hosts?: ReadonlyMap<string, string>,
): string[] | undefined {
  const sides = changedSides(diff, after, path);
  const placesCode = codeReach !== undefined && bundled(path);
  let code = false;
  const messages = sides && changedMessages(sides, (text, lines) => wordsLines(path, text, lines).map((message) => {
    if (message !== undefined || !placesCode) return message;
    code = true;
    return "";
  }));
  if (!sides || !messages) return undefined;
  const outside = code ? [...codeReach!] : [];
  if (!messages.size) return outside;
  if (path === PHONE_CATALOG) {
    if (!hosts?.size) return undefined;
    const reached = new Set(outside);
    for (const [host, text] of hosts) {
      if (!hostCalls(text, messages)) continue;
      const owners = phoneFileOwners(host);
      if (!owners.length) return undefined;
      for (const part of owners) reached.add(part);
    }
    return [...reached];
  }
  if (PHONE_HOSTS.test(path)) {
    if (!sides.some((side) => hostCalls(side.text, messages))) return outside;
    const owners = phoneFileOwners(path);
    return owners.length ? owners : undefined;
  }
  const reached = new Set<string>();
  const calls = new RegExp(`\\bPhoneMessages\\s*\\.\\s*\`?(?:${[...messages].join("|")})\`?(?!\\w)`);
  for (const [file, text] of sources) {
    if (file === PHONE_MESSAGES_PATH || file.startsWith(UI_TESTS) || !calls.test(blankSwift(text))) continue;
    const owners = hostedTest(file) ? appTestParts(file) : phoneFileOwners(file);
    if (!owners.length) return undefined;
    for (const part of owners) reached.add(part);
  }
  return [...reached];
}

// INF-827 (the captain's approved INF-828 plan): which of the phone journey's parts a change
// reaches, and how close. 0: it edits test code the part runs; 1: a file the part owns;
// 2: any other phone input, which reaches every part.
export const UI_TESTS = "ios/Infinitary/InfinitaryUITests/";
// The app-hosted tests run in the rest part, beside the tests no other part names, except a class a part
// names as its `suite` (INF-2989's weak-link), which runs in that part alone.
export const APP_TESTS = "ios/Infinitary/InfinitaryTests/";
// INF-4326: a part on the Mac (`mac`) names a test target of the phone's package and its class as its `suite`.
export const MAC_TESTS = "ios/Infinitary/InfinitaryKit/Tests/";
// INF-2125 direction C: a part's owned files are its family's, the part name before its first hyphen,
// so each short part split from join, talk or cards owns what that part owned.
export const partFamily = (part: string) => part.split("-")[0]!;
export { PART_OWNERS } from "./phone-part-owners.ts";

/** Swift source with comments blanked and string contents replaced, keeping every line break. */
export function blankSwift(source: string, keepStrings = false, onInvalid?: () => void): string {
  let out = "";
  let at = 0;
  const keep = (text: string, fill: string) => text.replace(/[^\n]/g, fill);
  while (at < source.length) {
    const rest = source.slice(at, at + 3);
    if (rest.startsWith("//")) {
      const end = source.indexOf("\n", at);
      const stop = end < 0 ? source.length : end;
      out += keep(source.slice(at, stop), " ");
      at = stop;
    } else if (rest.startsWith("/*")) {
      // Swift block comments nest.
      let depth = 0;
      let index = at;
      do {
        if (source.startsWith("/*", index)) { depth++; index += 2; }
        else if (source.startsWith("*/", index)) { depth--; index += 2; }
        else index++;
      } while (depth > 0 && index < source.length);
      if (depth > 0) onInvalid?.();
      out += keep(source.slice(at, index), " ");
      at = index;
    } else if (/^#*"/.test(source.slice(at, at + 8))) {
      const hashes = /^#*/.exec(source.slice(at))![0];
      const multi = source.startsWith('"""', at + hashes.length);
      const open = hashes + (multi ? '"""' : '"');
      const close = (multi ? '"""' : '"') + hashes;
      let index = at + open.length;
      while (index < source.length && !source.startsWith(close, index)) {
        if (!multi && source[index] === "\n") break;
        index += source[index] === "\\" && !hashes ? 2 : 1;
      }
      if (!source.startsWith(close, index)) onInvalid?.();
      const stop = Math.min(source.length, index + close.length);
      out += keepStrings ? source.slice(at, stop) : open + keep(source.slice(at + open.length, index), "x") + source.slice(index, stop);
      at = stop;
    } else {
      out += source[at];
      at++;
    }
  }
  return out;
}

export type SwiftFunction = { name: string; start: number; end: number; body: string; kind?: "type" | "constant" };

/** Each function with a body, by its 1-based first and last lines; undefined when the braces do not balance. */
export function swiftFunctions(source: string): SwiftFunction[] | undefined {
  const code = blankSwift(source);
  const lineAt = (index: number) => code.slice(0, index).split("\n").length;
  const functions: SwiftFunction[] = [];
  // INF-3379: a computed property (`var name: Type {`, no initializer) has a body like a function's, so an edit
  // inside one is placed on the parts that read its name rather than read as outside any declaration.
  const declarations = /\bfunc\s+([A-Za-z_]\w*)|(?<!\b(?:for|case|if|guard|while)\s+)(?<![\w.])var\s+([A-Za-z_]\w*)\s*:[^={}\n]+(?=\{)/g;
  for (const declared of code.matchAll(declarations)) {
    let index = declared.index + declared[0].length;
    let parens = 0;
    while (index < code.length && !(parens === 0 && (code[index] === "{" || code[index] === "}"))) {
      if (code[index] === "(") parens++;
      if (code[index] === ")") parens--;
      index++;
    }
    // A requirement with no body ends at its type's closing brace.
    if (code[index] !== "{") continue;
    let depth = 0;
    do {
      if (code[index] === "{") depth++;
      if (code[index] === "}") depth--;
      index++;
    } while (depth > 0 && index < code.length);
    if (depth !== 0) return undefined;
    functions.push({ name: (declared[1] ?? declared[2])!, start: lineAt(declared.index), end: lineAt(index - 1), body: blankSwift(source.slice(declared.index, index), true) });
  }
  return functions;
}

/** INF-2257: a deliberately small declaration reader, not a Swift name resolver.
 * Only top-level value types and literal constants have a known lazy owner.
 * Everything else remains outside a declaration and therefore selects every part when edited.
 */
export function swiftDeclarations(source: string): SwiftFunction[] | undefined {
  const functions = swiftFunctions(source);
  if (!functions) return undefined;
  let valid = true;
  const code = blankSwift(source, false, () => { valid = false; });
  if (!valid) return undefined;
  if (/^\s*#(?:if|elseif|else|endif)\b/m.test(code)) return undefined;
  const lines = code.split("\n");
  const raw = blankSwift(source, true).split("\n");
  const declarations = [...functions];
  const types: SwiftFunction[] = [];
  let depth = 0;
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at]!;
    if (depth === 0) {
      const type = /^(?:private\s+|fileprivate\s+)?(?:struct|enum)\s+([A-Za-z_]\w*)\b[^{]*\{/.exec(line);
      const constant = /^(?:private\s+|fileprivate\s+)?let\s+([A-Za-z_]\w*)(?:\s*:\s*[\w.]+)?\s*=\s*(?:true|false|nil|-?\d+(?:\.\d+)?|#*"[^"\n]*"#*)\s*$/.exec(line);
      const match = type ?? constant;
      if (match && !lines[at - 1]?.trim().startsWith("@")) {
        let end = at;
        if (type) {
          let braces = 0;
          do {
            for (const char of lines[end] ?? "") braces += char === "{" ? 1 : char === "}" ? -1 : 0;
            end++;
          } while (braces > 0 && end < lines.length);
          if (braces !== 0) return undefined;
          end--;
        }
        const body = raw.slice(at, end + 1).join("\n");
        // Conditional compilation, attributes, interpolation and executable initializers
        // need more than this reader can prove. Keep their existing full-selection fallback.
        if (!/^[ \t]*[@#]/m.test(lines.slice(at, end + 1).join("\n")) &&
          !(constant && /\\#*\(/.test(body))) {
          const declaration: SwiftFunction = { name: match[1]!, start: at + 1, end: end + 1, body, kind: type ? "type" : "constant" };
          declarations.push(declaration);
          if (type) types.push(declaration);
        }
      }
    }
    for (const char of line) {
      depth += char === "{" ? 1 : char === "}" ? -1 : 0;
      if (depth < 0) return undefined;
    }
  }
  // A helper type owns its methods too; a common method name such as `read` is
  // not a free function shared with every other type declaring a `read` method.
  return depth === 0 ? declarations.filter((each) =>
    !types.some((type) => type !== each && type.start <= each.start && type.end >= each.end)) : undefined;
}

export type SwiftBlock = { kind: string; name: string; plain: boolean; start: number; end: number };

/** INF-3379: each type or extension body, by its 1-based opening and closing lines; `plain` marks an extension that
 * adds no conformance or condition, so its own lines change nothing but what it declares. */
export function swiftBlocks(source: string): SwiftBlock[] {
  const blocks: SwiftBlock[] = [];
  const open: { block?: SwiftBlock; depth: number }[] = [];
  let depth = 0;
  for (const [at, line] of blankSwift(source).split("\n").entries()) {
    const header = /\b(class|struct|enum|actor|protocol|extension)\s+([A-Za-z_][\w.]*)([^{]*)\{/.exec(line);
    const opens = header && !/^(?:func|var|let)$/.test(header[2]!) ? header.index + header[0].length - 1 : -1;
    for (const [index, char] of [...line].entries()) {
      if (char === "{") {
        depth++;
        const block = index === opens ? { kind: header![1]!, name: header![2]!, plain: header![1] === "extension" && !header![3]!.trim(), start: at + 1, end: at + 1 } : undefined;
        if (block) { blocks.push(block); open.push({ block, depth }); }
      } else if (char === "}") {
        if (open.at(-1)?.depth === depth) open.pop()!.block!.end = at + 1;
        depth--;
      }
    }
  }
  return blocks;
}

const SWIFT_KEYWORDS = new Set(("let var func class struct enum extension protocol actor import private fileprivate public " +
  "internal open final static override lazy weak unowned mutating nonmutating init deinit self Self super true false nil " +
  "return if else guard in for while repeat switch case default break continue where as is try throws rethrows async " +
  "await some any inout typealias associatedtype get set willSet didSet nonisolated isolated convenience required " +
  "dynamic optional indirect MainActor").split(" "));

/** `toolTests` names the rest part's tool tests whose own code changed, which every pass of the part then runs, and
 * `shared` marks a part at distance 1 that only files nearly every part owns reach (SHARED_FILE_OWNERS). */
export type PartReach = { part: string; distance: 0 | 1 | 2; why: string; shared?: boolean; repeat?: boolean; repeatTests?: string[]; toolTests?: string[] };
/** A part table: each part's name and the journey test it runs, or the whole test class it names as its
 * `suite`, the last part running every test no other names. The gate's own is PHONE_PARTS; a recorded change
 * replays against the table of its own time. */
export type PartTable = readonly ({ name: string; test: string } | { name: string; suite: string; mac?: boolean })[];
/** The test file a part's `suite` class is declared in, which Xcode, or the package for a part on the Mac, names for
 * the class. */
const suiteFile = (part: PartTable[number]) => !("suite" in part) ? undefined
  : "mac" in part && part.mac ? `${MAC_TESTS}${part.suite}.swift` : `ios/Infinitary/${part.suite}.swift`;
/** Whether a test file runs where a part runs its file: an app-hosted test, or the class of a part on the Mac. */
export const hostedTest = (path: string, parts: PartTable = PHONE_PARTS) =>
  path.startsWith(APP_TESTS) || parts.some((part) => "mac" in part && part.mac && suiteFile(part) === path);
const names = (parts: PartTable) => parts.map((part) => part.name);
const EVERY = names(PHONE_PARTS);
const owners = (part: string) => PART_OWNERS[part] ?? Object.entries(PART_OWNERS)
  .filter(([name]) => partFamily(name) === part).flatMap(([, files]) => files);

const XCTEST_CLASS = /\bclass\s+(\w+)\s*:\s*XCTestCase\b/g;
/** The names of the XCTestCase classes the files declare. */
const testClasses = (files: Iterable<string>) => new Set([...files].flatMap((text) => [...blankSwift(text).matchAll(XCTEST_CLASS)].map((each) => each[1]!)));

/** The class XCTest runs a test function in, read from the class or extension around each function of that name in
 * `source`, when that names one of `classes`; none when the functions sit in no such class or in more than one. */
function testClass(source: string, name: string, classes: ReadonlySet<string>): string | undefined {
  const blocks = swiftBlocks(source);
  const found = new Set((swiftFunctions(source) ?? []).filter((fn) => fn.name === name).map((fn) => {
    const around = blocks.filter((block) => block.start <= fn.start && block.end >= fn.start).at(-1);
    return around && (around.kind === "class" || around.kind === "extension") && classes.has(around.name) ? around.name : undefined;
  }));
  return found.size === 1 ? [...found][0] : undefined;
}

/**
 * The declarations each part runs, by name, from its test and identifier references. The rest
 * part also starts from every test no other part names.
 */
export function partFunctions(functions: SwiftFunction[], parts: PartTable = PHONE_PARTS): Map<string, Set<string>> {
  const names = new Set(functions.map((each) => each.name));
  const calls = new Map<string, Set<string>>();
  for (const each of functions) {
    const called = calls.get(each.name) ?? new Set<string>();
    for (const call of each.body.matchAll(/\b([A-Za-z_]\w*)\b/g))
      if (names.has(call[1]!)) called.add(call[1]!);
    calls.set(each.name, called);
  }
  const named = new Set<string>(parts.slice(0, -1).flatMap((part) => "test" in part ? [part.test] : []));
  const reached = new Map<string, Set<string>>();
  for (const part of parts) {
    // A part that runs an app-hosted class of its own runs no UI test code; a UI test class of its own is
    // read as running every UI test declaration, since this reader does not know which class a declaration is in.
    if (!("test" in part)) { reached.set(part.name, new Set(hostedTest(suiteFile(part)!, parts) ? [] : names)); continue; }
    const setup = [...names].filter((name) => /^(?:setUp|tearDown|testCase)/.test(name));
    const roots = [...setup, ...(part === parts.at(-1)
      ? [part.test, ...[...names].filter((name) => /^test/.test(name) && !named.has(name))]
      : [part.test])];
    const seen = new Set<string>(roots);
    const frontier = [...roots];
    while (frontier.length) for (const call of calls.get(frontier.pop()!) ?? []) {
      if (!seen.has(call)) { seen.add(call); frontier.push(call); }
    }
    reached.set(part.name, seen);
  }
  return reached;
}

/** The parts an app-hosted test file runs in: the part whose class it declares, any other test class in the rest
 * part, and anything else beside them, such as a shared helper, in every part that runs app-hosted tests. */
export function appTestParts(path: string, parts: PartTable = PHONE_PARTS): string[] {
  const own = parts.filter((part) => suiteFile(part) === path && hostedTest(path, parts)).map((part) => part.name);
  // A shared helper beside the app-hosted tests reaches the app-hosted classes, never a package target on the Mac.
  const suites = parts.filter((part) => suiteFile(part)?.startsWith(APP_TESTS));
  const rest = parts.at(-1)!.name;
  return own.length ? own : /Tests\.swift$/.test(path) ? [rest] : [rest, ...suites.map((part) => part.name)];
}

/**
 * How close the change is to each part. `testDiff` is the zero-context diff of the UI tests,
 * `testFiles` every UI test file the change leaves and `read` reads one as the change leaves it.
 * Added lines are read in the new version and removed ones in the old, each with its own references;
 * a file it cannot read or parse counts every part edited. `generated` maps a changed generated file to the parts
 * its changed entries reach (generatedReach), or to undefined when every part keeps it.
 */
export function partReach(
  reasons: readonly string[],
  testDiff: string | undefined,
  testFiles: readonly string[],
  read: (path: string) => string | undefined,
  parts: PartTable = PHONE_PARTS,
  generated: ReadonlyMap<string, readonly string[] | undefined> = new Map(),
): PartReach[] {
  const every = names(parts);
  const edited = new Map<string, Set<string>>(every.map((part) => [part, new Set()]));
  const repeats = new Set<string>();
  const repeatTests = new Map<string, Set<string>>();
  const broadRepeats = new Set<string>();
  // The rest part skips the phone check's own tool tests, so its passes run an edited one only by name, broad or not.
  const rest = parts.at(-1)!.name;
  const toolTests = new Set<string>();
  const repeat = (part: string, test?: string) => {
    // The App Store pictures' store test runs in no part's pass (PHONE_STORE_TEST), so no pass repeats it by name.
    if (test === PHONE_STORE_TEST) return;
    repeats.add(part);
    if (test && part === rest && phoneToolEntry(test)) toolTests.add(test);
    if (!test) broadRepeats.add(part);
    else { const tests = repeatTests.get(part) ?? new Set<string>(); tests.add(test); repeatTests.set(part, tests); }
  };
  const everyPart = (why: string) => { for (const part of every) { edited.get(part)!.add(why); repeat(part); } };
  // A line nothing can place still selects every part, once, as a shared helper does.
  const everyPartOnce = (why: string) => { for (const part of every) edited.get(part)!.add(why); };
  const tests = reasons.filter((path) => path.startsWith(UI_TESTS));
  const changed = testDiff === undefined ? undefined : diffHunks(testDiff);
  if (tests.length && (!changed || tests.some((path) => !changed.has(path))))
    everyPart("the UI test change could not be read");
  else if (tests.length) {
    if (!testFiles.length) everyPart("the UI test dependencies could not be enumerated");
    const after = new Map<string, string>();
    for (const path of testFiles) {
      const text = read(path);
      if (text !== undefined) after.set(path, text);
      else everyPart(`${path} could not be read`);
    }
    const beforeFiles = new Map(after);
    for (const path of tests) {
      if (!after.has(path) && (testFiles.includes(path) || changed!.get(path)!.some((hunk) => hunk.added > 0))) everyPart(`${path} could not be read`);
      beforeFiles.set(path, before(after.get(path), changed!.get(path)!));
      if (!after.has(path)) after.set(path, "");
    }
    const parse = (files: Map<string, string>) => {
      const parsed = new Map([...files].map(([path, text]) => [path, swiftDeclarations(text)?.map((each) => ({ ...each, path }))] as const));
      if (![...parsed.values()].every(Boolean)) return undefined;
      const declarations = [...parsed.values()].flatMap((each) => each!);
      const reached = partFunctions(declarations, parts);
      // INF-3379: overloads of one function name share its callers, since partFunctions joins every declaration
      // of a name; any other name declared twice stays ambiguous.
      const kinds = new Map<string, Set<string>>();
      for (const each of declarations) kinds.set(each.name, (kinds.get(each.name) ?? new Set()).add(each.kind ?? "function"));
      const ambiguous = new Set([...kinds].filter(([name, kind]) =>
        declarations.filter((each) => each.name === name).length > 1 && (kind.size > 1 || !kind.has("function"))).map(([name]) => name));
      // A reference outside any known declaration may run at global setup, not just in a test.
      const global = new Set<string>();
      for (const [path, text] of files) for (const [at, line] of blankSwift(text, true).split("\n").entries()) {
        if (parsed.get(path)!.some((each) => each.start <= at + 1 && each.end >= at + 1)) continue;
        for (const token of line.matchAll(/\b[A-Za-z_]\w*\b/g)) global.add(token[0]);
      }
      const globalReach = new Set(global);
      const frontier = [...global];
      while (frontier.length) {
        const name = frontier.pop()!;
        for (const each of declarations.filter((each) => each.name === name))
          for (const token of each.body.matchAll(/\b[A-Za-z_]\w*\b/g))
            if (!globalReach.has(token[0])) { globalReach.add(token[0]); frontier.push(token[0]); }
      }
      const blocks = new Map([...files].map(([path, text]) => [path, swiftBlocks(text)] as const));
      return { files, parsed, declarations, reached, ambiguous, globalReach, blocks };
    };
    type Side = NonNullable<ReturnType<typeof parse>>;
    type Declaration = Side["declarations"][number];
    // `holds` is false for a declaration that only names a word on an edited line: it gets coverage, and only a
    // declaration holding the edit repeats a part.
    const place = (side: Side, each: Declaration, holds = true) => {
      // INF-10719 fix 4: a name declared twice, or one that global setup may reach, keeps every part's coverage once;
      // its repeats still come only from the parts whose tests hold it, as any other name's do.
      if (side.ambiguous.has(each.name) || side.globalReach.has(each.name))
        everyPartOnce(`${each.name}: ambiguous name or global setup reference`);
      for (const part of every)
        if (side.reached.get(part)!.has(each.name)) {
          edited.get(part)!.add(each.name);
          if (!holds) continue;
          // Shared helpers get ordinary coverage; a helper exclusive to one test belongs to that test.
          if (/^test[A-Z_]/.test(each.name)) {
            // Old names still select coverage, but cannot be run after a test is renamed or removed.
            const current = after.get(each.path) ?? "";
            if (!swiftFunctions(current)?.some((fn) => fn.name === each.name)) continue;
            const table = parts.find((entry) => "test" in entry && entry.test === each.name);
            const owner = table ? undefined : testClass(current, each.name, testClasses(after.values()));
            repeat(part, table ? `${PHONE_JOURNEY}/${each.name}` : owner ? `InfinitaryUITests/${owner}/${each.name}` : undefined);
          } else if (every.filter((name) => side.reached.get(name)!.has(each.name)).length === 1) {
            const table = parts.find((entry) => entry.name === part);
            repeat(part, table && "test" in table ? partIdentifier(table) : undefined);
          }
        }
    };
    // INF-3379: a line outside every declaration the reader knows - an import, a type or extension's opening or
    // closing line, a stored property - is placed on the declarations it can change, never on every part three
    // times. An import changes only its own file; a plain extension's lines change only what it declares; a type's
    // header changes its members, its extensions and every declaration naming it; any other line changes its
    // enclosing block's declarations and every declaration naming one of its words. `holds` are the declarations the
    // line sits in or declares; `names` are those that only name the type or a word on it, such as every test whose
    // body says `String` for a stored property `let ids: [String]`, which the edit reaches but does not sit in.
    const outsideLine = (side: Side, path: string, line: number): { holds: Declaration[]; names: Declaration[] } => {
      const code = blankSwift(side.files.get(path)!).split("\n");
      const own = side.parsed.get(path)!;
      // An attribute on its own line belongs to the declaration after it.
      let at = line;
      while (at < code.length && /^\s*@\w+(?:\([^)]*\))?\s*$/.test(code[at - 1]!)) at++;
      const declared = own.filter((each) => each.start <= at && each.end >= at);
      if (declared.length) return { holds: declared, names: [] };
      const text = code[at - 1] ?? "";
      if (/^\s*(?:@\w+\s+)*import\s/.test(text)) return { holds: own, names: [] };
      const blocks = side.blocks.get(path)!;
      const inside = (block: SwiftBlock, file = path) => side.parsed.get(file)!
        .filter((each) => each.start >= block.start && each.end <= block.end);
      const named = (word: string) => {
        const pattern = new RegExp(`\\b${word}\\b`);
        return [
          ...side.declarations.filter((each) => pattern.test(each.body)),
          ...[...side.blocks].flatMap(([file, each]) => each
            .filter((block) => block.kind === "extension" && block.name.split(".")[0] === word)
            .flatMap((block) => inside(block, file))),
        ];
      };
      const header = blocks.find((block) => block.start === at);
      if (header) return { holds: inside(header), names: header.plain ? [] : named(header.name.split(".")[0]!) };
      const enclosing = blocks.filter((block) => block.start < at && block.end >= at).at(-1);
      if (enclosing && enclosing.end === at && /^[\s})\];,]*$/.test(text)) return { holds: inside(enclosing), names: [] };
      const words = [...new Set([...text.matchAll(/\b[A-Za-z_]\w*\b/g)].map((each) => each[0]))]
        .filter((word) => !SWIFT_KEYWORDS.has(word));
      return { holds: enclosing ? inside(enclosing) : own, names: words.flatMap(named) };
    };
    const sides = [parse(after), parse(beforeFiles)] as const;
    if (!sides[0] || !sides[1]) everyPart("a UI test file could not be parsed");
    else for (const path of tests) for (const [side, lines] of [
      [sides[0], changed!.get(path)!.flatMap((hunk) => Array.from({ length: hunk.added }, (_, at) => hunk.newStart + at))],
      [sides[1], changed!.get(path)!.flatMap((hunk) => hunk.removed.map((_, at) => hunk.oldStart + at))],
    ] as const) {
      const code = blankSwift(side.files.get(path)!).split("\n");
      const functions = side.parsed.get(path)!;
      for (const line of lines) {
        // A blank or comment-only line counts for nothing.
        if (!code[line - 1]?.trim()) continue;
        const around = functions.filter((each) => each.start <= line && each.end >= line);
        const { holds, names } = around.length ? { holds: around, names: [] } : outsideLine(side, path, line);
        if (!holds.length && !names.length) everyPartOnce(`${path} line ${line}${side === sides[1] ? " (removed)" : ""}, outside any declaration it could place`);
        for (const each of holds) place(side, each);
        for (const each of new Set(names)) if (!holds.includes(each)) place(side, each, false);
      }
    }
  }
  const appTests = reasons.filter((path) => hostedTest(path, parts));
  for (const path of appTests) {
    for (const part of appTestParts(path, parts)) {
      edited.get(part)!.add(`the app-hosted tests (${path})`);
      const hunks = changed?.get(path);
      const text = read(path);
      const sides = text === undefined || !hunks ? undefined : [
        { text, lines: hunks.flatMap((hunk) => Array.from({ length: hunk.added }, (_, at) => hunk.newStart + at)) },
        { text: before(text, hunks), lines: hunks.flatMap((hunk) => hunk.removed.map((_, at) => hunk.oldStart + at)) },
      ];
      if (!sides) repeat(part);
      else for (const side of sides) {
        const functions = swiftFunctions(side.text);
        if (!functions) repeat(part);
        else for (const fn of functions.filter((fn) => /^test[A-Z_]/.test(fn.name) &&
          side.lines.some((line) => fn.start <= line && line <= fn.end))) {
          if (!swiftFunctions(text!)?.some((current) => current.name === fn.name)) continue;
          const owner = testClass(text!, fn.name, testClasses([text!]));
          // The XCTest target: the app's hosted tests, or the package target a part on the Mac names.
          const target = path.startsWith(APP_TESTS) ? "InfinitaryTests" : path.slice(MAC_TESTS.length).split("/")[0];
          repeat(part, owner ? `${target}/${owner}/${fn.name}` : undefined);
        }
      }
    }
  }
  // A generated file whose change could not be placed is not shared: every owner keeps it, as for any unread change.
  const shared = new Set(reasons.filter((path) => (generated.has(path) ? generated.get(path) ?? []
    : every.filter((part) => matches(owners(part), path))).length >= SHARED_FILE_OWNERS));
  return every.map((part): PartReach => {
    const own = [...edited.get(part)!];
    if (own.length) return { part, distance: 0, repeat: repeats.has(part),
      ...(repeatTests.has(part) && !broadRepeats.has(part) ? { repeatTests: [...repeatTests.get(part)!].sort() } : {}),
      ...(part === rest && toolTests.size ? { toolTests: [...toolTests].sort() } : {}), why: `edits test code it runs: ${own.join(", ")}` };
    // A generated file's change reaches the owners of what reads its changed entries, when they could be read.
    const owned = reasons.filter((path) => generated.get(path)?.includes(part) ?? matches(owners(part), path));
    if (owned.length) return { part, distance: 1, ...(owned.every((path) => shared.has(path)) ? { shared: true } : {}), why: `edits a file it owns: ${owned.join(", ")}` };
    return { part, distance: 2, why: `another phone input changed: ${reasons.join(", ")}` };
  });
}

// INF-827: the captain chose six minutes, the same as the Mac journeys' (scripts/journey-budget.ts).
export const PHONE_BUDGET_MS = 6 * 60 * 1000;
export const LEFT_FOR = "the nightly check of main";

export type Placement = PartReach & { minutes?: number; kept: boolean; reason: string };

/**
 * The closest part runs, every part whose test code changed runs even past the budget, and
 * others join while the kept minutes stay within it; ties go to the shorter part. With no
 * readable times, or with the virtual Mac switch on, every part the change reaches runs.
 */
export function placeParts(
  reach: PartReach[],
  times: Map<string, number> | undefined,
  { virtualMac = false }: { virtualMac?: boolean } = {},
): Placement[] {
  const minutes = (part: string) => times?.get(part) === undefined ? undefined : times.get(part)! / 60_000;
  if (!times || virtualMac) {
    const reason = virtualMac ? "the virtual Mac switch runs every part" : "no part times could be read, so every part it reaches runs";
    return reach.map((each) => ({ ...each, minutes: minutes(each.part), kept: true, reason }));
  }
  // A part with no time yet costs the slowest measured one.
  const cost = (part: string) => times.get(part) ?? Math.max(...times.values());
  const ordered = [...reach].sort((a, b) => a.distance - b.distance || cost(a.part) - cost(b.part));
  let kept = 0;
  return ordered.map((each, index): Placement => {
    const placed = { ...each, minutes: cost(each.part) / 60_000 };
    if (index === 0 || each.distance === 0) {
      kept += cost(each.part);
      return { ...placed, kept: true, reason: each.distance === 0 ? "its test code changed" : "the closest part" };
    }
    if (kept + cost(each.part) <= PHONE_BUDGET_MS) {
      kept += cost(each.part);
      return { ...placed, kept: true, reason: "fits in the 6-minute budget" };
    }
    return { ...placed, kept: false, reason: `over the 6-minute budget; left for ${LEFT_FOR}` };
  });
}

const unknownReach = (reasons: readonly string[]) => reasons.some((path) => path.startsWith("ios/") &&
  !path.startsWith(UI_TESTS) && !hostedTest(path) && !phoneFileOwners(path).length);

/** Every part the change reaches, however widely shared the file that reaches it. Harness-only changes reach one short
 * smoke part; unknown production ownership reaches every part (and the ownership check refuses it). An earlier request's
 * passes stay a part's proof by this list, never by `requestedParts`: a part a request leaves for the full run is still
 * reached, so its older pass proves nothing about the edit. */
export function reachedParts(reasons: readonly string[], reach: PartReach[]): PartReach[] {
  if (unknownReach(reasons)) return reach;
  const selected = reach.filter((each) => each.distance < 2);
  if (selected.length || !reasons.length) return selected;
  return reach.filter((each) => each.part === "join-read" || (each.part === "join" && !reach.some((part) => part.part === "join-read")));
}

/** The reached parts an affected request runs (DOP-535, the captain's "Nearby parts, plus every part once a day on
 * main"): every part whose test code changed, every part a file fewer than SHARED_FILE_OWNERS parts own reaches, and of
 * the parts only a file nearly every part owns reaches, PHONE_CORE_PARTS. Unknown ownership keeps every part. `edited`
 * names the parts whose test code the whole change edits, which a request reading only the edits since a pass keeps
 * whenever those edits reach them, through a shared file too. */
export function requestedParts(reasons: readonly string[], reach: PartReach[], edited: readonly string[] = []): PartReach[] {
  const unknown = unknownReach(reasons);
  return reachedParts(reasons, reach).flatMap((each) => {
    if (!each.shared) return [each];
    if (unknown || edited.includes(each.part)) return [{ ...each, shared: false }];
    return (PHONE_CORE_PARTS as readonly string[]).includes(each.part) ? [each] : [];
  });
}

/** INF-2259: ordinary proof is round one, and each kept part whose test code changed takes two more
 * passes on the iPhone in the same request. INF-2811: a proper subset repeats its edited parts too, since a
 * computer in CI mode cannot run a local phone check; `full` still says the selection covers every live part. */
export function phoneRepeatPlan(parts: readonly string[], reach: readonly PartReach[]): {
  full: boolean; repeatParts: string[];
} {
  const full = EVERY.every((part) => parts.includes(part));
  return { full, repeatParts: EVERY.filter((part) => parts.includes(part) && reach.some((each) => each.part === part && (each.repeat ?? each.distance === 0))) };
}

/** INF-2582, as INF-4241 amends it: on an affected request, a kept part the change only reaches runs on the
 * iPhone, and a part whose test code changed, or a change that could not be read, runs on every device its row of
 * PHONE_PARTS names (INF-4241 piece 6). A change to the phone app's screens also runs each nearby part on the other
 * devices its row names (`appScreenEdits`, `nearbyParts`). The release check runs every part on each device it names. */
export function iphoneOnlyParts(parts: readonly string[], reach: readonly PartReach[]): string[] {
  return parts.filter((part) => !reach.some((each) => each.part === part && each.distance === 0));
}

/** The phone app's own folder: the screens its hand-written Swift files draw. */
export const APP_SCREENS = "ios/Infinitary/InfinitaryApp/";

/** What adds the nearby parts' iPad and Duo passes: the hand-written Swift files a change edits in the phone app's own folder. A
 * regenerated file (`.generated.swift`, or any file not in Swift) and translated words do not count. */
export function appScreenEdits(paths: readonly string[]): string[] {
  return paths.filter((path) => path.startsWith(APP_SCREENS) && path.endsWith(".swift") && !path.endsWith(".generated.swift"));
}

/** The kept parts that a change to the phone app's screens (`screens`) also runs on the iPad and the Duo: those it
 * reaches through more than a file nearly every part owns. DOP-535 put this in place of INF-4241 piece 9's rule that any
 * screen edit runs every part the iPad's and the Duo's rows name. */
export const nearbyParts = (reach: readonly PartReach[], screens: boolean): string[] =>
  screens ? reach.filter((each) => !each.shared).map((each) => each.part) : [];

/** INF-2970's fix 1: the parts a device's own job runs beside the iPhone's: every kept one that names the device in
 * PHONE_PARTS (INF-4241 piece 6) and that the iPhone does not run alone, or that `nearby` (`nearbyParts`) names. With
 * none, phone.yml's job for it ends before its gate. */
export function deviceParts(
  device: Exclude<PhoneDevice, "iphone">, parts: readonly string[], iphoneOnly: readonly string[], nearby: readonly string[] = [],
): string[] {
  return parts.filter((part) => partDevices(part).includes(device) && (!iphoneOnly.includes(part) || nearby.includes(part)));
}
export const ipadParts = (parts: readonly string[], iphoneOnly: readonly string[], nearby: readonly string[] = []) =>
  deviceParts("ipad", parts, iphoneOnly, nearby);

/** The matrix value of phone.yml's one job that checks every device from one build (INF-4241 piece 8). */
export const EVERY_DEVICE = "every";

/** A manual request's devices, chosen on Linux. A request of every part on every device runs as one job of
 * every device from one build, as the phone release's call does (INF-4241 piece 8); a narrower request keeps a job
 * a device, so each takes its own phone Mac at once (INF-2970's fix 1). `screens` is an affected request whose change
 * edits the phone app's screens, which adds its nearby parts' passes on each other device; named parts never do. */
export function requestDevicePlan(parts: readonly string[], reach: readonly PartReach[], {
  explicit = false, device = "", screens = false,
}: { explicit?: boolean; device?: string; screens?: boolean } = {}): { iphoneOnly: string[]; devices: string[] } {
  if (device && !PHONE_DEVICES.includes(device as never)) throw new Error(`Unknown phone device: ${device}`);
  const iphoneOnly = explicit ? [] : iphoneOnlyParts(parts, reach);
  if (!device && !iphoneOnly.length && EVERY.every((part) => parts.includes(part))) return { iphoneOnly, devices: [EVERY_DEVICE] };
  const devices = PHONE_DEVICES.filter((name) => (!device || device === name)
    && (name === "iphone" ? parts.length > 0 : deviceParts(name, parts, iphoneOnly, nearbyParts(reach, screens && !explicit)).length > 0));
  return { iphoneOnly, devices: [...devices].sort() };
}

/** What the chooser hands phone.yml's jobs for a manual request: today's devices, the kept parts, the parts the iPhone
 * runs alone, each other device's parts, the edited parts' further passes with their named tests, the edited tool tests
 * each pass of a kept part runs, whether the selection is complete, and whether the request named its parts. */
export type RequestSelection = {
  devices: readonly string[]; kept: readonly string[]; iphoneOnly: readonly string[]; ipadParts: readonly string[];
  duoParts: readonly string[]; repeats: readonly string[]; repeatTests: Record<string, readonly string[]>;
  toolTests?: Record<string, readonly string[]>; full: boolean; named: boolean;
};

/** A manual request's selection from its kept parts and how far the change reaches each: `explicit` for a request that
 * did not choose its parts from the change, `named` for one that named them, `device` for one that names its device and
 * `screens` for a change to the phone app's screens. */
export function chooseRequest(kept: readonly string[], reach: readonly PartReach[], {
  explicit = false, named = false, device = "", screens = false,
}: { explicit?: boolean; named?: boolean; device?: string; screens?: boolean } = {}): RequestSelection {
  const repeats = phoneRepeatPlan(kept, reach);
  const { iphoneOnly, devices } = requestDevicePlan(kept, reach, { explicit, device, screens });
  const nearby = nearbyParts(reach, screens);
  return {
    devices, kept, iphoneOnly, ipadParts: ipadParts(kept, iphoneOnly, nearby), duoParts: deviceParts("duo", kept, iphoneOnly, nearby),
    repeats: repeats.repeatParts, full: repeats.full, named,
    repeatTests: Object.fromEntries(reach.filter((each) => each.repeatTests?.length).map((each) => [each.part, each.repeatTests!])),
    toolTests: Object.fromEntries(reach.filter((each) => each.toolTests?.length && kept.includes(each.part)).map((each) => [each.part, each.toolTests!])),
  };
}

/**
 * INF-5387's plan, piece 2: a manual request's passes, exactly the ones its jobs ran before the request was dealt into
 * jobs, when phone.yml ran one job for each of `devices` and each job's gate built its passes from what the chooser
 * named. A device job's list was the kept parts, or its own parts for the iPad's and the Duo's, of which the iPhone ran
 * its iPhone-only parts alone; a complete selection with no iPhone-only part ran every part instead. A request that named
 * its parts read none of the chooser's further passes or completeness, so it ran no further pass, and it runs no edited
 * tool test by name either. The gate (`scripts/test-phone.ts`) then built each job's passes with `phonePasses`, the job of
 * every device from every device. `devices` names only devices with parts, as a device job with none ended before its gate.
 */
export function requestPasses(selection: RequestSelection): PhoneJob[] {
  const repeats = selection.named ? [] : selection.repeats;
  const full = !selection.named && selection.full;
  return selection.devices.flatMap((device) => {
    const devices: PhoneDevice[] = device === EVERY_DEVICE ? [...PHONE_DEVICES] : [device as PhoneDevice];
    const list = device === "ipad" ? selection.ipadParts : device === "duo" ? selection.duoParts : selection.kept;
    const alone = device === "ipad" || device === "duo" ? [] : selection.iphoneOnly;
    const every = full && !selection.iphoneOnly.length;
    return phonePasses(devices, {
      parts: every ? PHONE_PARTS.map((part) => part.name) : list.filter((part) => !alone.includes(part)),
      iphoneOnly: every ? undefined : list.filter((part) => alone.includes(part)),
      repeats, repeatTests: selection.repeatTests, toolTests: selection.named ? {} : selection.toolTests ?? {},
    });
  });
}

/** One of phone.yml's dealt jobs, as the chooser's `jobs` output names it: its key, its check's name and its passes, or,
 * for a job of no passes, the package tests (target/suite) it runs alone (`packageTestJob`). */
export type RequestJob = { key: string; label: string; passes: PhoneJob[]; packageTests?: string[] };

/** INF-16773's fix 2: a request's phone inputs split into those the parts read and the package test fixtures no part
 * reads (PACKAGE_TEST_FIXTURES), with the package tests those fixtures ask for, each once. */
export function packageTestInputs(reasons: readonly string[]): { partInputs: string[]; packageTests: string[] } {
  const fixture = (path: string) => Object.hasOwn(PACKAGE_TEST_FIXTURES, path);
  return {
    partInputs: reasons.filter((path) => !fixture(path)),
    packageTests: [...new Set(reasons.filter(fixture).flatMap((path) => PACKAGE_TEST_FIXTURES[path]!))],
  };
}

/** INF-16773's fix 2 (its answer: "a request then runs those tests and skips the app build and the smoke part"):
 * whether a request's package tests stand in for every part, which holds when its changed package test fixtures come
 * only with generated files read as reaching no part (`generated`, as `partReach` takes it), such as the words a new
 * desktop message regenerates. Any other part input keeps the parts it reaches, or the smoke part. */
export function packageTestsAlone(packageTests: readonly string[], partInputs: readonly string[],
  generated: ReadonlyMap<string, readonly string[] | undefined>): boolean {
  return packageTests.length > 0 && partInputs.every((path) => generated.get(path)?.length === 0);
}

/** INF-16773's fix 2: the one job of a request whose package tests stand in for every part (`packageTestsAlone`): those
 * tests alone on a phone Mac, with no app build, simulator or part. A request that keeps any part runs every package test
 * in its first job instead. */
export function packageTestJob(tests: readonly string[]): RequestJob {
  return { key: "job-1", label: "Swift package tests on the Mac", passes: [], packageTests: [...tests] };
}

/**
 * Fix 2 of the phone queue review (the captain's "a request after a failed one keeps the parts that passed, when edits
 * since reach none of them"): the passes of `passes` a request leaves to the branch's newest request, which failed.
 * A pass is kept when that request passed it, or kept it itself, by its name (`phonePassName`: device, part and round),
 * and the change's own edits since that request's version reach none of its part (`reached`, as the chooser reaches
 * parts for a request). A pass of a reached part, or one that failed, stopped or never started there, runs again.
 */
export function keptPasses(passes: readonly PhoneJob[], passed: readonly string[], reached: readonly string[]): PhoneJob[] {
  return passes.filter((pass) => !reached.includes(pass.part) && passed.includes(phonePassName(pass)));
}

/**
 * The names of every pass a failed request's records hold: each dealt job's `passes.json` and the request's own record
 * of the passes it kept, each in a folder of its own under `folder`, as `phone.yml` downloads them. No folder holds no
 * pass; a record that cannot be read throws, so the request keeps nothing.
 */
export function failedRequestPasses(folder: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(folder, { recursive: true, encoding: "utf8" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const files = entries.filter((path) => path === "passes.json" || path.endsWith("/passes.json")).sort();
  return [...new Set(files.flatMap((path) => readPhonePasses(join(folder, path))))].sort();
}

/** INF-5387's plan, piece 2: a manual request's passes dealt into jobs of at most the job budget's recorded minutes,
 * leaving out the passes in `kept` (`keptPasses`). */
export function requestJobs(selection: RequestSelection, times: PhonePassTimes, kept: readonly PhoneJob[] = []): RequestJob[] {
  const left = new Set(kept.map(phonePassName));
  const dealt = dealPhonePasses(requestPasses(selection).filter((pass) => !left.has(phonePassName(pass))), times);
  return dealt.map((job) => ({ key: `job-${job.number}`, label: dealtJobLabel(job, dealt.length), passes: job.passes }));
}

/** Whether a request's first failed pass ends its other passes and jobs: a complete selection or one with edited-part
 * passes; a request that named its parts never stopped early. */
export const requestStopsEarly = (selection: RequestSelection) =>
  !selection.named && (selection.full || selection.repeats.length > 0);

/** INF-7079's fix 1 (the captain's "When the phone places are full, start phone checks of one or two jobs before bigger
 * ones"): the most jobs a request may be dealt and still wait in the small phone queue, which the placement service starts
 * ahead of bigger phone checks. */
export const SMALL_PHONE_CHECK_JOBS = 2;

/** Whether a request's dealt jobs make a small phone check, which phone.yml sends to MAC_QUEUES's `phone_small` queue. */
export const smallPhoneCheck = (jobs: readonly RequestJob[]) => jobs.length > 0 && jobs.length <= SMALL_PHONE_CHECK_JOBS;

export function dealtJobLabel(job: PhoneDealtJob, of: number): string {
  const names: Record<PhoneDevice, string> = { ipad: "iPad", duo: "iPhone Duo", iphone: "iPhone" };
  const devices = PHONE_DEVICES.filter((device) => job.passes.some((pass) => pass.device === device));
  return `job ${job.number} of ${of}: ${devices.map((device) => names[device]).join(", ")}`;
}

/**
 * INF-6223: the commit a request's named base reads. The check's clone holds the project's branches only as their
 * `origin/` copies, so a branch named by its name, such as `main`, reads from `origin/main`. A base neither reads is
 * refused with the reason, since comparing with it would fail and count every part on every device.
 */
export function readableBase(
  base: string, git: (args: string[]) => string,
): { base: string } | { refused: string } {
  const commit = (ref: string) => {
    try { return git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).trim() !== ""; } catch { return false; }
  };
  if (commit(base)) return { base };
  const name = base.replace(/^refs\/heads\//, "");
  if (name && commit(`origin/${name}`)) return { base: `origin/${name}` };
  return {
    refused: `The phone base ${base} names no commit or branch in the check's copy of the project; send a branch name such as main, a full commit id, or no base to compare with main.`,
  };
}

/**
 * INF-3379 (the captain's "compute the base from the branch's merge point with main and ignore an older base"): a
 * request's base older than the branch's merge point with main would count main's own changes since that base as
 * the branch's edits, so the comparison starts at the merge point instead. A base at or past the merge point, such
 * as a stacked branch's, stands, as does any base when main or the merge point cannot be read.
 */
export function requestBase(
  base: string, head: string, git: (args: string[]) => string, main = "origin/main",
): { base: string; ignored?: string } {
  try {
    const point = git(["merge-base", main, head]).trim();
    const from = git(["merge-base", base, head]).trim();
    if (!point || !from || from === point) return { base };
    try { git(["merge-base", "--is-ancestor", from, point]); } catch { return { base }; }
    return { base: point, ignored: base };
  } catch {
    return { base };
  }
}

/**
 * The commits of `commits` that GitHub's record names as earlier batch versions, read for a version whose merge point
 * with its base was committed on `day` (YYYY-MM-DD); none when the record cannot be read.
 */
export type EarlierBatchVersions = (commits: readonly string[], day: string) => readonly string[];

/**
 * INF-7643: the branch check's own reader of GitHub's record of batch versions (`.github/actions/change-base`), so
 * the phone check trusts exactly the versions that check trusts. It reads `GITHUB_REPOSITORY`, `GITHUB_API_URL` and
 * `BATCH_RUNS_TOKEN` from `env`, ends its search within its own 20 seconds, and writes its count or its `Batch
 * versions unread` warning to this process's log.
 */
export function recordedBatchVersions(root: string, env: NodeJS.ProcessEnv = process.env): EarlierBatchVersions {
  const reader = join(root, ".github/actions/change-base/earlier-versions.py");
  return (commits, day) => {
    try {
      return execFileSync("python3", ["-I", reader, day], {
        input: commits.join("\n"), encoding: "utf8", env, stdio: ["pipe", "pipe", "inherit"],
      }).split("\n").filter(Boolean);
    } catch {
      return [];
    }
  };
}

/**
 * The practice version whose ref the app has deleted that a branch is built on, from the commits of its own
 * first-parent line under its newest, newest first, each as `<commit> <offset of its commit date>`; none when there is
 * none or the record cannot be read.
 */
export type DeletedPracticeVersion = (line: readonly string[]) => string | undefined;

/**
 * INF-19357: the branch check's own reader of a deleted practice version, `.github/actions/change-base/other-branches.py
 * --deleted-practice`, so the phone check measures a change stacked on a rebuild from the version that check measures
 * it from. It reads `GITHUB_REPOSITORY`, `GITHUB_API_URL`, `BATCH_RUNS_TOKEN`, `OWN_BRANCH` and `DEFAULT_BRANCH` from
 * `env`, ends its search within its own 20 seconds, and writes its `Branch runs unread` warning to this process's log.
 */
export function recordedDeletedPractice(root: string, env: NodeJS.ProcessEnv = process.env): DeletedPracticeVersion {
  const reader = join(root, ".github/actions/change-base/other-branches.py");
  return (line) => {
    try {
      const found = execFileSync("python3", ["-I", reader, "--deleted-practice"], {
        input: line.join("\n"), encoding: "utf8", env, stdio: ["pipe", "pipe", "inherit"],
      }).split(" ")[0]?.trim();
      return found || undefined;
    } catch {
      return undefined;
    }
  };
}

/**
 * A branch rebuilt on an open batch's version, as a held batch's repair is, starts at the newest version of a batch
 * branch, `infinitary-batch/<id>`, or of a practice version, `refs/infinitary/practice/<id>`, the batch line told it
 * to rebuild on, that it holds and that holds its merge point with its base, as `.github/actions/change-base` finds it
 * for the branch's own check. Built on no batch branch's current version, it
 * starts at the newest earlier version `earlier` names on its own first-parent line, as that step also finds one: a
 * batch combined again, regenerated or merged with new hashes leaves its earlier version on no batch branch, and a
 * branch's last passing version is usually built on one (INF-7643). The batch's other changes then count as none of
 * the branch's edits. Each of them ran its own phone check, and the batch runs none (docs/testing.md, "The phone check
 * on request"). A branch no batch version is under, or a clone whose batch branches cannot be read, keeps its base.
 * `listed` adds versions the place the project lives lists that this clone keeps no ref of, as `pnpm check:changed`
 * reads the practice versions there, since the fetch the batch line names leaves none behind. Built on no practice
 * version a ref still names, it starts at the one `deleted` finds, as that step does once the app deleted the ref
 * (INF-19357): the check of the rebuild below the branch, or of a change between, named it while the ref stood.
 */
export function batchBase(
  base: string, head: string, git: (args: string[]) => string, earlier?: EarlierBatchVersions,
  listed: readonly string[] = [], deleted?: DeletedPracticeVersion,
): { base: string; batch?: string } {
  let refs: string[];
  let left: string;
  try {
    refs = git(["for-each-ref", "--format=%(objectname)", "refs/remotes/origin/infinitary-batch/"]).split("\n").filter(Boolean);
    left = git(["merge-base", base, head]).trim();
  } catch {
    return { base };
  }
  const practice: string[] = [];
  try {
    practice.push(...git(["for-each-ref", "--format=%(objectname)", "refs/infinitary/practice/"]).split("\n").filter(Boolean));
  } catch { /* A clone that cannot list practice versions reads batch branches alone. */ }
  practice.push(...listed);
  refs.push(...practice);
  const holds = (older: string, newer: string) => {
    try { git(["merge-base", "--is-ancestor", older, newer]); return true; } catch { return false; }
  };
  let from = left;
  for (const batch of refs) {
    if (batch !== from && holds(from, batch) && holds(batch, head)) from = batch;
  }
  if (from === left && earlier) {
    try {
      // Only the first-parent line counts, as in the branch check: a batch version merged in from the side is not
      // what the branch is built on.
      const line = git(["rev-list", "--first-parent", `${left}..${head}`]).split("\n").filter(Boolean);
      const day = git(["show", "-s", "--format=%cs", left]).trim();
      for (const version of earlier(line, day)) {
        if (version !== from && line.includes(version) && holds(from, version)) from = version;
      }
    } catch { /* Unread, the branch keeps its base, so its whole change counts. */ }
  }
  if (deleted && !practice.includes(from)) {
    try {
      // HEAD is never asked about, as in the branch check: whichever branch pushed it, it is this branch's own version.
      const line = git(["log", "--first-parent", "--date=format:%z", "--format=%H %cd", `${from}..${head}`])
        .split("\n").filter(Boolean).slice(1);
      const version = line.length ? deleted(line) : undefined;
      if (version && version !== from && holds(from, version)) from = version;
    } catch { /* Unread, the branch keeps the base found so far. */ }
  }
  return from === left ? { base } : { base: from, batch: from };
}

/**
 * Each file's edit in a change, from its zero-context diff read with `--full-index --no-renames`: the lines it removes
 * and adds, without hunk positions, which move when the base under the change moves, and a changed binary file by
 * the file it leaves.
 */
export function fileEdits(diff: string): Map<string, string> {
  const edits = new Map<string, string>();
  for (const section of diff.split(/^diff --git /m).slice(1)) {
    const lines = section.split("\n");
    const start = lines.findIndex((line) => line.startsWith("@@"));
    const header = start < 0 ? lines : lines.slice(0, start);
    const removed = header.find((line) => line.startsWith("--- "))?.slice(4);
    const added = header.find((line) => line.startsWith("+++ "))?.slice(4);
    const path = added && added !== "/dev/null" ? added.replace(/^b\//, "")
      : removed && removed !== "/dev/null" ? removed.replace(/^a\//, "") : /^a\/(.*) b\/(.*)$/.exec(lines[0]!)?.[2];
    if (!path) continue;
    // A mode change, a binary file or an empty file has no lines; the file it leaves names its edit.
    const left = /^index [0-9a-f]+\.\.([0-9a-f]+)/m.exec(header.join("\n"))?.[1] ?? "none";
    const kind = header.filter((line) => /^(new|deleted) file mode|^old mode|^new mode|^Binary files/.test(line));
    const body = start < 0 ? [] : lines.slice(start).filter((line) => /^[+-]/.test(line));
    edits.set(path, [...kind, ...(body.length ? [] : [`left ${left}`]), ...body].join("\n"));
  }
  return edits;
}

/** A file's text on both sides of an edit: at the edit's merge point, then at its version. */
export type EditSides = { before: string; after: string };

/**
 * Whether an edit's lines, removed and added in the order fileEdits lists them, turn `before` into `after`. A block
 * whose neighbor ends or starts with the same lines, such as a words entry's closing tags, can be drawn from more than
 * one starting line, and which one git picks moves with the lines around the block and, in a zero-context diff, with
 * its distance from the end of the file, since git first cuts off the end both sides share.
 */
function draws(edit: string, { before, after }: EditSides): boolean {
  const from = before.split("\n");
  const to = after.split("\n");
  // Each place in `from` a drawing can have reached with the lines used so far; it then stands `ahead` lines on in `to`.
  let ahead = 0;
  const readOn = (starts: Iterable<number>) => {
    const reached = new Set<number>();
    for (let at of starts) while (!reached.has(at)) {
      reached.add(at);
      if (at < from.length && from[at] === to[at + ahead]) at++;
    }
    return reached;
  };
  let reached = readOn([0]);
  for (const line of edit.split("\n")) {
    if (!/^[+-]/.test(line)) continue;
    const removed = line.startsWith("-");
    const next = [...reached].filter((at) => (removed ? from[at] : to[at + ahead]) === line.slice(1));
    ahead += removed ? -1 : 1;
    reached = readOn(removed ? next.map((at) => at + 1) : next);
  }
  return reached.has(from.length) && from.length + ahead === to.length;
}

/** Reads a file's sides at the last pass's edit and at the edit now. */
export type ReadSides = (path: string) => { since: EditSides; now: EditSides };

/**
 * Whether an edit at the last pass and one now, each its lines as fileEdits lists them, are the same edit. Lines in
 * another order are the same edit only when git drew it from another line: the lines of one version, in their order,
 * then draw the other's edit in the file `read` gives. An edit that reorders its own lines is a newer one, since no pass
 * ran them in that order.
 */
function sameEdit(pass: string, now: string, read?: () => ReturnType<ReadSides>): boolean {
  if (pass === now) return true;
  const sorted = (edit: string) => edit.split("\n").sort().join("\n");
  if (!read || sorted(pass) !== sorted(now)) return false;
  const sides = read();
  return draws(pass, sides.now) || draws(now, sides.since);
}

/**
 * INF-4071 (the captain's "Only the change's own edits"): the files whose edit differs between the change as it stood
 * at its last passing version and the change now, each read from its own merge point. A file whose edit is the same
 * (sameEdit) counts nothing, even when bringing the branch up to date moved main's lines around it, and a file the
 * change no longer edits counts, since its version now is not the one that passed.
 */
export function ownEdits(since: string, now: string, read?: ReadSides): string[] {
  const before = fileEdits(since);
  const after = fileEdits(now);
  const same = (path: string) => {
    const pass = before.get(path);
    const current = after.get(path);
    return pass !== undefined && current !== undefined && sameEdit(pass, current, read && (() => read(path)));
  };
  return [...new Set([...before.keys(), ...after.keys()])].sort().filter((path) => !same(path));
}

/** A zero-context diff section's hunks, each its `@@` line and then its own lines. */
function sectionHunks(section: string): string[][] {
  const hunks: string[][] = [];
  for (const line of section.split("\n")) {
    if (line.startsWith("@@")) hunks.push([line]);
    else hunks.at(-1)?.push(line);
  }
  return hunks;
}

const editedLines = (hunk: readonly string[]) => hunk.slice(1).filter((line) => /^[+-]/.test(line));

/** A file with only some of its zero-context hunks applied. */
function withHunks(before: string, hunks: readonly string[][]): EditSides {
  const lines = before.split("\n");
  for (const hunk of hunks.toReversed()) {
    const [, start, count] = /^@@ -(\d+)(?:,(\d+))? /.exec(hunk[0]!)!;
    const removed = count === undefined ? 1 : Number(count);
    // With no removed line, git names the line the added ones follow.
    lines.splice(Number(start) - (removed ? 1 : 0), removed,
      ...editedLines(hunk).filter((line) => line.startsWith("+")).map((line) => line.slice(1)));
  }
  return { before, after: lines.join("\n") };
}

/**
 * The hunks of a file's edit now that its edit at the last pass held too. The two edits' hunks are read in order and
 * cut wherever both have reached the same lines, `newer` ones aside, so that each run between two cuts is compared
 * alone, and a block that changed leaves the ones around it proven. Blocks that traded places share a run with any block
 * they moved past, and none of them is proven, since the lines alone cannot say which one moved.
 */
function provenHunks(
  pass: readonly string[][], now: readonly string[][], newer: ReadonlySet<string>, read?: () => ReturnType<ReadSides>,
): Set<string[]> {
  const proven = new Set<string[]>();
  const matched = (hunk: string[]) => editedLines(hunk).filter((line) => !newer.has(line.slice(1)));
  // Without a line to match, a hunk stands at no cut.
  const left = { pass: pass.filter((hunk) => matched(hunk).length), now: now.filter((hunk) => matched(hunk).length) };
  let run = { pass: [] as string[][], now: [] as string[][] };
  // How many more of each line, then of all lines, the run's hunks at the pass hold.
  const more = new Map<string, number>();
  let ahead = 0;
  while (left.pass.length || left.now.length) {
    const side = left.pass.length && (ahead <= 0 || !left.now.length) ? "pass" : "now";
    const step = side === "pass" ? 1 : -1;
    const hunk = left[side].shift()!;
    run[side].push(hunk);
    for (const line of matched(hunk)) {
      const count = (more.get(line) ?? 0) + step;
      if (count) more.set(line, count);
      else more.delete(line);
      ahead += step;
    }
    if (more.size) continue;
    const { pass: passRun, now: nowRun } = run;
    const alone = read && (() => {
      const sides = read();
      return { since: withHunks(sides.since.before, passRun), now: withHunks(sides.now.before, nowRun) };
    });
    const edit = (hunks: string[][]) => hunks.flatMap(editedLines).join("\n");
    if (sameEdit(edit(passRun), edit(nowRun), alone)) for (const each of nowRun) proven.add(each);
    run = { pass: [], now: [] };
  }
  return proven;
}

/**
 * The zero-context diff a words, generated-file or test reader reads after a pass: `changeDiff`, those files' diff over
 * the whole change, leaving out each hunk the change's own edit at its last pass (`passEdit`) held as the edit now
 * (`nowEdit`) does, each read from its own merge point as ownEdits reads them, with `read` giving the file at both
 * (provenHunks). An edit the pass already proved then counts for nothing, while one that lost a line or only puts its
 * lines in another order is kept, as is every hunk with a line whose count differs, whole. Kept hunks are a subset of
 * the whole change's, so a request after a pass never reaches a part the whole change would not. A kept hunk's old side
 * is renumbered against the file with only the kept hunks undone, since `before` rebuilds the old file from them and
 * reads removed lines there. A file whose lines all have the count they had, such as one with a binary, mode-only or
 * reordering edit and nothing newer, is kept whole.
 */
export function sinceDiff(changeDiff: string, passEdit: string, nowEdit: string, read?: ReadSides): string {
  const fileHunks = (edit: string) => new Map(edit.split(/^(?=diff --git )/m)
    .flatMap((section) => [...fileEdits(section).keys()].map((path) => [path, sectionHunks(section)] as const)));
  const pass = fileHunks(passEdit);
  const now = fileHunks(nowEdit);
  const count = (hunks: string[][] = []) => {
    const counts = new Map<string, number>();
    for (const line of hunks.flatMap(editedLines)) counts.set(line, (counts.get(line) ?? 0) + 1);
    return counts;
  };
  return changeDiff.split(/^(?=diff --git )/m).map((section) => {
    if (!section.startsWith("diff --git ")) return section;
    const lines = section.split("\n");
    const start = lines.findIndex((line) => line.startsWith("@@"));
    const header = start < 0 ? lines : lines.slice(0, start);
    const added = header.find((line) => line.startsWith("+++ "))?.slice(4);
    const removed = header.find((line) => line.startsWith("--- "))?.slice(4);
    const path = added && added !== "/dev/null" ? added.replace(/^b\//, "") : removed?.replace(/^a\//, "");
    if (start < 0 || !path) return section;
    const before = count(pass.get(path));
    const after = count(now.get(path));
    // A line matches by its text alone, whichever side of the edit it was on.
    const own = new Set([...new Set([...before.keys(), ...after.keys()])]
      .filter((line) => before.get(line) !== after.get(line)).map((line) => line.slice(1)));
    if (!own.size) return section;
    const hunks = sectionHunks(section);
    const proven = provenHunks(pass.get(path) ?? [], hunks, own, read && (() => read(path)));
    let offset = 0;
    let dropped = false;
    const kept: string[] = [];
    for (const hunk of hunks) {
      const [head, ...body] = hunk;
      const parts = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/.exec(head!);
      if (!parts) return section;
      const oldCount = parts[1] === undefined ? 1 : Number(parts[1]);
      const newStart = Number(parts[2]);
      const newCount = parts[3] === undefined ? 1 : Number(parts[3]);
      if (proven.has(hunk) && !editedLines(hunk).some((line) => own.has(line.slice(1)))) { dropped = true; continue; }
      // git names the line before a removal on the new side, and the line before an insertion on the old side.
      const oldStart = (newCount === 0 ? newStart + 1 : oldCount === 0 ? newStart - 1 : newStart) + offset;
      kept.push(dropped ? `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@${parts[4]}` : head!, ...body);
      offset += oldCount - newCount;
    }
    const trailing = lines.at(-1) === "" && kept.at(-1) !== "" ? [""] : [];
    return [...header, ...kept, ...trailing].join("\n");
  }).join("");
}

/**
 * Fix 6 of the Dec 5 daily velocity review: `diff` with each of `files` it holds no section for added as `sincePass`
 * reads it, the file's diff from its passed version to now. partReach counts every part edited for a changed test file
 * it cannot find in the diff, so a file whose version now is the one that passed gets a section with no hunk and
 * reaches no part.
 */
export function withPassDiffs(diff: string, files: readonly string[], sincePass: (path: string) => string): string {
  const read = diffHunks(diff);
  const added = files.filter((path) => !read.has(path)).map((path) => {
    const own = sincePass(path);
    return diffHunks(own).has(path) ? own : `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n`;
  });
  return [diff, ...added].filter(Boolean).map((each) => each.endsWith("\n") ? each : `${each}\n`).join("");
}

/** A version of the change: its commit, and the commit its edit is read from, its merge point with its base. */
export type ChangeVersion = { point: string; head: string };

/**
 * The edits the change made since its last pass: the files they reach, and those files' zero-context diff, which holds
 * the lines an edit left and the ones it came to. Git merges the passed edit onto the current merge point, as bringing
 * the branch up to date does, so what differs from the result is the change's own, wherever main moved the lines around
 * it. Where main changed the same lines, git cannot say where the edit belongs. Such a file is compared by its lines
 * instead (ownEdits, sinceDiff), unless one of its own lines is gone from the place it passed at: neither comparison
 * shows a place, so the file is then read from its passed text, and main's lines at that spot count with it.
 */
export function editsSince(
  git: (args: string[]) => string, pass: ChangeVersion, now: ChangeVersion,
): { files: string[]; diff: (files: readonly string[]) => string } {
  const merged = (...options: string[]) => {
    let output: string;
    try {
      output = git(["merge-tree", "--write-tree", "--no-messages", "--name-only", "-z", ...options,
        `--merge-base=${pass.point}`, pass.head, now.point]);
    } catch (error) {
      // Status 1 is a merge with conflicts, which still writes its tree and names their files.
      const { status, stdout } = error as { status?: number; stdout?: string };
      if (status !== 1 || !stdout) throw error;
      output = stdout;
    }
    const [tree, ...conflicts] = output.split("\0").filter(Boolean);
    return { tree: tree!, conflicts };
  };
  const clean = merged();
  const conflicts = new Set(clean.conflicts);
  // The passed text stands wherever it conflicts, so every line that left it shows.
  const { tree } = conflicts.size ? merged("-X", "ours") : clean;
  const edits = (from: string, to: string, files: Iterable<string>, ...options: string[]) => {
    const paths = [...files];
    return paths.length ? git(["diff", "-U0", "--no-renames", ...options, from, to, "--", ...paths]) : "";
  };
  const sections = (diff: string) => new Map(diff.split(/^(?=diff --git )/m)
    .flatMap((section) => [...fileEdits(section)].map(([path, edit]) => [path, { section, lines: edit.split("\n") }] as const)));

  const passEdit = edits(pass.point, pass.head, conflicts, "--full-index");
  const nowEdit = edits(now.point, now.head, conflicts, "--full-index");
  const text = (commit: string, path: string) => { try { return git(["show", `${commit}:${path}`]); } catch { return ""; } };
  const sides = ({ point, head }: ChangeVersion, path: string) => ({ before: text(point, path), after: text(head, path) });
  const read: ReadSides = (path) => ({ since: sides(pass, path), now: sides(now, path) });
  const passed = sections(passEdit);
  const left = new Set([...sections(edits(tree, now.head, conflicts))].filter(([path, { lines }]) => {
    const own = new Set(passed.get(path)?.lines.filter((line) => /^[+-]/.test(line)));
    return lines.some((line) => own.has(line.replace(/^[+-]/, (sign) => sign === "+" ? "-" : "+")));
  }).map(([path]) => path));

  const byLines = new Set(ownEdits(passEdit, nowEdit, read).filter((path) => !left.has(path)));
  const byPlace = git(["diff", "--name-only", "-z", "--no-renames", tree, now.head, "--"]).split("\0")
    .filter((path) => path && (!conflicts.has(path) || left.has(path)));
  return {
    files: [...byPlace, ...byLines].sort(),
    diff: (files) => {
      const lines = files.filter((path) => byLines.has(path));
      const placed = sections(edits(tree, now.head, files.filter((path) => !byLines.has(path))));
      return withPassDiffs(sinceDiff(edits(now.point, now.head, lines), passEdit, nowEdit, read), files,
        (path) => placed.get(path)?.section ?? "");
    },
  };
}

function main(): void {
  const { values } = parseArgs({ options: {
    base: { type: "string", default: "origin/main" },
    head: { type: "string", default: "HEAD" },
    // INF-4071: the version whose affected request last passed; the change's own edits since it choose the parts.
    since: { type: "string" },
    // The run each earlier version passed or failed in; without one, no file worked out from merged code keeps its pass.
    "since-run": { type: "string" },
    "failed-run": { type: "string" },
    // Fix 2 of the phone queue review: the version of the branch's newest request, which failed, the folder holding
    // its pass records, and the file this request keeps the passes it leaves out in, for the request after it.
    failed: { type: "string" },
    "failed-passes": { type: "string" },
    kept: { type: "string" },
    // The newest passing on-request check of main's part-times.json.
    times: { type: "string" },
    placement: { type: "string" },
    request: { type: "boolean", default: false },
    // Explicit ordinary coverage, including an empty string for every live part.
    coverage: { type: "string" },
    device: { type: "string" },
  } });
  const root = fileURLToPath(new URL("..", import.meta.url));
  const git = (args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
  const virtualMac = Boolean(process.env.PHONE_VIRTUAL_MAC);
  const readable = readableBase(values.base, git);
  if ("refused" in readable) {
    console.error(readable.refused);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Native phone gate\n\n${readable.refused}\n`);
    process.exitCode = 1;
    return;
  }
  const merged = requestBase(readable.base, values.head, git);
  if (merged.ignored) console.error(`Phone base ${values.base} is behind this branch's merge point with main; comparing with ${merged.base} instead.`);
  const earlier = recordedBatchVersions(root);
  const deleted = recordedDeletedPractice(root);
  const onBatch = batchBase(merged.base, values.head, git, earlier, [], deleted);
  const base = { base: onBatch.base, ignored: merged.ignored };
  if (onBatch.batch) console.error(`This branch is built on the batch or practice version ${onBatch.batch}; comparing with it.`);
  // The phone's generated files are not committed, so a version is compared as scripts/phone-files.ts builds it.
  const sincePass = Boolean(values.since || values.failed);
  const version = (from: string, head: string) => phoneVersion(root, from, head, { sincePass });
  // Chooses the parts the change reaches, comparing only the change's own edits since `sinceCommit` when it names one;
  // `wholeEdited` names the parts whose test code the whole change edits (requestedParts).
  const choose = (sinceCommit: string | undefined, passRun: string | undefined, wholeEdited: readonly string[] = []) => {
    let paths: string[] | undefined;
    let now: ReturnType<typeof version> | undefined;
    try {
      now = version(base.base, values.head);
      paths = git(["diff", "--name-only", "-z", now.point, now.head, "--"]).split("\0").filter(Boolean);
    } catch (error) {
      // An unreadable comparison must not silently omit the gate.
      console.error(`The change could not be read: ${(error as Error).message}`);
    }
    // INF-4071: after a pass, only the files the change's own edits since that version reach count; the others keep
    // the earlier pass as their proof. A last pass that cannot be read leaves the whole change counted.
    let since: { commit: string; batch?: string; workedOut?: { run: string; files: string[] } } & ReturnType<typeof editsSince> | undefined;
    if (sinceCommit && now) {
      try {
        const last = batchBase(requestBase(readable.base, sinceCommit, git).base, sinceCommit, git, earlier, [], deleted);
        if (last.batch) console.error(`The earlier version ${sinceCommit} was built on the batch version ${last.batch}; reading its edit from it.`);
        const pass = version(last.base, sinceCommit);
        since = { commit: sinceCommit, ...(last.batch ? { batch: last.batch } : {}), ...editsSince(git, pass, now) };
        // A pass over a committed host is no proof of the one its sources build.
        if (passRun && ![sinceCommit, values.head].some((commit) => holdsPhoneFiles(root, commit))) {
          try {
            const files = workedOutHosts(git, pass, now, since, since.files.filter((path) => PHONE_HOSTS.test(path)), bridgeValues(root));
            if (files.length) since = { ...since, files: since.files.filter((path) => !files.includes(path)), workedOut: { run: passRun, files } };
          } catch (error) {
            console.error(`The card and panel hosts count as edited since ${sinceCommit}: ${(error as Error).message}`);
          }
        }
        paths = since.files;
      } catch {
        console.error(`Phone version ${sinceCommit} could not be read; comparing the whole change with ${base.base}.`);
      }
    }
    // INF-17036: a Swift or Kotlin file whose whole change since the merge point touches only comments builds the same
    // app and tests, so it is no phone input; an unreadable side keeps it. Both sides are read from the compared trees,
    // which alone hold the generated files.
    let quiet: string[] = [];
    if (paths && now) {
      const { point, head } = now;
      const show = (tree: string, path: string) => { try { return git(["show", `${tree}:${path}`]); } catch { return undefined; } };
      quiet = paths.filter((path) => commentOnly(path, show(point, path), show(head, path)));
      paths = paths.filter((path) => !quiet.includes(path));
    }
    // The test files the comparison counts, so a narrowed comparison reads no other test file's edits.
    const macTests = PHONE_PARTS.flatMap((part) => "mac" in part && part.mac ? [suiteFile(part)!] : []);
    const testSpec = since ? since.files.filter((path) => path.startsWith(UI_TESTS) || hostedTest(path)) : [UI_TESTS, APP_TESTS, ...macTests];
    // Fix 4 of the daily velocity review (the captain's "compare words and test edits only since that pass"): after a
    // pass, the words, generated-file and test readers read only the change's own edits since it (editsSince), so an
    // edit the pass already proved reaches no part again.
    const changeDiff = (files: string[]) =>
      since ? since.diff(files) : git(["diff", "-U0", "--no-renames", now!.point, now!.head, "--", ...files]);
    let generatedDiff: string | undefined;
    if (paths?.includes(GENERATED_CONTRACT)) {
      try {
        generatedDiff = changeDiff([GENERATED_CONTRACT]);
      } catch { /* An unreadable file comparison selects the gate. */ }
    }
    const decision = phoneDecision(paths, generatedDiff, { virtualMac });
    const { partInputs, packageTests } = packageTestInputs(decision.reasons);
    const readFile = (path: string) => { try { return readFileSync(path, "utf8"); } catch { return undefined; } };
    let placement: Placement[] = [];
    let reached: string[] = [];
    let edited: string[] = [];
    let alone = false;
    if (decision.run) {
      let testDiff: string | undefined;
      try {
        testDiff = testSpec.length ? changeDiff(testSpec) : "";
      } catch { /* Counted as every part edited. */ }
      const generated = new Map<string, string[] | undefined>();
      const changedGenerated = partInputs.filter((path) =>
        (GENERATED_ENTRIES as readonly string[]).includes(path) || phoneWordsFile(path));
      if (changedGenerated.length) {
        let hostModules: Record<string, string[]> | undefined;
        try {
          hostModules = JSON.parse(readFile(join(root, HOST_MODULES)) ?? "null") ?? undefined;
        } catch { /* With no record read, a host's own code keeps every owner. */ }
        const sources = new Map<string, string>();
        try {
          const held = git(["ls-files", "-z", "--", "ios/"]).split("\0");
          for (const path of new Set([...held, ...writtenPhoneFiles(root)].filter((each) => each.startsWith("ios/") && each.endsWith(".swift")))) {
            const text = readFile(join(root, path));
            if (text !== undefined) sources.set(path, text);
          }
        } catch { /* With no sources read, each generated file keeps every part. */ }
        const hosts = catalogHosts(PHONE_CATALOG, hostModules, (path) => readFile(join(root, path)));
        for (const path of changedGenerated) {
          let diff: string | undefined;
          try { diff = changeDiff([path]); } catch { /* Every part keeps it. */ }
          const after = readFile(join(root, path));
          generated.set(path, !sources.size ? undefined : phoneWordsFile(path)
            ? wordsReach(diff, after, sources, path, hostCodeReach(path, paths ?? [], hostModules), hosts)
            : generatedReach(diff, after, sources, path));
        }
      }
      alone = !virtualMac && packageTestsAlone(packageTests, partInputs, generated);
      if (!alone) {
        // The working tree is the change's head.
        const read = (path: string) => readFile(join(root, path));
        let testFiles: string[] = [];
        try {
          testFiles = readdirSync(join(root, UI_TESTS)).filter((name) => name.endsWith(".swift")).map((name) => UI_TESTS + name);
        } catch { /* No UI tests left: an edited one counts every part. */ }
        // An unreadable comparison counts every part edited.
        const reach = paths ? partReach(partInputs, testDiff, testFiles, read, PHONE_PARTS, generated)
          : names(PHONE_PARTS).map((part): PartReach => ({ part, distance: 0, why: "the change could not be read" }));
        // The virtual Mac switch and an unreadable comparison run everything reached, so nothing counts as shared.
        const narrows = values.request && paths && !virtualMac;
        reached = (narrows ? reachedParts(partInputs, reach) : reach).map((each) => each.part);
        edited = reach.filter((each) => each.distance === 0).map((each) => each.part);
        placement = values.request
          ? (narrows ? requestedParts(partInputs, reach, wholeEdited) : reach.map((each) => ({ ...each, shared: false })))
            .map((each) => ({ ...each, kept: true, reason: "requested affected parts" }))
          : placeParts(reach, partTimes(values.times ? readFile(values.times) : undefined), { virtualMac });
      }
    }
    return { paths, quiet, since, decision, placement, reached, edited, alone, packageTests };
  };
  const { paths, quiet, since, decision, placement, reached, alone, packageTests } =
    choose(values.since, values["since-run"], values.since && values.request ? choose(undefined, undefined).edited : []);
  // Fix 2 of the phone queue review (the captain's "a request after a failed one keeps the parts that passed, when
  // edits since reach none of them"): an affected request after the branch's newest request failed leaves out each pass
  // that request passed or kept whose part the change's own edits since its version reach none of. A record or
  // comparison that cannot be read keeps nothing, so every pass of the selection runs.
  type WorkedOut = NonNullable<typeof since>["workedOut"];
  let failed: { commit: string; passed: string[]; reached: string[]; kept: PhoneJob[]; workedOut?: WorkedOut } | undefined;
  if (values.failed && values["failed-passes"] && values.request && values.coverage === undefined) {
    try {
      const passed = failedRequestPasses(values["failed-passes"]);
      const later = passed.length ? choose(values.failed, values["failed-run"]) : undefined;
      if (later && !later.since) throw new Error(`the change since ${values.failed} could not be read`);
      failed = { commit: values.failed, passed, reached: later?.reached ?? [], kept: [], workedOut: later?.since?.workedOut };
    } catch (error) {
      console.error(`The failed request's passes at ${values.failed} are not kept: ${(error as Error).message}.`);
    }
  }
  let kept = placement.filter((each) => each.kept).map((each) => each.part);
  if (values.coverage !== undefined) {
    const named = values.coverage.split(/\s+/).filter(Boolean);
    for (const part of named) if (!EVERY.includes(part)) throw new Error(`Unknown phone part: ${part}`);
    kept = named.length ? EVERY.filter((part) => named.includes(part)) : [...EVERY];
  }
  const repeats = phoneRepeatPlan(kept, placement);
  const explicit = !values.request || values.coverage !== undefined;
  // The reached parts this request leaves for the full run; a request that names its coverage leaves none by this rule.
  const waiting = explicit ? [] : reached.filter((part) => !kept.includes(part));
  // A request that keeps no part runs nothing anywhere, whatever screen the change edits.
  const screens = explicit || !kept.length ? [] : appScreenEdits(paths ?? []);
  const selection = chooseRequest(kept, placement, {
    explicit, named: values.coverage !== undefined && values.coverage !== "", device: values.device, screens: screens.length > 0,
  });
  const { iphoneOnly, devices } = selection;
  console.log(`devices=${JSON.stringify(devices)}`);
  console.log(`full=${selection.full}`);
  console.log(`repeat_parts=${selection.repeats.join(" ")}`);
  console.log(`repeat_tests=${JSON.stringify(selection.repeatTests)}`);
  console.log(`iphone_parts=${iphoneOnly.join(" ")}`);
  console.log(`ipad_parts=${selection.ipadParts.join(" ")}`);
  console.log(`duo_parts=${selection.duoParts.join(" ")}`);
  const run = values.coverage === undefined ? decision.run : kept.length > 0;
  console.log(`run=${run}`);
  console.log(`parts=${kept.join(" ")}`);
  // INF-5387's plan, piece 2: the request's passes dealt into jobs, one phone Mac each (`phone.yml`'s matrix).
  const passTimes = JSON.parse(readFileSync(join(root, PHONE_PART_TIMES), "utf8")) as PhonePassTimes;
  if (failed) failed.kept = keptPasses(requestPasses(selection), failed.passed, failed.reached);
  const packageOnly = alone && run && !kept.length;
  const jobs = packageOnly ? [packageTestJob(packageTests)] : run ? requestJobs(selection, passTimes, failed?.kept) : [];
  if (values.kept) {
    mkdirSync(dirname(values.kept), { recursive: true });
    writeFileSync(values.kept, `${JSON.stringify({ passed: (failed?.kept ?? []).map(phonePassName) }, null, 2)}\n`);
  }
  console.log(`jobs=${JSON.stringify(jobs)}`);
  // A request that stops at its first failed pass stops its other jobs too.
  console.log(`stop_early=${requestStopsEarly(selection)}`);
  console.log(`small=${smallPhoneCheck(jobs)}`);
  if (values.placement) writeFileSync(values.placement, `${JSON.stringify({ run, base: base.base, ...(base.ignored ? { ignoredBase: base.ignored } : {}), ...(onBatch.batch ? { batch: onBatch.batch } : {}), ...(since ? { since: since.commit, ...(since.batch ? { sinceBatch: since.batch } : {}), ownEdits: since.files, ...(since.workedOut ? { workedOut: since.workedOut } : {}) } : {}), ...(failed ? { failed: { commit: failed.commit, reachedSince: failed.reached, kept: failed.kept.map(phonePassName), ...(failed.workedOut ? { workedOut: failed.workedOut } : {}) } } : {}), inputs: decision.reasons, ...(quiet.length ? { commentOnly: quiet } : {}), ...(packageOnly ? { packageTests } : {}), parts: placement, coverage: kept, iphoneOnly, screens, repeats, ...(waiting.length ? { waiting } : {}), jobs }, null, 2)}\n`);
  const workedOutLine = (commit: string, workedOut: WorkedOut) => workedOut
    ? [`Kept from run ${workedOut.run} at ${commit}: ${workedOut.files.join(", ")}. They differ since then only by what merged code made of them. That run passed the parts they reached then, or kept them from the run its own summary names; a break only two changes' card code makes together, or one in a part main gave these files since that this request does not start, shows at the daily run on main.`, ""]
    : [];
  const row = (each: Placement) =>
    `- ${each.kept ? "Runs" : "Left"}: ${each.part}, distance ${each.distance}, ${each.minutes === undefined ? "no time" : `${each.minutes.toFixed(1)} minutes`}: ${each.reason}; ${each.why}`;
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY,
    ["### Native phone gate", "",
      ...(base.ignored ? [`The requested base ${base.ignored} is behind this branch's merge point with main, so the change is read from ${merged.base}.`, ""] : []),
      ...(onBatch.batch ? [`This branch is built on the batch version ${onBatch.batch}, so the change is read from it; each of the batch's other changes ran its own phone check.`, ""] : []),
      ...(since ? [`Only the change's own edits since its last pass at ${since.commit}${since.batch ? `, read from the batch version ${since.batch} it was built on,` : ""} count; the earlier pass stays the proof for every other part. Edited since: ${since.files.join(", ") || "nothing"}.`, "", ...workedOutLine(since.commit, since.workedOut)] : []),
      ...(failed ? [`The branch's newest request failed at ${failed.commit}. The change's own edits since then reach ${failed.reached.join(", ") || "no part"}; its passes of the other parts stay their proof and run again only when their part is reached. Kept: ${failed.kept.map(phonePassName).join(", ") || "none"}.`, "", ...workedOutLine(failed.commit, failed.workedOut)] : []),
      ...(quiet.length ? [`These files change only comments, so they reach no part: ${quiet.join(", ")}.`, ""] : []),
      ...(decision.run ? decision.reasons.map((reason) => `- ${reason}`) : ["No phone input the gate uses changed beyond the contract version number and comments."]),
      ...(packageOnly ? ["", `The change's phone inputs are package test fixtures and generated files that reach no part, so one job runs ${packageTests.join(", ")} alone on a phone Mac, with no app build or simulator.`] : []),
      "", `Ordinary coverage: ${kept.join(" ") || "none"}; complete live selection: ${repeats.full}.`,
      ...(waiting.length ? [`Reached only through a file nearly every part shares, so left for the next full run: ${waiting.join(", ")}.`] : []),
      `On the iPhone only: ${iphoneOnly.join(" ") || "none"}.`,
      ...(explicit || !kept.length ? [] : [screens.length
        ? `The change edits the phone app's screens (${screens.join(", ")}), so the iPad and the iPhone Duo also run the parts near the change.`
        : "The change edits none of the phone app's screens, so the iPad and the iPhone Duo run only the parts whose test code changed."]),
      `On the iPad: ${selection.ipadParts.join(" ") || "none"}.`,
      `On the iPhone Duo: ${selection.duoParts.join(" ") || "none"}.`,
      `Two additional passes on the iPhone (the iPad and the Duo run each of their own parts once): ${repeats.repeatParts.join(" ") || "none"}.`,
      ...Object.entries(selection.named ? {} : selection.toolTests ?? {}).map(([part, tests]) => `Edited tool tests every ${part} pass runs: ${tests.join(", ")}.`),
      "", ...(jobs.length ? ["#### Jobs", "", ...jobs.map((job) => `- ${job.label}: ${job.passes.map((pass) => `${pass.part}${pass.round > 1 ? ` round ${pass.round}` : ""} (${pass.device})`).join(", ")}`), ""] : []), ...(placement.length ? ["#### Parts", "", ...placement.map(row), ""] : [])].join("\n"));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
