import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { _electron, type ElectronApplication } from "@playwright/test";
import electronPath from "electron";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";

/**
 * A panel's pictures on Windows (outside issue #1507, reproduced by
 * INF-13503; kin of #846 and #1371): the capture's hidden copy of the panel
 * never drew a frame there, so every `capture_panel` waited out its bound
 * and returned no picture, with the app's window shown or minimized. The
 * real `captureDockedPanel` runs in a bare Electron beside an app window
 * that docks one panel; `tests/e2e/panel-capture-beside-command.spec.ts`
 * checks the whole tool on Linux and the Mac.
 */

// A picture that never draws waits out the capture's 20 s bound, once per theme.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const ELECTRON = electronPath as unknown as string;

/** The panel's own colour in each theme, as the page's CSS paints it. */
const PANEL_RGB = { dark: [32, 35, 42], light: [243, 243, 245] } as const;
const PANEL_BOX = { width: 280, height: 120 } as const;
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><style>
  body { margin: 0; font: 14px "Segoe UI", system-ui, sans-serif; color: #e8e8ea; }
  [data-side-panel] { position: absolute; left: 0; top: 0; box-sizing: border-box; padding: 12px;
    width: ${PANEL_BOX.width}px; height: ${PANEL_BOX.height}px; background: rgb(${PANEL_RGB.dark.join(",")}); }
  body[data-theme="light"] { color: #1b1c20; }
  body[data-theme="light"] [data-side-panel] { background: rgb(${PANEL_RGB.light.join(",")}); }
  .time { font-size: 28px; }
</style></head><body><div data-side-panel="tokyo-clock"><div>Tokyo clock</div><div class="time">09:41</div></div></body></html>`;

type Shot = {
  outcome: string;
  width?: number;
  height?: number;
  /** The colour a few pixels above the picture's bottom edge, at its middle: the panel's padding. */
  colour?: number[];
  scale?: number;
};
type PluginBuild = {
  onResolve: (
    options: { filter: RegExp },
    resolve: () => { path: string; external: boolean },
  ) => void;
};
type Held = typeof globalThis & {
  __panelProbe: {
    capture: (input: { panelId: string; theme: "dark" | "light" }) => Promise<unknown>;
  };
  __panelWindow: import("electron").BrowserWindow;
};

describe.runIf(process.platform === "win32")("a docked panel's pictures on Windows", () => {
  let app: ElectronApplication | undefined;
  let dir = "";

  // Made in the hook, not the describe body, which runs even where the file skips.
  beforeAll(async () => {
    dir = scratchDir("panel-capture-windows-");
    const require = createRequire(import.meta.url);
    const fromVite = createRequire(require.resolve("vite"));
    const { build } = fromVite("esbuild") as { build: (options: unknown) => Promise<unknown> };
    const bundle = join(dir, "probe.cjs");
    await build({
      stdin: {
        contents: `export { captureDockedPanel } from './src/main/host/panelCapture';`,
        resolveDir: process.cwd(),
        loader: "ts",
      },
      bundle: true,
      platform: "node",
      format: "cjs",
      external: ["electron"],
      // A CommonJS bundle leaves import.meta.url empty, and the app's modules
      // make their require from it as they load (plainFs.ts).
      define: { "import.meta.url": JSON.stringify(import.meta.url) },
      // koffi finds its native addon from its own folder, so a copy inside the
      // bundle throws as it loads; the app too leaves it in node_modules.
      plugins: [
        {
          name: "koffi-in-place",
          setup: (bundler: PluginBuild) =>
            bundler.onResolve({ filter: /^koffi$/ }, () => ({
              path: require.resolve("koffi"),
              external: true,
            })),
        },
      ],
      tsconfig: "tsconfig.node.json",
      outfile: bundle,
    });
    const main = join(dir, "main.cjs");
    writeFileSync(main, `require("electron").app.on("window-all-closed", () => {});\n`);
    app = await _electron.launch({
      executablePath: ELECTRON,
      args: [main, `--user-data-dir=${join(dir, "data")}`],
      // Playwright deletes NODE_OPTIONS from the env it is given, which defaults to this worker's own.
      env: Object.fromEntries(
        Object.entries(process.env).filter(
          (entry): entry is [string, string] => entry[1] !== undefined,
        ),
      ),
    });
    await app.evaluate(
      async ({ app: electronApp, BrowserWindow }, input) => {
        await electronApp.whenReady();
        const { createRequire } = process.getBuiltinModule("node:module");
        const { captureDockedPanel } = createRequire(input.bundle)(input.bundle);
        const win = new BrowserWindow({ width: 420, height: 260, x: 60, y: 60, show: false });
        await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(input.page)}`);
        win.showInactive();
        (globalThis as Held).__panelWindow = win;
        (globalThis as Held).__panelProbe = { capture: captureDockedPanel };
      },
      { bundle, page: PAGE },
    );
  });

  afterAll(async () => {
    await app?.close();
  });

  const photograph = (theme: "dark" | "light") =>
    (app as ElectronApplication).evaluate(
      async ({ nativeImage, screen }, wanted): Promise<Shot> => {
        const held = globalThis as Held;
        let shot: unknown;
        try {
          shot = await held.__panelProbe.capture({ panelId: "tokyo-clock", theme: wanted });
        } catch (error) {
          return { outcome: `refused: ${(error as Error).message}` };
        }
        if (shot === null || shot === "no-window") return { outcome: String(shot) };
        const { png, width, height } = shot as { png: Buffer; width: number; height: number };
        const image = nativeImage.createFromBuffer(png);
        // toBitmap is BGRA.
        const bitmap = image.toBitmap();
        const i = ((height - 4) * width + Math.floor(width / 2)) * 4;
        return {
          outcome: "picture",
          width,
          height,
          colour: [bitmap[i + 2] ?? -1, bitmap[i + 1] ?? -1, bitmap[i] ?? -1],
          scale: screen.getDisplayMatching(held.__panelWindow.getBounds()).scaleFactor,
        };
      },
      theme,
    );

  const expectPanel = (shot: Shot, theme: "dark" | "light") => {
    expect(shot.outcome, theme).toBe("picture");
    const scale = shot.scale ?? 1;
    expect({ width: shot.width, height: shot.height }, theme).toEqual({
      width: Math.round(PANEL_BOX.width * scale),
      height: Math.round(PANEL_BOX.height * scale),
    });
    const near = (shot.colour ?? []).every(
      (value, i) => Math.abs(value - (PANEL_RGB[theme][i] ?? 0)) <= 12,
    );
    expect(near, `${theme}: ${shot.colour?.join(",")}`).toBe(true);
  };

  it("photographs the docked panel in both themes beside a shown window", async () => {
    for (const theme of ["dark", "light"] as const) expectPanel(await photograph(theme), theme);
  });

  it("photographs the docked panel in both themes while the app's window is minimized", async () => {
    await (app as ElectronApplication).evaluate(() =>
      (globalThis as Held).__panelWindow.minimize(),
    );
    for (const theme of ["dark", "light"] as const) expectPanel(await photograph(theme), theme);
  });
});
