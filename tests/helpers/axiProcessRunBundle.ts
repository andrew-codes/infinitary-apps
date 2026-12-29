import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin, ViteDevServer } from "vite";

/**
 * The command process built once per Vitest run, outside every test worker.
 *
 * A Vite build of the command process peaks at about 1 GB resident in a Node
 * process of its own. Inside a test worker it shared that worker's heap with
 * the file's own tests: `src/core/placed/placedCallbacks.test.ts`, which asked
 * for it six times, rose from about 700 MB of heap to 2.1-2.2 GB, past the
 * 2 GB V8 gives Node on a 7 GB hosted Mac, and its worker died (INF-16717).
 *
 * Every worker asks Vitest's own process for its modules, so this plugin
 * serves one module there, `virtual:infinitary-axi-process`, whose first load
 * builds the command process in a Node process of its own and whose default
 * export is the built file. Vitest keeps each module it served, so every
 * later ask in the run, from any file, gets the same file.
 *
 * Its folder is the run's (`AXI_PROCESS_RUN_DIR`, named and removed by
 * tests/helpers/vitestGlobalSetup.ts), and `tests/helpers/axiProcessRunSetup.ts`
 * gives a worker's `bundleAxiProcess()` the module.
 */

export const AXI_PROCESS_RUN_MODULE = "virtual:infinitary-axi-process";
const RESOLVED = `\0${AXI_PROCESS_RUN_MODULE}`;

/** The run's folder for its built command process. */
export const AXI_PROCESS_RUN_DIR = "INFINITARY_AXI_PROCESS_RUN_DIR";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const BUILD = fileURLToPath(new URL("./axiProcessBuild.ts", import.meta.url));
const SOURCE = resolve(ROOT, "src") + sep;

export function axiProcessRunBundle(): Plugin {
  let built: Promise<string> | undefined;
  const servers = new Set<ViteDevServer>();
  return {
    name: "infinitary:axi-process-run-bundle",
    configureServer(server) {
      servers.add(server);
    },
    resolveId(id) {
      return id === AXI_PROCESS_RUN_MODULE ? RESOLVED : undefined;
    },
    async load(id) {
      if (id !== RESOLVED) return undefined;
      built ??= buildOutside();
      return `export default ${JSON.stringify(await built)};`;
    },
    // Watch mode only: an edit to the app's source drops the built file, so
    // the next file that asks gets a build of what it now holds.
    watchChange(id) {
      if (!built || !resolve(id).startsWith(SOURCE)) return;
      built = undefined;
      for (const server of servers) {
        for (const environment of Object.values(server.environments)) {
          const served = environment.moduleGraph.getModuleById(RESOLVED);
          if (served) environment.moduleGraph.invalidateModule(served);
        }
      }
    },
  };
}

function buildOutside(): Promise<string> {
  const runDir = process.env[AXI_PROCESS_RUN_DIR];
  if (!runDir) {
    return Promise.reject(
      new Error(
        `${AXI_PROCESS_RUN_DIR} names no folder: tests/helpers/vitestGlobalSetup.ts names it for the run.`,
      ),
    );
  }
  mkdirSync(runDir, { recursive: true });
  // A folder for each build, so a watch run's new build never writes over a
  // file a command process is still starting from.
  const outDir = mkdtempSync(join(runDir, "build-"));
  return new Promise((done, failed) => {
    const child = spawn(process.execPath, [BUILD, outDir], {
      cwd: ROOT,
      env: process.env,
      stdio: ["ignore", "ignore", "pipe"],
    });
    let errors = "";
    child.stderr.setEncoding("utf8").on("data", (part: string) => {
      errors += part;
    });
    child.once("error", failed);
    child.once("close", (code, signal) => {
      if (code === 0) done(join(outDir, "axiProcess.mjs"));
      else
        failed(
          new Error(
            `The command process's build ended with ${signal ?? `exit ${code}`}:\n${errors}`,
          ),
        );
    });
  });
}
