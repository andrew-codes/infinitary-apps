import { createHash } from "node:crypto";
import fs, { type Dirent } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, expect } from "vitest";
import type { FileReport } from "../../scripts/read-ledger.ts";

/**
 * Records which project files each unit test file reads through node:fs, for
 * the ledger the unit test chooser selects by (scripts/read-ledger.ts,
 * docs/testing.md, "The read ledger"). It does nothing unless a run names a
 * folder in INFINITARY_READ_LEDGER_DIR, which only verify.yml's Linux unit
 * groups do. Each test file writes one report there when it ends.
 *
 * The unit groups share a worker's modules between files (`isolate: false`),
 * so a read a module makes while it loads happens in the first file to load
 * it and in no later one. A read whose stack passes through Vitest's module
 * evaluator is a load: it is credited to the test file when that is on the
 * stack, and to the module being evaluated and the modules that loaded it.
 * A helper whose function the evaluated module called is recorded apart, as
 * called, which only a test no run records is chosen by.
 */
const DIR = process.env.INFINITARY_READ_LEDGER_DIR;
const KEY = Symbol.for("infinitary.tests.readRecorder");
const holder = globalThis as { [KEY]?: () => void };

const root = process.cwd();
const here = relative(root, fileURLToPath(import.meta.url));
// Every read looks up its whole stack, up to 100 frames, so resolving each frame's file afresh
// costs more than the read itself and multiplies the time of a test that reads thousands of files.
const frameFiles = new Map<string, string | undefined>();

if (DIR) {
  // The patches go in once per worker; every test file in it still writes its own report.
  holder[KEY] ??= install(resolve(DIR));
  const recorder = holder[KEY];
  afterAll(recorder);
}

/** A project-relative path, or undefined for anything outside the project's own files. */
function inProject(value: unknown): string | undefined {
  let path: string;
  if (typeof value === "string") path = value;
  else if (value instanceof URL && value.protocol === "file:") path = fileURLToPath(value);
  else if (Buffer.isBuffer(value)) path = value.toString();
  else return undefined;
  const bare = path.startsWith("file://") ? fileURLToPath(path) : path.replace(/\?.*$/, "");
  const rel = relative(root, isAbsolute(bare) ? bare : resolve(root, bare))
    .split("\\")
    .join("/");
  if (rel === "" || rel.startsWith("..") || /(^|\/)(node_modules|\.git)(\/|$)/.test(rel))
    return undefined;
  return rel;
}

/** `inProject` of a stack frame's file. Kept for frames alone: a worker loads a bounded set of files, while the paths tests read are unbounded. */
function frameInProject(file: string): string | undefined {
  if (!frameFiles.has(file)) frameFiles.set(file, inProject(file));
  return frameFiles.get(file);
}

/**
 * The project modules on the stack, whether a module is being evaluated, and the modules a read
 * made then is credited to: the one being evaluated and everything further out, which is what
 * loaded it. A worker evaluates a module once, so none of those would be seen reading the file
 * again. A function the evaluated module called runs again for its next caller, so it is no loader.
 */
export function callers(): {
  modules: string[];
  loading: boolean;
  loaders: string[];
  listsTestFiles: boolean;
} {
  const saved = Error.prepareStackTrace;
  const limit = Error.stackTraceLimit;
  const holderOfStack: { stack?: NodeJS.CallSite[] } = {};
  Error.stackTraceLimit = 100;
  Error.prepareStackTrace = (_error, sites) => sites;
  Error.captureStackTrace(holderOfStack);
  const sites = holderOfStack.stack ?? [];
  Error.prepareStackTrace = saved;
  Error.stackTraceLimit = limit;
  const modules = new Set<string>();
  let evaluated: string | undefined;
  const loaders = new Set<string>();
  let loading = false;
  let listsTestFiles = false;
  for (const site of sites) {
    const name = site.getFunctionName();
    // Vitest calls the module's own code from here, so the project frame before it is the module.
    if (name === "_runInlinedModule" && !loading) {
      loading = true;
      if (evaluated !== undefined) loaders.add(evaluated);
    }
    if (name === "unitFiles") listsTestFiles = true;
    const file = site.getFileName();
    const rel = file ? frameInProject(file) : undefined;
    if (rel === undefined || rel === here) continue;
    modules.add(rel);
    // A Node frame between the module and Vitest's evaluator is not the module.
    if (rel.startsWith("node:")) continue;
    if (loading) loaders.add(rel);
    else evaluated = rel;
  }
  return { modules: [...modules], loading, loaders: [...loaders], listsTestFiles };
}

type Pending = {
  reads: Set<string>;
  lists: Set<string>;
  listed: Map<string, Set<string>>;
  loads: Map<string, Set<string>>;
  calls: Map<string, Set<string>>;
  listsTests: boolean;
  /** The test file whose reads these are, found when the first one came in. */
  test?: string;
};

function install(outDir: string): () => void {
  const original = { ...fs };
  const originalPromises = { ...fs.promises };
  const CHOOSER = "scripts/unit-reach.ts";
  let pending: Pending = freshPending();
  let busy = false;

  function freshPending(): Pending {
    return {
      reads: new Set(),
      lists: new Set(),
      listed: new Map(),
      loads: new Map(),
      calls: new Map(),
      listsTests: false,
    };
  }

  function currentTest(): string | undefined {
    const worker = (globalThis as { __vitest_worker__?: { filepath?: string } }).__vitest_worker__;
    const file = worker?.filepath ?? expect.getState().testPath;
    return file === undefined ? undefined : inProject(file);
  }

  function add(map: Map<string, Set<string>>, key: string, value: string): void {
    const set = map.get(key) ?? new Set<string>();
    set.add(value);
    map.set(key, set);
  }

  /** A read of `value`; `names` are a folder's entries when it was a listing. */
  function note(value: unknown, names?: readonly string[]): void {
    if (busy) return;
    busy = true;
    try {
      const path = inProject(value);
      if (path === undefined) return;
      const { modules, loading, loaders, listsTestFiles } = callers();
      if (modules.length === 0) return;
      // unitFiles lists every test file, so only an added test file reaches the tests that call it.
      if (names && listsTestFiles) {
        const lister = currentTest();
        if (lister !== undefined && pending.test !== undefined && pending.test !== lister) flush();
        if (lister !== undefined) pending.test ??= lister;
        pending.listsTests = true;
        return;
      }
      // The chooser reads the project to choose by it, which is no read of the test that runs it.
      if (modules.includes(CHOOSER)) return;
      const test = currentTest();
      // A worker that shares its modules across files may not run this file's own end hook for every file.
      if (test !== undefined && pending.test !== undefined && pending.test !== test) flush();
      if (test !== undefined) pending.test ??= test;
      if (names) {
        pending.lists.add(path);
        const entries = pending.listed.get(path) ?? new Set<string>();
        for (const name of names) entries.add(name);
        pending.listed.set(path, entries);
        return;
      }
      if (loading) {
        if (test !== undefined && modules.includes(test)) pending.reads.add(path);
        for (const module of modules)
          if (module !== test)
            add(loaders.includes(module) ? pending.loads : pending.calls, module, path);
      } else pending.reads.add(path);
    } finally {
      busy = false;
    }
  }

  /** A folder listing, kept as the folders it and its subfolders hold. */
  function noteListing(value: unknown, result: unknown): void {
    if (busy || !Array.isArray(result)) return;
    const base = inProject(value);
    if (base === undefined) return;
    const byFolder = new Map<string, string[]>();
    for (const entry of result as unknown[]) {
      const dirent = typeof entry === "string" ? undefined : (entry as Dirent);
      const text = dirent ? dirent.name : (entry as string);
      const parent = dirent?.parentPath ? inProject(dirent.parentPath) : undefined;
      const slash = text.lastIndexOf("/");
      const folder =
        parent ?? (slash === -1 ? base : join(base, text.slice(0, slash)).split("\\").join("/"));
      const list = byFolder.get(folder) ?? [];
      list.push(slash === -1 || dirent ? text : text.slice(slash + 1));
      byFolder.set(folder, list);
    }
    if (byFolder.size === 0) byFolder.set(base, []);
    for (const [folder, names] of byFolder) note(folder, names);
  }

  const target = fs as unknown as Record<string, unknown>;
  const promisesTarget = fs.promises as unknown as Record<string, unknown>;

  for (const name of [
    "readFileSync",
    "existsSync",
    "statSync",
    "lstatSync",
    "createReadStream",
    "copyFileSync",
  ] as const) {
    const real = original[name] as (...args: unknown[]) => unknown;
    target[name] = function (this: unknown, ...args: unknown[]) {
      note(args[0]);
      return real.apply(this, args);
    };
  }
  for (const name of ["readFile", "stat", "lstat"] as const) {
    const real = original[name] as (...args: unknown[]) => unknown;
    target[name] = function (this: unknown, ...args: unknown[]) {
      note(args[0]);
      return real.apply(this, args);
    };
  }
  for (const name of ["readFile", "stat", "lstat"] as const) {
    const real = originalPromises[name] as (...args: unknown[]) => unknown;
    promisesTarget[name] = function (this: unknown, ...args: unknown[]) {
      note(args[0]);
      return real.apply(this, args);
    };
  }
  const realReaddirSync = original.readdirSync as (...args: unknown[]) => unknown;
  target.readdirSync = function (this: unknown, ...args: unknown[]) {
    const result = realReaddirSync.apply(this, args);
    noteListing(args[0], result);
    return result;
  };
  const realReaddirPromise = originalPromises.readdir as (...args: unknown[]) => Promise<unknown>;
  promisesTarget.readdir = async function (this: unknown, ...args: unknown[]) {
    const result = await realReaddirPromise.apply(this, args);
    noteListing(args[0], result);
    return result;
  };
  syncBuiltinESMExports();

  function flush(): void {
    const taken = pending;
    pending = freshPending();
    const test = taken.test;
    if (test === undefined) return;
    const exists = (path: string) => original.existsSync(join(root, path));
    const credits = (map: Map<string, Set<string>>) =>
      Object.fromEntries(
        [...map]
          .filter(([module]) => exists(module))
          .map(([module, files]) => [module, [...files].filter(exists).sort()]),
      );
    const report: FileReport = {
      test,
      reads: [...taken.reads].filter(exists).sort(),
      lists: [...taken.lists].sort(),
      listed: Object.fromEntries(
        [...taken.listed].map(([folder, names]) => [folder, [...names].sort()]),
      ),
      loads: credits(taken.loads),
      calls: credits(taken.calls),
      listsTests: taken.listsTests,
    };
    original.mkdirSync(outDir, { recursive: true });
    const name = `${createHash("sha1").update(test).digest("hex").slice(0, 16)}.json`;
    original.writeFileSync(join(outDir, name), JSON.stringify(report));
  }
  process.on("exit", flush);
  return flush;
}
