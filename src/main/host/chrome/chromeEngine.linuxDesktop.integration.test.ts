import { existsSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { HostBrowserPage, InstalledBrowser } from "@core/host";
import { afterEach, describe, expect, it, vi } from "vitest";
import { chromiumTempEnv } from "../../../../tests/helpers/browserChromiumTemp";
import {
  captainPress,
  engines,
  installed,
  local,
  NO_CLIPBOARD,
  opening,
  press,
  secondPages,
  serveChromeEngineSite,
  textOf,
  until,
} from "../../../../tests/helpers/chromeEngineSite";
import { scratchDir } from "../../../../tests/helpers/scratchDirs";
import { type ClipboardForms, type ComputerClipboard, pngSize } from "../pageProtocol";
import { type ChromeEngine, createChromeEngine } from "./chromeEngine";

/**
 * Outside request #1916: on Linux, a task's Chrome or Edge came to the front,
 * switched the person's workspace and took their typing when a page opened
 * another page or a popup or showed a dialog. A browser that never speaks to
 * the desktop can do none of that, on any desktop. The desktop here is an X
 * server's and a Wayland compositor's listening sockets, which count who
 * comes; the real installed browser is driven beside them.
 */

// Each case starts its own Chrome (docs/test-cohorts.md budget).
vi.setConfig({ testTimeout: 15_000 });

serveChromeEngineSite();

/** X display N listens on TCP port 6000 + N. */
const X_PORT_BASE = 6000;

const closing: (() => void)[] = [];
afterEach(() => {
  for (const close of closing.splice(0)) close();
});

/** A desktop of both kinds that takes no client and counts each one that came. */
async function desktop(): Promise<{ env: NodeJS.ProcessEnv; reached: string[] }> {
  const reached: string[] = [];
  const listening = async (name: string, at: number | string): Promise<Server> => {
    const server = createServer((socket) => {
      reached.push(name);
      socket.destroy();
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      if (typeof at === "string") server.listen(at, resolve);
      else server.listen(at, "127.0.0.1", resolve);
    });
    closing.push(() => server.close());
    return server;
  };
  const x = (await listening("x11", 0)).address() as { port: number };
  // A Unix socket's path holds 107 characters, which a run's scratch folder can pass.
  const folder = mkdtempSync(join(tmpdir(), "wl-"));
  closing.push(() => rmSync(folder, { recursive: true, force: true }));
  const wayland = join(folder, "w");
  await listening("wayland", wayland);
  return {
    env: {
      ...chromiumTempEnv(),
      DISPLAY: `127.0.0.1:${x.port - X_PORT_BASE}`,
      WAYLAND_DISPLAY: wayland,
    },
    reached,
  };
}

function started(
  browser: InstalledBrowser,
  env: NodeJS.ProcessEnv,
  clipboard: ComputerClipboard,
): ChromeEngine {
  const dir = scratchDir("chrome-desktop-");
  const engine = createChromeEngine({
    browser,
    executable: () => installed(browser),
    platform: process.platform,
    profileDir: join(dir, "profile"),
    downloadsDir: join(dir, "downloads"),
    env: () => env,
    clipboard,
    log: () => undefined,
  });
  engines.push(engine);
  return engine;
}

/** A computer's clipboard as a person's programs fill and read it. */
function computerClipboard(held: ClipboardForms) {
  const clipboard: ComputerClipboard = {
    readText: () => held.text,
    keep: () => undefined,
    clear: () => Object.assign(held, { text: "", html: "", png: "" }),
    empty: () => !held.text && !held.html && !held.png,
    read: () => ({ ...held }),
    write: (forms) => Object.assign(held, forms),
  };
  return { held, clipboard };
}

/** The captain's shortcut as the view sends it: Ctrl with a letter, and what it does. */
async function shortcut(
  page: HostBrowserPage,
  letter: string,
  command?: "copy" | "paste" | "selectAll",
): Promise<void> {
  const key = {
    kind: "key",
    key: letter,
    code: `Key${letter.toUpperCase()}`,
    keyCode: letter.toUpperCase().charCodeAt(0),
    modifiers: 2,
  } as const;
  await page.input({ ...key, type: "down", ...(command ? { command } : {}) });
  await page.input({ ...key, type: "up" });
}

/** Where Mesa's driver tells a system of itself. */
const MESA_EGL = "/usr/share/glvnd/egl_vendor.d/50_mesa.json";
const CARD = `<driconf><device><application name="Default"><option name="force_gl_vendor" value="AMD"/><option name="force_gl_renderer" value="AMD Radeon RX 6700 XT (radeonsi, navi22, LLVM 17.0.6)"/></application></device></driconf>`;

/** A red dot. */
const PICTURE =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

/**
 * GitHub's Ubuntu image leaves Edge's sandbox helper without the set-uid mode
 * its package gives it, and that Edge ends at every start, with a window too.
 * `installed-browser-policy.yml` repairs the helper there first.
 */
function starts(browser: InstalledBrowser): boolean {
  const executable = installed(browser);
  if (!executable || browser === "chrome") return Boolean(executable);
  const helper = join(dirname(realpathSync(executable)), "msedge-sandbox");
  return existsSync(helper) && (statSync(helper).mode & 0o4000) !== 0;
}

for (const browser of ["chrome", "edge"] as const satisfies readonly InstalledBrowser[]) {
  describe.skipIf(process.platform !== "linux" || !starts(browser))(
    `${browser} on a Linux desktop`,
    () => {
      it("never reaches the desktop as a page opens, opens others, asks and is pictured", async () => {
        const { env, reached } = await desktop();
        const running = started(browser, env, NO_CLIPBOARD);
        const { open, recorded } = await opening({ popups: true });
        const page = await running.open(open);
        secondPages.length = 0;
        await page.load(local("/windows"));
        await captainPress(page, "Second page");
        await until(() => secondPages.length === 1 || undefined);
        await press(page, "Sized popup");
        await until(() => secondPages.length === 2 || undefined);
        await press(page, "Confirm");
        expect(await until(() => textOf(page, "answered"))).toBe("answered false");
        expect(recorded.dialogs).toEqual(["confirm: Go on?"]);
        expect(await page.capture({ fullPage: false })).toMatchObject({ width: 1280, height: 800 });
        expect(reached).toEqual([]);
        // Chrome may never draw a minimized page's first frame here, and without it loses a press.
        for (const opened of running.pages()) expect(await opened.windowState()).toBe("normal");
        // With no window, a passkey's prompt has nowhere to show: the core reads this and ends the request.
        expect(page.showWindow).toBeUndefined();
        // A site reads an ordinary screen, not the 1 by 1 of a browser with no desktop.
        expect(await until(() => textOf(page, "screen"))).toBe("screen 1920 by 1080");
        page.close();
      });

      // Chrome's own list refuses Mesa's software driver, all a machine with no
      // graphics card has, so the driver is told to give a card's name.
      it.skipIf(!existsSync(MESA_EGL))("draws WebGL on the computer's graphics card", async () => {
        const { env } = await desktop();
        const home = scratchDir("chrome-card-");
        writeFileSync(join(home, ".drirc"), CARD);
        const { open } = await opening();
        const page = await started(browser, { ...env, HOME: home }, NO_CLIPBOARD).open(open);
        await page.load(local("/webgl"));
        expect(await until(() => textOf(page, "webgl"))).toBe("webgl true true");
        page.close();
      });

      it("pastes what the person copied elsewhere and copies back out, and leaves nothing for a later paste", async () => {
        const { env } = await desktop();
        const { held, clipboard } = computerClipboard({
          text: "Friday at nine",
          html: "<b>Friday</b> at nine",
          png: "",
        });
        const { open, recorded } = await opening({ ask: () => true });
        const page = await started(browser, env, clipboard).open(open);
        await page.load(local("/clip"));
        page.allowCopies();
        await press(page, "Notes", "textbox");
        await shortcut(page, "v", "paste");
        expect(await until(() => textOf(page, "pasted text"))).toBe(
          "pasted text/html text/plain: Friday at nine true",
        );
        // A key with no paste of the captain's finds nothing of theirs left.
        await shortcut(page, "v");
        expect(await until(() => textOf(page, "pasted :"))).toBe("pasted : false");

        Object.assign(held, { text: "", html: "", png: PICTURE });
        await shortcut(page, "v", "paste");
        expect(await until(() => textOf(page, "pasted Files"))).toBe("pasted Files: false");

        await shortcut(page, "a", "selectAll");
        await shortcut(page, "c", "copy");
        await until(() => held.text === "Friday at nine");
        // Each copy follows the last one's words at once, while Chrome is being emptied of them.
        for (let copy = 0; copy < 10; copy += 1) {
          held.text = "";
          await shortcut(page, "c", "copy");
          await vi.waitFor(() => expect(held.text).toBe("Friday at nine"), { interval: 1 });
        }
        await captainPress(page, "Copy the link");
        await until(() => held.text === "from the button");

        await captainPress(page, "Copy the chart");
        const chart = await until(() => held.png || undefined);
        expect(pngSize(Buffer.from(chart, "base64"))).toEqual({ width: 7, height: 5 });
        expect(held.text).toBe("");

        held.text = "Gate 14";
        held.png = "";
        await captainPress(page, "Paste for me");
        expect(await until(() => textOf(page, "read "))).toBe("read Gate 14");
        // A page writes back while Chrome still holds what it was let read.
        await captainPress(page, "Capitalize my words");
        await until(() => held.text === "GATE 14" || undefined);
        expect(recorded.asks).toEqual(["clipboard"]);
        page.close();
      });
    },
  );
}
