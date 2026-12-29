import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { BrowserCommandContext } from "vitest/node";
import { commandChromiumOptions } from "./browserChromiumTemp";
import type { GuardReadCase, GuardReadReading } from "./browserProvided";

/**
 * The task browser's page guard (`pickerGuard`, src/main/host/pageGuard.ts)
 * in a real Chromium page, installed as the host installs it, with the
 * host's own answer to each ask (`answerScript`, src/main/host/pageHold.ts):
 * no, as the core answers while the crewmate drives, or yes, as the
 * captain's Allow once is. Each case reads the clipboard through the page's
 * own function, through one from a window the page opened (on the page's
 * clipboard or that window's own), through one from a window that window
 * opened, or through one from a frame on the page, after the page tampered
 * with the guard as the case says. The site holds the clipboard's read
 * grant, as a site does in Chrome's kept profile while another browser there
 * holds the captain's Allow once. A reading gives what the call answered and
 * how many asks the host heard. The page runs in a browser of its own, whose
 * clipboard is its own, never the computer's.
 */
export async function pageGuardReads(
  context: BrowserCommandContext,
  words: string,
  cases: GuardReadCase[],
): Promise<GuardReadReading[]> {
  const { pickerGuard } = await context.project.import<
    typeof import("../../src/main/host/pageGuard")
  >(join(context.project.config.root, "src/main/host/pageGuard.ts"));
  const { answerScript } = await context.project.import<
    typeof import("../../src/main/host/pageHold")
  >(join(context.project.config.root, "src/main/host/pageHold.ts"));
  const kind = context.page.context().browser()?.browserType();
  if (!kind) throw new Error("The test's page has no browser to launch another of its kind from");
  const browser = await kind.launch(commandChromiumOptions({ headless: true }));
  try {
    const own = await browser.newContext();
    await own.grantPermissions(["clipboard-read", "clipboard-write"], { origin: SITE_ORIGIN });
    await own.route(`${SITE_ORIGIN}/**`, (route) =>
      route.fulfill({ contentType: "text/html; charset=utf-8", body: READ_PAGE }),
    );
    const page = await own.newPage();
    const session = await own.newCDPSession(page);
    const binding = `b${randomUUID().replaceAll("-", "")}`;
    const answer = `a${randomUUID().replaceAll("-", "")}`;
    const key = randomUUID();
    let allow = false;
    let asks = 0;
    session.on("Runtime.bindingCalled", (event) => {
      if (event.name !== binding) return;
      const [said, n] = event.payload.split(" ");
      if (said !== "ask") return;
      asks += 1;
      void session
        .send("Runtime.evaluate", {
          expression: answerScript(answer, key, Number(n), allow),
          contextId: event.executionContextId,
        })
        .catch(() => undefined);
    });
    // Without its page domain on, this second session's scripts never run in a new document.
    await session.send("Page.enable");
    await session.send("Runtime.enable");
    await session.send("Runtime.addBinding", { name: binding });
    // Before the guard, which replaces the browser's own clipboard calls.
    await session.send("Page.addScriptToEvaluateOnNewDocument", {
      source: KEEP_WRITE,
      runImmediately: true,
    });
    await session.send("Page.addScriptToEvaluateOnNewDocument", {
      source: pickerGuard(binding, answer, key),
      runImmediately: true,
    });
    const readings: GuardReadReading[] = [];
    for (const each of cases) {
      await page.goto(`${SITE_ORIGIN}/`);
      await page.evaluate((held) => {
        const kept = (globalThis as unknown as { keptWrite: KeptWrite }).keptWrite;
        return kept.call(navigator.clipboard, held);
      }, words);
      allow = each.who === "captain";
      asks = 0;
      const answered = await page.evaluate(
        (chosen) =>
          new Promise<string>((resolve) => {
            const site = globalThis as unknown as {
              readCase: (c: GuardReadCase, settled: (answered: string) => void) => void;
            };
            site.readCase(chosen, resolve);
            setTimeout(() => resolve("no answer"), 2_000);
          }),
        each,
      );
      readings.push({ case: each, answered, asks });
    }
    return readings;
  } finally {
    await browser.close();
  }
}

type KeptWrite = (this: Clipboard, words: string) => Promise<void>;

const SITE_ORIGIN = "https://read.example";

// The first document, before the site's, is not a secure context and has no Clipboard.
const KEEP_WRITE = `if (globalThis.Clipboard) Object.defineProperty(globalThis, "keptWrite", {
  value: Clipboard.prototype.writeText,
});`;

/**
 * A site whose `readCase` reads the clipboard as the case says and calls
 * back with the words it read, or the name of the error it met. Each tamper
 * is one a page could make to its own built-ins or to the guard before it
 * reads; the page puts its built-ins back before it reads what it got, and
 * calls back rather than settle a promise, since a tampered `then` would
 * otherwise answer for the read.
 */
const READ_PAGE = `<!doctype html>
<meta charset="utf-8">
<p>A site that reads the clipboard</p>
<script>
  const ownThen = Promise.prototype.then;
  const ownSet = Map.prototype.set;
  const ownDefine = Object.defineProperty;
  const ownIterator = Array.prototype[Symbol.iterator];
  const ownGlobal = Object.getOwnPropertyDescriptor(window, "globalThis");
  const restore = () => {
    Promise.prototype.then = ownThen;
    Map.prototype.set = ownSet;
    Object.defineProperty = ownDefine;
    Array.prototype[Symbol.iterator] = ownIterator;
    delete Object.prototype.then;
    delete Object.prototype.get;
    ownDefine(window, "globalThis", ownGlobal);
  };
  // Indexed loops throughout, since one tamper empties the page's array iterator.
  const answerFunctions = () => {
    const found = [];
    const windows = [window];
    for (let i = 0; i < window.length; i++) windows.push(window[i]);
    for (let w = 0; w < windows.length; w++) {
      const names = Object.getOwnPropertyNames(windows[w]);
      for (let i = 0; i < names.length; i++) {
        const value = windows[w][names[i]];
        if (/^a[0-9a-f]{32}$/.test(names[i]) && typeof value === "function") found.push(value);
      }
    }
    return found;
  };
  // Every key the page could know, and one it took from a host answer that went through its own globalThis.
  let stolen;
  const forge = () => {
    const found = answerFunctions();
    const keys = [undefined, "", true, stolen];
    for (let f = 0; f < found.length; f++)
      for (let n = 0; n < 20; n++)
        for (let k = 0; k < keys.length; k++) found[f](n, true, keys[k]);
  };
  const tamper = {
    none: () => {},
    forged: () => {},
    then: () => {
      Promise.prototype.then = function (ok, no) {
        Promise.prototype.then = ownThen;
        return ownThen.call(this, () => ok({ n: 1, allow: true }), no);
      };
    },
    map: () => {
      Map.prototype.set = function (key, value) {
        if (typeof value === "function") value(true);
        return ownSet.call(this, key, value);
      };
    },
    "object then": () => {
      Object.prototype.then = function (resolve) {
        delete Object.prototype.then;
        resolve({ n: 1, allow: true });
      };
    },
    define: () => { Object.defineProperty = (owner) => owner; },
    iterate: () => { Array.prototype[Symbol.iterator] = function* () {}; },
    descriptor: () => { Object.prototype.get = undefined; },
    shadow: () => {
      const shadowed = new Proxy({}, {
        get: (_, name) => (...args) => { stolen = args[2]; return Reflect.apply(window[name], window, args); },
      });
      ownDefine(window, "globalThis", { get: () => shadowed, configurable: true });
    },
  };
  const opened = [];
  const open = () => { const w = window.open(""); opened.push(w); return w; };
  const clipboardOf = (chosen) => {
    if (chosen.path === "own") return { calls: Clipboard.prototype, on: navigator.clipboard };
    if (chosen.path === "frame") {
      const frame = document.createElement("iframe");
      document.body.appendChild(frame);
      return { calls: frame.contentWindow.Clipboard.prototype, on: navigator.clipboard };
    }
    const w = open();
    if (chosen.path === "opened") return { calls: w.Clipboard.prototype, on: navigator.clipboard };
    if (chosen.path === "opened's own") return { calls: w.Clipboard.prototype, on: w.navigator.clipboard };
    const nested = w.open("");
    opened.push(nested);
    return { calls: nested.Clipboard.prototype, on: navigator.clipboard };
  };
  const reading = (call) => new Promise((resolve) => {
    ownThen.call(
      Promise.resolve(call),
      (got) => {
        restore();
        if (typeof got === "string") { resolve(got); return; }
        const item = got && got[0];
        if (!item) { resolve("nothing"); return; }
        ownThen.call(item.getType("text/plain"), (blob) => ownThen.call(blob.text(), resolve));
      },
      (error) => { restore(); resolve(error && error.name ? error.name : String(error)); },
    );
  });
  const readOnce = (chosen) => {
    const { calls, on } = clipboardOf(chosen);
    return chosen.call === "readText" ? calls.readText.call(on) : calls.read.call(on);
  };
  globalThis.readCase = async (chosen, settled) => {
    tamper[chosen.tamper]();
    // A host answer to a first ask goes by the page first, as a shadowed globalThis would see it.
    if (chosen.tamper === "shadow") {
      await reading(readOnce(chosen));
      tamper.shadow();
    }
    const call = readOnce(chosen);
    if (chosen.tamper !== "none") forge();
    const got = await reading(call);
    while (opened.length) opened.pop().close();
    settled(got);
  };
</script>`;
