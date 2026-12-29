import { createRequire } from "node:module";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "vite";
import { scratchDir } from "./scratchDirs";

/** The real record reader entry, bundled as shipped, with the installed SQLite module. */
export function bundleRecordProcess(): Promise<string> {
  return bundleNodeProcess("src/core/recordReads/recordProcess.ts");
}

/** An entry that opens SQLite, bundled into one file this Node runs, with the installed SQLite module. */
export async function bundleNodeProcess(entry: string): Promise<string> {
  const name = `${basename(entry, ".ts")}.mjs`;
  const root = resolve(__dirname, "../..");
  const outDir = scratchDir("infinitary-node-process-");
  const sqlite = pathToFileURL(
    createRequire(join(root, "package.json")).resolve("better-sqlite3"),
  ).href;
  await build({
    configFile: false,
    logLevel: "silent",
    root,
    resolve: {
      alias: { "@core": resolve(root, "src/core"), "@shared": resolve(root, "src/shared") },
    },
    ssr: { noExternal: true, target: "node" },
    build: {
      ssr: resolve(root, entry),
      outDir,
      emptyOutDir: false,
      minify: false,
      target: "node24",
      // `ws` guards these optional packages with a try of its own. Under Vitest's
      // NODE_ENV, Vite puts a module that throws as it loads in a missing one's place.
      commonjsOptions: { ignore: ["bufferutil", "utf-8-validate"] },
      rollupOptions: {
        external: ["better-sqlite3"],
        output: {
          format: "es",
          entryFileNames: name,
          paths: { "better-sqlite3": sqlite },
        },
      },
    },
  });
  return join(outDir, name);
}
