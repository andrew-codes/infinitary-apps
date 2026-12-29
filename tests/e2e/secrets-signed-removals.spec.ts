import { generateKeyPairSync } from "node:crypto";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { hostPlatform } from "../../src/core/platform";
import * as m from "../../src/shared/i18n/messages.generated";
import {
  SAVED_DECISION_WORDS,
  SECRET_APPROVAL_CARD_WORDS,
  SECRET_DEVICE_WORDS,
  SECRETS_WORDS,
  secretsNamed,
} from "../../src/shared/secrets";
import type { LaunchedApp } from "./launch";
import { joinByLink } from "./replacedPage";
import { crewUse, launchSecrets, type SecretsJourneyGlobal, secretsArea } from "./secretsHarness";
import { settingsSection } from "./settings";
import { shownCard } from "./stack";
import { MAC_ONLY_TAG } from "./tags";
import { focusOn, pressKey } from "./windowKeys";

const AIR = "MacBook Air";
const CALENDAR = "Planning calendar";
const UNTOUCHED = "Release calendar";
const PHONE = "Planning iPhone";

// INF-7970 part 2: an enrolled Mac's own confirmation removes saved authority even
// when the first mate cannot confirm, while a decline changes nothing. Since
// INF-15946's plan, part 1, the card's Always allow sets each secret to Always
// allowed, and the Mac's signed removal turns exactly one of them back to Asks you. Two isolated
// apps use disposable custody and a stand-in system confirmation; enrollment, the
// P-256 signer, pairing and sealed authority persistence are real. The two windows'
// Settings rows and confirmation counts show where the decision was made.
for (const fromHome of [false, true])
  test(`the approving Mac confirms both signed removals requested ${fromHome ? "at home" : "from its window"}`, {
    tag: MAC_ONLY_TAG,
  }, async () => {
    test.skip(
      hostPlatform() !== "darwin",
      "the home routes this approval to a window that reports macOS",
    );
    test.setTimeout(120_000);
    const pro = await launchSecrets({ env: { INFINITARY_DEVICE_NAME: "MacBook Pro" } });
    let air: LaunchedApp | undefined;
    try {
      const homeView = () => pro.page.evaluate(() => window.infinitary.secrets.view());
      for (const label of [CALENDAR, UNTOUCHED]) {
        const keep = await pro.app.evaluate(
          (_electron, label) =>
            (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) => {
              const ref = label === "Planning calendar" ? "planning-calendar" : "release-calendar";
              const fixture = (globalThis as SecretsJourneyGlobal).secretsJourney;
              const secrets = core.services.secrets;
              await secrets.put({
                label,
                ref,
                value: "isolated-planning-token",
                expectedVersion: 0,
                expectedRevision: null,
                environment: "",
              });
              secrets.registerBroker(
                fixture.httpBroker({
                  id: ref,
                  label,
                  resolve: () => ({
                    url: "https://www.googleapis.com/calendar/v3/calendars/primary/events",
                    method: "POST",
                    read: false,
                    credentials: {
                      access: {
                        ref,
                        delivery: { kind: "header", name: "authorization", prefix: "Bearer " },
                      },
                    },
                    operation: "Add a planning meeting",
                    result: "Calendar response to the trusted owner only",
                  }),
                  send: async () => new Response(JSON.stringify({ id: "planning-meeting" })),
                }),
              );
              return secrets.broker(
                {
                  id: `${ref}-meeting`,
                  reason: "Add the reviewed meeting",
                  broker: ref,
                  input: { calendar: "primary" },
                },
                "",
              );
            }),
          label,
        );
        expect(keep.state).toBe("waiting");
        const title = SECRET_APPROVAL_CARD_WORDS.title(secretsNamed([label]), null);
        await pressKey(
          shownCard(pro.page, title).getByRole("button", {
            name: SECRETS_WORDS.always,
            exact: true,
          }),
          "Enter",
        );
        await expect
          .poll(async () =>
            ((await homeView()).alwaysAllowed ?? []).includes(
              label === CALENDAR ? "planning-calendar" : "release-calendar",
            ),
          )
          .toBe(true);
      }
      const savedBefore = (await homeView()).alwaysAllowed;

      const invite = await pro.page.evaluate(() =>
        window.infinitary.devices.invite({ kind: "mac" }),
      );
      air = await launchSecrets({ env: { INFINITARY_DEVICE_NAME: AIR } });
      const page = air.page;
      await joinByLink(page, invite.link);
      await expect(page.locator("[data-remote-control]")).toHaveAttribute(
        "data-remote-control",
        "in-reach",
        { timeout: 30_000 },
      );
      const paired = (await pro.page.evaluate(() => window.infinitary.devices.list())).find(
        ({ name }) => name === AIR,
      );
      if (!paired) throw new Error("The home did not list the linked window");
      expect(hostPlatform()).toBe("darwin");
      expect(paired.system).toBe("macos");

      await openSecrets(page);
      const section = settingsSection(page, "secrets");
      const keyRow = (target: Page, ref: string) =>
        settingsSection(target, "secrets").locator(`[data-secret-row=${JSON.stringify(ref)}]`);
      const row = (target: Page) => keyRow(target, "planning-calendar");
      const opened = async (target: Page, ref: string) => {
        const summary = keyRow(target, ref).locator("summary");
        await focusOn(summary);
        await pressKey(summary, "Enter");
      };
      await opened(page, "planning-calendar");
      const remove = crewUse(row(page), "ask");
      await expect(remove).toBeDisabled();

      await pro.page.evaluate(
        (id) => window.infinitary.secrets.action({ kind: "ask-phone", paired: id }),
        paired.id,
      );
      const enroll = shownCard(pro.page, SECRET_DEVICE_WORDS.enrollTitle(AIR));
      await pressKey(
        enroll.getByRole("button", { name: SECRET_DEVICE_WORDS.confirm, exact: true }),
        "Enter",
      );
      await expect
        .poll(async () => (await homeView()).devices.map(({ label }) => label))
        .toEqual([AIR]);
      const key = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
        .publicKey.export({ format: "der", type: "spki" })
        .toString("base64");
      await pro.app.evaluate(
        (_electron, { key, label }) =>
          (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn((core) =>
            core.services.secrets.enroll({
              device: "planning-phone",
              label,
              key,
            }),
          ),
        { key, label: PHONE },
      );
      await pressKey(
        shownCard(pro.page, SECRET_DEVICE_WORDS.enrollTitle(PHONE)).getByRole("button", {
          name: SECRET_DEVICE_WORDS.confirm,
          exact: true,
        }),
        "Enter",
      );
      await expect
        .poll(async () => (await homeView()).devices.map(({ label }) => label).sort())
        .toEqual([AIR, PHONE]);
      const keptPhone = (await homeView()).devices.find(({ label }) => label === PHONE);
      const localBefore = await pro.app.evaluate(() => {
        const fixture = (globalThis as SecretsJourneyGlobal).secretsJourney;
        fixture.canConfirm = false;
        return fixture.confirmations;
      });
      const localConfirmations = () =>
        pro.app.evaluate(() => (globalThis as SecretsJourneyGlobal).secretsJourney.confirmations);
      const approvingApp = air.app;
      const remoteConfirmations = () =>
        approvingApp.evaluate(
          () => (globalThis as SecretsJourneyGlobal).secretsJourney.confirmations,
        );
      await expect(remove).toBeEnabled();
      await air.app.evaluate(() => {
        (globalThis as SecretsJourneyGlobal).secretsJourney.confirmation = false;
      });

      const question = section.getByRole("button", {
        name: m.settingsSecretsAlwaysOffAnswer(),
        exact: true,
      });
      if (fromHome) {
        await openSecrets(pro.page);
        await opened(pro.page, "planning-calendar");
        await opened(page, "release-calendar");
      }
      const homeSection = settingsSection(pro.page, "secrets");
      const request = async (
        trigger: Locator,
        confirm: string,
        expectedStatus = m.settingsSecretsRemovalOnMac({ mac: AIR }),
      ) => {
        await focusOn(trigger);
        await pressKey(trigger, "Space");
        if (fromHome) {
          await pressKey(
            homeSection
              .locator("[data-secret-question]")
              .getByRole("button", { name: confirm, exact: true }),
            "Enter",
          );
          await expect(homeSection.getByRole("status")).toHaveText(expectedStatus);
        }
      };
      const startRule = () =>
        request(
          crewUse(row(fromHome ? pro.page : page), "ask"),
          m.settingsSecretsAlwaysOffAnswer(),
        );
      if (fromHome) {
        const sibling = keyRow(page, "release-calendar");
        await pressKey(crewUse(sibling, "ask"), "Space");
        const keepSibling = sibling.getByRole("button", {
          name: m.settingsSecretsAlwaysOffKeep(),
          exact: true,
        });
        await expect(keepSibling).toBeFocused();
        await request(
          crewUse(row(pro.page), "ask"),
          m.settingsSecretsAlwaysOffAnswer(),
          m.settingsSecretsRemovalMacBusy({ mac: AIR }),
        );
        await expect(keepSibling).toBeVisible();
        await expect(
          row(page).getByRole("button", { name: m.settingsSecretsAlwaysOffAnswer(), exact: true }),
        ).toHaveCount(0);
        expect(await remoteConfirmations()).toBe(0);
        await pressKey(keepSibling, "Enter");
      }
      await startRule();
      await expect(
        section.getByRole("button", { name: m.settingsSecretsAlwaysOffKeep(), exact: true }),
      ).toBeFocused();
      expect((await homeView()).question).toBeNull();
      await pressKey(question, "Enter");
      await expect(section.getByRole("status")).toHaveText(SAVED_DECISION_WORDS.unchanged);
      expect((await homeView()).alwaysAllowed).toEqual(savedBefore);
      expect(await remoteConfirmations()).toBe(1);
      await air.app.evaluate(() => {
        (globalThis as SecretsJourneyGlobal).secretsJourney.confirmation = true;
      });
      await startRule();
      await pressKey(question, "Enter");
      // The signed removal drops exactly that one secret; the other stays Always allowed.
      await expect(crewUse(row(page), "ask")).toBeChecked();
      expect((await homeView()).alwaysAllowed).toEqual(["release-calendar"]);
      expect(await remoteConfirmations()).toBe(2);

      await secretsArea(page, "phone");
      if (fromHome) await secretsArea(pro.page, "phone");
      const devices = (where: Page) =>
        settingsSection(where, "secrets").getByRole("region", {
          name: SECRETS_WORDS.devicesRegion,
        });
      const macRow = (where: Page) =>
        devices(where).locator("[data-secret-approval-device]").filter({ hasText: AIR });
      await request(
        macRow(fromHome ? pro.page : page).getByRole("button", {
          name: SECRETS_WORDS.stopApprovals,
          exact: true,
        }),
        SECRETS_WORDS.stopApprovals,
      );
      await expect(
        section.getByRole("button", { name: SECRET_DEVICE_WORDS.keep, exact: true }),
      ).toBeFocused();
      await pressKey(
        section
          .locator("[data-secret-question]")
          .getByRole("button", { name: SECRETS_WORDS.stopApprovals, exact: true }),
        "Enter",
      );
      await expect(macRow(page)).toHaveCount(0);
      expect((await homeView()).devices).toEqual([keptPhone]);
      expect(await remoteConfirmations()).toBe(3);
      expect(await localConfirmations()).toBe(localBefore);
    } finally {
      await air?.close();
      await pro.close();
    }
  });

async function openSecrets(page: Page) {
  await pressKey(page.getByRole("button", { name: "Settings", exact: true }), "Enter");
  await pressKey(
    page.getByRole("tablist").first().getByRole("tab", { name: "Secrets", exact: true }),
    "Enter",
  );
}
