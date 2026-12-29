import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import type { CrewmateBrowser, TaskBrowsers } from "../../src/core/browser/taskBrowsers";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { closeSite, pageSays } from "./taskBrowser";

/**
 * A crewmate's browser where Chromium draws on Wayland (docs/task-browser.md,
 * "The page itself"). Intent, INF-17507: the built-in engine's pictures and
 * wheel answer there, "with clicks into frames from another site still
 * reaching them". A Wayland compositor gives a never-shown window no frame, so
 * the host draws its pages offscreen, and the browser itself passes no click
 * on an offscreen page to a frame from another site.
 *
 * The journeys' computers run no Wayland compositor, so the one stand-in is
 * Electron's answer to which display system Chromium draws on. The host, its
 * offscreen pages and their input are the real ones, which draw offscreen the
 * same way on every system.
 */

const page = (body: string, style = "") =>
  `<!doctype html><style>body{font:18px sans-serif;margin:12px}${style}</style>${body}`;
const listen = async (html: () => string): Promise<{ server: Server; port: number }> => {
  const server = createServer((_req, res) => {
    res.setHeader("content-type", "text/html");
    res.end(html());
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no site address");
  return { server, port: address.port };
};
/** A button that says, in its own document, that a person's click reached it. */
const button = (name: string, said: string) =>
  `<button onclick="document.getElementById('said').textContent = event.isTrusted ? '${said}' : 'Not a real click'">${name}</button><p id="said">Nothing pressed</p>`;

const PAGE_COLOR = [208, 0, 0];

test("on a page drawn offscreen, clicks reach frames from other sites and pictures and the wheel answer", async ({
  browserName,
}, info) => {
  void browserName;
  test.setTimeout(120_000);
  const dir = scratchDir("infinitary-browser-offscreen-");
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
  // A shop on `localhost` holds a payment frame on `127.0.0.1`, which holds
  // its bank's frame on `localhost`: each frame is another site's than the
  // document around it, so the browser runs each apart from it.
  const bank = await listen(() => page(button("Approve", "Payment approved")));
  const pay = await listen(() =>
    page(
      // biome-ignore lint/plugin/e2e-frame-door: the site's own frame is this journey's subject, read by the crewmate's browser, never by the spec.
      `${button("Pay now", "Payment sent")}<label>Name on card <input></label><p><iframe title="Bank check" width="400" height="120" src="http://localhost:${bank.port}/"></iframe></p>`,
    ),
  );
  const shop = await listen(() =>
    page(
      // biome-ignore lint/plugin/e2e-frame-door: the site's own frame is this journey's subject, read by the crewmate's browser, never by the spec.
      `<h1>Checkout</h1><p id="at">0</p><iframe title="Card payment" width="520" height="300" src="http://127.0.0.1:${pay.port}/"></iframe><p><a href="/terms" target="_blank">Read the terms</a></p><script>addEventListener('scroll', () => { document.getElementById('at').textContent = Math.round(scrollY); });</script>`,
      // The frames sit below the first screen, so every click in one is on a scrolled page.
      `body{height:3000px;background:rgb(${PAGE_COLOR.join(",")})}#at{margin-bottom:900px}`,
    ),
  );
  const evidence = resolve(process.env.FM_OFFSCREEN_EVIDENCE ?? info.outputPath("pictures"));
  const launched = await launchApp();
  type Held = typeof globalThis & { __offscreenProbe: { browsers: TaskBrowsers; bound: number } };
  try {
    await launched.app.evaluate(
      async ({ app }, input) => {
        const { createRequire } = process.getBuiltinModule("node:module");
        const require = createRequire(`${app.getAppPath()}/package.json`);
        const { TaskBrowsers, createTaskBrowserHost, CAPTURE_MS } = require(input.bundle);
        const own = app.commandLine.getSwitchValue;
        app.commandLine.getSwitchValue = (name) =>
          name === "ozone-platform" ? "wayland" : own(name);
        (globalThis as Held).__offscreenProbe = {
          bound: CAPTURE_MS,
          browsers: new TaskBrowsers({
            host: createTaskBrowserHost(),
            evidenceDir: () => input.evidence,
          }),
        };
      },
      { bundle, evidence },
    );
    const call = (method: keyof CrewmateBrowser, input: unknown = {}) =>
      launched.app.evaluate(
        async (_electron, args) => {
          const { browsers, bound } = (globalThis as Held).__offscreenProbe;
          const invoke = browsers.forTask("offscreen")[args.method] as (
            input: unknown,
          ) => Promise<{ text: string }>;
          const started = Date.now();
          const answer = await invoke(args.input);
          return { text: answer.text, ms: Date.now() - started, bound };
        },
        { method, input },
      );
    let outline = "";
    const reads = (words: string) =>
      expect
        .poll(async () => {
          outline = (await call("inspect")).text;
          return outline;
        })
        .toContain(words);
    const ref = (name: string) => {
      const found = outline
        .split("\n")
        .find((line) => line.includes(`"${name}"`))
        ?.match(/\[(g\d+:e\d+)\]/)?.[1];
      if (!found) throw new Error(`No ref for ${name}: ${outline}`);
      return found;
    };
    const press = (name: string) => call("act", { action: "click", ref: ref(name) });
    /** The page's own colour from top to bottom of a new picture, near its right edge. */
    const photograph = async (name: string) => {
      const answer = await call("capture", { name });
      expect(answer.text, name).toContain("Saved");
      expect(answer.ms, `${name} took ${answer.ms} ms`).toBeLessThan(answer.bound);
      const colours = await launched.app.evaluate(
        ({ nativeImage }, path) => {
          const image = nativeImage.createFromPath(path);
          const { width, height } = image.getSize();
          // toBitmap is BGRA.
          const bitmap = image.toBitmap();
          const at = (y: number) => {
            const i = (y * width + width - 40) * 4;
            return [bitmap[i + 2], bitmap[i + 1], bitmap[i]];
          };
          return [at(0), at(height >> 1), at(height - 1)];
        },
        join(evidence, `${name}.png`),
      );
      for (const colour of colours)
        expect(
          colour.every((value, i) => Math.abs((value ?? -999) - (PAGE_COLOR[i] ?? 0)) <= 24),
          `${name}: ${colour.join(",")}`,
        ).toBe(true);
    };

    // The crewmate opens each frame's site first, so the page may load it as a frame.
    await call("navigate", { url: `http://localhost:${bank.port}/` });
    await call("navigate", { url: `http://127.0.0.1:${pay.port}/` });
    const shopUrl = `http://localhost:${shop.port}/`;
    await call("navigate", { url: shopUrl });
    await reads('button "Approve"');
    expect(
      await launched.app.evaluate(({ BrowserWindow }, port) => {
        const own = BrowserWindow.getAllWindows().filter((window) =>
          window.webContents.getURL().includes(`:${port}/`),
        );
        return own.map((window) => [window.webContents.isOffscreen(), window.isVisible()]);
      }, shop.port),
    ).toEqual([[true, false]]);

    await press("Pay now");
    await reads("Payment sent");
    expect(outline).not.toContain("Payment approved");
    await press("Approve");
    await reads("Payment approved");
    // Typing follows the click into the frame.
    await call("act", { action: "type", ref: ref("Name on card"), text: "Ada Lovelace" });
    await reads('"Ada Lovelace"');

    for (const name of ["first", "second", "third"]) await photograph(name);

    await call("act", { action: "scroll", direction: "top" });
    await call("act", { action: "scroll", direction: "down" });
    expect(Number(await pageSays(launched.app, shopUrl, "at"))).toBeGreaterThan(0);

    // A page the page opens is drawn the same way.
    outline = (await call("inspect")).text;
    await press("Read the terms");
    await reads("Page 2 of 2");
    await photograph("second-page");
    await call("close");
  } finally {
    await launched.app.evaluate(() =>
      (globalThis as Partial<Held>).__offscreenProbe?.browsers.closeAll(),
    );
    await launched.close();
    for (const site of [shop, pay, bank]) await closeSite(site.server);
  }
});
