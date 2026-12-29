import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "vite";
import { scratchDir } from "./scratchDirs";

/**
 * The guard's process (src/core/silence/guardProcess.ts) built the way the
 * app builds it - one file, its imports inlined - so a test forks the real
 * thing with plain Node, as `bundleSetAside` does for its process; and
 * beside it a server it guards (tests/helpers/guardedServer.ts).
 */
export async function bundleGuard(): Promise<{ guard: string; server: string }> {
  const root = resolve(import.meta.dirname, "../..");
  const outDir = scratchDir("infinitary-guard-");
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
        input: {
          guard: resolve(root, "src/core/silence/guardProcess.ts"),
          server: resolve(root, "tests/helpers/guardedServer.ts"),
        },
        external: ["koffi"],
        output: { format: "es", entryFileNames: "[name].mjs", paths: { koffi } },
      },
    },
  });
  return { guard: join(outDir, "guard.mjs"), server: join(outDir, "server.mjs") };
}
