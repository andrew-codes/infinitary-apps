import { buildLoadSupervisor } from "../../scripts/build-load-supervisor";
import { buildAxiProcess } from "./axiProcessBuild";
import { scratchDir } from "./scratchDirs";

// Vitest holds no limit on a file's imports, so the run's first file to ask
// waits out the build here: inside `bundleAxiProcess()` the wait counted
// against the limit of whichever test or hook asked first (INF-17143).
const runBuild = await globalThis.infinitaryAxiProcessRunBuild?.();

/**
 * The command process's entry (`src/core/axi/axiProcess.ts`) built into one
 * file, which a test forks with plain Node (tests/helpers/axiProcessBuild.ts).
 *
 * Under Vitest every call in a run gets the same file, built once outside
 * every test worker (tests/helpers/axiProcessRunBundle.ts) and ready before
 * the first test of a file that imports this one. A Playwright journey or a
 * script builds it in its own process, into a folder of its own.
 */
export async function bundleAxiProcess(): Promise<string> {
  buildLoadSupervisor();
  return runBuild ?? buildAxiProcess(scratchDir("infinitary-axi-process-"));
}
