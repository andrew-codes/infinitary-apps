import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  fileProblems,
  LISTED_WAITS,
  readsFile,
  scan,
  type Wait,
  waitProblems,
  waitsIn,
} from "../scripts/main-thread-waits";

/**
 * The wait check (INF-2061's approved plan: "It refuses execSync,
 * execFileSync and spawnSync in the app's main process, except listed
 * ones"). `pnpm check` runs it over the tree; here, what it refuses. The
 * listed case is the code's own file; the refused ones are the shapes a
 * change would add.
 */
describe("the wait check", () => {
  const INSTALLATION = "src/main/host/macInstallation.ts";
  const installation = readFileSync(INSTALLATION, "utf8");
  // Every listed file's own waits, so a later listing keeps the code's own list passing.
  const listedWaits = () =>
    Object.keys(LISTED_WAITS).flatMap((path) => waitsIn(path, readFileSync(path, "utf8")));

  it("finds the listed calls in their files, and passes them", () => {
    const waits = waitsIn(INSTALLATION, installation);
    expect(waits.map((wait) => wait.call)).toEqual(["execFileSync"]);
    expect(installation.split("\n")[(waits[0]?.line ?? 0) - 1]).toContain("execFileSync(");
    expect(waitProblems(listedWaits(), LISTED_WAITS)).toEqual([]);
  });

  it("refuses an unlisted wait in the core, called by name or through the module", () => {
    const BRANCHES = "src/core/workspace/branches.ts";
    const text = [
      'import { execFileSync, spawn } from "node:child_process";',
      'import * as child from "node:child_process";',
      "export function currentBranch(dir: string): string {",
      '  return execFileSync("git", ["-C", dir, "branch", "--show-current"], { encoding: "utf8" });',
      "}",
      "export function status(dir: string): string {",
      '  return child.spawnSync("git", ["-C", dir, "status"]).stdout.toString();',
      "}",
    ].join("\n");
    const waits = waitsIn(BRANCHES, text);
    expect(waits).toEqual([
      { path: BRANCHES, line: 4, call: "execFileSync" },
      { path: BRANCHES, line: 7, call: "spawnSync" },
    ]);
    const problems = waitProblems([...waits, ...listedWaits()], LISTED_WAITS);
    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(/^src\/core\/workspace\/branches\.ts:4: execFileSync /);
  });

  it("reads only code: a call a comment, a string or a template's words name is no call", () => {
    const text = [
      "// execSync would hold the main thread here.",
      "/** Never spawnSync: the window freezes. */",
      'const advice = "use execFile, not execFileSync";',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the source text of a template
      "const line = `execSync is refused ${advice.length} times`;",
      "const worker = String.raw`require('node:child_process').execSync('true')`;",
    ].join("\n");
    expect(waitsIn("src/core/advice.ts", text)).toEqual([]);
    // Code inside a template's ${...} is code.
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the source text of a template
    expect(waitsIn("src/core/advice.ts", "const out = `${execSync('true')}`;")).toEqual([
      { path: "src/core/advice.ts", line: 1, call: "execSync" },
    ]);
  });

  it("drops a listed file that no longer waits, and a listing with no reason", () => {
    expect(waitProblems([], { [INSTALLATION]: "a reason" })).toEqual([
      `scripts/main-thread-waits.ts: LISTED_WAITS holds ${INSTALLATION}, which no longer waits on another program; remove the entry`,
    ]);
    const waits = waitsIn(INSTALLATION, installation);
    expect(waitProblems(waits, { [INSTALLATION]: " " })).toEqual([
      `scripts/main-thread-waits.ts: ${INSTALLATION} is listed with no reason`,
    ]);
  });

  it("reads the code the main process runs, never the window's, a preload's or a test", () => {
    expect(readsFile("src/core/services.ts")).toBe(true);
    expect(readsFile("src/main/host/macInstallation.ts")).toBe(true);
    expect(readsFile("src/shared/forge.ts")).toBe(true);
    expect(readsFile("src/renderer/src/app/HomeScreen.tsx")).toBe(false);
    expect(readsFile("src/preload/index.ts")).toBe(false);
    expect(readsFile("src/core/freeze/freezeRecorder.test.ts")).toBe(false);
  });
});

// docs/freeze-recorder.md: the wait rule also covers disk waits and blocking utility stops.
describe("main-thread file and utility waits", () => {
  const path = "src/core/helper/serviceLifecycle.ts";

  it("reads callback values and template expressions after a quote in a regex, not worker text or types", () => {
    const source = [
      'import { existsSync as exists, statSync } from "node:fs";',
      'import * as fs from "node:fs";',
      'const quoted = /["`]/;',
      "type Facts = ReturnType<typeof statSync>;",
      "const worker = String.raw`fs.statSync(path)`;",
      "const found = paths.filter(exists);",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the fixture is TypeScript source
      "const label = `size ${fs.statSync(path).size}`;",
      "const access = vault.accessSync(account.id);",
      'const { readFileSync: read } = require("node:fs");',
      "const body = read(file);",
    ].join("\n");
    expect(scan(path, source).files).toEqual([
      { path, line: 6, call: "existsSync" },
      { path, line: 7, call: "statSync" },
      { path, line: 10, call: "readFileSync" },
    ]);
  });

  // INF-16581: a split that moves references into another file adds none, so
  // the rise is the change's total, counted in its base's code. INF-16913: no
  // per-file list is kept, since one goes out of step when a batch combines a
  // change with main's split of the file it counted.
  it("accepts any file counts whose total does not grow against the base's code", () => {
    const moves = "src/core/helper/serviceMoves.ts";
    const references = new Map<string, Wait[]>();
    const refs = (file: string, count: number) => {
      const key = `${file}:${count}`;
      if (!references.has(key))
        references.set(
          key,
          scan(
            file,
            'import { rmSync } from "node:fs";\n' +
              "rmSync(file, { force: true });\n".repeat(count),
          ).files,
        );
      return references.get(key) ?? [];
    };
    const counts = [0, 1, 2];
    for (const before of counts)
      for (const movesBefore of counts)
        for (const actual of counts)
          for (const movesActual of counts) {
            const problems = fileProblems(
              [...refs(path, actual), ...refs(moves, movesActual)],
              [...refs(path, before), ...refs(moves, movesBefore)],
            );
            const counted = { before, movesBefore, actual, movesActual };
            expect(problems.length === 0, JSON.stringify(counted)).toBe(
              actual + movesActual <= before + movesBefore,
            );
          }
  });

  it("requires each utility process to be the child whose stop is wrapped", () => {
    for (const receiver of ["utilityProcess", "electron.utilityProcess", "helper"]) {
      for (const access of [".fork", '["fork"]']) {
        const call = `${receiver}${access}(entryPath, [])`;
        for (const [expression, refused] of [
          [call, true],
          [`stopsWithoutWaiting(${call})`, false],
          [`stopsWithoutWaiting(other, ${call})`, true],
          [`stopsWithoutWaiting(start(${call}))`, true],
        ] as const) {
          const source = `import { utilityProcess as helper } from "electron"; const child = ${expression};`;
          expect(scan("src/main/host/sqlProcess.ts", source).forks.length, expression).toBe(
            refused ? 1 : 0,
          );
        }
      }
    }
  });
});
