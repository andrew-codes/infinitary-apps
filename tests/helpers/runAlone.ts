import { spawn } from "node:child_process";
import { symlinkSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "vite";
import { onTestFinished } from "vitest";
import { REPO_ROOT } from "../../scripts/moduleRunner.ts";
import { hostEnv } from "../../src/core/hostEnv";
import { scratchDir } from "./scratchDirs";

/**
 * Runs `work` in a Node process of its own, after loading `module` through
 * the module runner. Each run transforms the module's own imports again, the
 * whole word catalog when they reach it, inside the test's limit: 5 s of a
 * 5 s budget on a busy runner (INF-20218). `builtToRunAlone` loads them once.
 */
export function runAlone(module: string, work: string) {
  return runWork(
    `const { openModuleRunner } = await import(${JSON.stringify(pathToFileURL(join(REPO_ROOT, "scripts/moduleRunner.ts")).href)});
const runner = await openModuleRunner();
const thread = await runner.import(${JSON.stringify(join(REPO_ROOT, module))});
await runner.close();`,
    work,
  );
}

/**
 * Builds `modules` for plain Node and answers a `runAlone` over them. A file
 * calls it at its top level, so its modules are built once, before its first
 * test and outside every test's limit.
 */
export async function builtToRunAlone<const Module extends string>(...modules: Module[]) {
  const built = scratchDir("infinitary-thread-built-");
  await build({
    configFile: false,
    logLevel: "silent",
    root: REPO_ROOT,
    resolve: {
      alias: {
        "@core": resolve(REPO_ROOT, "src/core"),
        "@shared": resolve(REPO_ROOT, "src/shared"),
      },
    },
    ssr: { noExternal: true, target: "node" },
    build: {
      ssr: true,
      outDir: built,
      emptyOutDir: false,
      minify: false,
      target: "node24",
      rollupOptions: {
        input: modules.map((module) => resolve(REPO_ROOT, module)),
        // No language is loaded here, and parsing them all takes the build about 1 GB (axiProcessBuild.ts).
        external: [/\/i18n\/translations\/[^/]+\.generated\.ts$/],
        output: { format: "es", entryFileNames: "[name].mjs", chunkFileNames: "[name]-[hash].mjs" },
      },
    },
  });
  // The database thread finds SQLite's native module from its own file's address.
  symlinkSync(join(REPO_ROOT, "node_modules"), join(built, "node_modules"), "junction");

  return (module: Module, work: string) =>
    runWork(
      `const thread = await import(${JSON.stringify(pathToFileURL(join(built, `${basename(module, ".ts")}.mjs`)).href)});`,
      work,
    );
}

/**
 * Runs `work` in a Node process of its own once `load` has named a module's
 * exports `thread` and nothing else keeps the process alive (Node's
 * `beforeExit`, after the module runner's own last handles ended), so only
 * the thread `work` starts can keep the process alive while it answers. What
 * it prints is the process's output. The script is a file, as the phone
 * check's are: `--input-type=module` would reach the threads' evaluated
 * source too, where it has no `require`.
 */
function runWork(load: string, work: string) {
  const script = join(scratchDir("infinitary-thread-run-"), "run.mjs");
  writeFileSync(
    script,
    `${load}
process.once("beforeExit", async () => {
${work}
});
`,
  );
  const child = spawn(process.execPath, [script], {
    env: hostEnv(),
    stdio: ["ignore", "pipe", "pipe"],
  });
  onTestFinished(() => {
    child.kill("SIGKILL");
  });
  const ran = { output: "", errors: "", ended: undefined as unknown };
  child.stdout.on("data", (part) => {
    ran.output += part;
  });
  child.stderr.on("data", (part) => {
    ran.errors += part;
  });
  child.once("exit", (code, signal) => {
    ran.ended = { code, signal };
  });
  return ran;
}
