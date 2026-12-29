import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "vite";
import { scratchDir } from "./scratchDirs";

/**
 * The process that reads the graphics chip (src/core/placed/graphicsProcess.ts)
 * built the way the app builds it - one file, its imports inlined - so a test
 * forks the real thing with plain Node, as `bundleGuard` does for the guard.
 */
export async function bundleGraphicsProcess(): Promise<string> {
  const root = resolve(import.meta.dirname, "../..");
  const outDir = scratchDir("infinitary-graphics-process-");
  const koffi = pathToFileURL(createRequire(join(root, "package.json")).resolve("koffi")).href;
  await build({
    configFile: false,
    logLevel: "silent",
    root,
    resolve: {
      alias: { "@core": resolve(root, "src/core"), "@shared": resolve(root, "src/shared") },
    },
    ssr: { noExternal: true, target: "node" },
    build: {
      ssr: true,
      outDir,
      emptyOutDir: false,
      minify: false,
      target: "node24",
      rollupOptions: {
        input: { graphicsProcess: resolve(root, "src/core/placed/graphicsProcess.ts") },
        external: ["koffi"],
        output: { format: "es", entryFileNames: "[name].mjs", paths: { koffi } },
      },
    },
  });
  return join(outDir, "graphicsProcess.mjs");
}
