import { writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { CardLinkStore } from "../../src/core/cardLinks/cardLinkStore";
import { SEALED_WORDS } from "../../src/core/cardLinks/linkPreview";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import * as m from "../../src/shared/i18n/messages.generated";
import {
  base64url,
  fromBase64url,
  newShareKey,
  shareKeys,
  unseal,
} from "../../src/shared/share/sealing";
import { readShareLink } from "../../src/shared/share/sharedCard";
import { openedPreview } from "../helpers/openedPreview";
import { scratchDir } from "../helpers/scratchDirs";
import { ShareStandIn } from "../share-page/standIn";
import { bodyIn } from "./frames";
import { launchApp } from "./launch";
import { showCard, shownEntry, stageAtRest } from "./stack";
import { commandSearch, focusOn, pressWindowKey, runFromSearch } from "./windowKeys";

// INF-14427's plan, part 3: Share in a card's menu and as a command, by its own key ⇧⌘S (INF-15064), opens the Share
// panel; Create link is the only press that sends; what leaves is read back from the share service and compared with
// the panel, and holds no hidden word, path or key; End link and Settings' list end it; no Share where the plan forbids
// it.

const DECISION = "Checkout rounds tax twice";
const SCRIPTED = "Pick a chart for the weekly totals";
const RAISED = "Allow the shop's spending for today";
const ANSWERED = "Shipping labels print twice";
const ANSWER = "Print one label per parcel";
const PATH = "/Users/sam/Projects/print-shop/src/cart/checkout.ts";
const KEY = "sk-ant-api03-Qm9vN2xT8pX4rW1cZ6yH3kJ5vB0nF7gD9sA2eU4iO6tL8qR1wE3yT5uI7oP9aS-AAAA";
const CLIENT = "Northwind";
const NAME = "Sam";
/** Words the author selects in the preview to hide them. */
const SELECTED = "staging key";
/** Words in the card's title, which the author selects and hides from the keyboard. */
const TITLE_WORDS = "rounds tax";

type Sent = { method: string; path: string };

/** The share service's stand-in on a loopback port, with every request it heard and a switch for closed. */
async function shareService(): Promise<{
  standIn: ShareStandIn;
  address: string;
  sent: Sent[];
  close: () => Promise<void>;
  closed: { now: boolean };
}> {
  const standIn = new ShareStandIn();
  const sent: Sent[] = [];
  const closed = { now: false };
  const server: Server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://stand-in").pathname;
    sent.push({ method: request.method ?? "GET", path });
    if (path === "/v1/status" && closed.now) {
      response.writeHead(200, { "Content-Type": "application/json" }).end('{"open":false}');
      return;
    }
    if (!standIn.handle(request, response)) response.writeHead(404).end();
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    standIn,
    address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    sent,
    closed,
    close: () => new Promise((done) => server.close(() => done())),
  };
}

/**
 * A crewmate's decision with a path, a pasted key and a client's name; a card carrying a script; one the app raised;
 * and a decision already answered, which the stage shows as a past card.
 */
function seedCards(userDataDir: string): void {
  const db = openDatabase(userDataDir);
  try {
    const cards = new CardStore(db);
    const at = Date.now();
    cards.upsert({
      id: "card-tax",
      author: "crewmate",
      meta: "crewmate",
      priority: 30,
      title: DECISION,
      body:
        `<p>The checkout for ${CLIENT} rounds tax twice. The cause is in <code class="inf-mono">${PATH}</code>.</p>` +
        `<p>I tested with the staging key <code class="inf-mono">${KEY}</code>, which the run printed.</p>` +
        "<p>Round once, at the end, or keep both and show the rounding line?</p>",
      status: "ready",
      createdAt: at,
      actions: [
        { id: "both", label: "Keep both and show it", variant: "secondary" },
        { id: "once", label: "Round once at the end", variant: "primary", default: true },
      ],
    });
    cards.upsert({
      id: "card-chart",
      author: "crewmate",
      meta: "crewmate",
      priority: 20,
      title: SCRIPTED,
      body:
        '<figure aria-label="Weekly totals"><svg viewBox="0 0 750 120" width="100%"><rect width="40" height="80" y="40"/></svg></figure>' +
        "<script>document.querySelector('rect').setAttribute('height', '100');</script>" +
        "<p>Bars or a line?</p>",
      status: "ready",
      createdAt: at - 1000,
      actions: [
        { id: "bars", label: "Bars", variant: "secondary" },
        { id: "line", label: "Line", variant: "primary", default: true },
      ],
    });
    cards.upsert({
      id: "card-raised",
      author: "host",
      meta: "Infinitary",
      priority: 10,
      title: RAISED,
      body: "<p>The shop's crewmate reached today's spending limit.</p>",
      status: "ready",
      createdAt: at - 2000,
      actions: [{ id: "ok", label: "Got it", variant: "primary", default: true }],
    });
    cards.upsert({
      id: "card-ship",
      author: "crewmate",
      meta: "crewmate",
      priority: 30,
      title: ANSWERED,
      body: "<p>Each parcel gets two labels when the order has a gift note.</p><p>One label per parcel, or keep both?</p>",
      status: "ready",
      createdAt: at - 86_400_000,
      actions: [
        { id: "both", label: "Keep both labels", variant: "secondary" },
        { id: "one", label: ANSWER, variant: "primary", default: true },
      ],
    });
    cards.resolve("card-ship", "one");
  } finally {
    db.close();
  }
}

/** Links of earlier cards, open at the service and kept as the app keeps them; the first was made `firstDaysAgo`. */
async function seedOpenLinks(
  userDataDir: string,
  address: string,
  count: number,
  firstDaysAgo = 20,
): Promise<void> {
  const db = openDatabase(userDataDir);
  try {
    const links = new CardLinkStore(db);
    const day = 86_400_000;
    const at = Date.now();
    links.keepFingerprint(base64url(newShareKey()));
    links.firstLinkMade(at - firstDaysAgo * day);
    for (let index = 0; index < count; index++) {
      const made = await fetch(`${address}/v1/links`, { method: "POST", body: "sealed" });
      const { id, owner, expires } = (await made.json()) as {
        id: string;
        owner: string;
        expires: number;
      };
      links.add({
        id,
        cardId: `earlier-${index}`,
        owner,
        linkKey: base64url(newShareKey()),
        title: `Earlier card ${index + 1}`,
        choices: { show: [], hide: [], leaveOut: [], days: 30 },
        sharedDigest: "earlier",
        createdAt: at - Math.min(firstDaysAgo, 3) * day,
        updatedAt: at - Math.min(firstDaysAgo, 3) * day,
        expiresAt: expires,
        version: 1,
        showDecision: false,
        decided: null,
        decidePending: false,
        preview: "none",
      });
    }
  } finally {
    db.close();
  }
}

const panel = (page: Page) => page.locator("[data-share-panel]");

async function openCardMenu(page: Page): Promise<void> {
  await shownEntry(page)
    .locator("[data-card-share]")
    .getByRole("button", { name: m.cardShareMenu() })
    .click();
}

/** The card a link's page reads: fetched from the service and opened with the key after # in the link. */
async function served(
  address: string,
  url: string,
): Promise<{ status: number; card?: { title: string; author?: string; html: string } }> {
  const link = new URL(url);
  const read = readShareLink(link.pathname, link.hash);
  if (!("id" in read)) throw new Error(`no link in ${url}`);
  const answer = await fetch(`${address}/v1/links/${read.id}/card`);
  if (!answer.ok) return { status: answer.status };
  const key = fromBase64url(read.key);
  if (!key) throw new Error(`no key in ${url}`);
  const opened = await unseal(
    (await shareKeys(key)).card,
    new Uint8Array(await answer.arrayBuffer()),
  );
  if (!opened) throw new Error("the copy does not open with the link's key");
  return { status: answer.status, card: JSON.parse(new TextDecoder().decode(opened)) };
}

const copies = (sent: Sent[]) =>
  sent.filter(
    (one) =>
      (one.method === "POST" && one.path === "/v1/links") ||
      (one.method === "PUT" && one.path.endsWith("/card")),
  );

/** The install ID and data of each `card_link_created` Diagnostics recorded, waiting or sent, as the body it goes as. */
async function shareEvents(page: Page): Promise<{ id: unknown; data: unknown }[]> {
  const preview = await page.evaluate(() => window.infinitary.settings.sharingPreview());
  return [...preview.diagnostics.sent, ...preview.diagnostics.pending]
    .map((record) => record.body.payload as { name: string; id: unknown; data: unknown })
    .filter((payload) => payload.name === "card_link_created")
    .map(({ id, data }) => ({ id, data }));
}

test("Share opens the panel from the card's menu and the command, and Create link sends only what the panel shows", async () => {
  test.setTimeout(4 * 60_000);
  const service = await shareService();
  const userDataDir = scratchDir("infinitary-card-share-");
  seedCards(userDataDir);
  const { app, page, close } = await launchApp({
    userDataDir,
    withMockProvider: true,
    // A Diagnostics destination the stand-in refuses, so each recorded event waits in the preview and none leaves.
    env: {
      INFINITARY_SHARE_SERVICE_URL: service.address,
      INFINITARY_UMAMI_HOST: service.address,
      INFINITARY_UMAMI_WEBSITE_ID: "e2e-site",
    },
  });
  try {
    await test.step("the card's menu opens the panel with every part, and nothing is sent", async () => {
      await showCard(page, DECISION);
      await stageAtRest(page);
      await openCardMenu(page);
      await page.getByRole("menuitem", { name: m.cardShareOpen() }).click();
      await expect(panel(page)).toBeVisible();
      await expect(panel(page).locator("[data-share-preview]")).toBeVisible();
      await expect(panel(page).locator('[data-share-detail="path"]')).toBeVisible();
      await expect(panel(page).locator('[data-share-detail="key"]')).toContainText(
        m.cardShareKeyNeverShown(),
      );
      await expect(panel(page).locator("[data-share-name]")).toBeVisible();
      await expect(panel(page).locator("[data-share-stays]")).toBeVisible();
      await expect(panel(page).locator("[data-share-days]")).toBeVisible();
      await expect(panel(page).locator("[data-share-allowance]")).toContainText(
        m.cardShareAllowance({ inUse: "0", links: "3" }),
      );
      await expect(panel(page).locator("[data-share-scripts]")).toHaveCount(0);
      // This service is closed to links' own previews, so the panel offers none.
      await expect(panel(page).locator("[data-share-posts]")).toHaveCount(0);
      // The preview never shares the window's origin (D-9): its frame's bridge reports the selected words.
      await expect(panel(page).locator("[data-share-preview]")).toHaveAttribute(
        "sandbox",
        "allow-scripts",
      );
      const preview = bodyIn(panel(page));
      await preview
        .locator("p")
        .nth(1)
        .evaluate((element, words) => {
          const node = element.firstChild;
          const start = (node?.textContent ?? "").indexOf(words);
          if (!node || start < 0) throw new Error(`no "${words}" in the preview`);
          const range = document.createRange();
          range.setStart(node, start);
          range.setEnd(node, start + words.length);
          getSelection()?.removeAllRanges();
          getSelection()?.addRange(range);
        }, SELECTED);
      await preview.locator("p").nth(1).dispatchEvent("pointerup");
      await expect
        .poll(async () => {
          await panel(page).locator("[data-share-hide-selection]").click();
          return panel(page).locator("[data-share-hidden-word]").count();
        })
        .toBe(1);
      await expect(panel(page).locator("[data-share-hidden-word]")).toContainText(SELECTED);
      await expect(bodyIn(panel(page)).locator("body")).not.toContainText(SELECTED);
      // Words in the title, which the card's markup marks as no part, and Tab moving on to Hide selected words.
      // The press above left focus on Hide selected words; it starts elsewhere so only Tab can bring it there.
      await focusOn(panel(page).locator("[data-share-hide-field]"));
      const title = bodyIn(panel(page)).locator("[data-share-preview-title]");
      await title.evaluate((element, words) => {
        const node = element.firstChild;
        const start = (node?.textContent ?? "").indexOf(words);
        if (!node || start < 0) throw new Error(`no "${words}" in the preview's title`);
        const range = document.createRange();
        range.setStart(node, start);
        range.setEnd(node, start + words.length);
        getSelection()?.removeAllRanges();
        getSelection()?.addRange(range);
      }, TITLE_WORDS);
      await title.dispatchEvent("keydown", { key: "Tab" });
      await expect(panel(page).locator("[data-share-hide-selection]")).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(panel(page).locator("[data-share-hidden-word]")).toHaveCount(2);
      await expect(panel(page).locator("[data-share-hidden-word]").nth(1)).toContainText(
        TITLE_WORDS,
      );
      await expect(bodyIn(panel(page)).locator("[data-share-preview-title]")).not.toContainText(
        TITLE_WORDS,
      );
      expect(copies(service.sent)).toEqual([]);
      await panel(page).getByRole("button", { name: m.cardShareClose(), exact: true }).click();
      await expect(panel(page)).toHaveCount(0);
    });

    await test.step("the Share command's own key, ⇧⌘S, opens the same panel on the shown card", async () => {
      await pressWindowKey(app, "s", ["meta", "shift"]);
      await expect(panel(page)).toBeVisible();
      await expect(panel(page).locator('[data-share-detail="path"]')).toBeVisible();
      expect(copies(service.sent)).toEqual([]);
    });

    let url = "";
    await test.step("Create link sends the panel's page, with the word hidden and the name typed", async () => {
      const field = panel(page).locator("[data-share-hide-field]");
      await field.fill(CLIENT);
      await field.press("Enter");
      await expect(panel(page).locator("[data-share-hidden-word]")).toHaveText(new RegExp(CLIENT));
      await panel(page).locator("[data-share-name]").fill(NAME);
      await panel(page).locator("[data-share-name]").blur();
      const preview = bodyIn(panel(page));
      await expect(preview.locator("body")).not.toContainText(CLIENT);
      const shown = await preview.locator("body").evaluate((body) => {
        const copy = body.cloneNode(true) as HTMLElement;
        copy.querySelector("[data-share-preview-title]")?.remove();
        return (copy.textContent ?? "").replace(/\s+/g, " ").trim();
      });
      expect(copies(service.sent)).toEqual([]);

      await panel(page).locator("[data-share-create]").click();
      const link = panel(page).locator("[data-share-link-url]");
      await expect(link).toHaveText(/\/c\/[A-Za-z0-9_-]{22}#[A-Za-z0-9_-]{43}$/);
      url = (await link.textContent()) ?? "";
      expect(copies(service.sent)).toEqual([{ method: "POST", path: "/v1/links" }]);

      const { card } = await served(service.address, url);
      if (!card) throw new Error("the service holds no card for the link");
      const sentText = JSON.stringify(card);
      for (const secret of [CLIENT, PATH, "/Users/sam", KEY, "sk-ant-"])
        expect(sentText).not.toContain(secret);
      expect(card.title).toBe(DECISION);
      expect(card.author).toBe(NAME);
      const leaves = await page.evaluate((html) => {
        const parsed = new DOMParser().parseFromString(html, "text/html");
        return (parsed.body.textContent ?? "").replace(/\s+/g, " ").trim();
      }, card.html);
      expect(leaves).toBe(shown);
      await expect(panel(page).locator("[data-share-allowance]")).toContainText(
        m.cardShareAllowance({ inUse: "1", links: "3" }),
      );
      // INF-16627, the captain's choice "Yes: a Diagnostics event per share, under its install ID".
      const version = (await page.evaluate(() => window.infinitary.app.healthcheck())).version;
      const installId = (await page.evaluate(() => window.infinitary.settings.getSharing()))
        .diagnostics.installId;
      expect(installId).toEqual(expect.any(String));
      await expect.poll(() => shareEvents(page)).toEqual([{ id: installId, data: { version } }]);
    });

    await test.step("End link ends it at the service and the panel offers Create link again", async () => {
      await panel(page).locator("[data-share-end]").click();
      await expect(panel(page).locator("[data-share-create]")).toBeVisible();
      expect((await served(service.address, url)).status).toBe(404);
      await panel(page).getByRole("button", { name: m.cardShareClose(), exact: true }).click();
    });

    await test.step("Settings lists an open link under Sharing and ends it there", async () => {
      await openCardMenu(page);
      await page.getByRole("menuitem", { name: m.cardShareOpen() }).click();
      await panel(page).locator("[data-share-create]").click();
      const again = (await panel(page).locator("[data-share-link-url]").textContent()) ?? "";
      await expect.poll(async () => (await shareEvents(page)).length).toBe(2);
      expect(new Set((await shareEvents(page)).map((event) => event.id)).size).toBe(1);
      await panel(page).getByRole("button", { name: m.cardShareClose(), exact: true }).click();
      await page.getByRole("button", { name: "Settings" }).click();
      const row = page.locator("[data-card-links] [data-card-link]");
      await expect(row).toHaveCount(1);
      await expect(row).toContainText(DECISION);
      await row.locator("[data-card-link-end]").click();
      await expect(row).toHaveCount(0);
      await expect(page.locator("[data-card-links]")).toContainText(
        m.settingsSharingCardLinksNone(),
      );
      expect((await served(service.address, again)).status).toBe(404);
      await page.keyboard.press("Escape");
    });

    await test.step("a card carrying a script says the web shows only the warning page, before Create link", async () => {
      await showCard(page, SCRIPTED);
      await stageAtRest(page);
      await openCardMenu(page);
      await page.getByRole("menuitem", { name: m.cardShareOpen() }).click();
      await expect(panel(page).locator("[data-share-scripts]")).toHaveText(m.cardShareScripts());
      await expect(panel(page).locator("[data-share-create]")).toBeVisible();
      await panel(page).getByRole("button", { name: m.cardShareClose(), exact: true }).click();
    });

    await test.step("a past card offers Share, and its page opens with voting already closed", async () => {
      await page.evaluate(() => window.infinitary.cards.showPast("card-ship"));
      await expect(page.locator('[data-past-card="card-ship"]')).toBeVisible();
      await stageAtRest(page);
      await openCardMenu(page);
      await page.getByRole("menuitem", { name: m.cardShareOpen() }).click();
      await expect(panel(page).locator("[data-share-preview]")).toBeVisible();
      const before = copies(service.sent).length;
      await panel(page).locator("[data-share-create]").click();
      const shared = (await panel(page).locator("[data-share-link-url]").textContent()) ?? "";
      expect(copies(service.sent)).toHaveLength(before + 1);
      const id = new URL(shared).pathname.split("/").at(-1);
      expect(service.sent).toContainEqual({ method: "POST", path: `/v1/links/${id}/decide` });
      expect((await served(service.address, shared)).card?.title).toBe(ANSWERED);
      await panel(page).locator("[data-share-end]").click();
      await expect(panel(page).locator("[data-share-create]")).toBeVisible();
      await panel(page).getByRole("button", { name: m.cardShareClose(), exact: true }).click();
      await page.keyboard.press("Escape");
    });

    await test.step("a card the app raised has no Share", async () => {
      await showCard(page, RAISED);
      await stageAtRest(page);
      await expect(shownEntry(page).locator("[data-card-share]")).toHaveCount(0);
    });
  } finally {
    await close();
    await service.close();
  }
});

// INF-19366's approved plan for "currently our card sharing link doesn't render any preview when shared on social
// media": the panel shows the exact picture and title a post would show, what leaves equals them and holds no hidden
// word, and with the switch off, or on a card that runs a script, nothing the service could read leaves.
test("Create link sends the preview the panel shows, and turning the switch off takes it away at Update link", async () => {
  test.setTimeout(4 * 60_000);
  const service = await shareService();
  service.standIn.previews = true;
  const userDataDir = scratchDir("infinitary-card-share-posts-");
  seedCards(userDataDir);
  const { page, close } = await launchApp({
    userDataDir,
    withMockProvider: true,
    env: { INFINITARY_SHARE_SERVICE_URL: service.address },
  });
  const posts = panel(page).locator("[data-share-posts]");
  const title = posts.locator("[data-share-posts-title]");
  const says = posts.locator("[data-share-posts-says]");
  /** Every line beside the picture, in order: what Update link would change, then who sees the preview. */
  const lines = posts.locator("p");
  const owed = posts.locator("[data-share-posts-owed]");
  const picture = posts.locator("img");
  const toggle = posts.getByRole("switch", { name: m.cardSharePosts() });
  const url = panel(page).locator("[data-share-link-url]");
  const update = panel(page).locator("[data-share-update]");
  const name = panel(page).locator("[data-share-name]");
  const openPanel = async (card: string) => {
    await showCard(page, card);
    await stageAtRest(page);
    await openCardMenu(page);
    await page.getByRole("menuitem", { name: m.cardShareOpen() }).click();
    await expect(posts).toBeVisible();
  };
  const closePanel = () =>
    panel(page).getByRole("button", { name: m.cardShareClose(), exact: true }).click();
  /** What the service reads for the link now shown, or nothing where it holds no preview. */
  const kept = async () => {
    const address = (await url.textContent()) ?? "";
    const held = service.standIn.previewOf(new URL(address).pathname.split("/")[2] ?? "");
    return held && openedPreview(held, address);
  };
  const shownPicture = async () =>
    ((await picture.getAttribute("src")) ?? "").replace("data:image/jpeg;base64,", "");
  try {
    await test.step("the panel shows the picture and title before anything leaves, without a hidden name", async () => {
      await openPanel(DECISION);
      await expect(toggle).toBeChecked();
      await name.fill(`${NAME} of ${CLIENT}`);
      await expect(title).toHaveText(`${NAME} of ${CLIENT} ${m.cardPostAsks()}`);
      const field = panel(page).locator("[data-share-hide-field]");
      await field.fill(CLIENT);
      await field.press("Enter");
      await expect(title).toHaveText(`${m.cardPostSomeone()} ${m.cardPostAsks()}`);
      const nameless = await shownPicture();
      await name.fill(NAME);
      await expect(title).toHaveText(`${NAME} ${m.cardPostAsks()}`);
      await expect.poll(shownPicture).not.toBe(nameless);
      await expect(says).toHaveText(m.cardSharePostsOn());
      expect(
        await picture.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]),
      ).toEqual([1200, 630]);
      expect(service.sent.filter((one) => one.method !== "GET")).toEqual([]);
    });

    await test.step("Create link sends exactly that picture and title, readable with the code in the address", async () => {
      const shown = await shownPicture();
      await panel(page).locator("[data-share-create]").click();
      await expect(url).toHaveText(/\/c\/[A-Za-z0-9_-]{22}\/[A-Za-z0-9_-]{22}#[A-Za-z0-9_-]{43}$/);
      const read = await kept();
      if (!read) throw new Error("the service holds no preview for the link");
      expect(read.picture.toString("base64") === shown).toBe(true);
      expect(read.said.title).toBe(await title.textContent());
      for (const secret of [CLIENT, PATH, KEY, "rounds tax"])
        expect(read.words).not.toContain(secret);
      expect((await served(service.address, (await url.textContent()) ?? "")).card?.title).toBe(
        DECISION,
      );
      await expect(owed).toHaveCount(0);
    });

    await test.step("the switch turned off from the keyboard changes the open link only at Update link", async () => {
      await focusOn(toggle);
      await page.keyboard.press("Space");
      await expect(title).toHaveText(SEALED_WORDS.title);
      // The service can still read the link's preview, so the panel does not yet say it can read nothing.
      await expect(lines).toHaveText([m.cardSharePostsRemove()]);
      expect(await kept()).toBeDefined();
      await update.click();
      await expect(lines).toHaveText([m.cardSharePostsOff()]);
      await expect(url).toHaveText(/\/c\/[A-Za-z0-9_-]{22}#[A-Za-z0-9_-]{43}$/);
      expect(await kept()).toBeUndefined();
      await closePanel();
    });

    await test.step("the switch keeps its last state, and a link with no preview gets one at Update link", async () => {
      await openPanel(DECISION);
      await expect(toggle).not.toBeChecked();
      await toggle.click();
      await expect(lines).toHaveText([m.cardSharePostsAdd(), m.cardSharePostsOn()]);
      const shown = await shownPicture();
      await update.click();
      await expect(owed).toHaveCount(0);
      expect((await kept())?.picture.toString("base64") === shown).toBe(true);
    });

    await test.step("Update link and Create link pressed right after a name is typed send the preview with that name", async () => {
      await name.fill("Ana");
      await update.click();
      await expect.poll(async () => (await kept())?.said.title).toBe(`Ana ${m.cardPostAsks()}`);
      await panel(page).locator("[data-share-end]").click();
      await expect(url).toHaveCount(0);
      await name.fill(NAME);
      await panel(page).locator("[data-share-create]").click();
      await expect(url).toBeVisible();
      const read = await kept();
      expect(read?.said.title).toBe(`${NAME} ${m.cardPostAsks()}`);
      expect(read?.picture.toString("base64") === (await shownPicture())).toBe(true);
      await panel(page).locator("[data-share-end]").click();
      await expect(url).toHaveCount(0);
      await closePanel();
    });

    await test.step("Create link pressed as the panel opens waits for the first picture", async () => {
      await showCard(page, DECISION);
      await stageAtRest(page);
      await openCardMenu(page);
      await page.getByRole("menuitem", { name: m.cardShareOpen() }).click();
      await panel(page).locator("[data-share-create]").click();
      await expect(url).toBeVisible();
      expect((await kept())?.said.title).toBe(`${m.cardPostSomeone()} ${m.cardPostAsks()}`);
      await closePanel();
    });

    await test.step("a card that runs a script shows the picture all links share, and sends nothing readable", async () => {
      await openPanel(SCRIPTED);
      await expect(says).toHaveText(m.cardSharePostsScripts());
      const before = service.sent.filter((one) => one.path.endsWith("/preview")).length;
      await panel(page).locator("[data-share-create]").click();
      await expect(url).toBeVisible();
      expect(await kept()).toBeUndefined();
      expect(service.sent.filter((one) => one.path.endsWith("/preview"))).toHaveLength(before);
    });
  } finally {
    await close();
    await service.close();
  }
});

// INF-17263, the captain's ask "can we grandfather my own first mate instance in, to have unlimited card shares?".
test("Create link goes past ten open links once the service says it counts none", async () => {
  test.setTimeout(3 * 60_000);
  const service = await shareService();
  service.standIn.openLinks = null;
  const userDataDir = scratchDir("infinitary-card-share-count-");
  seedCards(userDataDir);
  await seedOpenLinks(userDataDir, service.address, 9);
  const { page, close } = await launchApp({
    userDataDir,
    withMockProvider: true,
    env: { INFINITARY_SHARE_SERVICE_URL: service.address },
  });
  const openPanel = async (title: string) => {
    await showCard(page, title);
    await stageAtRest(page);
    await openCardMenu(page);
    await page.getByRole("menuitem", { name: m.cardShareOpen() }).click();
    await expect(panel(page).locator("[data-share-preview]")).toBeVisible();
  };
  const allowance = panel(page).locator("[data-share-allowance]");
  const link = panel(page).locator("[data-share-link-url]");
  try {
    await test.step("the tenth link is made, and the panel then names no number", async () => {
      await openPanel(DECISION);
      await expect(allowance).toHaveText(m.cardShareAllowance({ inUse: "9", links: "10" }));
      await panel(page).locator("[data-share-create]").click();
      await expect(link).toBeVisible();
      await expect(allowance).toHaveText(m.cardShareAllowanceUnlimited({ count: 10 }));
      await panel(page).getByRole("button", { name: m.cardShareClose(), exact: true }).click();
    });

    await test.step("the eleventh is made too, where the app's own count stopped it before", async () => {
      await openPanel(SCRIPTED);
      await expect(allowance).toHaveText(m.cardShareAllowanceUnlimited({ count: 10 }));
      await panel(page).locator("[data-share-create]").click();
      await expect(link).toBeVisible();
      await expect(allowance).toHaveText(m.cardShareAllowanceUnlimited({ count: 11 }));
      const url = (await link.textContent()) ?? "";
      expect((await served(service.address, url)).card?.title).toBe(SCRIPTED);
    });
  } finally {
    await close();
    await service.close();
  }
});

// INF-18940, the captain's words "unlimited plan means there's no first-week limit either".
test("In the first week, Create link asks the service past three open links and drops the week once it counts none", async () => {
  test.setTimeout(3 * 60_000);
  const service = await shareService();
  service.standIn.openLinks = null;
  const userDataDir = scratchDir("infinitary-card-share-week-");
  seedCards(userDataDir);
  await seedOpenLinks(userDataDir, service.address, 3, 2);
  const { page, close } = await launchApp({
    userDataDir,
    withMockProvider: true,
    env: { INFINITARY_SHARE_SERVICE_URL: service.address },
  });
  const openPanel = async (title: string) => {
    await showCard(page, title);
    await stageAtRest(page);
    await openCardMenu(page);
    await page.getByRole("menuitem", { name: m.cardShareOpen() }).click();
    await expect(panel(page).locator("[data-share-preview]")).toBeVisible();
  };
  const allowance = panel(page).locator("[data-share-allowance]");
  // Read as the option's own property: Playwright's enabled checks follow the list's label to the list instead.
  const month = panel(page).locator('[data-share-days] option[value="30"]');
  try {
    await test.step("at three of three, the fourth link is made and the first week's line goes", async () => {
      await openPanel(DECISION);
      await expect(allowance).toContainText(m.cardShareAllowance({ inUse: "3", links: "3" }));
      await expect(month).toHaveJSProperty("disabled", true);
      await panel(page).locator("[data-share-create]").click();
      await expect(panel(page).locator("[data-share-link-url]")).toBeVisible();
      await expect(allowance).toHaveText(m.cardShareAllowanceUnlimited({ count: 4 }));
      await panel(page).getByRole("button", { name: m.cardShareClose(), exact: true }).click();
    });

    await test.step("the next link may last 30 days", async () => {
      await openPanel(SCRIPTED);
      await expect(allowance).toHaveText(m.cardShareAllowanceUnlimited({ count: 4 }));
      await expect(month).toHaveJSProperty("disabled", false);
    });
  } finally {
    await close();
    await service.close();
  }
});

test("Share is hidden while the service is closed and under the administrator's disableCardSharing", async () => {
  test.setTimeout(3 * 60_000);
  const service = await shareService();
  service.closed.now = true;
  const userDataDir = scratchDir("infinitary-card-share-closed-");
  seedCards(userDataDir);
  const policyDir = scratchDir("infinitary-card-share-policy-");
  const first = await launchApp({
    userDataDir,
    withMockProvider: true,
    env: {
      INFINITARY_SHARE_SERVICE_URL: service.address,
      INFINITARY_MANAGED_POLICY_DIR: policyDir,
    },
  });
  try {
    await test.step("the service answers closed: the menu says so in place of Share", async () => {
      const { page } = first;
      await showCard(page, DECISION);
      await stageAtRest(page);
      await openCardMenu(page);
      await expect(page.getByRole("menuitem", { name: m.cardShareClosed() })).toBeDisabled();
      await expect(page.getByRole("menuitem", { name: m.cardShareOpen() })).toHaveCount(0);
      await page.keyboard.press("Escape");
      // The Share command asks the same, opens no panel and says why by opening the menu with its closed row.
      await runFromSearch(first.app, page, "cards.share");
      await expect(page.getByRole("menuitem", { name: m.cardShareClosed() })).toBeDisabled();
      await expect(panel(page)).toHaveCount(0);
      await page.keyboard.press("Escape");
    });
  } finally {
    await first.close();
  }
  writeFileSync(join(policyDir, "managed-policy.json"), '{"disableCardSharing":true}');
  service.closed.now = false;
  const second = await launchApp({
    userDataDir,
    withMockProvider: true,
    env: {
      INFINITARY_SHARE_SERVICE_URL: service.address,
      INFINITARY_MANAGED_POLICY_DIR: policyDir,
    },
  });
  try {
    await test.step("the policy turns sharing off: no Share in the card's menu, and Settings says why", async () => {
      const { page } = second;
      await showCard(page, DECISION);
      await stageAtRest(page);
      await expect(shownEntry(page).locator("[data-card-share]")).toHaveCount(0);
      const search = commandSearch(page);
      await pressWindowKey(second.app, "K", ["meta"]);
      await search.field.fill(m.commandCardsShare());
      await expect(search.row("cards.share")).toHaveAttribute("aria-disabled", "true");
      await expect(search.row("cards.share")).toContainText(m.refuseThisCardCannotBeShared());
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Settings" }).click();
      await expect(page.locator("[data-card-links]")).toContainText(
        m.settingsPolicyCardSharingOff(),
      );
      expect(copies(service.sent)).toEqual([]);
    });
  } finally {
    await second.close();
    await service.close();
  }
});
