import { execFile } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";
import { type ElectronApplication, expect, type Page, test } from "@playwright/test";
import { decode } from "@toon-format/toon";
import { BROWSER_COMMAND } from "../../src/core/browser/commandWords";
import { hostEnv } from "../../src/core/hostEnv";
import { SECRETS_COMMAND } from "../../src/core/secrets/requests";
import { SECRET_BRING_CARD_WORDS } from "../../src/shared/secretBring";
import { consoleKeys } from "../helpers/madeUpKeys";
import { cardBody } from "./frames";
import type { LaunchedApp } from "./launch";
import { savedText } from "./savedText";
import { launchSecrets, type SecretsJourneyGlobal } from "./secretsHarness";
import { shownCard } from "./stack";
import { closeSite, onPage, stopTaskBrowsers } from "./taskBrowser";
import { focusOn, pressKey } from "./windowKeys";

/**
 * Moving a key a website shows into Secrets (docs/secrets.md, "Bringing a
 * key a website shows"; INF-17633). The captain's words: "the app should
 * NEVER rely on the user to do manual steps like this ... the user should
 * only need to grant permissions".
 *
 * The page is a made-up developer console this computer serves on loopback,
 * laid out as such consoles are: a key in a code box beside its own Copy
 * button, made only while the captain holds the page. The crewmate's side
 * is its real commands in a real shell; the app, its page, card, press,
 * journal and sealed files are the real ones over the disposable custody of
 * `launchSecrets`. It needs no account, native store or network, and no Mac.
 */

const KEYS = consoleKeys(17_633);
const AGAIN = consoleKeys(4_133);
/** What the captain types while they hold the page: key-shaped, so only where it stands keeps it from moving. */
const TYPED = consoleKeys(920).consumerSecret;
/** One key the page breaks over two lines, each long enough to read as a key. */
const BROKEN = [AGAIN.consumerSecret.slice(0, 26), AGAIN.consumerSecret.slice(26)];
const PAGE_TITLE = "Keys · Production app";
const LABEL = "API key secret";
const REASON = "The website's deployment reads this key";

/** A console page, with the markup it shows its key in. */
const consoleWith = (key: string) => `<!doctype html><html><head><title>${PAGE_TITLE}</title><style>
body{margin:0;padding:48px;font:16px/1.5 sans-serif;color:#1c2330;background:#f6f7f9}
main{max-width:720px;padding:32px;background:white;border:1px solid #d9dde5;border-radius:8px}
dt{margin-top:20px;font-weight:600}dd{margin:6px 0 0;display:flex;gap:8px;align-items:center}
code{padding:8px 12px;font:13px monospace;background:#eef0f4;border-radius:4px}button,input{font:inherit;padding:6px 12px}
</style></head><body><main>
<h1>Production app</h1>
<p>Copy your key now. It is shown only once.</p>
${key}
<p id="broken"></p>
<p><label><input type="radio"> Use my own key: <input id="own"></label></p>
<p><label>Card number <input id="card"></label></p>
<p><label>Password <input id="password" type="password"></label></p>
<div id="note" contenteditable="true" aria-label="Note"></div>
</main></body></html>`;

const CONSOLE = consoleWith(
  `<dl><dt>${LABEL}</dt><dd><code id="key">Not made yet</code><button>Copy</button></dd></dl>`,
);
/** Plain boxes that name no part of the page, as many consoles are built. */
const PLAIN = `<div><div>${LABEL}</div><div id="key">Not made yet</div><div>Shown once</div></div>`;

async function signedInConsole(launched: LaunchedApp, id: string, html = CONSOLE) {
  const { app, page } = launched;
  const site = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(html);
  });
  await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
  const shell = await app.evaluate(
    (_electron, task) =>
      (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn((core) => {
        const { services } = core;
        if (!services.taskCommands || !services.browsers) throw new Error("No task browser here.");
        services.tasks.create({ ...task, prompt: task.title, repoId: null });
        return services.taskCommands.grant(`proof-${task.id}`, {
          browser: services.browsers.forTask(task.id),
          secrets: {
            ...services.secrets.commandFor({ task: task.id }),
            ...services.secretBrings.commandFor(task.id),
          },
        });
      }),
    { id, title: "Set up the production app's key" },
  );
  const said: string[] = [];
  const run = async (command: string, ...args: string[]) => {
    const { stdout } = await promisify(execFile)(join(shell.path[0] as string, command), args, {
      env: { ...hostEnv(), ...shell.env, PATH: [...shell.path, hostEnv().PATH].join(":") },
      encoding: "utf8",
    });
    said.push(stdout);
    return stdout;
  };
  await run(BROWSER_COMMAND, "open", url);
  // The captain signs in and makes the key while they hold the page.
  const control = (press: "take" | "return") =>
    page.evaluate(
      async ([taskId, press]) => {
        const { browser } = (await window.infinitary.tasks.detail(taskId)) ?? {};
        if (!browser?.session || !browser.generation)
          throw new Error("The task has no open browser.");
        const { session, generation } = browser;
        const answer = await window.infinitary.browser[press](taskId, { session, generation });
        if (!answer.ok) throw new Error(answer.text);
      },
      [id, press] as const,
    );
  await control("take");
  await showKey(app, url, KEYS.consumerSecret);
  await onPage(
    app,
    url,
    `(() => { const typed = ${JSON.stringify(TYPED)};
    for (const id of ["own", "card", "password"]) document.getElementById(id).value = typed;
    document.getElementById("note").textContent = typed;
    document.getElementById("broken").innerHTML = ${JSON.stringify(BROKEN.join("<br>"))}; })()`,
  );
  await control("return");
  const bring = async (ref: string, bringId: string, name = "Production app key") =>
    decode(
      await run(
        SECRETS_COMMAND,
        "bring",
        "--from",
        JSON.stringify({ source: { page: ref }, secrets: [{ name }] }),
        "--reason",
        REASON,
        "--id",
        bringId,
      ),
    );
  return { site, url, run, bring, said };
}

/** Written into the text already there: a redrawn element would be refused for itself, before its key is compared. */
const showKey = (app: ElectronApplication, url: string, key: string) =>
  onPage(
    app,
    url,
    `[document, ...Array.from(window, (frame) => frame.document)]
      .map((one) => one.getElementById("key")).find(Boolean).firstChild.data = ${JSON.stringify(key)}`,
  );

const keptLabels = (app: ElectronApplication) =>
  app.evaluate(() =>
    (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) => {
      const { services } = core;
      const view = await services.secrets.view();
      return { labels: view.entries.map((one) => one.label), brought: view.history[0]?.brought };
    }),
  );

/** Ticked already, so Enter on the row brings it, as the captain's keys do. */
async function pressBring(page: Page, title: string) {
  const row = shownCard(page, title).locator('[data-secret-bring-row="s1"]');
  await expect(row).toBeChecked();
  await focusOn(row);
  await pressKey(row, "Enter");
  await expect(shownCard(page, title)).toHaveCount(0);
}

/** No answer to the crewmate and no saved file holds a value, plain or in base64. */
function expectNowhere(userDataDir: string, said: string[], values: string[]) {
  for (const { file, text } of [
    ...savedText(userDataDir),
    { file: "the crewmate's answers", text: said.join("\n") },
  ])
    for (const value of values) {
      expect(text.includes(value), file).toBe(false);
      expect(text.includes(Buffer.from(value).toString("base64")), file).toBe(false);
    }
}

const hiddenKeyRef = (text: string) => /\[key hidden\][^\n]*?\[(g\d+:e\d+)\]/.exec(text)?.[1];

test("the captain's press moves the key a page shows into Secrets, and a typed field never moves", async () => {
  const launched = await launchSecrets();
  const { app, page, userDataDir } = launched;
  const f = await signedInConsole(launched, "bring-page-kept");
  try {
    const look = await f.run(BROWSER_COMMAND, "snapshot");
    const ref = hiddenKeyRef(look);
    expect(ref, look).toBeDefined();
    // The card number, the password, the note and a key typed beside a radio button each read
    // hidden, in the button's name too, and no ref but the page's own key's moves.
    expect(look).toMatch(/radio "Use my own key: \(value hidden\)"/);
    expect(look.match(/\(value hidden\)$/gm), look).toHaveLength(4);
    // Neither half of the key broken over lines may move alone.
    expect(look.match(/^\s*text "\[key hidden\]" \[g\d+:e\d+\]$/gm), look).toHaveLength(3);
    const others = [...look.matchAll(/\[(g\d+:e\d+)\]/g)]
      .map((found) => found[1] as string)
      .filter((other) => other !== ref);
    expect(others.length, look).toBeGreaterThanOrEqual(6);
    for (const other of others)
      expect(await f.bring(other, `not-a-key-${other.replace(":", "-")}`)).toMatchObject({
        bring: { state: "unavailable" },
      });
    const cards = await page.evaluate(() => window.infinitary.cards.list());
    expect(cards.filter((card) => card.taskId === "bring-page-kept")).toEqual([]);
    expect(await f.bring(ref ?? "", "app-key")).toMatchObject({ bring: { state: "waiting" } });

    const site = new URL(f.url).host;
    const title = SECRET_BRING_CARD_WORDS.title(1, site);
    await expect(shownCard(page, title)).toBeVisible();
    const body = cardBody(page, title).locator("body");
    await expect(body).toContainText(PAGE_TITLE);
    await expect(body.locator("[data-secret-bring-beside]")).toContainText(LABEL);
    await expect(body).toContainText(REASON);
    await expect(body).not.toContainText(KEYS.consumerSecret);
    await pressBring(page, title);

    expect(decode(await f.run(SECRETS_COMMAND, "status", "app-key"))).toMatchObject({
      bring: { state: "kept", secrets: [{ outcome: "kept", ref: "production-app-key" }] },
    });
    expect(await keptLabels(app)).toEqual({ labels: ["Production app key"], brought: site });
    expectNowhere(userDataDir, f.said, [KEYS.consumerSecret, TYPED, ...BROKEN]);
  } finally {
    await stopTaskBrowsers(page);
    await closeSite(f.site);
    await launched.close();
  }
});

test("a key in plain boxes, below the window or in the page's own frame, moves on the press", async () => {
  const launched = await launchSecrets();
  const { app, page } = launched;
  const sites: Awaited<ReturnType<typeof signedInConsole>>["site"][] = [];
  try {
    for (const [where, html] of [
      ["below", consoleWith(`<div style="height:2400px"></div>${PLAIN}`)],
      // biome-ignore lint/plugin: the console's own frame is the subject here, not a card's or panel's.
      ["frame", consoleWith(`<iframe srcdoc="${PLAIN.replaceAll('"', "&quot;")}"></iframe>`)],
    ] as const) {
      const f = await signedInConsole(launched, `bring-page-${where}`, html);
      sites.push(f.site);
      const look = await f.run(BROWSER_COMMAND, "snapshot", "--full");
      expect(await f.bring(hiddenKeyRef(look) ?? "", where, `Key ${where}`), look).toMatchObject({
        bring: { state: "waiting" },
      });
      const title = SECRET_BRING_CARD_WORDS.title(1, new URL(f.url).host);
      await expect(cardBody(page, title).locator("[data-secret-bring-beside]")).toContainText(
        LABEL,
      );
      await pressBring(page, title);
      expect(decode(await f.run(SECRETS_COMMAND, "status", where))).toMatchObject({
        bring: { state: "kept" },
      });
    }
    expect((await keptLabels(app)).labels.sort()).toEqual(["Key below", "Key frame"]);
  } finally {
    await stopTaskBrowsers(page);
    for (const site of sites) await closeSite(site);
    await launched.close();
  }
});

test("a key the page changed after the card went up is not kept", async () => {
  const launched = await launchSecrets();
  const { app, page, userDataDir } = launched;
  const f = await signedInConsole(launched, "bring-page-changed");
  try {
    const ref = hiddenKeyRef(await f.run(BROWSER_COMMAND, "snapshot"));
    expect(await f.bring(ref ?? "", "app-key")).toMatchObject({ bring: { state: "waiting" } });
    const title = SECRET_BRING_CARD_WORDS.title(1, new URL(f.url).host);
    await expect(shownCard(page, title)).toBeVisible();
    await showKey(app, f.url, AGAIN.consumerSecret);
    await pressBring(page, title);
    expect(decode(await f.run(SECRETS_COMMAND, "status", "app-key"))).toMatchObject({
      bring: { state: "changed" },
    });
    expect((await keptLabels(app)).labels).toEqual([]);
    expectNowhere(userDataDir, f.said, [KEYS.consumerSecret, AGAIN.consumerSecret]);
  } finally {
    await stopTaskBrowsers(page);
    await closeSite(f.site);
    await launched.close();
  }
});
