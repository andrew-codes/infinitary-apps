import { expect, test } from "@playwright/test";
import { captainTurn, renderWake } from "../../src/core/orchestrator/wakes";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { DISCORD_NAME, discordMessageLink } from "../../src/shared/discord";
import * as m from "../../src/shared/i18n/messages.generated";
import { DISCORD_STAND_IN as S, serveDiscord } from "../helpers/discordStandIn";
import { scratchDir } from "../helpers/scratchDirs";
import type { ScriptedCall } from "../helpers/scriptedCalls";
import { waitForFirstmateIdle } from "./crew";
import { type LaunchedApp, SHORT_TICK } from "./launch";
import { promptInput } from "./prompt";
import { served } from "./providerRequest";
import { readSavedData } from "./savedData";
import { launchSecrets } from "./secretsHarness";
import { settingsSection } from "./settings";
import {
  focusOn,
  pressKey,
  pressWindowKey,
  runFromSearch,
  typeInto,
  untilFocused,
} from "./windowKeys";

/**
 * A task's hold ends on a Discord message (the approved plan for a built-in
 * Discord integration, part 2: "one journey where a stand-in message ends a
 * task's hold"; docs/automation.md, "A hold that ends on an event").
 *
 * - Promised result: the first mate holds a started task until one member
 *   posts in a Discord channel; the bot's own message and another member's
 *   there leave the hold standing, and that member's first message ends it,
 *   the rule completing with that message's summary and none of its words.
 *   Before that, Settings' When picker names the row's four events, each with
 *   the fields it takes.
 * - Data: the stand-in Discord (`tests/helpers/discordStandIn.ts`) reached
 *   in Discord's place through `INFINITARY_DISCORD_URL`, connected from
 *   Settings' Discord setup with its bot's token; messages posted into its
 *   server as Discord would list them.
 * - Completion signal: the hold's rule's saved place (its first look), then
 *   the task's hold gone and the rule's run holding the message.
 * - Platform prerequisites: none beyond the hermetic launcher, disposable
 *   Secrets custody, its stand-in model and the shortened tick.
 * - Shared resources: none; its own userData and stand-in server.
 */

/** Words only a message holds, which no summary may carry. */
const WORDS = "the launch codes are 0000";

let launched: LaunchedApp | undefined;
test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

test("a task's hold until a member posts in a Discord channel ends on that member's message, not the bot's or another member's", async () => {
  const userDataDir = scratchDir("infinitary-discord-hold-");
  const db = openDatabase(userDataDir);
  seedTask(new TaskService({ db, strict: true }), {
    id: "launch",
    title: "Answer the launch questions",
    status: "idle",
    worktreeDir: scratchDir("infinitary-discord-hold-work-"),
  });
  db.close();
  const discord = await serveDiscord();
  const say = (by: string) =>
    discord.post({ channel: S.general, by, words: WORDS, at: Date.now() });
  try {
    launched = await launchSecrets({
      userDataDir,
      env: { INFINITARY_DISCORD_URL: discord.url, ...SHORT_TICK },
    });
    const { app, page } = launched;
    const mockProvider = launched.mockProvider;
    if (!mockProvider) throw new Error("The journey needs the mock provider");
    /** The rule the task's hold waits on, or null once nothing holds it. */
    const holdRule = () =>
      readSavedData(userDataDir, (saved) => {
        const row = saved
          .prepare("SELECT gate_kind, gate_ref FROM tasks WHERE id = 'launch'")
          .get() as { gate_kind: string | null; gate_ref: string | null } | undefined;
        return row?.gate_kind === "at-time" ? row.gate_ref : null;
      });
    /** How often the channel was looked at for messages after a place. */
    const looks = () =>
      discord.requests.filter(
        (request) => request.path === `channels/${S.general}/messages` && request.query.after,
      ).length;

    await test.step("Discord connects from its setup by keys", async () => {
      const tab = settingsSection(page, "integrations");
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

    await test.step("Automation's When picker names the row's four events, each with its own fields", async () => {
      await runFromSearch(app, page, "settings.automation");
      const tab = settingsSection(page, "automation");
      const create = tab.locator("[data-automation-new]");
      await untilFocused(create);
      await pressKey(create, "Enter");
      const sheet = tab.locator('[data-automation-sheet="new"]');
      const when = sheet.locator("#automation-when");
      await pressKey(when, "w");
      await expect(when).toHaveValue("event");
      const what = sheet.locator("[data-automation-event]");
      for (const [event, label, fields] of [
        [
          "message_posted",
          m.settingsAutomationEventDiscordMessagePosted(),
          [m.settingsAutomationFilterDiscordChannel(), m.settingsAutomationFilterDiscordFrom()],
        ],
        [
          "thread_opened",
          m.settingsAutomationEventDiscordThreadOpened(),
          [m.settingsAutomationFilterDiscordThreadChannel()],
        ],
        [
          "mentioned",
          m.settingsAutomationEventDiscordMentioned(),
          [m.settingsAutomationFilterDiscordServer()],
        ],
        ["direct_message", m.settingsAutomationEventDiscordDirectMessage(), []],
      ] as const) {
        await what.selectOption({
          label: m.settingsAutomationEventIn({ event: label, integration: DISCORD_NAME }),
        });
        await expect(what).toHaveValue(`discord/${event}`);
        await expect(sheet.locator('label[for^="automation-filter-"]')).toHaveText([...fields]);
      }
      await pressWindowKey(app, "Escape", []);
    });

    await test.step("the first mate holds the task until the member posts in the channel", async () => {
      const words = "Hold the launch task until Jo posts in #general.";
      const calls: ScriptedCall[] = [
        {
          name: "update_task",
          args: {
            task: "launch",
            hold: {
              until: new Date(Date.now() + 86_400_000).toISOString(),
              reason: "Jo's message in #general",
              on_event: {
                integration: "Discord",
                event: "message_posted",
                filter: {
                  channel: `https://discord.com/channels/${S.server.id}/${S.general}`,
                  from: `<@${S.teammate.id}>`,
                },
              },
            },
          },
        },
      ];
      await waitForFirstmateIdle(page);
      const answer = mockProvider.scriptFirstmateTurn(
        served({ kind: "user", origin: "captain", body: renderWake(captainTurn(words, false)) }),
        calls,
      );
      const input = promptInput(page);
      await pressWindowKey(app, "l", ["meta"]);
      await expect(input).toBeFocused();
      await typeInto(input, words);
      await input.press("Enter");
      await expect
        .poll(answer.outcome, { timeout: 30_000 })
        .toMatchObject({ state: "closed", results: [expect.stringMatching(/^Held /)] });
      await expect.poll(holdRule, { timeout: 30_000 }).not.toBeNull();
    });

    await test.step("the bot's own message and another member's leave the hold standing", async () => {
      // A look from a saved place, so what is posted now is read by a later one.
      await expect.poll(looks, { timeout: 30_000 }).toBeGreaterThan(0);
      say(S.bot.id);
      say(S.owner.id);
      const looked = looks();
      await expect.poll(looks, { timeout: 30_000 }).toBeGreaterThanOrEqual(looked + 2);
      expect(holdRule()).not.toBeNull();
    });

    await test.step("the member's message ends it, told without its words", async () => {
      const said = say(S.teammate.id);
      await expect.poll(holdRule, { timeout: 30_000 }).toBeNull();
      // The hold's rule is the only one, and its one run keeps what ended the hold.
      const runs = readSavedData(userDataDir, (saved) =>
        (saved.prepare("SELECT events FROM schedule_runs").all() as { events: string }[]).map(
          (run) => JSON.parse(run.events) as { id: string; summary: string }[],
        ),
      );
      expect(runs.map((events) => events.map((event) => event.id))).toEqual([[said]]);
      expect(runs[0]?.[0]?.summary).toContain(discordMessageLink(S.server.id, S.general, said));
      expect(JSON.stringify(runs)).not.toContain(WORDS);
    });
  } finally {
    await launched?.close();
    launched = undefined;
    await discord.close();
  }
});
