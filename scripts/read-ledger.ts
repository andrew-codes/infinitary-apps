// The read ledger: which project files each unit test file read through
// node:fs when main's Linux unit groups last ran, which the unit test chooser
// (scripts/unit-reach.ts) selects by, so a changed file picks every test that
// read it without a hand-written row (docs/testing.md, "The read ledger").
//
//   node scripts/read-ledger.ts <report-folder>...   rebuild tests/helpers/readLedger.json
//
// Each report folder is a `vitest-reads` folder the unit groups kept
// (tests/helpers/readRecorder.ts): one JSON report per test file.
// .github/workflows/test-times.yml rebuilds the ledger once a day from the
// newest passed merge batch, beside the measured test times.

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CODE_FILE, unitFiles, VITEST_FILE } from "./unit-files.ts";

/** What one test file read, as tests/helpers/readRecorder.ts writes it when the file ends. */
export type FileReport = {
  test: string;
  /** Project files the test read while it ran, or while it loaded its own text. */
  reads: string[];
  /** Folders the test listed. */
  lists: string[];
  /** The entries of each folder listed, as the listing named them. */
  listed: Record<string, string[]>;
  /** The files each module read while it loaded, which only the first test file to load it sees. */
  loads: Record<string, string[]>;
  /** The files each module read only because a module being loaded called it. */
  calls?: Record<string, string[]>;
  /** The test listed every test file (unitFiles), as the unit chooser and the gate tests do. */
  listsTests?: boolean;
};

export type ReadLedger = {
  /** Every test file the project had when the ledger was built; one not named here is an added file. */
  testFiles: string[];
  tests: Record<string, { reads: string[]; lists: string[]; listsTests?: true }>;
  /** The files a module read while it loaded, credited to the module. */
  loads: Record<string, string[]>;
  /**
   * The files a module read only when a module being loaded called it. The caller has the credit,
   * so these choose nothing for a test the ledger names. A test no run records, such as every
   * integration test, may call the same function unseen, so for it they count as loads.
   */
  calls?: Record<string, string[]>;
  /** The entries each listed folder had, so a file not among them is new. */
  listed: Record<string, string[]>;
};

export const READ_LEDGER_FILE = "tests/helpers/readLedger.json";

const sorted = (values: Iterable<string>): string[] => [...new Set(values)].sort();

/**
 * The ledger the reports of one run make. A test file with no report, because
 * its worker ended or the run was cut short, keeps what the earlier ledger
 * held for it, so one lost report does not drop its reads until the next day.
 * A file the project no longer has keeps nothing.
 */
export function ledgerFromReports(
  reports: readonly FileReport[],
  earlier: ReadLedger | undefined,
  exists: (path: string) => boolean,
  testFiles: readonly string[],
): ReadLedger {
  const tests: ReadLedger["tests"] = {};
  const loads = new Map<string, Set<string>>();
  const calls = new Map<string, Set<string>>();
  const listed = new Map<string, Set<string>>();
  const addAll = (map: Map<string, Set<string>>, key: string, values: readonly string[]) => {
    const set = map.get(key) ?? new Set<string>();
    for (const value of values) set.add(value);
    map.set(key, set);
  };
  for (const report of reports) {
    if (!exists(report.test)) continue;
    const known = tests[report.test];
    tests[report.test] = {
      reads: sorted([...(known?.reads ?? []), ...report.reads]),
      lists: sorted([...(known?.lists ?? []), ...report.lists]),
      ...(known?.listsTests || report.listsTests ? { listsTests: true as const } : {}),
    };
    for (const [module, files] of Object.entries(report.loads)) addAll(loads, module, files);
    for (const [module, files] of Object.entries(report.calls ?? {})) addAll(calls, module, files);
    for (const [folder, names] of Object.entries(report.listed)) addAll(listed, folder, names);
  }
  let carried = 0;
  for (const [test, kept] of Object.entries(earlier?.tests ?? {})) {
    if (tests[test] || !exists(test)) continue;
    tests[test] = kept;
    carried++;
    for (const folder of kept.lists) addAll(listed, folder, earlier?.listed[folder] ?? []);
  }
  if (carried > 0) {
    // Read before the carried entries go in: a module this run saw only called keeps no earlier
    // load, which a recorder that credited called modules may have written.
    const seen = new Set([...loads.keys(), ...calls.keys()]);
    for (const [module, files] of Object.entries(earlier?.loads ?? {}))
      if (!seen.has(module)) addAll(loads, module, files);
    for (const [module, files] of Object.entries(earlier?.calls ?? {}))
      if (!seen.has(module)) addAll(calls, module, files);
  }
  const ordered = <T>(entries: Iterable<[string, T]>): Record<string, T> =>
    Object.fromEntries([...entries].sort(([a], [b]) => (a < b ? -1 : 1)));
  return {
    testFiles: [...testFiles].sort(),
    tests: ordered(Object.entries(tests)),
    loads: ordered([...loads].filter(([module]) => exists(module)).map(([k, v]) => [k, sorted(v)])),
    calls: ordered([...calls].filter(([module]) => exists(module)).map(([k, v]) => [k, sorted(v)])),
    listed: ordered([...listed].map(([k, v]) => [k, sorted(v)])),
  };
}

/** One entry to a line, so a day's changes read as a diff. */
export function serializeLedger(ledger: ReadLedger): string {
  const section = (entries: Record<string, unknown>) =>
    Object.entries(entries)
      .map(([key, value]) => `    ${JSON.stringify(key)}: ${JSON.stringify(value)}`)
      .join(",\n");
  const names = ledger.testFiles.map((file) => `    ${JSON.stringify(file)}`).join(",\n");
  return `{\n  "testFiles": [\n${names}\n  ],\n  "tests": {\n${section(ledger.tests)}\n  },\n  "loads": {\n${section(ledger.loads)}\n  },\n  "calls": {\n${section(ledger.calls ?? {})}\n  },\n  "listed": {\n${section(ledger.listed)}\n  }\n}\n`;
}

const cache = new Map<string, { stamp: string; ledger: ReadLedger | undefined }>();

/** The ledger committed in `root`, undefined when there is none; read once until the file changes. */
export function readLedger(root: string): ReadLedger | undefined {
  const file = join(root, READ_LEDGER_FILE);
  if (!existsSync(file)) return undefined;
  const { mtimeMs, size } = statSync(file);
  const stamp = `${mtimeMs}:${size}`;
  const known = cache.get(file);
  if (known?.stamp === stamp) return known.ledger;
  const ledger = JSON.parse(readFileSync(file, "utf8")) as ReadLedger;
  cache.set(file, { stamp, ledger });
  return ledger;
}

/**
 * A test that read more files than this walked the tree (the affected-journeys
 * test reads every source file to follow imports), so a change to one source
 * file is not what it depends on. It is chosen by a changed file that is not
 * code, which it reads as data. Over the last 57 commits on main, choosing it
 * by code too added 44% to the measured seconds the chooser selected.
 */
export const WIDE_READER = 1000;

/** What a set of changed files reaches in the ledger. */
export function ledgerReach(
  ledger: ReadLedger,
  changed: ReadonlySet<string>,
): { tests: Set<string>; modules: Set<string>; called: Set<string> } {
  const tests = new Set<string>();
  for (const [test, { reads }] of Object.entries(ledger.tests)) {
    const wide = reads.length > WIDE_READER;
    if (reads.some((file) => changed.has(file) && !(wide && CODE_FILE.test(file)))) tests.add(test);
  }
  const holding = (credits: Record<string, string[]>) =>
    new Set(
      Object.entries(credits)
        .filter(([, files]) => files.some((file) => changed.has(file)))
        .map(([module]) => module),
    );
  return { tests, modules: holding(ledger.loads), called: holding(ledger.calls ?? {}) };
}

/**
 * The tests that listed the folder a new file sits in. A file is new when no
 * listing the ledger holds of its folder names it, which a file the ledger
 * has never seen, such as an added test file, cannot be in.
 */
export function listersOfNewFile(ledger: ReadLedger, file: string): string[] {
  // A test file the ledger has no report for is an added one, which every test that lists the test files reads.
  if (VITEST_FILE.test(file) && !ledger.testFiles.includes(file))
    return Object.entries(ledger.tests)
      .filter(([, { listsTests }]) => listsTests)
      .map(([test]) => test);
  const slash = file.lastIndexOf("/");
  const folder = slash === -1 ? "" : file.slice(0, slash);
  if ((ledger.listed[folder] ?? []).includes(file.slice(slash + 1))) return [];
  return Object.entries(ledger.tests)
    .filter(([, { lists }]) => lists.includes(folder))
    .map(([test]) => test);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const folders = process.argv.slice(2);
  if (folders.length === 0) {
    console.error("usage: node scripts/read-ledger.ts <report-folder>...");
    process.exit(2);
  }
  const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
  const reports = folders.flatMap((folder) =>
    readdirSync(folder)
      .filter((name) => name.endsWith(".json"))
      .map((name) => JSON.parse(readFileSync(join(folder, name), "utf8")) as FileReport),
  );
  if (reports.length === 0) {
    console.error("The report folders hold no test file's reads.");
    process.exit(1);
  }
  const earlier = readLedger(root);
  writeFileSync(
    join(root, READ_LEDGER_FILE),
    serializeLedger(
      ledgerFromReports(reports, earlier, (path) => existsSync(join(root, path)), unitFiles(root)),
    ),
  );
}
