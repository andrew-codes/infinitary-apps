import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { biomeStep, changeBase, quickCheckLanes, runStep, sideBySide, type Step } from "./check-changed.ts";
import { jobCores, jobMemory } from "./job-cores.ts";
import { HOST_MODULES } from "./phone-card-modules.ts";
import { workingTree } from "./rebase-recheck.ts";
import { readsFile as secondCopiesReads } from "./second-copies.ts";

/**
 * `pnpm check:quick`, run before a push: the branch check's rules that take
 * seconds and that pushes have failed on, fixing what a tool can
 * (docs/testing.md, "A push's proof"). It is not that proof. It runs no
 * typecheck or test; GitHub's branch check remains the push's proof.
 */

// The fixes run one at a time and first: the generators and checks after them read what they write.
export function fixSteps(files: readonly string[]): Step[] {
  const biome = biomeStep([...files]);
  if (biome) biome.args.splice(biome.args.indexOf("check") + 1, 0, "--write", "--diagnostic-level=error");
  return [
    // Lays out the catalogs and writes the compiled and phone message files.
    { label: "message files", command: "node", args: ["scripts/generate-messages.ts"] },
    { label: "docs lines", command: "node", args: ["scripts/reflow-docs.ts", "--write"] },
    ...(biome ? [biome] : []),
  ];
}

/**
 * What each phone generator reads, beside its own script. A pattern that is
 * too wide costs seconds; one too narrow leaves a generator's failure for the
 * branch check to find. The card hosts are the slowest, so their sources are the list
 * their generator records rather than whole folders.
 */
const PHONE_GENERATORS: Record<string, RegExp> = {
  "generate-phone-contract": /^(?:docs\/contract\.json$|src\/(?:core|shared|renderer|panels)\/|ios\/Infinitary\/InfinitaryKit\/|android\/kit\/)/,
  "generate-phone-theme": /^(?:\.claude\/skills\/infinitary-design\/tokens\/|src\/shared\/|android\/app\/src\/main\/res\/|ios\/Infinitary\/InfinitaryApp\/Assets\.xcassets\/)/,
  "generate-phone-scene": /^(?:src\/(?:renderer|shared|panels)\/|tests\/helpers\/phoneScene|resources\/runbooks\/)/,
  "generate-phone-conversation": /^(?:src\/(?:core|shared)\/|tests\/helpers\/|resources\/runbooks\/|packaging\/release-)/,
  "generate-phone-call-turns": /^(?:src\/(?:core|shared)\/|src\/renderer\/src\/(?:call\/|app\/|design\/core\/wholeWords)|tests\/helpers\/callTurnWorld)/,
  "generate-phone-cards": /^(?:ios\/Infinitary\/CardRuntime\/|src\/shared\/i18n\/|src\/renderer\/src\/(?:design\/assets\/fonts\/|plugins\/frames\/))/,
  "generate-phone-settings": /^(?:ios\/Infinitary\/SettingsRuntime\/|src\/(?:renderer|shared)\/)/,
};

// Read by every generator: what builds them, and their own output.
const EVERY_GENERATOR =
  /^(?:package\.json$|pnpm-lock\.yaml$|patches\/|tsconfig[^/]*\.json$|scripts\/(?:moduleRunner|github-errors|generate-messages|phone-[\w-]+)\.|(?:ios|android)\/.*(?:\.generated\.|\/CardAssets\/|\/assets\/cards\/))/;

/** The phone generators that read a file of `touched`. `cardModules` is the parsed HOST_MODULES. */
export function phoneGenerators(
  touched: readonly string[],
  cardModules: Readonly<Record<string, readonly string[]>>,
): string[] {
  const carried = new Set(Object.values(cardModules).flat());
  return Object.entries(PHONE_GENERATORS)
    .filter(([name, reads]) =>
      touched.some(
        (path) =>
          path === `scripts/${name}.ts` ||
          EVERY_GENERATOR.test(path) ||
          reads.test(path) ||
          (name === "generate-phone-cards" && carried.has(path)),
      ),
    )
    .map(([name]) => name);
}

const CHECK_TOOLCHAIN = /^(?:package\.json|pnpm-lock\.yaml|patches\/[^/]+\.patch)$/;
const SECOND_COPIES = /^scripts\/(?:second-copies(?:-ledger)?|hold-reads|check-changed)\.ts$/;
// The journey lint also reads product phrases and relative imports that can declare fixture ownership.
const E2E_FRAMES = /^(?:(?:src|tests\/(?:e2e|fixtures|helpers|share-page|support)|resources\/runbooks)\/.*\.tsx?$|src\/shared\/i18n\/messages\/en\/[^/]+\.json$|tests\/lint\/e2e[^/]+\.ts$|scripts\/(?:lint-e2e-frames|affected-journeys|screen-journeys|window-messages|heavy-run-place|human-supervision|interaction-metrics)\.ts$)/;

/** Groups run side by side; each group runs in order when its steps share generated files. */
export function checkSteps({
  touched,
  generators,
  base,
  committed,
}: {
  touched: readonly string[];
  generators: readonly string[];
  base: string;
  committed: boolean;
}): Step[][] {
  const node = (label: string, ...args: string[]): Step => ({ label, command: "node", args });
  const toolchainChanged = touched.some((path) => CHECK_TOOLCHAIN.test(path));
  const secondCopies = toolchainChanged || touched.some((path) => secondCopiesReads(path) || SECOND_COPIES.test(path));
  const e2eFrames = toolchainChanged || touched.some((path) => E2E_FRAMES.test(path));
  return [
    ...(e2eFrames ? [[node("lint-e2e-frames", "scripts/lint-e2e-frames.ts")]] : []),
    ...(secondCopies ? [[node("second-copies", "scripts/second-copies.ts", "--base", base)]] : []),
    ...generators.map((name) => [node(name, `scripts/${name}.ts`)]),
    [
      node("generate-review-fingerprints", "scripts/generate-review-fingerprints.ts", "--write", "--check"),
      node("docs-site-languages", "scripts/docs-site-languages.ts", "--check"),
    ],
    [node("main-thread-waits", "scripts/main-thread-waits.ts")],
    [node("limits", "scripts/limits.ts")],
    [node("phone-owner-witnesses", "scripts/phone-owner-witnesses.ts")],
    [node("pages that grow by files", "scripts/page-notes.ts")],
    [node("words outside the catalog", "scripts/raw-words.ts")],
    [node("phone words outside the catalog", "scripts/phone-raw-words.ts")],
    [node("phone part owners", "scripts/phone-part-owners.ts")],
    [node("size headroom", "scripts/file-sizes.ts", "--headroom", "--base", base)],
    // It reads commits, so it has nothing to read before the branch's first one.
    ...(committed
      ? [[{ label: "release note", command: "bash", args: ["scripts/release-notes-change.sh", "origin/main", base] }]]
      : []),
  ];
}

const git = (...args: string[]) =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const paths = (...args: string[]) => git(...args, "-z").split("\0").filter(Boolean);

async function main(): Promise<number> {
  const started = Date.now();
  const { base, unread } = changeBase();
  if (unread) console.log(`check:quick: could not list origin's batch and practice versions (${unread})`);
  // A deleted file or a rename's old path changes what a generator reads too.
  const touched = [...new Set([
    ...paths("diff", "--name-only", "--no-renames", base),
    ...paths("ls-files", "--others", "--exclude-standard"),
  ])];
  const before = workingTree();
  const env = { ...process.env, CHANGE_BASE: base };
  const results = [];
  for (const step of fixSteps(touched.filter((path) => existsSync(path)))) results.push(await runStep(step, env));
  const cardModules = JSON.parse(readFileSync(HOST_MODULES, "utf8")) as Record<string, string[]>;
  const generators = phoneGenerators(touched, cardModules);
  console.log(`check:quick: ${generators.length ? `generating ${generators.join(", ")}` : "no phone generator reads this change"}`);
  const committed = base !== git("rev-parse", "HEAD").trim();
  if (!committed) console.log("check:quick: no commit since the base yet, so the release note check waits");
  const lanes = quickCheckLanes({ cores: jobCores(), memoryBytes: jobMemory() });
  const checked = await sideBySide(checkSteps({ touched, generators, base, committed }), lanes, async (group) => {
    const checked = [];
    for (const step of group) checked.push(await runStep(step, env));
    return checked;
  });
  results.push(...checked.flat());
  const fixed = paths("diff", "--name-only", "--no-renames", before, workingTree());
  const failed = results.filter((result) => !result.ok);
  for (const { step, output } of failed) {
    process.stdout.write(output);
    console.error(`check:quick: ${step.label} failed`);
  }
  // A fix not yet committed is not in what a push sends.
  if (fixed.length) console.error(`check:quick: fixed these files; commit them before you push:\n  ${fixed.join("\n  ")}`);
  const seconds = Math.round((Date.now() - started) / 1000);
  const passed = !failed.length && !fixed.length;
  console.log(`check:quick: ${passed ? "passed" : "not ready to push"} in ${seconds} s`);
  return passed ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main();
