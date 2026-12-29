import { once } from "node:events";
import { createReadStream } from "node:fs";
import { readdir } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { type ConnectionGuardHandle, startConnectionGuard } from "@core/browser/connectionGuard";
import type { HostBrowserOpen, InstalledBrowser } from "@core/host";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { chromiumTempEnv } from "../../../../tests/helpers/browserChromiumTemp";
import { NO_CLIPBOARD } from "../../../../tests/helpers/chromeEngineSite";
import { scratchDir } from "../../../../tests/helpers/scratchDirs";
import { type ChromeEngine, createChromeEngine } from "./chromeEngine";
import { findInstalledBrowser } from "./findChrome";

/**
 * A task browser's pictures in this Windows computer's Chrome and Edge, one
 * after another on a fresh page (#540; docs/task-browser.md, "Google Chrome
 * as a second engine"). Windows' Chrome left a fresh page's first
 * screenshot unanswered and then every other one, so the second picture
 * worked and the first and third failed at the engine's bound. Edge ships
 * with Windows, so it is always driven; Chrome where it is installed.
 */

// Each picture fails at the engine's own 5 s bound; six of them, and Chrome's start.
vi.setConfig({ testTimeout: 60_000 });

const BROWSERS = (["chrome", "edge"] as const).flatMap((browser) => {
  const executable = findInstalledBrowser(browser, process.platform, process.env, homedir());
  return browser === "edge" || executable ? [{ browser, executable }] : [];
});

/**
 * One colour the picture's middle pixel must carry, exactly the page's size,
 * so a whole-page picture is 1280x800 too: a heading's own margin would
 * collapse through the body and make the document 821 rows tall.
 */
const PAGE = `<!doctype html><title>Pictures</title><style>html,body{margin:0;height:100%;background:rgb(229,72,77)}h1{margin:0}</style><h1>Pictures</h1>`;

const site = { server: undefined as Server | undefined, port: 0 };
const engines: ChromeEngine[] = [];
const guards: ConnectionGuardHandle[] = [];

beforeAll(async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end(PAGE);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  site.server = server;
  site.port = (server.address() as { port: number }).port;
});

afterAll(async () => {
  await new Promise((done) => site.server?.close(done));
});

afterEach(async () => {
  // Chrome lets go of its profile only when it exits, before the scratch folder goes.
  await Promise.all(engines.splice(0).map((engine) => engine.stop()));
  for (const guard of guards.splice(0)) guard.close();
});

async function opening(): Promise<HostBrowserOpen> {
  const guard = await startConnectionGuard({
    onRefused: () => undefined,
    local: (_host, port) => port === site.port,
  });
  guards.push(guard);
  return {
    onNavigated: () => undefined,
    onLoadFailed: () => undefined,
    onDialog: async () => ({ accept: false }),
    onFileChooser: () => undefined,
    onPicker: () => undefined,
    onPopup: () => undefined,
    onPageError: () => undefined,
    onConsole: () => undefined,
    onNetwork: () => undefined,
    onGone: () => undefined,
    onClosed: () => undefined,
    onAsk: async () => false,
    viewport: { width: 1280, height: 800 },
    proxy: {
      host: guard.host,
      port: guard.port,
      username: guard.username,
      password: guard.password,
    },
    allow: ({ url }) => url.startsWith(`http://127.0.0.1:${site.port}/`) || url === "about:blank",
    onRefused: () => undefined,
    onDownload: () => undefined,
  };
}

function engine(browser: InstalledBrowser, executable: string | undefined): ChromeEngine {
  const dir = scratchDir(`${browser}-pictures-`);
  const made = createChromeEngine({
    browser,
    executable: () => executable,
    platform: process.platform,
    profileDir: join(dir, "profile"),
    downloadsDir: join(dir, "downloads"),
    env: chromiumTempEnv,
    clipboard: NO_CLIPBOARD,
    log: () => undefined,
  });
  engines.push(made);
  return made;
}

/**
 * Reads the browser's program and its version's folder once, about 550 MB
 * for Chrome and 1.2 GB for Edge. A hosted machine reads them slowly the
 * first time: Chrome's first start took 3.4 to 12.6 s on ten machines, and
 * past the engine's 20 s bound in an alpha's check, against 0.4 to 0.7 s on
 * six that had read them. The bound then times the browser's start, not the
 * machine's disk.
 */
async function readProgram(executable: string): Promise<void> {
  const folder = dirname(executable);
  const beside = await readdir(folder, { withFileTypes: true });
  const versions = beside.filter(
    (entry) => entry.isDirectory() && /^\d+(\.\d+){3}$/.test(entry.name),
  );
  const files = [executable];
  for (const version of versions) {
    const inside = await readdir(join(folder, version.name), {
      withFileTypes: true,
      recursive: true,
    });
    for (const entry of inside) if (entry.isFile()) files.push(join(entry.parentPath, entry.name));
  }
  for (const file of files) {
    const reading = createReadStream(file, { highWaterMark: 1 << 20 }).resume();
    await once(reading, "end");
  }
}

describe.runIf(process.platform === "win32")("a task browser's pictures on Windows", () => {
  // The slowest hosted machine read 551 MB in 36 s.
  beforeAll(async () => {
    for (const { executable } of BROWSERS) if (executable) await readProgram(executable);
  }, 300_000);

  it.each(BROWSERS)(
    "answers every picture of a fresh page in a row in $browser",
    async ({ browser, executable }) => {
      if (!executable) throw new Error(`${browser} is not installed where Windows installs it`);
      const running = engine(browser, executable);
      const page = await running.open(await opening());
      expect(await page.load(`http://127.0.0.1:${site.port}/`)).toEqual({ ok: true, status: 200 });
      // The order the reproduction took: the first, a second, a whole page, then more.
      const asks = [false, false, true, false, false, false].map((fullPage) => ({ fullPage }));
      const pictures: ({ width: number; height: number } | null)[] = [];
      let first: Uint8Array | undefined;
      for (const ask of asks) {
        const picture = await page.capture(ask);
        first ??= picture?.png;
        pictures.push(picture && { width: picture.width, height: picture.height });
      }
      expect(pictures).toEqual(asks.map(() => ({ width: 1280, height: 800 })));
      // The first picture shows the page itself, not a blank or black frame.
      const reading = running.pages()[0];
      const middle = await reading?.evaluate(
        `new Promise((done) => { const image = new Image(); image.onload = () => { const canvas = document.createElement("canvas"); canvas.width = image.width; canvas.height = image.height; const context = canvas.getContext("2d"); context.drawImage(image, 0, 0); done(Array.from(context.getImageData(640, 400, 1, 1).data).join(",")); }; image.src = "data:image/png;base64,${Buffer.from(first ?? []).toString("base64")}"; })`,
      );
      expect(middle).toBe("229,72,77,255");
    },
  );
});
