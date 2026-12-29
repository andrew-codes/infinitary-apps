import { spawn } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { chromiumTempEnv } from "../../../../tests/helpers/browserChromiumTemp";
import {
  chrome,
  engine,
  local,
  opening,
  press,
  secondPages,
  serveChromeEngineSite,
  until,
} from "../../../../tests/helpers/chromeEngineSite";
import { scratchDir } from "../../../../tests/helpers/scratchDirs";

/**
 * The person's own browser beside a task browser's Chrome, driven for real as
 * chromeEngine.integration.test.ts drives the engine, and a probe as it is.
 */

// Each case starts its own Chrome (docs/test-cohorts.md budget).
vi.setConfig({ testTimeout: 15_000 });

serveChromeEngineSite();

/**
 * What macOS does to a running Chrome of the app's when the person's own
 * is not running, as another start of the same Chrome on the same profile
 * does on every computer: it hands the running one a link to open, or with
 * none, a new window. The start exits once it has handed it on.
 */
async function startAgain(dir: string, url?: string): Promise<void> {
  const again = spawn(
    chrome ?? "",
    [`--user-data-dir=${join(dir, "profile")}`, ...(url ? [url] : [])],
    {
      env: chromiumTempEnv(),
      stdio: "ignore",
    },
  );
  await new Promise<void>((resolve) => again.once("exit", () => resolve()));
}

// Outside request #1044: a task browser's Chrome took the person's Dock
// clicks and links on a Mac, and the person's own Chrome never opened.
describe.skipIf(!chrome)("the person's own browser, never a task browser's Chrome", () => {
  it.each([
    ["an empty context", undefined],
    ["the kept profile", { kept: true }],
  ] as const)(
    "hands a link another app sent Chrome to the person's own browser, never a page of a task browser, in %s",
    async (_where, kept) => {
      secondPages.length = 0;
      const handed: (string | undefined)[] = [];
      const dir = scratchDir("chrome-engine-");
      const { open, recorded } = await opening({ popups: true });
      const running = engine(dir, kept, undefined, (url) => handed.push(url));
      const page = await running.open(open);
      await page.load(local("/"));
      await startAgain(dir, local("/outside"));
      await until(() => handed.length > 0 || undefined);
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(handed).toEqual([local("/outside")]);
      expect(recorded.popups).toEqual([]);
      expect(secondPages).toEqual([]);
      expect(running.pages().map((reading) => reading.url())).toEqual([local("/")]);
      page.close();
    },
  );

  it("opens the person's own browser for a Dock click on the kept profile's Chrome with no browser open", async () => {
    const handed: (string | undefined)[] = [];
    const dir = scratchDir("chrome-engine-");
    const { open } = await opening();
    const kept = engine(dir, { kept: true }, undefined, (url) => handed.push(url));
    const page = await kept.open(open);
    page.close();
    await until(() => kept.pages().length === 0 || undefined);
    await startAgain(dir);
    await until(() => handed.length > 0 || undefined);
    expect(handed).toEqual([undefined]);
    await until(() => kept.pages().length === 0 || undefined);
  });

  const linux = process.platform === "linux";
  it.skipIf(linux)(
    "puts a task window brought out of the Dock back, and opens the person's own browser instead",
    async () => {
      const handed: (string | undefined)[] = [];
      const { open } = await opening();
      const running = engine(undefined, undefined, undefined, (url) => handed.push(url));
      const page = await running.open(open);
      await page.load(local("/"));
      const reading = running.pages()[0];
      await reading?.undock();
      await until(() => handed.length > 0 || undefined);
      expect(handed).toEqual([undefined]);
      expect(await until(async () => (await reading?.shown()) === false || undefined)).toBe(true);
      page.close();
    },
  );

  // Outside issue #1916: on Linux a task's Chrome has no window on the desktop.
  it.runIf(linux)(
    "hands the person's own browser nothing when a task page's window is brought out on Linux, and shows none",
    async () => {
      const handed: (string | undefined)[] = [];
      const { open } = await opening();
      const running = engine(undefined, undefined, undefined, (url) => handed.push(url));
      const page = await running.open(open);
      await page.load(local("/"));
      const reading = running.pages()[0];
      await reading?.undock();
      // Elsewhere the Dock's watcher holds for 1.5 s after a page opens, then looks every 0.3 s.
      await new Promise((resolve) => setTimeout(resolve, 3_000));
      expect(handed).toEqual([]);
      expect(await reading?.shown()).toBe(false);
      page.close();
    },
  );

  // Outside request #1988: on a Mac, Chrome reads a zoomed window as
  // maximized even in the Dock, and so every later window of a profile that
  // kept a zoomed window's frame, and the person's own Chrome opened every
  // 3 s with no click (a lab counted 10 in 30 s in the kept profile).
  it.runIf(process.platform === "darwin")(
    "leaves a zoomed task window in the Dock handing the person's own browser nothing, and opens it once for a Dock click",
    { timeout: 30_000 },
    async () => {
      const dir = scratchDir("chrome-engine-");
      // A person zooms a task window out of the Dock; Chrome keeps its frame
      // in the profile as the window closes.
      const before = engine(dir, { kept: true });
      const first = await before.open((await opening()).open);
      const zoomed = before.pages()[0];
      await zoomed?.undock();
      await until(async () => (await zoomed?.windowState()) === "normal" || undefined);
      await zoomed?.zoom();
      await until(async () => (await zoomed?.windowState()) === "maximized" || undefined);
      first.close();
      await until(() => before.pages().length === 0 || undefined);
      await before.stop();

      const handed: (string | undefined)[] = [];
      const kept = engine(dir, { kept: true }, undefined, (url) => handed.push(url));
      const page = await kept.open((await opening()).open);
      await page.load(local("/"));
      const reading = kept.pages()[0];
      expect(await reading?.windowState()).toBe("maximized");
      // The watcher holds for 1.5 s after a page opens, then looks every 0.3 s.
      await new Promise((resolve) => setTimeout(resolve, 3_000));
      expect(handed).toEqual([]);
      expect(await reading?.shown()).toBe(false);

      await reading?.undock();
      await until(() => handed.length > 0 || undefined);
      expect(handed).toEqual([undefined]);
      expect(await until(async () => (await reading?.shown()) === false || undefined)).toBe(true);
      // Still zoomed: the window that came out read maximized too.
      expect(await reading?.windowState()).toBe("maximized");
      page.close();
    },
  );

  it("opens a page's own second page and new tab as the browser's, handing the person's own browser nothing", async () => {
    secondPages.length = 0;
    const handed: (string | undefined)[] = [];
    const { open, recorded } = await opening({ popups: true });
    const page = await engine(undefined, undefined, undefined, (url) => handed.push(url)).open(
      open,
    );
    await page.load(local("/opens"));
    await press(page, "Open");
    await until(() => secondPages[0]);
    // A link a page opens in a new tab by a modifier key has no opener.
    await page.load(local("/new-tab"));
    await press(page, "New tab");
    const tab = await until(() => secondPages[1]);
    await until(() => tab.url().endsWith("/sent") || undefined);
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    expect(recorded.popups).toHaveLength(2);
    expect(handed).toEqual([]);
    page.close();
  });
});
