/**
 * The limits ledger (INF-484 move 8; docs/agents-reach.md, "The limits
 * ledger"). Every named limit in the host's code - a `const` whose name
 * carries a limit word (`MAX`, `MIN`, `CAP`, `LIMIT`, `BUDGET`, `CEILING`,
 * `FLOOR`) in `src/core`, `src/shared`, `src/main` or `src/preload` - is in
 * this ledger once (`limits-ledger.ts` and `limits-ledger-core.ts` hold
 * LIMITS, `limits-baseline.ts` BASELINE), so a new one cannot slip in
 * unclassified:
 *
 *   LIMITS    a limit that rests on a fact (one the app holds, or one
 *             outside it), on consent, or on a physical limit of the
 *             process, with its way out: what an agent or a person does
 *             when work meets it;
 *   BASELINE  a limit that rests on a number the app made up - a verdict
 *             still in code (docs/principles.md, "Build the agent's reach,
 *             never its verdicts"). It only shrinks: a limit leaves it when
 *             its verdict goes to the agent, and a new entry is a move its
 *             pull request explains, as a moved replay number is.
 *
 * What a limit rests on is a judgment its author and reviewer make by the
 * four questions, never this check, which only keeps the ledger and the code
 * in step. The words match the hold registry's (`src/shared/holds.ts`).
 * Plain Node type stripping, no install; `pnpm check` runs it.
 *
 *   node scripts/limits.ts            exits 1 naming each limit out of step
 *   node scripts/limits.ts --counts   counts by what each limit rests on
 *   node scripts/limits.ts --list     every named limit, where it is and its entry
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BASELINE } from "./limits-baseline.ts";
import { LIMITS as OTHER_LIMITS } from "./limits-ledger.ts";
import { CORE_LIMITS } from "./limits-ledger-core.ts";

/** What a classified limit rests on: the hold registry's words, less a made-up number. */
export type LimitRests = "record" | "outside fact" | "consent" | "physical limit";

export type LimitEntry = { rests: LimitRests; way: string };

/** The ledger's files as one. A path in two of them is refused: a spread would silently drop the first file's entries. */
export function joinedLedger(
  ...files: readonly Record<string, Record<string, LimitEntry>>[]
): Record<string, Record<string, LimitEntry>> {
  const joined: Record<string, Record<string, LimitEntry>> = {};
  for (const [path, names] of files.flatMap((file) => Object.entries(file))) {
    if (joined[path]) throw new Error(`limits: two ledger files hold ${path}; keep its entries in one`);
    joined[path] = names;
  }
  return joined;
}

const LIMITS = joinedLedger(OTHER_LIMITS, CORE_LIMITS);

export { BASELINE, LIMITS };

/** The code the ledger reads: the host's, never the window's drawing or a test, and the phone check's command
 * deadlines (INF-5387's plan, piece 1), each of which rests on recorded times, and the size check's two lines
 * on AGENTS.md, the captain's picks. */
export const LIMIT_ROOTS = [
  "src/core",
  "src/shared",
  "src/main",
  "src/preload",
  "scripts/phone-deadlines.ts",
  "scripts/agent-memory.ts",
] as const;

/** A name is a limit's when one of its words, split at `_`, is one of these. */
export const LIMIT_WORDS = ["MAX", "MIN", "CAP", "LIMIT", "LIMITS", "BUDGET", "CEILING", "FLOOR"];


export type NamedLimit = { path: string; line: number; name: string };

/** Every named limit `text` declares, in order; a `const` a comment quotes declares none. */
export function namedLimitsIn(path: string, text: string): NamedLimit[] {
  const limits: NamedLimit[] = [];
  for (const match of text.matchAll(/^[ \t]*(?:export[ \t]+)?const[ \t]+([A-Z][A-Z0-9_]*)[ \t]*[:=]/gm)) {
    const name = match[1] ?? "";
    if (!name.split("_").some((word) => LIMIT_WORDS.includes(word))) continue;
    limits.push({ path, line: text.slice(0, match.index).split("\n").length, name });
  }
  return limits;
}

export function readsFile(path: string): boolean {
  return (
    LIMIT_ROOTS.some((root) => path === root || path.startsWith(`${root}/`)) &&
    /\.tsx?$/.test(path) &&
    !/\.test\.tsx?$/.test(path)
  );
}

export function limitProblems(
  limits: readonly NamedLimit[],
  ledger: Record<string, Record<string, LimitEntry>>,
  baseline: Record<string, Record<string, string>>,
): string[] {
  const problems: string[] = [];
  const found = new Set(limits.map((limit) => `${limit.path} ${limit.name}`));
  const reported = new Set<string>();
  for (const limit of limits) {
    const key = `${limit.path} ${limit.name}`;
    if (reported.has(key)) continue;
    reported.add(key);
    const classified = ledger[limit.path]?.[limit.name];
    const made = baseline[limit.path]?.[limit.name];
    if (classified && made !== undefined)
      problems.push(
        `${limit.path}:${limit.line}: ${limit.name} is in both LIMITS and BASELINE; keep the one entry that says what it rests on`,
      );
    else if (!classified && made === undefined)
      problems.push(
        `${limit.path}:${limit.line}: ${limit.name} is a named limit the ledger does not hold; add it to ${limit.path.startsWith("src/core/") ? "CORE_LIMITS in scripts/limits-ledger-core.ts" : "LIMITS in scripts/limits-ledger.ts"} with what it rests on and its way out, or, if it rests on a number the app made up, give that judgment to the agent instead (docs/agents-reach.md)`,
      );
    else if (classified && !classified.way.trim())
      problems.push(`${limit.path}:${limit.line}: ${limit.name} names no way out; say what work does when it meets the limit`);
    else if (made !== undefined && !made.trim())
      problems.push(`${limit.path}:${limit.line}: ${limit.name} names no way out; say what passes it, or "none yet"`);
  }
  for (const [part, entries] of [
    ["LIMITS", ledger],
    ["BASELINE", baseline],
  ] as const)
    for (const [path, names] of Object.entries(entries))
      for (const name of Object.keys(names))
        if (!found.has(`${path} ${name}`))
          problems.push(
            `scripts/limits.ts: ${part} holds ${name} in ${path}, which the code no longer declares; remove the entry${part === "BASELINE" ? ", and the baseline shrinks" : ""}`,
          );
  return problems;
}

/** Every named limit at `root`, in its tracked files and in new ones git does not ignore. */
export function namedLimits(root: string): NamedLimit[] {
  const paths = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...LIMIT_ROOTS],
    { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  )
    .split("\0")
    .filter(readsFile);
  return paths.flatMap((path) => {
    try {
      return namedLimitsIn(path, readFileSync(resolve(root, path), "utf8"));
    } catch {
      // A tracked file deleted in the working copy.
      return [];
    }
  });
}

function main(argv: string[]): number {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const limits = namedLimits(root);
  const restsOn = (limit: NamedLimit): string =>
    LIMITS[limit.path]?.[limit.name]?.rests ??
    (BASELINE[limit.path]?.[limit.name] !== undefined ? "made-up number" : "UNCLASSIFIED");
  if (argv.includes("--list")) {
    for (const limit of limits) {
      const way = LIMITS[limit.path]?.[limit.name]?.way ?? BASELINE[limit.path]?.[limit.name] ?? "";
      console.log(`${restsOn(limit)}\t${limit.name}\t${limit.path}:${limit.line}\t${way}`);
    }
    return 0;
  }
  if (argv.includes("--counts")) {
    const counts = new Map<string, number>();
    const seen = new Set<string>();
    for (const limit of limits) {
      const key = `${limit.path} ${limit.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      counts.set(restsOn(limit), (counts.get(restsOn(limit)) ?? 0) + 1);
    }
    for (const [rests, count] of [...counts].sort())
      console.log(`${String(count).padStart(6)}  ${rests}${rests === "made-up number" ? " (the baseline)" : ""}`);
    console.log(`${String(seen.size).padStart(6)}  every named limit`);
    return 0;
  }
  const problems = limitProblems(limits, LIMITS, BASELINE);
  for (const problem of problems) console.error(problem);
  if (problems.length) {
    console.error(`limits: ${problems.length} out of step with the ledger`);
    return 1;
  }
  const baseline = Object.values(BASELINE).reduce((sum, names) => sum + Object.keys(names).length, 0);
  console.log(`limits: ${new Set(limits.map((limit) => `${limit.path} ${limit.name}`)).size} named limits, each in the ledger; ${baseline} in the baseline`);
  return 0;
}

// An exit code, not process.exit, so a piped list is written whole.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = main(process.argv.slice(2));
