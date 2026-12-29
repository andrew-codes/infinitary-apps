import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import {
  DISCORD_APPLICATIONS_PAGE,
  DISCORD_NAME,
  discordBotPage,
  discordInvite,
} from "../../src/shared/discord";
import * as m from "../../src/shared/i18n/messages.generated";
import { INTEGRATIONS_MCP_WORDS } from "../../src/shared/integrations";
import { DISCORD_STAND_IN as S, serveDiscord } from "../helpers/discordStandIn";
import { scratchDir } from "../helpers/scratchDirs";
import { handoverCard, leaveSettings, offeredCard } from "./handoverCards";
import { askFirstmate } from "./lastTurn";
import type { LaunchedApp } from "./launch";
import { APP_CATALOG_PROMPT_MARKER } from "./mockProvider";
import { launchSecrets } from "./secretsHarness";
import { settingsSection } from "./settings";
import { focusOn, pressKey, runFromSearch, typeInto, untilFocused } from "./windowKeys";

let launched: LaunchedApp | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

/**
 * Discord through a bot of the person's own (docs/integrations.md,
 * "Discord"; part 1 of the approved Discord plan: a Discord chip beside
 * Slack's and X's opens a setup whose every step works from the keyboard,
 * the token goes only to the home and into Secrets, the setup offers the
 * invite link and Check now, the row lists the bot's servers, a refused
 * token signs the row out until a new one is pasted, removal says
 * to reset the token in Discord, and the first mate's offer opens the setup
 * with nothing started).
 *
 * - Promised result: the Discord chip opens the setup, which states what
 *   the bot does before Connect; its button opens the Developer Portal; a
 *   token Discord refuses is not kept and the setup says why; with Message
 *   Content Intent off the setup says so with a button to the bot's page;
 *   the token typed by keys and Connect add the row under the bot's name, with
 *   the plan's actions and their effects; Add to a server opens the invite
 *   link with the plan's permissions; Check now lists the server the bot
 *   was added to; the token is in no file Integrations writes; a token
 *   Discord stops taking signs the row out, and a new one typed under the
 *   row brings it back; the first
 *   mate's card opens the setup with nothing started; removing the row
 *   leaves the note that opens the Developer Portal.
 * - Data: the stand-in Discord (`tests/helpers/discordStandIn.ts`),
 *   reached in Discord's place through `INFINITARY_DISCORD_URL`, for one
 *   bot that is in no server until the step that adds it.
 * - Completion signal: the setup's server line, the row's account and
 *   actions, the stand-in's record of the token on each request, and the
 *   opened pages the window recorded.
 * - Platform prerequisites: none; the system browser is a recorder.
 * - Shared resources: none.
 */
test("Discord connects a bot of the person's own from its setup by keys, and its row lists servers and removal", async () => {
  const userDataDir = scratchDir("infinitary-discord-");
  const discord = await serveDiscord({ inServer: false });
  try {
    launched = await launchSecrets({
      userDataDir,
      withMockProvider: true,
      env: { INFINITARY_DISCORD_URL: discord.url },
    });
    const { app, page } = launched;
    await app.evaluate(({ shell }) => {
      const opened: string[] = [];
      (globalThis as { __fmOpened?: string[] }).__fmOpened = opened;
      shell.openExternal = async (url: string) => {
        opened.push(url);
      };
    });
    const opened = () =>
      app.evaluate(() => (globalThis as { __fmOpened?: string[] }).__fmOpened ?? []);
    const tab = settingsSection(page, "integrations");
    const setup = tab.locator("[data-integration-discord-setup]");
    const row = tab.locator('[data-integration-row="discord"]');

    await test.step("the Discord chip opens the setup, which says what the bot does before Connect, and whose button opens the Developer Portal", async () => {
      await runFromSearch(app, page, "settings.integrations");
      await pressKey(tab.locator("[data-integration-discord]"), "Enter");
      await untilFocused(setup);
      await expect(setup.locator("[data-integration-discord-before] li")).toHaveText([
        m.integrationsDiscordBeforeName(),
        m.integrationsDiscordBeforeChannels(),
        m.integrationsDiscordBeforeReview(),
      ]);
      await expect(setup.locator("[data-integration-discord-training]")).toHaveText(
        m.integrationsDiscordSetupTraining(),
      );
      await pressKey(setup, "Tab");
      const portal = setup.getByRole("button", {
        name: m.integrationsDiscordOpenPortal(),
        exact: true,
      });
      await untilFocused(portal);
      await pressKey(portal, "Enter");
      await expect.poll(opened).toEqual([DISCORD_APPLICATIONS_PAGE]);
    });

    await test.step("a token Discord refuses is not kept, and the setup says why", async () => {
      const token = setup.getByLabel(m.integrationsDiscordTokenField(), { exact: true });
      await focusOn(token);
      await typeInto(token, "a-token-from-another-application");
      await pressKey(token, "Enter");
      await expect(setup.locator("[data-integration-discord-problem]")).toHaveText(
        m.integrationsDiscordTokenRefused(),
        { timeout: 30_000 },
      );
      expect(existsSync(join(userDataDir, "integrations", "discord.json"))).toBe(false);
      await expect(row).toHaveCount(0);
    });

    await test.step("the token typed by keys and Connect add the bot under its name, and Add to a server opens its invite", async () => {
      discord.messageContent(false);
      const token = setup.getByLabel(m.integrationsDiscordTokenField(), { exact: true });
      await focusOn(token);
      await token.fill("");
      await typeInto(token, discord.token);
      await pressKey(token, "Enter");
      await expect(setup).toContainText(
        m.integrationsDiscordConnectedTitle({ name: S.bot.username }),
        { timeout: 30_000 },
      );
      const off = setup.locator("[data-integration-discord-content-off]");
      await expect(off).toContainText(m.integrationsDiscordMessageContentOff());
      const botPage = off.getByRole("button", {
        name: m.integrationsDiscordOpenBotPage(),
        exact: true,
      });
      await focusOn(botPage);
      await pressKey(botPage, "Enter");
      await expect
        .poll(async () => (await opened()).slice(1))
        .toEqual([discordBotPage(S.application)]);
      await expect(setup.locator("[data-integration-discord-servers]")).toHaveText(
        m.integrationsDiscordNoServers(),
      );
      const invite = setup.getByRole("button", {
        name: m.integrationsDiscordAddToServer(),
        exact: true,
      });
      await focusOn(invite);
      await pressKey(invite, "Enter");
      await expect
        .poll(async () => (await opened()).slice(2))
        .toEqual([discordInvite(S.application)]);
    });

    await test.step("Check now lists the server the bot was added to, and Done leaves the row under the bot's name", async () => {
      discord.inServer(true);
      discord.messageContent(true);
      const check = setup.getByRole("button", {
        name: m.settingsIntegrationsCheckNow(),
        exact: true,
      });
      await focusOn(check);
      await pressKey(check, "Enter");
      await expect(setup.locator("[data-integration-discord-servers]")).toHaveText(
        m.integrationsDiscordServers({ servers: S.server.name }),
      );
      await expect(setup.locator("[data-integration-discord-content-off]")).toHaveCount(0);
      const done = setup.getByRole("button", { name: m.integrationsDiscordDone(), exact: true });
      await focusOn(done);
      await pressKey(done, "Enter");
      await expect(setup).toHaveCount(0);
      await expect(row).toContainText(S.bot.username);
      await expect(tab.locator('[data-integration-discord-row="discord"]')).toContainText(
        m.integrationsDiscordServers({ servers: S.server.name }),
      );
      const view = await page.evaluate(() => window.infinitary.integrations.list());
      const bot = view.integrations.find((entry) => entry.id === "discord");
      expect(bot?.name).toBe(DISCORD_NAME);
      expect(bot?.account).toBe(S.bot.username);
      expect(Object.fromEntries(bot?.actions.map((a) => [a.name, a.effect]) ?? [])).toEqual({
        list_servers: "reads",
        list_channels: "reads",
        read_messages: "reads",
        read_message: "reads",
        search_messages: "reads",
        list_threads: "reads",
        read_member: "reads",
        list_pins: "reads",
        save_attachment: "reads",
        send_message: "sends",
        start_thread: "sends",
        add_reaction: "changes",
        edit_message: "changes",
        delete_message: "changes",
      });
      expect(readFileSync(join(userDataDir, "integrations", "discord.json"), "utf8")).not.toContain(
        discord.token,
      );
      expect(discord.requests.length).toBeGreaterThan(0);
      const refused = "Bot a-token-from-another-application";
      for (const request of discord.requests.filter((each) => each.authorization !== refused))
        expect(request.authorization).toBe(`Bot ${discord.token}`);
    });

    await test.step("a token Discord stops taking signs the row out, and Sign in again takes a new token by keys", async () => {
      const next = "stand-in-token-after-reset";
      discord.resetToken(next);
      const label = m.settingsIntegrationsActionsLabel({ name: DISCORD_NAME });
      await pressKey(row.getByRole("button", { name: label }), "Enter");
      await pressKey(
        page
          .getByRole("menu", { name: label })
          .getByRole("menuitem", { name: m.settingsIntegrationsCheckNow() }),
        "Enter",
      );
      const detail = tab.locator('[data-integration-discord-row="discord"]');
      await expect(detail).toContainText(m.integrationsDiscordSignedOut());
      await pressKey(
        row.getByRole("button", { name: m.settingsIntegrationsSignInAgain(), exact: true }),
        "Enter",
      );
      const field = detail.getByLabel(m.integrationsDiscordNewToken(), { exact: true });
      await untilFocused(field);
      await typeInto(field, next);
      await pressKey(field, "Enter");
      await expect(detail).not.toContainText(m.integrationsDiscordSignedOut());
      await expect(
        row.getByRole("button", { name: m.settingsIntegrationsSignInAgain() }),
      ).toHaveCount(0);
      expect(discord.requests.at(-1)?.authorization).toBe(`Bot ${next}`);
    });

    await test.step("the first mate's card opens the setup with nothing started", async () => {
      const value = { kind: "discord" };
      const current = await page.evaluate(() => window.infinitary.integrations.list());
      const offer = offeredCard("integration-add", value, current);
      await leaveSettings(page);
      await askFirstmate(
        page,
        APP_CATALOG_PROMPT_MARKER + JSON.stringify({ action: "integration-add", value }),
      );
      const card = await handoverCard(page, offer);
      const before = discord.requests.length;
      await pressKey(card.getByRole("button", { name: offer.label, exact: true }), "Enter");
      await expect(
        setup.getByLabel(m.integrationsDiscordTokenField(), { exact: true }),
      ).toHaveValue("");
      expect(discord.requests.length).toBe(before);
      await pressKey(
        setup.getByRole("button", { name: m.integrationsSignInCancel(), exact: true }),
        "Enter",
      );
    });

    await test.step("removing the row says the token works until it is reset, and opens the Developer Portal", async () => {
      const label = m.settingsIntegrationsActionsLabel({ name: DISCORD_NAME });
      await pressKey(row.getByRole("button", { name: label }), "Enter");
      const remove = page
        .getByRole("menu", { name: label })
        .getByRole("menuitem", { name: INTEGRATIONS_MCP_WORDS.remove });
      await pressKey(remove, "Enter");
      await expect(row).toHaveCount(0);
      const note = tab.locator("[data-integration-discord-removed]");
      await expect(note).toContainText(m.integrationsDiscordRemoved());
      const before = (await opened()).length;
      await pressKey(
        note.getByRole("button", { name: m.integrationsDiscordOpenPortal() }),
        "Enter",
      );
      await expect
        .poll(async () => (await opened()).slice(before))
        .toEqual([DISCORD_APPLICATIONS_PAGE]);
    });
  } finally {
    await launched?.close();
    launched = undefined;
    await discord.close();
  }
});
