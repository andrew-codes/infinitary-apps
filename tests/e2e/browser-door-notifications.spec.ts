import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Browser, chromium, expect, type Page, test } from "@playwright/test";
import * as m from "@shared/i18n/messages.generated";
import { startedPushService } from "../helpers/browserPushService";
import { claimedPort } from "../helpers/claimedPort";
import { scratchDir } from "../helpers/scratchDirs";
import {
  pressNotification,
  shownNotifications,
  standInBrowserPush,
  standInShown,
  workerPushes,
} from "./browserNotifications";
import { openDevices } from "./deviceFixtures";
import { leaveSettings } from "./handoverCards";
import { launchApp } from "./launch";
import { pairTab } from "./pairedBrowser";
import {
  PUSHED_ANSWER,
  PUSHED_CARD_LINE,
  PUSHED_QUESTION,
  pushedCardPrompt,
  pushedCards,
} from "./scenarios/pushedCards";
import { expectUpdateSeen, shownCard } from "./stack";
import { pressKey } from "./windowKeys";

/**
 * Card notifications in a paired browser (docs/browser-door.md,
 * "Notifications"), from the approved plan for them: a browser that turned
 * them on gets each new card and each answered reply while its page is closed,
 * in the words the computer's own notification shows (docs/phone-push.md),
 * sealed to it at its own push service and by nobody else's way; nothing goes while someone is at the
 * page; a press opens the card; Settings -> Devices says when one last showed;
 * and Remove ends them. Settings is driven by keys (docs/keyboard.md).
 */

const SEEN_HERE = "Berth plan";
const FIRST_AWAY = "Harbour choice";
const SECOND_AWAY = "Tide table";
const AFTER_REMOVE = ["Crane hours", "Rope store"];

/** Sent past the prompt, since the app's window stays on Settings, where the browser's row is read. */
async function ask(page: Page, title: string): Promise<void> {
  await page.evaluate((text) => window.infinitary.conversation.send(text), pushedCardPrompt(title));
}

test("a paired browser is notified of a card while its page is closed, opens it on a press, and hears no more once removed", async () => {
  const userDataDir = scratchDir("infinitary-browser-notifications-");
  const service = await startedPushService();
  const port = await claimedPort();
  const origin = `http://localhost:${port}`;
  const launched = await launchApp({
    userDataDir,
    withMockProvider: true,
    scenarios: [pushedCards()],
    env: {
      INFINITARY_BROWSER_DOOR_PORT: String(port),
      INFINITARY_BROWSER_PUSH_SERVICE: service.origin,
    },
  });
  let browser: Browser | undefined;
  try {
    const { page } = launched;
    browser = await chromium.launch();
    const context = await browser.newContext();
    const stood = service.browser();
    await standInBrowserPush(context, stood.subscription);
    const beside = await context.newPage();
    const pushes = await workerPushes(beside, origin);

    const tab = await context.newPage();
    await pairTab(page, tab);
    const row = page.locator("[data-browser-row]");
    await expect(row).toContainText(m.devicesBrowserNotifyOff());

    // Turned on in the browser itself, by keys: the browser asks its person, and both windows say so.
    await openDevices(tab);
    const turnOn = tab.getByRole("button", { name: m.devicesBrowserNotifyTurnOn() });
    await expect(tab.locator("[data-browser-home-screen]")).toHaveText(
      m.devicesBrowserNotifyHomeScreen(),
    );
    await pressKey(turnOn, "Enter");
    await expect(turnOn).toHaveCount(0);
    await expect(row).toContainText(m.devicesBrowserNotifyOn());
    await expect(tab.locator("[data-browser-row]")).toContainText(m.devicesBrowserNotifyOn());

    // While someone is at the page the card is read there, and nothing is posted.
    await leaveSettings(tab);
    await ask(page, SEEN_HERE);
    await expect(shownCard(tab, SEEN_HERE)).toBeVisible({ timeout: 30_000 });
    const seen = await tab.evaluate(async () => (await window.infinitary.cards.list())[0]?.id);
    await expectUpdateSeen(tab, seen ?? "");
    await tab.close();
    await expect(row).not.toContainText(m.devicesBrowserConnected());

    // With the page closed, each new card is posted sealed, and only this browser's keys read it.
    await ask(page, FIRST_AWAY);
    await expect.poll(() => service.posts.length, { timeout: 30_000 }).toBe(1);
    await ask(page, SECOND_AWAY);
    await expect.poll(() => service.posts.length, { timeout: 30_000 }).toBe(2);
    const opened = () => service.posts.map((post) => stood.opened(post.body));
    const asked = String(opened()[0]?.cardId);
    await page.evaluate(([id, text]) => window.infinitary.cards.reply(id, { text }), [
      asked,
      PUSHED_QUESTION,
    ] as const);
    await expect.poll(() => service.posts.length, { timeout: 30_000 }).toBe(3);
    expect(service.refusals).toEqual([]);
    const cards = opened();
    const note = { kind: "card", title: m.uiCardKindNote() };
    const shown = [
      { ...note, body: expect.stringContaining(`${FIRST_AWAY}\n${PUSHED_CARD_LINE}`) },
      { ...note, body: expect.stringContaining(`${SECOND_AWAY}\n${PUSHED_CARD_LINE}`) },
      { kind: "reply", title: m.noticeReply(), body: `${FIRST_AWAY}\n${PUSHED_ANSWER}` },
    ];
    expect(cards.map(({ kind, title, body }) => ({ kind, title, body }))).toEqual(shown);
    expect(cards[2]?.cardId).toBe(asked);
    for (const post of service.posts)
      expect(JSON.stringify([post.path, post.headers, post.body.toString("latin1")])).not.toMatch(
        /harbour|tide|crane|morning/i,
      );

    // The page's own worker shows them, and tells the computer, which Settings then says.
    // Accepted by the push service is not shown: the row still says none was.
    await expect(row).toContainText(m.devicesBrowserNotifyOn());
    const [worker] = context.serviceWorkers();
    if (!worker) throw new Error("the page's worker is not running");
    await standInShown(worker);
    for (const card of cards) await pushes.deliver(card);
    await expect
      .poll(async () => (await shownNotifications(worker)).map((each) => each.body).sort())
      // The answer took the place of its own card's notification.
      .toEqual([`${FIRST_AWAY}\n${PUSHED_ANSWER}`, cards[1]?.body]);
    await expect(row.locator("[data-browser-notifications=on]")).toContainText(
      m.devicesBrowserNotifyShown({ when: "" }).trim(),
    );

    // Pressed with no tab open: a new one opens on that card, whose name leaves the address.
    const address = await pressNotification(worker, FIRST_AWAY);
    expect(address).toMatch(/^\/\?card=/);
    const again = await context.newPage();
    await again.goto(`${origin}${address}`);
    await expect(shownCard(again, FIRST_AWAY)).toBeVisible({ timeout: 30_000 });
    expect(new URL(again.url()).search).toBe("");
    // Pressed with that tab open: the same tab goes to the other card.
    expect(await pressNotification(worker, SECOND_AWAY)).toBeNull();
    await expect(shownCard(again, SECOND_AWAY)).toBeVisible();

    // Remove: the subscription leaves the computer, the browser forgets its worker, and no card follows.
    const saved = () =>
      Object.keys(
        JSON.parse(readFileSync(join(userDataDir, "browsers", "push.json"), "utf8")).browsers,
      );
    expect(saved()).toHaveLength(1);
    const remove = row.getByRole("button");
    await remove.scrollIntoViewIfNeeded();
    await pressKey(remove, "Enter");
    await expect(row).toHaveCount(0);
    await expect(again.getByText(m.devicesBrowserPageRemoved())).toBeVisible();
    await expect.poll(saved).toEqual([]);
    await expect.poll(() => pushes.registrations()).toEqual([]);
    const titles = () =>
      page.evaluate(async () => (await window.infinitary.cards.list()).map(({ title }) => title));
    // By the time the second card is here, a post of the first would have arrived.
    for (const title of AFTER_REMOVE) {
      await ask(page, title);
      await expect.poll(titles, { timeout: 30_000 }).toContain(title);
    }
    expect(service.posts).toHaveLength(3);
  } finally {
    await browser?.close();
    await launched.close();
    await service.close();
  }
});
