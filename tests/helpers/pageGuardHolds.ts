import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { BrowserCommandContext } from "vitest/node";
import { commandChromiumOptions } from "./browserChromiumTemp";
import type { GuardHoldCase, GuardHoldReading } from "./browserProvided";

/**
 * The task browser's page guard (`pickerGuard`, src/main/host/pageGuard.ts)
 * in a real Chromium page, installed as the host installs it: never held,
 * held, or held and then released as the host does when the captain takes
 * and returns the browser (`holdScript`, src/main/host/pageHold.ts), or held
 * by the page itself with any key it could know. Each case clicks a site's
 * copy button, a press with a click behind it as the crewmate's own click is, which runs
 * the case's copy or cut command or clipboard write through the page's own
 * function, through one from a window the page opened, through one from a
 * window that window opened, or through the browser's own command kept from
 * before the guard ran, which stands for any way around the guard's own
 * functions. The site holds the clipboard's write
 * grant, as a site does in Chrome's kept profile while another browser there
 * is held. A reading gives what the page's call answered and the words on
 * Chromium's own clipboard after the click, which started from `held`. The
 * page runs in a browser of its own, whose clipboard is its own, never the
 * computer's.
 */
export async function pageGuardHolds(
  context: BrowserCommandContext,
  held: string,
  cases: GuardHoldCase[],
): Promise<GuardHoldReading[]> {
  const { pickerGuard } = await context.project.import<
    typeof import("../../src/main/host/pageGuard")
  >(join(context.project.config.root, "src/main/host/pageGuard.ts"));
  const { holdScript } = await context.project.import<
    typeof import("../../src/main/host/pageHold")
  >(join(context.project.config.root, "src/main/host/pageHold.ts"));
  const kind = context.page.context().browser()?.browserType();
  if (!kind) throw new Error("The test's page has no browser to launch another of its kind from");
  const browser = await kind.launch(commandChromiumOptions({ headless: true }));
  try {
    const own = await browser.newContext();
    await own.grantPermissions(["clipboard-read", "clipboard-write"], { origin: SITE_ORIGIN });
    await own.route(`${SITE_ORIGIN}/**`, (route) =>
      route.fulfill({ contentType: "text/html; charset=utf-8", body: HOLD_PAGE }),
    );
    const page = await own.newPage();
    const session = await own.newCDPSession(page);
    const binding = `b${randomUUID().replaceAll("-", "")}`;
    const answer = `a${randomUUID().replaceAll("-", "")}`;
    const key = randomUUID();
    // Without its page domain on, this second session's scripts never run in a new document.
    await session.send("Page.enable");
    await session.send("Runtime.enable");
    await session.send("Runtime.addBinding", { name: binding });
    // Before the guard, which replaces the browser's own clipboard calls and copy command.
    await session.send("Page.addScriptToEvaluateOnNewDocument", {
      source: KEEP_OWN,
      runImmediately: true,
    });
    await session.send("Page.addScriptToEvaluateOnNewDocument", {
      source: pickerGuard(binding, answer, key),
      runImmediately: true,
    });
    const hold = (on: boolean) =>
      session.send("Runtime.evaluate", { expression: holdScript(answer, key, on) });
    const readings: GuardHoldReading[] = [];
    for (const each of cases) {
      await page.goto(`${SITE_ORIGIN}/`);
      if (each.who === "captain" || each.who === "returned") await hold(true);
      if (each.who === "returned") await hold(false);
      // The page finds the guard's answer function, never named to it, and
      // calls it to hold itself, with every key it could know.
      if (each.who === "forged") {
        await page.evaluate(() => {
          for (const name of Object.getOwnPropertyNames(globalThis)) {
            const found = (globalThis as unknown as Record<string, unknown>)[name];
            if (!/^a[0-9a-f]{32}$/.test(name) || typeof found !== "function") continue;
            for (const key of [undefined, "", true, name]) found("hold", true, key);
          }
        });
      }
      await page.evaluate(
        ([words, chosen]) => {
          const kept = (globalThis as unknown as { keptOwn: KeptOwn }).keptOwn;
          const site = globalThis as unknown as {
            holdCase: GuardHoldCase;
            opened?: Window | null;
            nested?: Window | null;
          };
          site.holdCase = chosen;
          // The page opens its window as a site's own script does, through the guard's open.
          if (chosen.path === "opened" || chosen.path === "nested") site.opened = window.open("");
          if (chosen.path === "nested") site.nested = site.opened?.open("");
          return kept.write.call(navigator.clipboard, words);
        },
        [held, each] as const,
      );
      await page.click("#copy");
      const answered = await page.evaluate(
        () =>
          new Promise<string>((resolve) => {
            const site = globalThis as unknown as { answered: Promise<string> };
            void site.answered.then(resolve);
            setTimeout(() => resolve("no answer"), 2_000);
          }),
      );
      const after = await page.evaluate(() => {
        const kept = (globalThis as unknown as { keptOwn: KeptOwn }).keptOwn;
        const site = globalThis as unknown as { opened?: Window | null; nested?: Window | null };
        site.nested?.close();
        site.opened?.close();
        return kept.read.call(navigator.clipboard);
      });
      readings.push({ case: each, answered, after });
    }
    return readings;
  } finally {
    await browser.close();
  }
}

type KeptOwn = {
  read: (this: Clipboard) => Promise<string>;
  write: (this: Clipboard, words: string) => Promise<void>;
};

const SITE_ORIGIN = "https://hold.example";

// The first document, before the site's, is not a secure context and has no Clipboard.
const KEEP_OWN = `if (globalThis.Clipboard) Object.defineProperty(globalThis, "keptOwn", {
  value: {
    read: Clipboard.prototype.readText,
    write: Clipboard.prototype.writeText,
    command: Document.prototype.execCommand,
  },
});`;

/**
 * A site with words on the page and in a field, and a copy button that does
 * what the page's `holdCase` says. `answered` settles with what the call
 * answered: a command's true or false, or a write's end.
 */
const HOLD_PAGE = `<!doctype html>
<meta charset="utf-8">
<p id="page">words on the page</p>
<textarea id="field">words in a field</textarea>
<button id="copy">Copy</button>
<script>
  const WRITTEN = "the site's written words";
  const select = {
    none: () => { document.activeElement.blur(); getSelection().removeAllRanges(); },
    page: () => {
      const range = document.createRange();
      range.selectNodeContents(document.getElementById("page"));
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    },
    field: () => { const f = document.getElementById("field"); f.focus(); f.select(); },
  };
  globalThis.answered = new Promise(() => {});
  document.getElementById("copy").addEventListener("click", () => {
    const chosen = globalThis.holdCase;
    const action = chosen.action;
    if (action.kind === "command") {
      select[action.selection]();
      const run =
        chosen.path === "own" ? document.execCommand
        : chosen.path === "opened" ? globalThis.opened.Document.prototype.execCommand
        : chosen.path === "nested" ? globalThis.nested.Document.prototype.execCommand
        : globalThis.keptOwn.command;
      globalThis.answered = Promise.resolve(String(run.call(document, action.command)));
      return;
    }
    const clipboard =
      chosen.path === "own" ? Clipboard.prototype
      : chosen.path === "nested" ? globalThis.nested.Clipboard.prototype
      : globalThis.opened.Clipboard.prototype;
    const call = action.call === "writeText"
      ? clipboard.writeText.call(navigator.clipboard, WRITTEN)
      : clipboard.write.call(navigator.clipboard, [
          new ClipboardItem({ "text/plain": new Blob([WRITTEN], { type: "text/plain" }) }),
        ]);
    globalThis.answered = call.then(() => "written", (error) => error.name);
  });
  for (const type of ["copy", "cut"]) {
    document.addEventListener(type, (event) => {
      if (globalThis.holdCase.action.handler !== "own words") return;
      event.preventDefault();
      event.clipboardData.setData("text/plain", "the site's own words");
    });
  }
</script>`;
