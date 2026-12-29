import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { forumWords } from "../../src/core/integrations/providers/discord/discordActions";
import { DISCORD_NAME } from "../../src/shared/discord";
import * as m from "../../src/shared/i18n/messages.generated";
import {
  INTEGRATION_APPROVAL_WORDS,
  INTEGRATION_ASK_WORDS,
  integrationApprovalTitle,
} from "../../src/shared/integrations";
import {
  DISCORD_FORUM_NAMES,
  DISCORD_STAND_IN as S,
  serveDiscord,
} from "../helpers/discordStandIn";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody } from "./frames";
import type { LaunchedApp } from "./launch";
import { resizeWindow } from "./layout";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { heroShot, regionShot } from "./pictures";
import { promptInput } from "./prompt";
import {
  discordForumFirst,
  discordForumLater,
  FORUM_FIRST_MARKER,
  FORUM_FIRST_WORDS,
  FORUM_LATER_MARKER,
  FORUM_LATER_POST,
  FORUM_LATER_WORDS,
  FORUM_OTHER_WORDS,
  FORUM_OUTSIDE_WORDS,
  FORUM_POST,
  OTHER_FORUM_POST,
} from "./scenarios/discordForum";
import { launchSecrets } from "./secretsHarness";
import { settingsSection } from "./settings";
import { showCard, shownCard } from "./stack";
import {
  focusOn,
  pressKey,
  pressWindowKey,
  runFromSearch,
  typeInto,
  untilFocused,
} from "./windowKeys";

/**
 * One yes covers one Discord forum (docs/integrations.md, "Discord"): the
 * person asked that a bot answering a forum's posts need one yes for the
 * forum, and that the card say so by the forum's name.
 *
 * - Promised result: a send that names its forum asks once, on a card naming
 *   that forum; Always allow here then lets another task answer another post
 *   there with no card; a send naming that forum for a post in another one
 *   posts nothing and raises no card; one naming that post's own forum asks; and
 *   Settings lists the forum by name with its Remove. The When picker says
 *   the event takes a forum.
 * - Data: the stand-in Discord (`tests/helpers/discordStandIn.ts`) reached in
 *   Discord's place through `INFINITARY_DISCORD_URL`, with posts in two forums.
 * - Completion signal: the messages the stand-in took, and the cards shown.
 * - Platform prerequisites: none beyond the hermetic launcher, disposable
 *   Secrets custody and the stand-in model.
 * - Shared resources: none; its own userData and stand-in server.
 */
let launched: LaunchedApp | undefined;
test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

async function brief(page: Page, marker: string) {
  const input = promptInput(page);
  await input.click();
  await input.fill(`${SPAWN_PROMPT_MARKER} ${marker}`);
  await input.press("Enter");
}

const askTitles = (page: Page, title: string) =>
  page.evaluate(
    async (wanted) =>
      (await window.infinitary.cards.list()).filter((card) => card.title === wanted).length,
    title,
  );

test("one yes for a Discord forum lets any task answer its posts, and a post in another forum asks or is refused", async () => {
  test.setTimeout(300_000);
  const discord = await serveDiscord();
  const evidenceDir = process.env.INFINITARY_TASK_EVIDENCE_DIR;
  const shot = (name: string) => join(evidenceDir ?? "", `${name}.png`);
  const at = Date.parse("2026-12-21T17:00:00Z");
  for (const [n, channel, id, name] of [
    [0, S.ideas, FORUM_POST, "Dark theme"],
    [1, S.ideas, FORUM_LATER_POST, "Bigger text on one page"],
    [2, S.crashes, OTHER_FORUM_POST, "Closes on export"],
  ] as const)
    discord.openThread({
      channel,
      by: S.teammate.id,
      name,
      id,
      words: "A post.",
      at: at + n * 60_000,
    });
  /** What the bot has posted, as channel and words. */
  const posted = () =>
    discord.messages
      .filter((each) => each.author.id === S.bot.id)
      .map((each) => [each.channel_id, each.content]);
  try {
    launched = await launchSecrets({
      userDataDir: scratchDir("infinitary-discord-forum-"),
      withMockProvider: true,
      scenarios: [discordForumFirst, discordForumLater],
      env: { INFINITARY_DISCORD_URL: discord.url },
    });
    const { app, page } = launched;
    if (evidenceDir) await resizeWindow(app, page, { width: 1280, height: 900 });
    const tab = settingsSection(page, "integrations");

    await test.step("Discord connects from its setup by keys", async () => {
      const setup = tab.locator("[data-integration-discord-setup]");
      await runFromSearch(app, page, "settings.integrations");
      await pressKey(tab.locator("[data-integration-discord]"), "Enter");
      await untilFocused(setup);
      const token = setup.getByLabel(m.integrationsDiscordTokenField(), { exact: true });
      await focusOn(token);
      await typeInto(token, discord.token);
      await pressKey(token, "Enter");
      await expect(tab.locator('[data-integration-row="discord"]')).toContainText(S.bot.username, {
        timeout: 30_000,
      });
      await pressWindowKey(app, "Escape", []);
    });

    await test.step("the When picker's Discord message event takes a channel, a thread or a forum", async () => {
      await runFromSearch(app, page, "settings.automation");
      const automation = settingsSection(page, "automation");
      const create = automation.locator("[data-automation-new]");
      await untilFocused(create);
      await pressKey(create, "Enter");
      const sheet = automation.locator('[data-automation-sheet="new"]');
      const when = sheet.locator("#automation-when");
      await pressKey(when, "w");
      await expect(when).toHaveValue("event");
      const what = sheet.locator("[data-automation-event]");
      await what.selectOption({
        label: m.settingsAutomationEventIn({
          event: m.settingsAutomationEventDiscordMessagePosted(),
          integration: DISCORD_NAME,
        }),
      });
      await expect(sheet.locator('label[for^="automation-filter-"]').first()).toHaveText(
        m.settingsAutomationFilterDiscordChannel(),
      );
      if (evidenceDir) await regionShot(sheet, shot("event-fields"));
      await pressWindowKey(app, "Escape", []);
      await pressWindowKey(app, "Escape", []);
    });

    const title = integrationApprovalTitle(m.integrationsDiscordActionSend(), DISCORD_NAME);
    await test.step("a send that names its forum asks on a card naming the forum, and Always allow here sends it", async () => {
      await brief(page, FORUM_FIRST_MARKER);
      await expect.poll(() => askTitles(page, title), { timeout: 60_000 }).toBe(1);
      await showCard(page, title);
      const card = shownCard(page, title);
      if (evidenceDir) {
        await regionShot(card, shot("forum-card"));
        await heroShot(app, page, { region: card, name: "discord-forum" });
      }
      await expect(cardBody(page, title).locator("[data-inf-ask-reach]")).toContainText(
        forumWords(S.ideas, DISCORD_FORUM_NAMES.ideas),
      );
      expect(posted()).toEqual([]);
      await pressKey(
        card.getByRole("button", { name: INTEGRATION_ASK_WORDS.alwaysHere, exact: true }),
        "Enter",
      );
      await expect.poll(posted, { timeout: 60_000 }).toEqual([[FORUM_POST, FORUM_FIRST_WORDS]]);
    });

    await test.step("another task answers another post there with no card; a post in another forum is refused under that name and asks under its own", async () => {
      await brief(page, FORUM_LATER_MARKER);
      // The task's third call is its first to ask, so its card is the one up.
      await expect.poll(() => askTitles(page, title), { timeout: 60_000 }).toBe(1);
      await showCard(page, title);
      const card = shownCard(page, title);
      await expect(cardBody(page, title).locator("[data-inf-ask-reach]")).toContainText(
        forumWords(S.crashes, DISCORD_FORUM_NAMES.crashes),
      );
      expect(posted()).toEqual([
        [FORUM_POST, FORUM_FIRST_WORDS],
        [FORUM_LATER_POST, FORUM_LATER_WORDS],
      ]);
      await pressKey(
        card.getByRole("button", { name: INTEGRATION_APPROVAL_WORDS.deny, exact: true }),
        "Enter",
      );
      await expect.poll(() => askTitles(page, title), { timeout: 60_000 }).toBe(0);
      const said = JSON.stringify(discord.messages);
      expect(said).not.toContain(FORUM_OUTSIDE_WORDS);
      expect(said).not.toContain(FORUM_OTHER_WORDS);
    });

    await test.step("Settings lists the forum by name, and Remove takes it back", async () => {
      await runFromSearch(app, page, "settings.integrations");
      await pressKey(tab.locator('[data-integration-toggle="discord"]'), "Enter");
      const list = tab.locator('[data-integration-actions="discord"]');
      const place = list.locator("[data-integration-place]");
      await expect(place).toHaveCount(1);
      if (evidenceDir) await regionShot(place, shot("settings-place"));
      await expect(place).toContainText(
        INTEGRATION_ASK_WORDS.taskFor(forumWords(S.ideas, DISCORD_FORUM_NAMES.ideas)),
      );
      await pressKey(
        place.getByRole("button", { name: m.settingsIntegrationsPlaceRemove(), exact: true }),
        "Enter",
      );
      await expect(place).toHaveCount(0);
    });
  } finally {
    await launched?.close();
    launched = undefined;
    await discord.close();
  }
});
