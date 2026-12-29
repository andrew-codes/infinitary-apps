import { join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { WebSignIns } from "../../src/core/browser/webSignIns";
import * as m from "../../src/shared/i18n/messages.generated";
import {
  SECRET_COPY_WORDS,
  SECRET_QUESTION_WORDS,
  SECRETS_WORDS,
  type SecretsView,
} from "../../src/shared/secrets";
import { scratchDir } from "../helpers/scratchDirs";
import { handoverCard, offeredCard } from "./handoverCards";
import { askFirstmate } from "./lastTurn";
import { type LaunchedApp, launchApp } from "./launch";
import { APP_CATALOG_PROMPT_MARKER } from "./mockProvider";
import { feedLine } from "./rails";
import { joinByLink } from "./replacedPage";
import { launchSecrets, type SecretsJourneyGlobal } from "./secretsHarness";
import { settingsSection } from "./settings";
import { focusOn, pressKey, runFromSearch } from "./windowKeys";

/**
 * INF-7970's approved plan, part 1 (docs/secrets.md, "From a window on another
 * computer"): Settings -> Secrets opens in a window that controls the first
 * mate, at the same bar as on the first mate's own computer (the captain's
 * pick), and Open Secrets in command search opens it there too (INF-15616).
 * From there the captain adds a secret and forgets one, the Forget question
 * opening only in that window with Keep focused; each change adds a feed line
 * naming that computer. Copy value stays off there with a
 * line naming the first mate's computer, and a copy sent anyway is refused and
 * writes no clipboard. The first mate's card for a secret's row opens it in the
 * window it was pressed in. INF-15602's plan: the window's Secrets ends with
 * the first mate's computer's Signed-in sites, and its General lists none.
 * Data: the first mate on `launchSecrets`' disposable custody, one invented
 * secret and one invented signed-in site it keeps, and a second app joined to
 * it as a window, both on this computer with their own data.
 * Completion signal: the window's rows and status line, the home's feed lines
 * and Secrets view, the stand-in clipboard's write count, and the row the card
 * opens.
 * Prerequisites: Electron and the built renderer; no account, native store or
 * network. Shared resources: none beyond the loopback link between the two.
 */

const KEPT = "Staging deploy token";
const ADDED = "Sentry DSN";
const SITE = "docs.example";

test("Secrets opens in a window on another computer: add, forget and the row card work there, Copy value stays on the first mate's computer", async () => {
  test.setTimeout(180_000);
  const userDataDir = scratchDir("secrets-window-home-");
  // The captain signed in to a site in a task's browser on the first mate's computer once.
  new WebSignIns(join(userDataDir, "web-sign-ins")).record(SITE, { automatic: false });
  const pro = await launchSecrets({
    userDataDir,
    env: { INFINITARY_DEVICE_NAME: "MacBook Pro" },
  });
  let air: LaunchedApp | undefined;
  try {
    await pro.app.evaluate(
      (_electron, label) =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) => {
          const secrets = core.services.secrets;
          await secrets.put({
            label,
            value: "invented-staging-value",
            expectedVersion: 0,
            expectedRevision: null,
            environment: "staging",
          });
        }),
      KEPT,
    );
    const invite = await pro.page.evaluate(() => window.infinitary.devices.invite({ kind: "mac" }));
    air = await launchApp({ env: { INFINITARY_DEVICE_NAME: "MacBook Air" } });
    const { app, page } = air;
    await joinByLink(page, invite.link);
    await expect(page.locator("[data-remote-control]")).toHaveAttribute(
      "data-remote-control",
      "in-reach",
    );
    const section = settingsSection(page, "secrets");
    const rowOf = (label: string) => section.locator("li[data-secret-row]", { hasText: label });
    const homeView = () =>
      pro.app.evaluate(() =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(
          (core) => core.services.secrets.view() as Promise<SecretsView>,
        ),
      );

    await test.step("Settings on the window opens Secrets with the first mate's secrets", async () => {
      await openSecrets(page);
      await expect(rowOf(KEPT)).toBeVisible();
      await expect(section).toContainText(m.settingsSecretsCustodyThere({ mac: "MacBook Pro" }));
    });

    await test.step("the window's Secrets ends with the first mate's signed-in sites, and General lists none", async () => {
      const sites = section.locator("[data-website-sign-ins]");
      await expect(sites.locator(`[data-website-sign-in="${SITE}"]`)).toBeVisible();
      await expect(sites).toContainText(SECRETS_WORDS.signedInSites);
      await pressKey(page.getByRole("tab", { name: "General", exact: true }), "Enter");
      await expect(settingsSection(page, "general")).toBeVisible();
      await expect(page.locator("[data-website-sign-ins]")).toHaveCount(0);
      await pressKey(page.getByRole("tab", { name: "Secrets", exact: true }), "Enter");
      await expect(rowOf(KEPT)).toBeVisible();
    });

    // INF-15616: the command opens the tab Settings offers here, as on the first mate's computer.
    await test.step("Open Secrets in command search opens the same Secrets on the window", async () => {
      await page.keyboard.press("Escape");
      await expect(page.locator("[data-settings-column]")).toHaveCount(0);
      await runFromSearch(app, page, "settings.secrets");
      await expect(rowOf(KEPT)).toBeVisible();
      await expect(section.locator("[data-secrets-heading]")).toBeFocused();
    });

    await test.step("Add secret from the window keeps it there and adds a feed line naming this computer", async () => {
      const add = section.getByRole("button", { name: SECRETS_WORDS.add, exact: true });
      await focusOn(add);
      await pressKey(add, "Enter");
      const name = section.getByLabel(SECRETS_WORDS.name, { exact: true });
      await expect(name).toBeFocused();
      await name.fill(ADDED);
      await pressKey(name, "Tab");
      const value = section.getByLabel(SECRETS_WORDS.value, { exact: true });
      await expect(value).toBeFocused();
      await value.fill("https://invented-key@example.invalid/1");
      await pressKey(
        section.getByRole("button", { name: SECRETS_WORDS.save, exact: true }),
        "Enter",
      );
      await expect(section.getByRole("status")).toHaveText(SECRETS_WORDS.saved);
      await expect(rowOf(ADDED)).toBeVisible();
      expect((await homeView()).entries.map((entry) => entry.label).sort()).toEqual([ADDED, KEPT]);
      await expect(
        feedLine(pro.page, m.secretsWindowAdded({ computer: "MacBook Air", secret: ADDED })),
      ).toBeVisible();
    });

    await test.step("Replace from the window keeps the new version there and adds a feed line", async () => {
      const row = rowOf(ADDED);
      await openRow(row);
      await pressKey(
        row.getByRole("button", { name: SECRETS_WORDS.replace, exact: true }),
        "Enter",
      );
      const value = section.getByLabel(SECRETS_WORDS.value, { exact: true });
      await value.fill("https://invented-replacement@example.invalid/2");
      await pressKey(
        section.getByRole("button", { name: SECRETS_WORDS.save, exact: true }),
        "Enter",
      );
      // The status already says saved from Add secret, so the form closing marks this save.
      await expect(value).toHaveCount(0);
      await expect(section.getByRole("status")).toHaveText(SECRETS_WORDS.saved);
      await expect(
        feedLine(pro.page, m.secretsWindowReplaced({ computer: "MacBook Air", secret: ADDED })),
      ).toBeVisible();
      expect((await homeView()).entries.find((entry) => entry.label === ADDED)?.version).toBe(2);
    });

    await test.step("Copy value is off on the window, and a copy or backup sent anyway is refused", async () => {
      const row = rowOf(ADDED);
      await openRow(row);
      const copy = row.getByRole("button", { name: SECRET_COPY_WORDS.copy, exact: true });
      await expect(copy).toHaveAttribute("aria-disabled", "true");
      await expect(copy).toHaveAttribute(
        "aria-description",
        m.settingsSecretsOnlyThere({ mac: "MacBook Pro" }),
      );
      const entry = (await homeView()).entries.find((one) => one.label === ADDED);
      if (!entry) throw new Error("no row");
      const refused = await page.evaluate((input) => window.infinitary.secrets.action(input), {
        kind: "copy",
        ref: entry.ref,
        version: entry.version,
        revision: entry.revision,
      } as const);
      expect(refused.message).toBe(m.settingsSecretsOnlyThere({ mac: "MacBook Pro" }));
      const held = await pro.app.evaluate(
        () => (globalThis as SecretsJourneyGlobal).secretsJourney.clipboard,
      );
      const backup = await page.evaluate(() =>
        window.infinitary.secrets.action({ kind: "backup-recovery" }),
      );
      expect(backup.message).toBe(m.settingsSecretsOnlyThere({ mac: "MacBook Pro" }));
      expect(held).toEqual({ held: null, writes: 0, clears: 0 });
      expect(
        await pro.app.evaluate(
          () => (globalThis as SecretsJourneyGlobal).secretsJourney.confirmations,
        ),
      ).toBe(0);
    });

    await test.step("Forget asks only in the window, with Keep focused, and adds a feed line", async () => {
      const row = rowOf(KEPT);
      await openRow(row);
      const forget = row.getByRole("button", { name: SECRETS_WORDS.forget, exact: true });
      await focusOn(forget);
      await pressKey(forget, "Enter");
      await expect(row).toContainText(SECRET_QUESTION_WORDS.forgetTitle(KEPT));
      const keep = row.getByRole("button", { name: SECRET_QUESTION_WORDS.keepSecret, exact: true });
      await expect(keep).toBeFocused();
      // The question is this window's: the first mate's own window has none open.
      expect((await homeView()).question).toBeNull();
      const confirm = row.getByRole("button", { name: SECRET_QUESTION_WORDS.forget, exact: true });
      await focusOn(confirm);
      await pressKey(confirm, "Enter");
      await expect(rowOf(KEPT)).toHaveCount(0);
      await expect(section.getByRole("status")).toHaveText(
        SECRET_QUESTION_WORDS.forgottenOn("MacBook Pro"),
      );
      expect((await homeView()).entries.map((entry) => entry.label)).toEqual([ADDED]);
      await expect(
        feedLine(pro.page, m.secretsWindowForgot({ computer: "MacBook Air", secret: KEPT })),
      ).toBeVisible();
    });

    await test.step("the first mate's card for a secret opens its row in the window it was pressed in", async () => {
      await page.keyboard.press("Escape");
      await expect(page.locator("[data-settings-column]")).toHaveCount(0);
      await askFirstmate(
        pro.page,
        APP_CATALOG_PROMPT_MARKER +
          JSON.stringify({ action: "secrets-page", value: { secret: ADDED } }),
      );
      const offer = offeredCard("secrets-page", { secret: ADDED }, null);
      const card = await handoverCard(page, offer);
      await pressKey(card.getByRole("button", { name: offer.label, exact: true }), "Enter");
      await expect(rowOf(ADDED).locator(":scope > details")).toHaveAttribute("open", "");
      await expect(pro.page.locator("[data-settings-column]")).toHaveCount(0);
    });
  } finally {
    await air?.close();
    await pro.close();
  }
});

async function openSecrets(page: Page): Promise<void> {
  await pressKey(page.getByRole("button", { name: "Settings", exact: true }), "Enter");
  const tab = page.getByRole("tablist").first().getByRole("tab", { name: "Secrets", exact: true });
  await pressKey(tab, "Enter");
  await expect(
    settingsSection(page, "secrets").locator("li[data-secret-row]").first(),
  ).toBeVisible();
}

/** Opens a secret's row by its summary, unless it is open already. */
async function openRow(row: Locator): Promise<void> {
  const details = row.locator(":scope > details");
  if ((await details.getAttribute("open")) === null)
    await pressKey(details.locator(":scope > summary"), "Enter");
  await expect(details).toHaveAttribute("open", "");
}
