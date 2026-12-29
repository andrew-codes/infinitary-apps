import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import type { CrewmateBrowser, TaskBrowsers } from "../../src/core/browser/taskBrowsers";
import { TASK_BROWSER_PAGE } from "../../src/shared/taskBrowser";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { closeSite } from "./taskBrowser";

// Three bands, each one page tall, in colours a picture's rows are read by:
// a picture at the top is all red, and one at the bottom all green.
const BANDS = { top: [208, 0, 0], middle: [0, 0, 208], bottom: [0, 160, 0] } as const;
const band = (rgb: readonly number[]) =>
  `<div style="height:${TASK_BROWSER_PAGE.height}px;background:rgb(${rgb.join(",")})"></div>`;
const SITE = `<!doctype html><title>Pictures</title><style>body{margin:0;background:#fff}</style>
${band(BANDS.top)}${band(BANDS.middle)}${band(BANDS.bottom)}`;

const SHOTS_AT_TOP = 5;
const SHOTS_AFTER_SCROLL = 2;

// Outside issue #1606 (reproduced by INF-13805), with #828 and #540: on Linux
// and Windows the built-in engine's screenshots alternated, every other one
// refused at the command's 30 second bound, and a picture after a scroll
// came back half drawn. Each picture in a row, and each after a scroll, comes
// back whole within the screenshot's own bound. The journeys' Linux desktop
// answered every screenshot even before the stream picture, so here this
// holds the stream picture to a whole page after a scroll and to its bound;
// taskBrowserPictures.windows.integration.test.ts is the run that fails
// without it. This drives the real core and Electron host in the hermetic
// launcher; nothing is a stand-in.
test("several task browser pictures in a row, and after a scroll, each come back whole within the screenshot's bound", async ({
  browserName,
}, info) => {
  void browserName;
  test.setTimeout(120_000);
  const dir = scratchDir("infinitary-browser-pictures-");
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
  const server = createServer((_req, res) => res.end(SITE));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no site address");
  const url = `http://127.0.0.1:${address.port}/`;
  const evidence = resolve(process.env.FM_PICTURES_EVIDENCE ?? info.outputPath("pictures"));
  const launched = await launchApp();
  type Probe = { browsers: TaskBrowsers; bound: number };
  try {
    await launched.app.evaluate(
      async ({ app }, input) => {
        const { createRequire } = process.getBuiltinModule("node:module");
        const require = createRequire(`${app.getAppPath()}/package.json`);
        const { TaskBrowsers, createTaskBrowserHost, CAPTURE_MS } = require(input.bundle);
        const probe: Probe = {
          bound: CAPTURE_MS,
          browsers: new TaskBrowsers({
            host: createTaskBrowserHost(),
            evidenceDir: () => input.evidence,
          }),
        };
        (globalThis as typeof globalThis & { __picturesProbe: Probe }).__picturesProbe = probe;
      },
      { bundle, evidence },
    );
    const bound = await launched.app.evaluate(
      () => (globalThis as typeof globalThis & { __picturesProbe: Probe }).__picturesProbe.bound,
    );
    const call = (method: keyof CrewmateBrowser, input: unknown = {}) =>
      launched.app.evaluate(
        async (_electron, args) => {
          const probe = (globalThis as typeof globalThis & { __picturesProbe: Probe })
            .__picturesProbe;
          const invoke = probe.browsers.forTask("pictures")[args.method] as (
            input: unknown,
          ) => Promise<{ text: string }>;
          const started = Date.now();
          const answer = await invoke(args.input);
          return { text: answer.text, ms: Date.now() - started };
        },
        { method, input },
      );
    // The colour of the picture's centre column on its first, middle and last row.
    const rows = (name: string) =>
      launched.app.evaluate(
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
    const photograph = async (name: string, want: readonly number[]) => {
      const answer = await call("capture", { name });
      expect(answer.text, name).toContain("Saved");
      expect(answer.ms, `${name} took ${answer.ms} ms`).toBeLessThan(bound);
      const picture = await rows(name);
      for (const colour of picture.colours)
        expect(near(colour, want), `${name}: ${colour.join(",")}`).toBe(true);
    };

    await call("navigate", { url });
    for (let shot = 1; shot <= SHOTS_AT_TOP; shot++) await photograph(`top-${shot}`, BANDS.top);
    await call("act", { action: "scroll", direction: "bottom" });
    for (let shot = 1; shot <= SHOTS_AFTER_SCROLL; shot++)
      await photograph(`bottom-${shot}`, BANDS.bottom);
    await call("close");
  } finally {
    await launched.app.evaluate(() =>
      (
        globalThis as typeof globalThis & { __picturesProbe?: Probe }
      ).__picturesProbe?.browsers.closeAll(),
    );
    await launched.close();
    await closeSite(server);
  }
});
