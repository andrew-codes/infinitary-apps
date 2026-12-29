import { copyFileSync, existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import { SECRETS_WORDS } from "../../src/shared/secrets";
import { scratchDir } from "../helpers/scratchDirs";
import type { LaunchedApp } from "./launch";
import { programTitle, SH, TOKEN } from "./secretsFixtures";
import { launchSecrets, type SecretsJourneyGlobal } from "./secretsHarness";
import { settingsSection } from "./settings";
import { shownCard } from "./stack";
import { pressKey, runFromSearch } from "./windowKeys";

/**
 * Intent: INF-17050, from the captain's "i clicked "allow for this task"
 * multiple times yet this secret still kept asking me for the same thing" and
 * their choice "Keep the yes through restarts, saved on disk until the task
 * closes": one press of Allow for this task covers the task's next run after
 * Infinitary quits and starts again, Settings still offers End access for it,
 * and once ended it stays ended through the next start, even with the older
 * saved file put back (docs/secrets.md, "Allow for this task").
 * Data: one invented secret, one task, a shell script that notes each run, and
 * the disposable custody carried across each relaunch as the computer's
 * password store is; its confirmation stands in for the person's.
 * Completion signal: which runs the script noted, the asks' receipts, the
 * confirmation count, and the card and Settings row shown.
 * Prerequisites: Electron and the built renderer. No account, native store or network.
 */

const ENTRY = { ref: "release-upload", label: "Release upload key", environment: "" };
const TASK = { id: "restart-series", title: "Upload the release builds" };

test("Allow for this task covers the task's next run after a restart, until End access ends it for good", async () => {
  test.setTimeout(240_000);
  const cwd = realpathSync(scratchDir("secrets-task-yes-restart-"));
  const ran = join(cwd, "ran");
  writeFileSync(join(cwd, "upload.sh"), `[ "$KEY" = '${TOKEN}' ] && echo "$1" >> '${ran}'\n`);
  const runs = () => (existsSync(ran) ? readFileSync(ran, "utf8").trim().split("\n") : []);

  let launched: LaunchedApp = await launchSecrets();
  let open = true;
  const { userDataDir, homeDir } = launched;
  const saved = join(userDataDir, "secrets", "task-uses.json");

  /** One run of the script from the task, as its crewmate's tool asks it; answers its receipt's state. */
  const run = (n: number) =>
    launched.app.evaluate(
      (_electron, { ref, task, n, cwd }) =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async ({ services }) => {
          const receipt = await services.secrets.commandFor({ task }).inject({
            id: `${task}-${n}`,
            reason: "Upload one release build",
            cwd,
            argv: ["/bin/sh", "upload.sh", `--build-${n}`],
            env: { KEY: ref },
          });
          return receipt.state;
        }),
      { ref: ENTRY.ref, task: TASK.id, n, cwd },
    );
  const confirmations = () =>
    launched.app.evaluate(() => (globalThis as SecretsJourneyGlobal).secretsJourney.confirmations);
  const useCard = () => shownCard(launched.page, programTitle([ENTRY], SH));
  /** Quits, does `between` to the data folder, and starts the app again with the same password store. */
  const restart = async (between: () => void = () => {}) => {
    const slots = await launched.app.evaluate(() =>
      [...(globalThis as SecretsJourneyGlobal).secretsJourney.custody.slots].map(
        ([slot, bytes]) => [slot, bytes.toString("base64")] as const,
      ),
    );
    open = false;
    expect(await launched.close()).toBe("quit");
    between();
    launched = await launchSecrets({
      userDataDir,
      homeDir,
      leftCustody: new Map(slots.map(([slot, bytes]) => [slot, Buffer.from(bytes, "base64")])),
    });
    open = true;
  };
  const endAccess = async () => {
    await runFromSearch(launched.app, launched.page, "settings.secrets");
    return settingsSection(launched.page, "secrets")
      .locator(`[data-secret-row="${ENTRY.ref}"]`)
      .getByRole("button", { name: m.settingsSecretsEndAllowance(), exact: true });
  };

  try {
    await launched.app.evaluate(
      (_electron, { entry, task }) =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async ({ services }) => {
          await services.secrets.put(entry);
          services.tasks.create({ ...task, prompt: task.title, repoId: null });
        }),
      { entry: { ...ENTRY, value: TOKEN, expectedVersion: 0, expectedRevision: null }, task: TASK },
    );

    await test.step("one press on the first run's card allows the task", async () => {
      expect(await run(1)).toBe("waiting");
      await pressKey(
        useCard().getByRole("button", { name: SECRETS_WORDS.task, exact: true }),
        "Enter",
      );
      await expect.poll(runs, { timeout: 30_000 }).toEqual(["--build-1"]);
      expect(await confirmations()).toBe(1);
    });

    await test.step("after a restart the next run starts with no card and no confirmation", async () => {
      await restart();
      expect(["executing", "completed"]).toContain(await run(2));
      await expect.poll(runs, { timeout: 30_000 }).toEqual(["--build-1", "--build-2"]);
      expect(await confirmations()).toBe(0);
      await expect(useCard()).toHaveCount(0);
    });

    const older = join(cwd, "older-task-uses.json");
    await test.step("End access in Settings ends it", async () => {
      copyFileSync(saved, older);
      const end = await endAccess();
      await expect(end).toBeVisible();
      await pressKey(end, "Enter");
      await expect(end).toHaveCount(0);
    });

    await test.step("it stays ended after a restart, with the older saved file put back", async () => {
      // e2e-fixture: mutation -- any program of the user can put an older file back; it must cover nothing.
      await restart(() => copyFileSync(older, saved));
      expect(await run(3)).toBe("waiting");
      await expect(useCard()).toBeVisible();
      expect(runs()).toEqual(["--build-1", "--build-2"]);
    });
    expect(readFileSync(older, "utf8")).not.toContain(TOKEN);
  } finally {
    if (open) await launched.close();
  }
});
