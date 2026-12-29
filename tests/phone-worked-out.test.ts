import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { editsSince, phoneDecision } from "../scripts/affected-phone";
import { bridgeValues, workedOutHosts } from "../scripts/phone-worked-out";
import { scratchDir } from "./helpers/scratchDirs";

// The captain's approved "keep an iPhone pass over worked-out values", from their question why a change left out of a
// batch takes so long to rejoin: a rebuilt change keeps its last iPhone pass when its own hand-written edits are the
// same as at that pass and only the bridge's fingerprint and the card and panel hosts built from it differ. The
// fingerprint is proven by computing it again, and a hand edit anywhere else in its file counts as before.
vi.setConfig({ testTimeout: 60_000 });

const FRAME = "src/shared/plugins/frameScript.ts";
const CARD = "ios/Infinitary/InfinitaryApp/CardAssets/CardHost.generated.js";
const PANEL = "ios/Infinitary/InfinitaryApp/CardAssets/PanelHost.generated.js";
type Files = Record<string, string>;
type Versions = { passPoint: Files; pass: Files; nowPoint: Files; now: Files };

const fingerprint = (script: string) =>
  `sha256-${createHash("sha256").update(script).digest("base64")}`;

/** Commits each case's four versions in one project and answers the files whose pass is kept, case by case. */
function kept(cases: readonly Versions[]): { found: string[]; kept: string[] }[] {
  const folder = scratchDir("phone-worked-out-");
  const git = (args: string[], input = "") =>
    execFileSync("git", args, {
      cwd: folder,
      encoding: "utf8",
      input,
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["pipe", "pipe", "pipe"],
    });
  const data = (text: string) => `data ${Buffer.byteLength(text)}\n${text}\n`;
  const names = ["passPoint", "pass", "nowPoint", "now"] as const;
  git(["init", "--quiet"]);
  git(
    ["fast-import", "--quiet"],
    cases
      .flatMap((each, at) =>
        names.map((name) =>
          [
            `commit refs/heads/${name}${at}\ncommitter Test <test@example.invalid> 0 +0000\n${data("")}`,
            ...Object.entries(each[name]).map(
              ([path, text]) => `M 100644 inline ${path}\n${data(text)}`,
            ),
          ].join(""),
        ),
      )
      .join(""),
  );
  const values = bridgeValues(folder);
  return cases.map((_, at) => {
    const pass = { point: `passPoint${at}`, head: `pass${at}` };
    const now = { point: `nowPoint${at}`, head: `now${at}` };
    const since = editsSince(git, pass, now);
    const hosts = since.files.filter((path) => path === CARD || path === PANEL);
    return { found: since.files, kept: workedOutHosts(git, pass, now, since, hosts, values) };
  });
}

it("works out the fingerprint this project pins from the version's own sources", () => {
  const root = join(__dirname, "..");
  const pinned = execFileSync("git", ["show", `HEAD:${FRAME}`], { cwd: root, encoding: "utf8" });
  expect(bridgeValues(root)(["HEAD"])).toEqual([/FRAME_BRIDGE_SHA256 = "(.*)"/.exec(pinned)?.[1]]);
});

// The approved plan's own fixtures: the version of each real change whose iPhone check passed and the version it was
// rebuilt as, each with its merge point. Of each version the fixture holds the bridge's module with every module it
// imports, package.json and the files edited since the pass outside docs-site/, as git held them; a host stands as its blob id, since only whether it differs is read.
describe("the real rebuilds that lost a pass", () => {
  type Rebuild = Record<keyof Versions, { commit: string; files: Record<string, string> }>;
  const { changes, texts } = JSON.parse(
    brotliDecompressSync(
      readFileSync("tests/fixtures/phone-changes/inf-19657-rebuilds.json.br"),
    ).toString(),
  ) as { changes: Record<string, { versions: Rebuild }>; texts: Record<string, string> };
  const read = () => {
    const names = Object.keys(changes);
    const results = kept(
      names.map((name) => {
        const files = (at: keyof Versions) =>
          Object.fromEntries(
            Object.entries(changes[name]!.versions[at].files).map(([path, blob]) => [
              path,
              texts[blob] ?? blob,
            ]),
          );
        return {
          passPoint: files("passPoint"),
          pass: files("pass"),
          nowPoint: files("nowPoint"),
          now: files("now"),
        };
      }),
    );
    return Object.fromEntries(
      results.map(({ found, kept }, at) => {
        const counted = found.filter((path) => !kept.includes(path));
        return [names[at], { kept, inputs: phoneDecision(counted).reasons }];
      }),
    );
  };

  it("keeps the pass of the two only worked-out values changed, and counts the other two's own edits", () => {
    const kit = "ios/Infinitary/InfinitaryKit";
    expect(read()).toEqual({
      "INF-18605": { kept: [CARD, PANEL, FRAME], inputs: [] },
      "INF-16702": { kept: [CARD, PANEL, FRAME], inputs: [] },
      "INF-17608": { kept: [], inputs: ["ios/Infinitary/InfinitaryApp/PhoneTasks.swift"] },
      "INF-15941": {
        kept: [],
        inputs: [
          `${kit}/Sources/InfinitaryKit/PhoneConversation.swift`,
          `${kit}/Sources/InfinitaryKit/ReadOnlySession.swift`,
          `${kit}/Tests/PhoneWeakLinkTests/PhoneWeakLinkTests.swift`,
          "scripts/generate-phone-contract.ts",
          "tests/helpers/phoneCall.ts",
        ],
      },
    });
  });
});

// Formal verification, bounded: a small project whose two hosts bundle the bridge as this project's do, over every set
// of up to two of the edits below made since the pass, with and without main's own edit to the bridge. The rule, from
// the captain's words: the hosts' pass is kept exactly when the change edited nothing since the pass that a host is
// built from, but for a fingerprint that is the one its sources give at both versions.
describe("every small set of edits since a pass", () => {
  // Each edit, and whether a host is built from what it changes.
  const EDITS = {
    "another line of the bridge's file": true,
    "a wrong fingerprint now": true,
    "a wrong fingerprint at the pass": true,
    "a piece the bridge splices in": true,
    "a module that only re-exports": true,
    "a runbook's data file": true,
    "a setting of package.json": true,
    "the lockfile": true,
    "a generator": true,
    "a command of package.json": false,
    "a page nothing bundles": false,
  } as const;
  type Edit = keyof typeof EDITS;
  const edits = Object.keys(EDITS) as Edit[];
  const sets: Edit[][] = [
    [],
    ...edits.map((edit) => [edit]),
    ...edits.flatMap((first, at) => edits.slice(at + 1).map((second) => [first, second])),
  ];

  /** A version of the small project: main's text of the bridge, whether the change is on it, and its edits since. */
  const version = (main: string, change: boolean, since: readonly Edit[], pin = ""): Files => {
    const has = (edit: Edit) => since.includes(edit);
    const mains = `main ${main}`;
    const own = change ? (has("a piece the bridge splices in") ? "own two" : "own one") : "none";
    const script = `(${mains}) [${own}] ${has("another line of the bridge's file") ? "typed" : ""}`;
    const pinned = pin || fingerprint(script);
    const frame = [
      'import { MAIN } from "./frameMain";',
      'import { OWN } from "@shared/plugins/frameOwn";',
      "",
      `const TAIL: string = "${has("another line of the bridge's file") ? "typed" : ""}";`,
      "",
      "export const FRAME_BRIDGE_SCRIPT = `(${MAIN}) [${OWN}] ${TAIL}`;",
      "",
      "/** The script's own fingerprint. */",
      `export const FRAME_BRIDGE_SHA256 = "${pinned}";`,
      "",
    ].join("\n");
    const card = change ? "card one" : "card";
    // The bundler leaves such a module out of the bundle, and so out of the modules recorded for it.
    const reExports = `export { CARD } from "./card${has("a module that only re-exports") ? "Two" : ""}";\n`;
    const runbook = `{ "version": ${has("a runbook's data file") ? 2 : 1} }\n`;
    const sideEffects = has("a setting of package.json");
    const lock = `zod${has("the lockfile") ? " patched" : ""}\n`;
    const generator = has("a generator") ? "// two\n" : "// one\n";
    // What the build writes: every input a host has shows in its text.
    const host = (...own: string[]) =>
      [
        script,
        "",
        "",
        pinned,
        "",
        "",
        ...own,
        reExports,
        runbook,
        sideEffects,
        lock,
        generator,
      ].join("\n");
    return {
      [FRAME]: frame,
      "src/shared/plugins/frameMain.ts": `export const MAIN = "${mains}";\n`,
      "src/shared/plugins/frameOwn.ts": `export const OWN = "${own}";\n`,
      "src/renderer/src/cards/card.ts": `export const CARD = "${card}";\n`,
      "src/renderer/src/cards/index.ts": reExports,
      "resources/runbooks/batches/panel/manifest.json": runbook,
      "package.json": `${JSON.stringify(
        { scripts: { check: has("a command of package.json") ? "two" : "one" }, sideEffects },
        null,
        2,
      )}\n`,
      "pnpm-lock.yaml": lock,
      "scripts/generate-phone-cards.ts": generator,
      "docs/page.md": has("a page nothing bundles") ? "two\n" : "one\n",
      [CARD]: host(card),
      [PANEL]: host(),
    };
  };
  const cases = ["one", "two"].flatMap((main) => sets.map((since) => ({ main, since })));
  const stale = fingerprint("typed by hand");
  const results = () =>
    kept(
      cases.map(({ main, since }) => ({
        passPoint: version("one", false, []),
        pass: version(
          "one",
          true,
          [],
          since.includes("a wrong fingerprint at the pass") ? stale : "",
        ),
        nowPoint: version(main, false, []),
        now: version(main, true, since, since.includes("a wrong fingerprint now") ? stale : ""),
      })),
    ).map((result, at) => ({ ...cases[at]!, ...result }));

  it("keeps a differing host's pass exactly when nothing it is built from was edited since", () => {
    const read = results();
    expect(read).toHaveLength(134);
    const wrong = read.flatMap(({ main, since, found, kept }) =>
      [CARD, PANEL]
        .filter((host) => found.includes(host))
        .filter((host) => kept.includes(host) === since.some((edit) => EDITS[edit]))
        .map((host) => ({ main, since, host })),
    );
    expect(wrong).toEqual([]);
    // Main's edit to the bridge is what makes a rebuild pin a new value, so those cases hold the kept passes.
    const passes = read.filter((each) => each.kept.length);
    expect(passes.map(({ main, since }) => [main, ...since])).toEqual([
      ["two"],
      ["two", "a command of package.json"],
      ["two", "a page nothing bundles"],
      ["two", "a command of package.json", "a page nothing bundles"],
    ]);
    for (const each of passes) expect(each.kept).toEqual([CARD, PANEL, FRAME]);
  });
});
