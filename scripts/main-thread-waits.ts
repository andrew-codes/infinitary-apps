/** Waits spend little CPU, so the freeze journey alone cannot refuse them (docs/freeze-recorder.md). */
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { baseRef } from "./check-changed.ts";

/** The code the main process runs; the window's own code and tests are not it. */
export const MAIN_PROCESS_ROOTS = ["src/main", "src/core", "src/shared"] as const;

/** Node's calls that wait on another program on the calling thread. */
export const WAIT_CALLS = ["execSync", "execFileSync", "spawnSync"] as const;

export const LISTED_WAITS: Record<string, string> = {
  "src/core/storage/privateCopy.ts":
    "clones the database with /bin/cp -c, a local call that answers in a few milliseconds; the saved-data check is synchronous by design (it refuses before any writer opens the record) and copied the whole file on this thread before",
  "src/main/host/macInstallation.ts":
    "reads one extended attribute of the app's own bundle with /usr/bin/xattr, a local read that answers at once; the Mac update controller needs it before its first check",
};

export type Wait = { path: string; line: number; call: string };

export function readsFile(path: string): boolean {
  return (
    MAIN_PROCESS_ROOTS.some((root) => path.startsWith(`${root}/`)) &&
    /\.tsx?$/.test(path) &&
    !/\.test\.tsx?$/.test(path)
  );
}

const syncFiles = new Set(Object.keys(fs).filter((name) => name.endsWith("Sync")));
type Counts = Record<string, number>;

export function scan(path: string, text: string) {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const waits: Wait[] = [];
  const files: Wait[] = [];
  const forks: Wait[] = [];
  // AccountVault.accessSync has the same name as a file call but reads cached account data.
  const fileModules = new Set<string>();
  const fileImports = new Set<string>();
  const isFs = (name: string) => name === "node:fs" || name === "fs";
  const aliases = new Map<string, string>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    const fromFs =
      ts.isStringLiteral(statement.moduleSpecifier) && isFs(statement.moduleSpecifier.text);
    const clause = statement.importClause;
    if (clause?.isTypeOnly) continue;
    if (fromFs && clause?.name) fileModules.add(clause.name.text);
    const bindings = clause?.namedBindings;
    if (fromFs && bindings && ts.isNamespaceImport(bindings)) fileModules.add(bindings.name.text);
    if (bindings && ts.isNamedImports(bindings))
      for (const item of bindings.elements) {
        if (item.isTypeOnly) continue;
        if (fromFs) fileImports.add(item.name.text);
        if (item.propertyName) aliases.set(item.name.text, item.propertyName.text);
      }
  }
  function nameOf(node: ts.Node): string | undefined {
    if (ts.isIdentifier(node)) return aliases.get(node.text) ?? node.text;
    if (ts.isPropertyAccessExpression(node)) return node.name.text;
    if (ts.isElementAccessExpression(node) && ts.isStringLiteral(node.argumentExpression))
      return node.argumentExpression.text;
    return undefined;
  }
  function fileModule(node: ts.Node): boolean {
    if (ts.isIdentifier(node)) return fileModules.has(node.text);
    if (!ts.isCallExpression(node) || nameOf(node.expression) !== "require") return false;
    const arg = node.arguments[0];
    return !!arg && ts.isStringLiteral(arg) && isFs(arg.text);
  }
  function fileReference(node: ts.Node): boolean {
    if (ts.isIdentifier(node)) return fileImports.has(node.text);
    return (
      (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) &&
      fileModule(node.expression)
    );
  }
  function wrapped(node: ts.Node): boolean {
    const fork = node.parent;
    const wrapper = fork.parent;
    return (
      ts.isCallExpression(fork) &&
      fork.expression === node &&
      ts.isCallExpression(wrapper) &&
      wrapper.arguments[0] === fork &&
      nameOf(wrapper.expression) === "stopsWithoutWaiting"
    );
  }
  function visit(node: ts.Node) {
    if (ts.isImportDeclaration(node) || ts.isTypeNode(node)) return;
    if (ts.isVariableDeclaration(node) && node.initializer && fileModule(node.initializer)) {
      if (ts.isIdentifier(node.name)) fileModules.add(node.name.text);
      if (ts.isObjectBindingPattern(node.name)) {
        for (const binding of node.name.elements) {
          if (!ts.isIdentifier(binding.name)) continue;
          fileImports.add(binding.name.text);
          if (binding.propertyName && ts.isIdentifier(binding.propertyName))
            aliases.set(binding.name.text, binding.propertyName.text);
        }
        return;
      }
    }
    const parent = node.parent;
    if (parent && ts.isPropertyAccessExpression(parent) && parent.name === node) return;
    const call = nameOf(node);
    if (call) {
      const record = () => ({
        path,
        line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
        call,
      });
      if (WAIT_CALLS.some((name) => name === call)) waits.push(record());
      // A callback like paths.filter(existsSync) blocks just like a direct call.
      if (!path.startsWith("src/shared/") && syncFiles.has(call) && fileReference(node))
        files.push(record());
      if (
        call === "fork" &&
        (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) &&
        nameOf(node.expression) === "utilityProcess" &&
        !wrapped(node)
      )
        forks.push(record());
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return { waits, files, forks };
}

export function waitsIn(path: string, text: string): Wait[] {
  return scan(path, text).waits;
}

function fileCounts(files: Wait[]): Counts {
  const counts: Counts = {};
  for (const { path } of files) counts[path] = (counts[path] ?? 0) + 1;
  return counts;
}

/**
 * `base` is the references the change's base holds in its code. Only the
 * total may not rise: a split moves references between files and adds none,
 * and no committed per-file list is kept, since one written before main or a
 * batch neighbor split a file reads out of step once they are combined.
 */
export function fileProblems(files: Wait[], base: readonly Wait[]): string[] {
  if (files.length <= base.length) return [];
  const byPath = fileCounts(files);
  const before = fileCounts([...base]);
  const lines = (path: string) =>
    files
      .filter((file) => file.path === path)
      .map(({ line, call }) => line + ":" + call)
      .join(", ");
  const rose = Object.entries(byPath)
    .filter(([path, count]) => count > (before[path] ?? 0))
    .map(([path, count]) => `${path} from ${before[path] ?? 0} to ${count} (${lines(path)})`);
  return [
    `the change adds synchronous file references, ${base.length} at its base and ${files.length} now; moving references between files, as a split does, adds none, so use asynchronous I/O or a worker for the new ones. Check ${rose.join("; ")}`,
  ];
}

/**
 * The file references `commit`'s code holds: each main-process file the
 * working tree changes against it, read at `commit`, and the rest as `files`
 * found them now.
 */
export function baseReferences(root: string, commit: string, files: readonly Wait[]): Wait[] {
  const git = (args: string[], input?: string) =>
    execFileSync("git", args, { cwd: root, input, maxBuffer: 256 * 1024 * 1024 });
  const named = (args: string[]) => git(args).toString("utf8").split("\0").filter(readsFile);
  // `git diff <commit>` compares the working tree, so uncommitted edits count
  // as `pnpm check:changed` measures them; a new file git does not track yet
  // only `ls-files --others` names.
  const touched = new Set([
    ...named(["diff", "--name-only", "-z", "--no-renames", commit, "--", ...MAIN_PROCESS_ROOTS]),
    ...named(["ls-files", "-z", "--others", "--exclude-standard", "--", ...MAIN_PROCESS_ROOTS]),
  ]);
  const references = files.filter((file) => !touched.has(file.path));
  if (!touched.size) return references;
  const out = git(["cat-file", "--batch"], [...touched].map((path) => `${commit}:${path}\n`).join(""));
  let at = 0;
  for (const path of touched) {
    const end = out.indexOf(10, at);
    // `<name> missing` for a file the base did not have, else `<id> blob <bytes>`.
    const header = out.toString("utf8", at, end).split(" ");
    at = end + 1;
    if (header[1] !== "blob") continue;
    const bytes = Number(header[2]);
    references.push(...scan(path, out.toString("utf8", at, at + bytes)).files);
    at += bytes + 1;
  }
  return references;
}

export function waitProblems(waits: readonly Wait[], listed: Record<string, string>): string[] {
  const problems: string[] = [];
  for (const wait of waits)
    if (listed[wait.path] === undefined)
      problems.push(
        `${wait.path}:${wait.line}: ${wait.call} holds the app's main thread until the other program ends; use the asynchronous call, or, if the main thread truly cannot go on without the answer, list the file in LISTED_WAITS in scripts/main-thread-waits.ts with why`,
      );
  const waiting = new Set(waits.map((wait) => wait.path));
  for (const [path, why] of Object.entries(listed)) {
    if (!why.trim())
      problems.push(`scripts/main-thread-waits.ts: ${path} is listed with no reason`);
    if (!waiting.has(path))
      problems.push(
        `scripts/main-thread-waits.ts: LISTED_WAITS holds ${path}, which no longer waits on another program; remove the entry`,
      );
  }
  return problems;
}

function main(): number {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  // Tracked files and new ones git does not ignore, as CI will read them.
  const paths = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...MAIN_PROCESS_ROOTS],
    { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  )
    .split("\0")
    .filter(readsFile);
  const waits: Wait[] = [];
  const files: Wait[] = [];
  const problems: string[] = [];
  for (const path of paths) {
    const absolute = resolve(root, path);
    if (!fs.existsSync(absolute)) continue;
    const result = scan(path, fs.readFileSync(absolute, "utf8"));
    waits.push(...result.waits);
    files.push(...result.files);
    for (const fork of result.forks)
      problems.push(
        `${path}:${fork.line}: wrap utilityProcess.fork directly in stopsWithoutWaiting`,
      );
  }
  if (process.argv.includes("--list")) {
    console.log(JSON.stringify(fileCounts(files), null, 2));
    return 0;
  }
  const base = baseReferences(root, process.env.CHANGE_BASE || baseRef(root), files);
  problems.push(...waitProblems(waits, LISTED_WAITS), ...fileProblems(files, base));
  for (const problem of problems) console.error(problem);
  if (problems.length) {
    console.error(`main-thread waits: ${problems.length} problem(s)`);
    return 1;
  }
  console.log(
    `main-thread waits: ${waits.length} call(s) wait on another program, ${files.length} synchronous file references in ${Object.keys(fileCounts(files)).length} files, ${base.length} at the base; all utility forks wrapped`,
  );
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = main();
