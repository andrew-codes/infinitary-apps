import { expect, test } from "@playwright/test";
import { INTEGRATION_NOTICES } from "@shared/integrations";
import * as m from "../../src/shared/i18n/messages.generated";
import {
  type GoogleStandIn,
  OWN_CLIENT_ID,
  OWN_CLIENT_SECRET,
  SECOND_ACCOUNT,
  SECOND_CLIENT_ID,
  SECOND_CLIENT_SECRET,
  STAND_IN_ACCOUNT,
  startGoogleStandIn,
} from "../helpers/googleStandIn";
import { type LaunchedApp, SHORT_TICK } from "./launch";
import { launchSecrets } from "./secretsHarness";
import { settingsSection } from "./settings";
import { focusOn, pressKey, runFromSearch, typeInto } from "./windowKeys";

/**
 * INF-14501's approved plan, part 2 ("google-accounts"): "two Google rows
 * read and send as their own accounts; signing one out leaves the other
 * working", each account set up through its own client, and "Signing in
 * again as a different account never swaps the row; the app offers to add
 * it instead. Removing one account ... the confirm line says the other
 * accounts' saved content goes too."
 *
 * - Data: the stand-in Google (`tests/helpers/googleStandIn.ts`) as the
 *   run's Google, with no run client, as a released build; two people's
 *   Desktop client files as Google Cloud gives them.
 * - Completion signal: each row's account, the account and client Google
 *   issued each row's check key to, the offer's words, the remove confirm's
 *   words, and the view after the remove.
 * - Platform prerequisites: the hermetic launcher with disposable Secrets
 *   (`tests/e2e/secretsHarness.ts`); the system browser is a recorder, and
 *   the test follows the consent page itself the way a browser does.
 * - Shared resources: none; its own userData, HOME and stand-in Google.
 */

const NOTICE = (() => {
  const notice = INTEGRATION_NOTICES.google;
  if (!notice) throw new Error("Google shows a notice before its sign-in");
  return notice;
})();

/** The file Google Cloud gives for a Desktop app client, as it downloads it. */
const clientFile = (id: string, secret: string, project: string) =>
  JSON.stringify({
    installed: {
      client_id: id,
      project_id: project,
      auth_uri: "https://accounts.google.com/o/oauth2/auth",
      token_uri: "https://oauth2.googleapis.com/token",
      auth_provider_x509_cert_url: "https://www.googleapis.com/oauth2/v1/certs",
      client_secret: secret,
      redirect_uris: ["http://localhost"],
    },
  });

/** Someone who signs in on Google's page on a row that is not theirs. */
const THIRD_ACCOUNT = "cy.okafor@gmail.com";

let launched: LaunchedApp | undefined;
let google: GoogleStandIn | undefined;
test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
  await google?.close();
  google = undefined;
});

test("two Google accounts each sign in, call Google and sign out on their own row by keys", async () => {
  google = await startGoogleStandIn();
  const stand = google;
  launched = await launchSecrets({
    withMockProvider: true,
    env: { ...SHORT_TICK, INFINITARY_GOOGLE_URL: stand.base },
  });
  const { app, page } = launched;
  await app.evaluate(({ shell }) => {
    (globalThis as { googleOpened?: string[] }).googleOpened = [];
    shell.openExternal = async (url) => {
      (globalThis as { googleOpened?: string[] }).googleOpened?.push(url);
    };
  });
  const opened = () =>
    app.evaluate(() => (globalThis as { googleOpened?: string[] }).googleOpened ?? []);
  const view = () => page.evaluate(() => window.infinitary.integrations.list());
  const googleRows = async () =>
    (await view()).integrations
      .filter((row) => row.kind === "google")
      .map((row) => [row.id, row.account]);

  await runFromSearch(app, page, "settings.integrations");
  const tab = settingsSection(page, "integrations");
  const chip = tab.locator('[data-integration-add="google"] button');
  const setup = tab.locator('[data-integration-setup="google"]');
  const notice = tab.locator('[data-integration-notice="google"]');

  /** Sets up a client from its file by keys, accepts Google's notice, and follows the consent page as `account`. */
  const connect = async (file: string, account: string, client: string) => {
    await expect(setup).toBeFocused();
    const field = setup.getByLabel(m.integrationsGoogleSetupField(), { exact: true });
    await focusOn(field);
    await typeInto(field, file, { insert: true });
    await pressKey(field, "Enter");
    await expect(notice).toBeFocused();
    const before = (await opened()).length;
    await pressKey(notice.getByRole("button", { name: NOTICE.accept, exact: true }), "Enter");
    await expect.poll(async () => (await opened()).length).toBe(before + 1);
    const consent = new URL((await opened()).at(-1) ?? "");
    expect(consent.searchParams.get("client_id") === client).toBe(true);
    stand.knobs.account = account;
    await fetch(consent);
  };

  /** The account and client Google issued the keys of the calls since `from` to. */
  const callersSince = (from: number) => [
    ...new Set(
      stand
        .calls()
        .slice(from)
        .map((call) => {
          const grant = stand.grantOf(call.authorization?.replace(/^Bearer /, "") ?? "");
          return `${grant?.account} ${grant?.client}`;
        }),
    ),
  ];

  await test.step("the first account sets up its own client and signs in", async () => {
    await pressKey(chip, "Enter");
    await connect(
      clientFile(OWN_CLIENT_ID, OWN_CLIENT_SECRET, "ada-mail-assistant"),
      STAND_IN_ACCOUNT,
      OWN_CLIENT_ID,
    );
    await expect(tab.locator('[data-integration-row="google"]')).toContainText(STAND_IN_ACCOUNT);
  });

  let second = "";
  await test.step("Google stays offered, and a second account sets up its own client", async () => {
    await expect(chip).toBeVisible();
    await pressKey(chip, "Enter");
    await connect(
      clientFile(SECOND_CLIENT_ID, SECOND_CLIENT_SECRET, "bo-mail-assistant"),
      SECOND_ACCOUNT,
      SECOND_CLIENT_ID,
    );
    await expect.poll(googleRows).toEqual([
      ["google", STAND_IN_ACCOUNT],
      [expect.stringMatching(/^google-[a-z0-9]{8,40}$/), SECOND_ACCOUNT],
    ]);
    second = String((await googleRows())[1]?.[0]);
    await expect(tab.locator(`[data-integration-row="${second}"]`)).toContainText(SECOND_ACCOUNT);
  });

  await test.step("each row calls Google as its own account with its own client", async () => {
    let from = stand.calls().length;
    await page.evaluate((id) => window.infinitary.integrations.check(id), "google");
    expect(callersSince(from)).toEqual([`${STAND_IN_ACCOUNT} ${OWN_CLIENT_ID}`]);
    from = stand.calls().length;
    await page.evaluate((id) => window.infinitary.integrations.check(id), second);
    expect(callersSince(from)).toEqual([`${SECOND_ACCOUNT} ${SECOND_CLIENT_ID}`]);
  });

  await test.step("removing the second account asks first, and the first keeps working", async () => {
    const row = tab.locator(`[data-integration-row="${second}"]`);
    await pressKey(row.locator('button[aria-haspopup="menu"]'), "Enter");
    await pressKey(
      page.getByRole("menuitem", { name: m.settingsIntegrationsSignOutRemove(), exact: true }),
      "Enter",
    );
    const revokes = stand.revoked.length;
    const confirm = tab.locator(`[data-integration-remove="${second}"]`);
    await expect(confirm).toContainText(
      m.integrationsGoogleRemoveOthers({ account: SECOND_ACCOUNT }),
    );
    const cancel = confirm.getByRole("button", { name: m.integrationsGoogleRemoveCancel() });
    await expect(cancel).toBeFocused();
    await pressKey(
      confirm.getByRole("button", { name: m.settingsIntegrationsSignOutRemove(), exact: true }),
      "Enter",
    );
    await expect.poll(googleRows).toEqual([["google", STAND_IN_ACCOUNT]]);
    // Google is told to forget the removed account's sign-in alone.
    expect(stand.revoked.length).toBe(revokes + 1);
    const from = stand.calls().length;
    await page.evaluate((id) => window.infinitary.integrations.check(id), "google");
    expect(callersSince(from)).toEqual([`${STAND_IN_ACCOUNT} ${OWN_CLIENT_ID}`]);
    expect((await view()).integrations.find((each) => each.id === "google")?.health).toBe("ok");
  });
  await test.step("signing in again on a row as another account keeps the row and offers to add it", async () => {
    stand.revokeElsewhere();
    const row = tab.locator('[data-integration-row="google"]');
    await page.evaluate((id) => window.infinitary.integrations.check(id), "google");
    await expect(row).toHaveAttribute("data-integration-state", "needs_reauth");
    await pressKey(
      row.getByRole("button", { name: m.settingsIntegrationsSignInAgain(), exact: true }),
      "Enter",
    );
    await expect(notice).toBeFocused();
    const before = (await opened()).length;
    await pressKey(notice.getByRole("button", { name: NOTICE.accept, exact: true }), "Enter");
    await expect.poll(async () => (await opened()).length).toBe(before + 1);
    stand.knobs.account = THIRD_ACCOUNT;
    await fetch(new URL((await opened()).at(-1) ?? ""));
    const offer = tab.locator('[data-integration-other-account="google"]');
    await expect(offer).toContainText(
      m.integrationsGoogleOtherAccountLead({ account: THIRD_ACCOUNT, row: STAND_IN_ACCOUNT }),
    );
    expect((await googleRows())[0]).toEqual(["google", STAND_IN_ACCOUNT]);
    const add = offer.getByRole("button", {
      name: m.integrationsGoogleOtherAccountAdd({ account: THIRD_ACCOUNT }),
      exact: true,
    });
    // The button names the email, which is hidden on screen, so the first
    // Enter shows it and adds nothing; the next adds the account
    // (docs/private-details.md, "Showing a detail").
    await pressKey(add, "Enter");
    await expect(add).toBeFocused();
    await pressKey(add, "Enter");
    await expect(offer).toHaveCount(0);
    await expect.poll(googleRows).toEqual([
      ["google", STAND_IN_ACCOUNT],
      [expect.stringMatching(/^google-[a-z0-9]{8,40}$/), THIRD_ACCOUNT],
    ]);
  });
});
