import { writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { _electron, type ElectronApplication } from "@playwright/test";
import electronPath from "electron";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { CrewmateBrowser, TaskBrowsers } from "../../core/browser/taskBrowsers";
import { TASK_BROWSER_PAGE } from "../../shared/taskBrowser";
import { ENGINE_SWITCH } from "./engineChoice";

/**
 * The built-in engine's pictures on Windows, one after another on a fresh
 * page and after a scroll (outside issue #540, reproduced by INF-11788):
 * Windows never answered a never-shown window's first screenshot, and then
 * every other one, so pictures alternated. The real core and Electron host
 * run in a bare Electron; `tests/e2e/task-browser-pictures.spec.ts` checks
 * the same on Linux and the Mac.
 */

// An unanswered picture waits out the command's 30 s bound.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const ELECTRON = electronPath as unknown as string;

// Three bands, each one page tall: a picture at the top is all red, one at the bottom all green.
const BANDS = { top: [208, 0, 0], middle: [0, 0, 208], bottom: [0, 160, 0] } as const;
const band = (rgb: readonly number[]) =>
  `<div style="height:${TASK_BROWSER_PAGE.height}px;background:rgb(${rgb.join(",")})"></div>`;
const SITE = `<!doctype html><title>Pictures</title><style>body{margin:0;background:#fff}</style>
${band(BANDS.top)}${band(BANDS.middle)}${band(BANDS.bottom)}`;

type Probe = { browsers: TaskBrowsers; bound: number };
type Held = typeof globalThis & { __picturesProbe: Probe };

describe.runIf(process.platform === "win32")(
  "the built-in task browser's pictures on Windows",
  () => {
    let app: ElectronApplication | undefined;
    let server: Server | undefined;
    let url = "";
    let evidence = "";

    // A describe body runs even where runIf skips the file, and the scratch
    // cleanup's afterAll does not, so the folder is made here.
    beforeAll(async () => {
      const dir = scratchDir("task-browser-pictures-");
      evidence = join(dir, "evidence");
      const require = createRequire(import.meta.url);
      const fromVite = createRequire(require.resolve("vite"));
      const { build } = fromVite("esbuild") as { build: (options: unknown) => Promise<unknown> };
      const bundle = join(dir, "probe.cjs");
      await build({
        stdin: {
          contents: `export { TaskBrowsers } from './src/core/browser/taskBrowsers'; export { createTaskBrowserHost } from './src/main/host/taskBrowser'; export { CAPTURE_MS } from './src/main/host/pageProtocol';`,
          resolveDir: process.cwd(),
          loader: "ts",
        },
        bundle: true,
        platform: "node",
        format: "cjs",
        external: ["electron"],
        tsconfig: "tsconfig.node.json",
        outfile: bundle,
      });
      const main = join(dir, "main.cjs");
      // The app stays up with no window of its own.
      writeFileSync(main, `require("electron").app.on("window-all-closed", () => {});\n`);
      server = createServer((_request, response) => {
        response.writeHead(200, { "content-type": "text/html" });
        response.end(SITE);
      });
      await new Promise<void>((done) => server?.listen(0, "127.0.0.1", done));
      url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
      app = await _electron.launch({
        executablePath: ELECTRON,
        args: [main, `--user-data-dir=${join(dir, "data")}`],
        // Windows always has Edge, which the host would otherwise choose.
        env: { ...process.env, [ENGINE_SWITCH]: "built-in" },
      });
      await app.evaluate(
        async ({ app: electronApp }, input) => {
          await electronApp.whenReady();
          const { createRequire } = process.getBuiltinModule("node:module");
          const { TaskBrowsers, createTaskBrowserHost, CAPTURE_MS } = createRequire(input.bundle)(
            input.bundle,
          );
          (globalThis as Held).__picturesProbe = {
            bound: CAPTURE_MS,
            browsers: new TaskBrowsers({
              host: createTaskBrowserHost(),
              evidenceDir: () => input.evidence,
            }),
          };
        },
        { bundle, evidence },
      );
    });

    afterAll(async () => {
      await app?.evaluate(() => (globalThis as Partial<Held>).__picturesProbe?.browsers.closeAll());
      await app?.close();
      await new Promise((done) => server?.close(done));
    });

    const call = (method: keyof CrewmateBrowser, input: unknown = {}) =>
      (app as ElectronApplication).evaluate(
        async (_electron, args) => {
          const driver = (globalThis as Held).__picturesProbe.browsers.forTask("pictures");
          const invoke = driver[args.method] as (input: unknown) => Promise<{ text: string }>;
          const started = Date.now();
          const answer = await invoke(args.input);
          return { text: answer.text, ms: Date.now() - started };
        },
        { method, input },
      );

    // The colour of the picture's centre column on its first, middle and last row.
    const rows = (name: string) =>
      (app as ElectronApplication).evaluate(
        ({ nativeImage }, path) => {
          const image = nativeImage.createFromPath(path);
          const { width, height } = image.getSize();
          // toBitmap is BGRA.
          const bitmap = image.toBitmap();
          const at = (y: number) => {
            const i = (y * width + Math.floor(width / 2)) * 4;
            return [bitmap[i + 2], bitmap[i + 1], bitmap[i]];
          };
          return { width, height, colours: [at(0), at(Math.floor(height / 2)), at(height - 1)] };
        },
        join(evidence, `${name}.png`),
      );

    const near = (colour: (number | undefined)[], want: readonly number[]) =>
      colour.every((value, i) => Math.abs((value ?? -999) - (want[i] ?? 0)) <= 24);

    it("answers every picture in a row, the first included, and after a scroll, each whole within the screenshot's bound", async () => {
      const bound = await (app as ElectronApplication).evaluate(
        () => (globalThis as Held).__picturesProbe.bound,
      );
      const photograph = async (name: string, want: readonly number[]) => {
        const answer = await call("capture", { name });
        expect(answer.text, name).toContain("Saved");
        expect(answer.ms, `${name} took ${answer.ms} ms`).toBeLessThan(bound);
        const picture = await rows(name);
        expect({ width: picture.width, height: picture.height }, name).toEqual(TASK_BROWSER_PAGE);
        for (const colour of picture.colours)
          expect(near(colour, want), `${name}: ${colour.join(",")}`).toBe(true);
      };
      await call("navigate", { url });
      for (let shot = 1; shot <= 5; shot++) await photograph(`top-${shot}`, BANDS.top);
      await call("act", { action: "scroll", direction: "bottom" });
      for (let shot = 1; shot <= 2; shot++) await photograph(`bottom-${shot}`, BANDS.bottom);
      await call("close");
    });
  },
);
