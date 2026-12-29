import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { recordScratchFolder } from "./runScratchFolders.ts";

/**
 * The one way a test makes a throwaway directory. `scratchDir` is
 * `mkdtempSync(join(tmpdir(), prefix))` that also registers the directory
 * for removal, so a test never has to remember its own cleanup:
 *
 * - under vitest, tests/helpers/scratchDirCleanup.ts removes every registered
 *   directory after the test file finishes, pass or fail;
 * - under Playwright, the worker removes them as it exits, because a
 *   relaunch test reads the same userData after the first app quit.
 *
 * Either way the run's private TMPDIR (runTempRoot.ts) must be empty at the
 * end, and the run fails naming whatever is left.
 */
type Registry = { dirs: Set<string> };

/** Set by the e2e global setup (tests/e2e/globalSetup.ts) to the run's root. */
export const E2E_RUN_ROOT = "INFINITARY_E2E_RUN_ROOT";

// One registry per process, however many times a runner re-imports this
// module, so exactly one exit handler is ever installed.
const KEY = Symbol.for("infinitary.tests.scratchDirs");
const holder = globalThis as { [KEY]?: Registry };
const registry: Registry = holder[KEY] ?? install();

function install(): Registry {
  const created: Registry = { dirs: new Set() };
  holder[KEY] = created;
  process.once("exit", () => removeAll(created.dirs));
  return created;
}

function removeAll(dirs: Set<string>): void {
  for (const dir of dirs) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      // Left for the run's leak report to name.
    }
    dirs.delete(dir);
  }
}

// Playwright's runner loads every spec to list it, running module scope and
// describe bodies there; a directory made then outlives every worker's
// cleanup, so it is refused where it would be made.
function refuseWhileLoading(maker: string, prefix: string): void {
  if (process.env[E2E_RUN_ROOT] && process.env.TEST_WORKER_INDEX === undefined) {
    throw new Error(
      `${maker}("${prefix}") ran while Playwright was loading the spec; make it in a hook or a test.`,
    );
  }
}

export function scratchDir(prefix: string): string {
  refuseWhileLoading("scratchDir", prefix);
  const dir = mkdtempSync(join(tmpdir(), prefix));
  return removeLater(dir);
}

/**
 * A throwaway directory for Unix sockets, registered like `scratchDir`, under
 * `/tmp` rather than the run's TMPDIR: a socket's whole path must fit in 104
 * bytes on macOS, and OpenSSH adds 17 to a control socket's while it makes
 * one, which a path under the run's root on a Mac can pass.
 */
export function socketScratchDir(prefix: string): string {
  refuseWhileLoading("socketScratchDir", prefix);
  const dir = mkdtempSync(join("/tmp", prefix));
  return removeLater(dir);
}

const PLAIN = /^[A-Za-z0-9_./-]+$/;

/**
 * `path` by a name that is one word to a POSIX shell however deeply quoted:
 * a stand-in a test writes into a command in place of a real program's path
 * can land inside text the command quotes again, such as a `sh -c` script,
 * where a quoted path closes the outer quote and a bare one splits at a space
 * the run's TMPDIR may hold. The name goes through a link under `/tmp` to
 * `path`'s folder, so a stand-in that finds its neighbors from `$0`, as an
 * app bundle's program does, still finds them.
 */
export function plainPath(path: string): string {
  if (PLAIN.test(path)) return path;
  const name = basename(path);
  if (!PLAIN.test(name))
    throw new Error(`plainPath: ${JSON.stringify(name)} is not one shell word`);
  refuseWhileLoading("plainPath", name);
  const folder = join(removeLater(mkdtempSync(join("/tmp", "infinitary-plain-"))), "at");
  symlinkSync(dirname(path), folder);
  return join(folder, name);
}

const CHECKOUT_SCRATCH = join(
  import.meta.dirname,
  "..",
  "..",
  "node_modules",
  ".cache",
  "infinitary-test-scratch",
);

/**
 * A throwaway directory on the checkout's disk, registered like `scratchDir`,
 * for a test whose product code flushes many files to the disk. GitHub's
 * hosted Windows machines keep the temp folder on the system disk, where one
 * flush can wait over a second behind other programs' writes, and the checkout
 * on a second disk. Windows reports no disk wait the load clock could leave
 * out of a test's limit, as it does on Linux, so every such wait counts there.
 */
export function checkoutScratchDir(prefix: string): string {
  refuseWhileLoading("checkoutScratchDir", prefix);
  mkdirSync(CHECKOUT_SCRATCH, { recursive: true });
  const dir = mkdtempSync(join(CHECKOUT_SCRATCH, prefix));
  return removeLater(dir);
}

/** Registers a directory made some other way for the same removal. */
export function removeLater(dir: string): string {
  recordScratchFolder(dir);
  registry.dirs.add(dir);
  return dir;
}

export function removeScratchDirs(): void {
  removeAll(registry.dirs);
}
