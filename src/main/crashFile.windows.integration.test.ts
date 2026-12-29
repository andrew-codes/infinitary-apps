import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { promisify } from "node:util";
import electronPath from "electron";
import { expect, it } from "vitest";
import { scratchDir } from "../../tests/helpers/scratchDirs";

/**
 * INF-17717: a Windows PC its home removed kept its Task Scheduler entry for
 * two minutes and more, and failed alpha run 257. The work's run watched its
 * own crash folder, which Windows then refused to delete, and the entry goes
 * only once the folder's own files did (docs/helper.md, "Removed").
 *
 * The product's crash files and its delete, in a real Electron; that a
 * removal lets go of them before it deletes is `cli.test.ts`'s.
 */

const ELECTRON = electronPath as unknown as string;

/** A run that keeps its crash files from its start, then deletes the folder they are in. */
const RUN = `
import { existsSync, writeFileSync } from "node:fs";
import { setTimeout } from "node:timers/promises";
import { app } from "electron";
import { removeAll } from "./src/core/removeWhole";
import { keepCrashFile } from "./src/main/crashFile";

const { chromium, crashed, answer } = JSON.parse(process.env.REMOVED_PC);
app.setPath("userData", chromium);
const letGo = keepCrashFile();
void app.whenReady().then(async () => {
  // The first sweep takes it, once the crash folder is watched.
  while (existsSync(crashed)) await setTimeout(20);
  await letGo();
  writeFileSync(answer, JSON.stringify({ removed: removeAll(chromium), left: existsSync(chromium) }));
  app.exit(0);
});
`;

it.runIf(process.platform === "win32")(
  "Windows deletes the folder of a run that keeps its crash files, once the run lets go of them",
  { timeout: 120_000 },
  async () => {
    const dir = scratchDir("infinitary-removed-pc-");
    const require = createRequire(import.meta.url);
    const fromVite = createRequire(require.resolve("vite"));
    const { build } = fromVite("esbuild") as { build: (options: unknown) => Promise<unknown> };
    const run = join(dir, "run.mjs");
    await build({
      stdin: { contents: RUN, resolveDir: process.cwd(), loader: "ts" },
      bundle: true,
      platform: "node",
      format: "esm",
      external: ["electron"],
      tsconfig: "tsconfig.node.json",
      outfile: run,
    });

    const chromium = join(dir, "work", "chromium");
    const reports = join(chromium, "Crashpad", "reports");
    mkdirSync(reports, { recursive: true });
    const crashed = join(reports, "a-window.dmp");
    writeFileSync(crashed, "");
    const answer = join(dir, "answer.json");
    await promisify(execFile)(ELECTRON, [run], {
      env: { ...process.env, REMOVED_PC: JSON.stringify({ chromium, crashed, answer }) },
      timeout: 60_000,
    });
    expect(JSON.parse(readFileSync(answer, "utf8"))).toEqual({ removed: true, left: false });
  },
);
