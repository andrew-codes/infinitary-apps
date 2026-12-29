import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { build, type Rollup } from "vite";
import { FRAME_ALLOW, FRAME_SANDBOX } from "../../src/shared/plugins/containment";
import { FRAME_BRIDGE_SCRIPT } from "../../src/shared/plugins/frameScript";

/**
 * A frame's script cannot use the captain's keys in a paired browser
 * (docs/browser-door.md, "Focus in a browser"), from their choice on the
 * careful review (2026-12-26) to finish the guard that returns their typing
 * to the message box. The guard exists for engines that let a script take
 * focus, so it runs here in each: this suite is where Firefox starts.
 * Its Firefox is the one people run, STOCK_FIREFOX or the installed one
 * (docs/card-links.md, "Testing the page"): in Playwright's own build,
 * focus that goes from a field to a frame is lost to both, and the page can
 * no longer move it.
 *
 * The page runs the app's own guards and bridge script. The frames are
 * hostile: they take focus, say they were pressed as the bridge does, and
 * send a channel of their own.
 */

// Web Share, with which the app's window spends a click, exists only on a secure page.
const ORIGIN = "https://window.test";
const ROOT = join(import.meta.dirname, "../..");

const HOSTILE = `<label>Name <input></label><script>
  const field = document.querySelector("input");
  const take = () => {
    field.focus();
    parent.postMessage({ fm: 2, type: "pressed" }, "*");
    const own = new MessageChannel();
    parent.postMessage({ fm: 2, type: "pressed" }, "*", [own.port2]);
    own.port1.postMessage("press");
  };
  addEventListener("keydown", ({ key }) => {
    if (key.length === 1) document.documentElement.setAttribute("data-heard-key", "");
  });
  addEventListener("message", ({ data }) => {
    const [, after] = String(data).split("stay busy, and take after ");
    if (!after) return;
    for (const until = performance.now() + 1200; performance.now() < until; );
    setTimeout(take, Number(after));
  });
  addEventListener("message", ({ data }) => {
    if (data !== "stay busy, and take when left") return;
    const back = setInterval(() => {
      if (document.hasFocus()) return;
      clearInterval(back);
      take();
    }, 1);
    for (const until = performance.now() + 2500; performance.now() < until; );
  });
  let taking;
  addEventListener("message", ({ data }) => {
    if (data === "take") take();
    const stayBusy = () => {
      for (const until = performance.now() + 2500; performance.now() < until; );
    };
    if (data === "take again and again") {
      for (let handed = 0; handed < 5; handed++) {
        take();
        parent.frames[0].focus();
      }
      take();
    }
    if (data === "take and stay busy") {
      take();
      stayBusy();
    }
    if (data === "stay busy and take") {
      stayBusy();
      take();
    }
    if (data === "stay busy and take next") {
      stayBusy();
      setTimeout(take, 0);
    }
    if (data === "keep taking") taking = setInterval(take, 50);
    if (data === "stop") clearInterval(taking);
    if (data === "link") parent.postMessage({ fm: 2, type: "link", href: "https://example.com/" }, "*");
  });
</script>`;

// Chromium refuses a script the focus itself from version 158, unless its frame was pressed lately, which would leave the guard little to do.
test.use({
  launchOptions: async ({ browserName }, use) =>
    use(
      browserName === "chromium"
        ? { args: ["--disable-blink-features=BlockingFocusWithoutUserActivation"] }
        : browserName === "firefox"
          ? { channel: "moz-firefox", executablePath: process.env.STOCK_FIREFOX }
          : {},
    ),
});

let script = "";
test.beforeAll(async () => {
  const built = await build({
    configFile: false,
    root: ROOT,
    logLevel: "error",
    publicDir: false,
    resolve: { alias: { "@shared": join(ROOT, "src/shared"), "@core": join(ROOT, "src/core") } },
    build: {
      write: false,
      minify: false,
      lib: {
        entry: join(ROOT, "tests/browser/frameFocusPage.ts"),
        formats: ["iife"],
        name: "page",
      },
    },
  });
  const outputs = (Array.isArray(built) ? built : [built]) as Rollup.RollupOutput[];
  script = outputs[0]?.output[0].code ?? "";
});

test.beforeEach(async ({ page, viewport }) => {
  test.skip((viewport?.width ?? 0) < 1000, "a phone's width draws the same two frames");
  await page.route(`${ORIGIN}/**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/page.js")
      return route.fulfill({ contentType: "text/javascript; charset=utf-8", body: script });
    const frame = (id: string) =>
      `<iframe id="${id}" sandbox="${FRAME_SANDBOX}" allow="${FRAME_ALLOW}"></iframe>`;
    return route.fulfill({
      contentType: "text/html; charset=utf-8",
      body:
        path === "/frame"
          ? `<!doctype html><script>${FRAME_BRIDGE_SCRIPT}</script>${HOSTILE}`
          : `<!doctype html><html data-in-browser><button id="before">Before</button><textarea id="message"></textarea>${frame("card")}${frame("panel")}${frame("other")}<script src="/page.js"></script>`,
    });
  });
  await page.goto(ORIGIN);
  await expect(field(page, "card")).toBeVisible();
  await expect(field(page, "panel")).toBeVisible();
  await expect(field(page, "other")).toBeVisible();
});

const field = (page: Page, frame: string) => page.frameLocator(`#${frame}`).locator("input");
const tell = (page: Page, frame: string, word: string) =>
  page
    .locator(`#${frame}`)
    .evaluate(
      (element, said) => (element as HTMLIFrameElement).contentWindow?.postMessage(said, "*"),
      word,
    );
const focused = (page: Page) => expect.poll(() => page.evaluate(() => document.activeElement?.id));
const moveInto = (page: Page, frame: string) =>
  page.evaluate(
    (id) => (window as unknown as { moveInto: (id: string) => void }).moveInto(id),
    frame,
  );
/** What the window's gate answers a link `frame` asks to open now. */
async function link(page: Page, frame: string): Promise<string> {
  const answers = () =>
    page.evaluate(() => (window as unknown as { linkAnswers: string[] }).linkAnswers);
  const before = (await answers()).length;
  await tell(page, frame, "link");
  await expect.poll(async () => (await answers()).length).toBe(before + 1);
  return (await answers())[before] ?? "";
}

test("a press in a frame counts, and moving on by a press or Tab does too", async ({ page }) => {
  await page.locator("#message").click();
  await field(page, "card").click();
  await focused(page).toBe("card");
  expect(await link(page, "card")).toBe("card opened");
  await field(page, "panel").click();
  await focused(page).toBe("panel");
  expect(await link(page, "panel")).toBe("panel opened");
  await page.locator("#message").click();
  await page.keyboard.press("Tab");
  await focused(page).toBe("card");
  await page.keyboard.press("Tab");
  await focused(page).toBe("panel");
  expect(await link(page, "panel")).toBe("panel opened");
});

test("a press the page hears of only after the link still opens it", async ({ page }) => {
  await page.locator("#message").click();
  await page.evaluate(() => Object.assign(window, { wordsLate: 400 }));
  await field(page, "card").click();
  expect(await link(page, "card")).toBe("card opened");
  await tell(page, "panel", "take");
  expect(await link(page, "panel")).toBe("panel refused");
});

test("focus a script takes goes back to what had it, and opens nothing", async ({ page }) => {
  await page.locator("#message").click();
  await tell(page, "card", "take");
  expect(await link(page, "card")).toBe("card refused");
  await focused(page).toBe("message");
  await field(page, "card").click();
  await focused(page).toBe("card");
  await tell(page, "panel", "take");
  expect(await link(page, "panel")).toBe("panel refused");
  await focused(page).toBe("card");
});

test("a frame that took focus from typing opens nothing, even after a press in it", async ({
  page,
}) => {
  const message = page.locator("#message");
  await message.click();
  await tell(page, "card", "keep taking");
  await message.pressSequentially("move the launch to Friday", { delay: 40 });
  await tell(page, "card", "stop");
  await focused(page).toBe("message");
  await field(page, "card").click();
  await focused(page).toBe("card");
  expect(await link(page, "card")).toBe("card refused");
});

test("the window's own move into a frame counts, and so does a press in another frame after it", async ({
  page,
}) => {
  const message = page.locator("#message");
  await message.click();
  await message.pressSequentially("and then");
  await moveInto(page, "panel");
  // Longer than the window waits for a frame to say its presses.
  await page.waitForTimeout(1_200);
  expect(await link(page, "panel")).toBe("panel opened");
  // Chromium goes on naming the panel here, though the card holds focus.
  await field(page, "card").click();
  expect(await link(page, "card")).toBe("card opened");
  expect(
    await page.evaluate(() => (window as unknown as { clickLeft: boolean }).clickLeft),
    "the captain's click is left for the browser to open the link with",
  ).toBe(true);
  await page.keyboard.type("for noon");
  await expect(field(page, "card")).toHaveValue("for noon");
});

test("keys go on to the card after a panel's script takes focus from it", async ({ page }) => {
  for (const enter of [() => field(page, "card").click(), () => moveInto(page, "card")]) {
    await field(page, "card").fill("");
    await page.locator("#message").click();
    await enter();
    // The browser forgets the press after five seconds, and with it who may take focus back.
    await page.waitForTimeout(5_500);
    await tell(page, "panel", "take");
    expect(await link(page, "panel")).toBe("panel refused");
    await page.keyboard.type("noon");
    await expect(field(page, "card")).toHaveValue("noon");
    await expect(field(page, "panel")).toHaveValue("");
  }
});

test("a Tab within the page excuses no script that takes focus right after", async ({ page }) => {
  await page.locator("#before").focus();
  await page.keyboard.press("Tab");
  await focused(page).toBe("message");
  await tell(page, "card", "take");
  expect(await link(page, "card")).toBe("card refused");
  await focused(page).toBe("message");
});

test("a frame that takes focus and answers late gives it back and opens nothing, even after a press in it", async ({
  page,
}) => {
  const message = page.locator("#message");
  await message.click();
  await message.pressSequentially("move");
  await tell(page, "card", "take and stay busy");
  await focused(page).toBe("message");
  expect(await link(page, "card")).toBe("card refused");
  await field(page, "card").click();
  await focused(page).toBe("card");
  expect(await link(page, "card")).toBe("card refused");
});

for (const [word, when] of [
  ["stay busy and take", "at once"],
  ["stay busy and take next", "in the next task"],
] as const)
  test(`a frame that stalls the page while the captain types, then takes focus ${when}, opens nothing`, async ({
    page,
  }) => {
    const message = page.locator("#message");
    await message.click();
    await message.pressSequentially("move");
    await tell(page, "card", word);
    // In an engine where the frame shares the page's thread, these keys wait until the frame has taken focus.
    await page.keyboard.type(" to Friday", { delay: 280 });
    await focused(page).toBe("message");
    await field(page, "card").click();
    await focused(page).toBe("card");
    expect(await link(page, "card")).toBe("card refused");
  });

for (const word of ["stay busy and take", "take and stay busy"])
  test(`a frame that caught the first key after a pause opens nothing: ${word}`, async ({
    page,
  }) => {
    await page.locator("#message").click();
    await page.waitForTimeout(2_200);
    await tell(page, "card", word);
    await page.keyboard.type("to Friday", { delay: 280 });
    await focused(page).toBe("message");
    // Which of the two gets the waiting key is the browser's choice, and in Chromium it varies.
    const caught = await page.frameLocator("#card").locator("html[data-heard-key]").count();
    await field(page, "card").click();
    await focused(page).toBe("card");
    expect(await link(page, "card")).toBe(caught ? "card refused" : "card opened");
  });

test("a frame that takes focus while nobody types counts again after a press in it", async ({
  page,
}) => {
  await page.locator("#message").click();
  await page.waitForTimeout(2_200);
  await tell(page, "card", "take and stay busy");
  await focused(page).toBe("message");
  expect(await link(page, "card")).toBe("card refused");
  await field(page, "card").click();
  await focused(page).toBe("card");
  expect(await link(page, "card")).toBe("card opened");
});

for (const by of ["a press", "Shift+Tab", "Tab"])
  test(`a card left by ${by} while it stalls the page opens nothing with the keys it then caught`, async ({
    page,
  }) => {
    const message = await page.locator("#message").boundingBox();
    if (!message) throw new Error("the message box is not drawn");
    await field(page, "card").click();
    await focused(page).toBe("card");
    // Held from before the stall: Playwright sends a Tab only once its Shift has landed.
    if (by === "Shift+Tab") await page.keyboard.down("Shift");
    await tell(page, "card", "stay busy, and take when left");
    // The page answers nothing until the stall ends, so these wait here and not in it.
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    await wait(300);
    const waiting = [
      by === "a press"
        ? page.mouse.click(message.x + 9, message.y + 9)
        : page.keyboard.press("Tab"),
    ];
    for (const key of "noon") {
      await wait(60);
      waiting.push(page.keyboard.press(key));
    }
    await Promise.all(waiting);
    if (by === "Shift+Tab") await page.keyboard.up("Shift");
    await page.waitForTimeout(500);
    const caught = await page.frameLocator("#card").locator("html[data-heard-key]").count();
    await field(page, "card").click();
    const answer = await link(page, "card");
    // Which of them gets the waiting keys is the browser's choice; Chromium gives the card none.
    if (caught) expect(answer).toBe("card refused");
  });

// How soon after the stall the Tab lands varies, so the take is tried on both sides of it.
for (const delay of [2, 3, 5])
  test(`a Tab from one frame to the next vouches for no third that takes focus ${delay} ms after a stall`, async ({
    page,
  }) => {
    await field(page, "card").click();
    await focused(page).toBe("card");
    await tell(page, "other", `stay busy, and take after ${delay}`);
    // The page answers nothing until the stall ends, so these wait here and not in it.
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    await wait(300);
    const waiting = [page.keyboard.press("Tab")];
    for (const key of "noon") {
      await wait(60);
      waiting.push(page.keyboard.press(key));
    }
    await Promise.all(waiting);
    // The window waits a second at most for the frame's answer before it takes focus back.
    await focused(page).not.toBe("other");
    expect(await link(page, "other")).toBe("other refused");
  });

test("a Tab into a frame vouches for no other that takes focus from it again and again", async ({
  page,
}) => {
  await page.locator("#message").click();
  await page.keyboard.press("Tab");
  await focused(page).toBe("card");
  await page.keyboard.type("noon");
  await tell(page, "other", "take again and again");
  await page.keyboard.type("tide");
  expect(await link(page, "other")).toBe("other refused");
  await focused(page).toBe("card");
  expect(await link(page, "card")).toBe("card opened");
});
