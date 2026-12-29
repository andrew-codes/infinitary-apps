import { spawn } from "node:child_process";
import { statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  mayAskLine,
  oneRunMostMib,
  takeHeavyRunPlace,
  vitestRunNeeds,
  wholeCoreFiles,
} from "./heavy-run-place.ts";

/**
 * `pnpm test`: `vitest run` with its arguments, which asks this computer's load
 * line before Vitest starts, so a run waiting in line holds no Vitest runner or
 * transform service, and the admitted Vitest is the hold's own program, whose
 * memory the line measures (docs/heavy-runs.md). Elsewhere, and for a direct
 * `vitest run`, Vitest's global setup takes the place (tests/helpers/vitestGlobalSetup.ts).
 * `pnpm test --focused <files>` is a conflict repair's few tests, which start
 * beside the line (`focusedRun`).
 */
const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Vitest options that take the next argument as their value, so it names no test file. */
const VALUE_OPTIONS = new Set([
  "-t",
  "--testNamePattern",
  "-c",
  "--config",
  "-r",
  "--root",
  "--dir",
  "--project",
  "--reporter",
  "--outputFile",
  "--exclude",
  "--shard",
  "--maxWorkers",
  "--max-workers",
  "--environment",
  "--pool",
  "--retry",
  "--bail",
  "--testTimeout",
  "--test-timeout",
  "--mode",
]);

/**
 * The size of the run before Vitest reads its config: the test files its
 * arguments name, when every filter is a file in `cwd`, and otherwise none
 * known, which sizes it at most; how many of the named files start the whole core,
 * where any does (`wholeCoreFiles`); and the worker limit it gives.
 */
export function vitestArgsSize(
  args: string[],
  cwd: string,
): { files: number; wholeCores?: number; maxWorkers?: number } {
  const named: string[] = [];
  let unknown = false;
  let maxWorkers: number | undefined;
  for (let at = 0; at < args.length; at++) {
    const arg = args[at] as string;
    const [option, inline] = arg.startsWith("-") ? arg.split(/=(.*)/s, 2) : [arg, undefined];
    if (option === "--maxWorkers" || option === "--max-workers") {
      const value = Number(inline ?? args[at + 1]);
      maxWorkers = Number.isInteger(value) && value > 0 ? value : undefined;
    }
    if (arg.startsWith("-")) {
      if (inline === undefined && VALUE_OPTIONS.has(option as string)) at++;
      continue;
    }
    try {
      if (statSync(resolve(cwd, arg)).isFile()) {
        named.push(resolve(cwd, arg));
        continue;
      }
    } catch {}
    // A directory or a name filter can match any number of files.
    unknown = true;
  }
  if (unknown || named.length === 0) return { files: Number.POSITIVE_INFINITY, maxWorkers };
  const wholeCores = wholeCoreFiles(named);
  return { files: named.length, ...(wholeCores > 0 ? { wholeCores } : {}), maxWorkers };
}

/** The most test files that start beside the line together: more is no longer a clash's own tests. */
export const FOCUSED_FILES = 8;

/**
 * Set on the Vitest of a run that starts beside the line: its global setup then
 * takes no place and holds it to one worker. Read once there, so a run one of
 * its tests starts takes its own place.
 */
export const FOCUSED_RUN_ENV = "INFINITARY_FOCUSED_RUN";

/**
 * Whether a `--focused` run starts beside the line, and the words for it. The
 * batch waits for a rebuild on its version and for its own fix, so their few
 * tests wait behind no other task's run (docs/testing.md, "A conflict repair's
 * gate"). The base is `changeBase`'s: it names a batch or practice version only
 * where the branch is built on one, so no other branch skips the line.
 */
export function focusedRun(
  files: number,
  base: { batch?: string; unread?: string },
): { besideLine: boolean; words: string } {
  const gate = `docs/testing.md, "A conflict repair's gate"`;
  if (files > FOCUSED_FILES)
    return {
      besideLine: false,
      words: `--focused starts at once only for 1 to ${FOCUSED_FILES} test files named by path, so this run takes its place in the line (${gate}).`,
    };
  if (!base.batch)
    return {
      besideLine: false,
      words: `--focused starts at once only on a branch built on a batch or practice version, and this one is on none${
        base.unread ? ` this copy knows (origin did not list them: ${base.unread})` : ""
      }, so this run takes its place in the line (${gate}).`,
    };
  return {
    besideLine: true,
    words: `Starting at once beside the load line, on one worker: focused tests of a branch built on ${base.batch.slice(0, 11)}, a batch or practice version (${gate}).`,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const given = process.argv.slice(2);
  // Vitest refuses an option it does not know, so this one stops here.
  const args = given.filter((arg) => arg !== "--focused");
  const vitest = [process.execPath, join(root, "node_modules", "vitest", "vitest.mjs"), "run", ...args];
  const watch = args.some((arg) => arg === "--watch" || arg === "-w");
  const size = vitestArgsSize(args, process.cwd());
  let besideLine = false;
  if (!watch && args.length < given.length && mayAskLine()) {
    // Loaded only here: an ordinary run asks the line without reading git or origin.
    const { changeBase } = await import("./check-changed.ts");
    const focused = focusedRun(size.files, size.files > FOCUSED_FILES ? {} : changeBase());
    console.error(focused.words);
    besideLine = focused.besideLine;
  }
  if (!watch && !besideLine && mayAskLine()) {
    const sized = vitestRunNeeds(size.files, size.maxWorkers, oneRunMostMib(), size.wholeCores);
    if (sized.measuredMib !== undefined)
      console.error(
        `This computer's load line gives one run at most ${sized.needs.memoryMib} MiB, so this run asks that, below the ${sized.measuredMib} MiB a run this wide asks where it fits; it may use more than it declares.`,
      );
    // Where the line answers, the admitted Vitest does the run and this process exits with its status.
    await takeHeavyRunPlace("vitest", { needs: sized.needs, rerun: vitest });
  }
  const [command, ...rest] = vitest as [string, ...string[]];
  const child = spawn(command, rest, {
    stdio: "inherit",
    env: besideLine ? { ...process.env, [FOCUSED_RUN_ENV]: "1" } : process.env,
  });
  // A terminal's interrupt reaches Vitest in this process group itself; other stops pass on.
  process.on("SIGINT", () => {});
  for (const signal of ["SIGTERM", "SIGHUP"] as const) process.on(signal, () => child.kill(signal));
  child.once("error", (error) => {
    console.error(error);
    process.exitCode = 1;
  });
  child.once("close", (code, signal) => {
    process.exit(code ?? (signal ? 1 : 0));
  });
}
