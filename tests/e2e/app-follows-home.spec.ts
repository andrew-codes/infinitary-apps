import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { openDevices, selectDevice } from "./deviceFixtures";
import { type LaunchedApp, launchApp } from "./launch";
import { startMockProvider } from "./mockProvider";
import { heroShot, regionShot } from "./pictures";
import { promptInput } from "./prompt";
import { joinByLink } from "./replacedPage";
import { showCard, shownCard } from "./stack";
import { runFromSearch, someoneAtWindow } from "./windowKeys";

/**
 * An app open on another computer follows the version of the computer it
 * controls (docs/view.md, "Following the home's version"; docs/devices.md,
 * "Updating the app open there"). The captain asked that it update "by
 * itself" to "the home's version" while nobody uses it, and that "a manual
 * update flow in the devices view" stays, which starts the update at once
 * and the restart once words typed there are no longer unsent ("start the
 * update now; restart after the draft is resolved"). Data: two throwaway data folders;
 * the app's older version stood in (`INFINITARY_UPDATE_CURRENT_VERSION`) and
 * its update stood in (`INFINITARY_MAC_UPDATE_STAND_IN`,
 * src/main/host/macUpdateStandIn.ts), so nothing is downloaded or replaced
 * and its install never answers, as a release quitting to start again would
 * not. The first mate's computer runs this build's version. A window here
 * is never in front unless a test says it came there, so otherwise only
 * words not yet sent keep the app in use.
 */

const HOME = "Mac mini";
const VIEW = "MacBook Air";
/** A second computer controlling the home, on the home's version. */
const OTHER_VIEW = "MacBook Pro";
const OLDER = "0.0.1";

/**
 * The app open on the other computer: older, and its update stood in unless
 * it cannot follow. Its stand-in installer writes each version that reached
 * it into `installs`.
 */
function viewEnv(installs: string | null, failedDownloads = 0): Record<string, string> {
  return {
    INFINITARY_DEVICE_NAME: VIEW,
    INFINITARY_UPDATE_CURRENT_VERSION: OLDER,
    ...(installs
      ? {
          INFINITARY_MAC_UPDATE_STAND_IN: OLDER,
          INFINITARY_MAC_UPDATE_STAND_IN_INSTALLS: installs,
          INFINITARY_MAC_UPDATE_STAND_IN_FAILS: String(failedDownloads),
        }
      : {}),
  };
}

/** The app on the other computer, joined as a view of the computer whose window makes the link. */
async function viewJoining(
  home: LaunchedApp,
  installs: string | null,
  failedDownloads = 0,
  env = viewEnv(installs, failedDownloads),
): Promise<LaunchedApp> {
  const invite = await home.page.evaluate(() => window.infinitary.devices.invite({ kind: "mac" }));
  const view = await launchApp({
    userDataDir: scratchDir("infinitary-app-follows-view-"),
    env,
  });
  await joinByLink(view.page, invite.link);
  await expect(view.page.locator("[data-remote-control]")).toHaveAttribute(
    "data-remote-control",
    "in-reach",
  );
  return view;
}

/** The home's Settings -> Devices row of the computer the app is open on. */
async function viewRow(home: LaunchedApp): Promise<Locator> {
  const id = await home.page.evaluate(
    async (name) =>
      (await window.infinitary.devices.list()).find((device) => device.name === name)?.id,
    VIEW,
  );
  expect(id).toBeTruthy();
  await openDevices(home.page);
  return selectDevice(home.page, id as string);
}

/** The row's notice under the app's version says the step it is at, beside Update app while offered. */
async function step(row: Locator, said: string, words: string): Promise<void> {
  const notice = row.locator("[data-device-app-follow]");
  await expect(notice).toHaveAttribute("data-device-app-follow", said, { timeout: 60_000 });
  await expect(notice.locator("[data-notice-text]")).toHaveText(words);
}

/** Each version that reached the app's own installer, once its last check passed. */
const installed = (installs: string): string[] =>
  existsSync(installs) ? readFileSync(installs, "utf8").split("\n").filter(Boolean) : [];

/**
 * The app's own installer got the first mate's computer's exact version, as
 * many times as the app started again on it so far.
 */
async function installing(installs: string, version: string, times: number): Promise<void> {
  await expect
    .poll(() => installed(installs), { timeout: 60_000 })
    .toEqual(Array.from({ length: times }, () => version));
}

/** Moves the focus by Tab alone until it rests on `target`, as a person reaches it. */
async function tabTo(page: Page, target: Locator): Promise<void> {
  for (let presses = 0; presses < 40; presses++) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error("Tab never reached the control");
}

/** Words typed here and not sent, while the first mate's computer is away. */
async function wordsLeft(page: Page): Promise<void> {
  const input = promptInput(page);
  await input.fill("check the harbour lights");
  await expect(input).toHaveValue("check the harbour lights");
}

const evidence = () =>
  test.info().repeatEachIndex === 0 ? process.env.INFINITARY_TASK_EVIDENCE_DIR : undefined;

test("an app on another computer gets the first mate's computer's version by itself while nobody uses it, and Update app on its row starts it again once its words are no longer unsent", async () => {
  test.setTimeout(300_000);
  const opened: LaunchedApp[] = [];
  const provider = await startMockProvider();
  try {
    const homeDir = scratchDir("infinitary-app-follows-home-");
    // A first mate signed in, so the words typed there can be cleared.
    const homeAgain = () =>
      launchApp({
        userDataDir: homeDir,
        reuseMockProvider: provider,
        env: { INFINITARY_DEVICE_NAME: HOME },
      });
    let home = await homeAgain();
    opened.push(home);
    const version = await home.page.evaluate(
      async () => (await window.infinitary.update.status()).currentVersion,
    );
    const installs = join(scratchDir("infinitary-app-follows-installs-"), "installs");
    let view = await viewJoining(home, installs);
    opened.push(view);

    // Nobody uses the app: it gets the version and starts again on it by itself.
    let row = await viewRow(home);
    await step(row, "restarting", m.devicesAppRestarting({ version }));
    await installing(installs, version, 1);
    await regionShot(row, test.info().outputPath("by-itself.png"));

    // Someone left words unsent there: it waits, and starts again once they are gone.
    const viewDir = view.userDataDir;
    await view.close();
    await home.close();
    view = await launchApp({ userDataDir: viewDir, env: viewEnv(installs) });
    opened.push(view);
    await wordsLeft(view.page);
    home = await homeAgain();
    opened.push(home);
    row = await viewRow(home);
    await step(row, "waiting", m.devicesAppWaiting({ version }));
    // Ready, and nothing reaches the installer while the words wait there.
    expect(installed(installs)).toEqual([version]);
    // INF-14651's plan: the first mate's computer's update names this app as a computer that
    // follows it, at the same step, marked as the window that asked.
    await expect
      .poll(async () =>
        (await view.page.evaluate(() => window.infinitary.update.home.status())).followers?.find(
          (follower) => follower.asker,
        ),
      )
      .toMatchObject({ name: VIEW, step: "waiting", version: OLDER });
    const update = row.getByRole("button", { name: m.devicesUpdateAppNamed({ device: VIEW }) });
    await expect(update).toHaveText(m.devicesUpdateApp());
    await regionShot(row, test.info().outputPath("waiting.png"));
    const kept = evidence();
    if (kept) {
      await regionShot(row, join(kept, "app-waiting-row.png"));
      await heroShot(home.app, home.page, { region: row, name: "app-follows-home" });
    }
    await promptInput(view.page).fill("");
    await step(row, "restarting", m.devicesAppRestarting({ version }));
    await installing(installs, version, 2);

    // Someone at its window, words unsent again: nobody-uses-it can no longer start it, so
    // only Update app on the row, by keys, does - keeping the words, and once they are gone.
    await view.close();
    await home.close();
    view = await launchApp({ userDataDir: viewDir, env: viewEnv(installs) });
    opened.push(view);
    await someoneAtWindow(view.app, view.page);
    await wordsLeft(view.page);
    home = await homeAgain();
    opened.push(home);
    row = await viewRow(home);
    await step(row, "waiting", m.devicesAppWaiting({ version }));
    await tabTo(
      home.page,
      row.getByRole("button", { name: m.devicesUpdateAppNamed({ device: VIEW }) }),
    );
    await home.page.keyboard.press("Enter");
    // The press reached the app: the row says it now waits only for the words typed there.
    await step(row, "waiting", m.devicesAppWaitingWords({ version }));
    // The words there were never sent anywhere: they wait in its composer, and the app with them.
    await expect(promptInput(view.page)).toHaveValue("check the harbour lights");
    expect(installed(installs)).toEqual([version, version]);
    if (kept) await regionShot(row, join(kept, "app-waiting-words-row.png"));
    await promptInput(view.page).fill("");
    await step(row, "restarting", m.devicesAppRestarting({ version }));
    await installing(installs, version, 3);
    if (kept) await regionShot(row, join(kept, "app-update-pressed-row.png"));
  } finally {
    for (const app of opened.reverse()) await app.close().catch(() => {});
    await provider.close();
  }
});

// The captain's "why would it not go through by itself? ... we need to do a durable fix so all
// users and future updates will go smoothly": one download that stopped partway raised the card.
test("an app on another computer whose download stopped tries again by itself and starts on the version with no card", async () => {
  test.setTimeout(180_000);
  const opened: LaunchedApp[] = [];
  try {
    const home = await launchApp({
      userDataDir: scratchDir("infinitary-app-follows-again-"),
      env: { INFINITARY_DEVICE_NAME: HOME },
    });
    opened.push(home);
    const version = await home.page.evaluate(
      async () => (await window.infinitary.update.status()).currentVersion,
    );
    const installs = join(scratchDir("infinitary-app-follows-again-installs-"), "installs");
    const view = await viewJoining(home, installs, 1);
    opened.push(view);

    const card = m.devicesAppCardTitle({ device: VIEW });
    const titles = () =>
      home.page.evaluate(async () =>
        (await window.infinitary.cards.list()).map((shown) => shown.title),
      );
    const row = await viewRow(home);
    // Its first download stops partway: the app's own updater says so, while its row still
    // says it gets the version by itself and no card asks for it.
    await expect
      .poll(async () => (await view.page.evaluate(() => window.infinitary.update.status())).phase, {
        timeout: 60_000,
      })
      .toBe("error");
    await step(row, "getting", m.devicesAppGetting({ version, percent: "0" }));
    expect(await titles()).not.toContain(card);
    const kept = evidence();
    if (kept) await regionShot(row, join(kept, "app-tries-again-row.png"));
    // The next try gets it, and nobody uses the app there: it starts again on it.
    await step(row, "restarting", m.devicesAppRestarting({ version }));
    await installing(installs, version, 1);
    expect(await titles()).not.toContain(card);
    if (kept) await regionShot(row, join(kept, "app-tries-again-restarting-row.png"));
  } finally {
    for (const app of opened.reverse()) await app.close().catch(() => {});
  }
});

// INF-14651's plan, the captain's pick "A row for every computer, with its version and progress":
// "you watch each one catch up without leaving General", on the first mate's own window and on a
// window that controls it.
test("a computer's row in General moves from getting the version to the same version while General stays open", async () => {
  test.setTimeout(300_000);
  const opened: LaunchedApp[] = [];
  try {
    const home = await launchApp({
      userDataDir: scratchDir("infinitary-app-follows-rows-"),
      withMockProvider: true,
      env: { INFINITARY_DEVICE_NAME: HOME },
    });
    opened.push(home);
    const other = await viewJoining(home, null, 0, { INFINITARY_DEVICE_NAME: OTHER_VIEW });
    opened.push(other);
    const watching = [
      { name: "home", page: home.page },
      { name: "controlling", page: other.page },
    ];
    for (const { app, page } of [home, other]) {
      await runFromSearch(app, page, "settings.open");
      await page.getByRole("tab", { name: "General", exact: true }).click();
    }
    const kept = evidence();
    const rowsSay = async (said: string) => {
      for (const { name, page } of watching) {
        const followers = page.locator("[data-home-followers]");
        await expect(
          followers.locator("[data-home-follower]").filter({ hasText: VIEW }),
        ).toHaveAttribute("data-home-follower", said, { timeout: 60_000 });
        if (kept) await regionShot(followers, join(kept, `rows-${name}-${said}.png`));
      }
    };

    // Its first download stops partway, so it is still getting the version while words are typed.
    const installs = join(scratchDir("infinitary-app-follows-rows-installs-"), "installs");
    const view = await viewJoining(home, installs, 1);
    opened.push(view);
    await rowsSay("getting");
    await wordsLeft(view.page);
    await rowsSay("waiting");
    await promptInput(view.page).fill("");
    await rowsSay("restarting");
    // The stand-in replaces nothing, so the app is started again on the home's version here.
    const viewDir = view.userDataDir;
    await view.close();
    opened.push(await launchApp({ userDataDir: viewDir, env: { INFINITARY_DEVICE_NAME: VIEW } }));
    await rowsSay("same");
  } finally {
    for (const app of opened.reverse()) await app.close().catch(() => {});
  }
});

test("an app on another computer that cannot update by itself says why on its row and on a card", async () => {
  test.setTimeout(180_000);
  const opened: LaunchedApp[] = [];
  try {
    const home = await launchApp({
      userDataDir: scratchDir("infinitary-app-follows-cannot-"),
      env: { INFINITARY_DEVICE_NAME: HOME },
    });
    opened.push(home);
    const version = await home.page.evaluate(
      async () => (await window.infinitary.update.status()).currentVersion,
    );
    const view = await viewJoining(home, null);
    opened.push(view);

    const row = await viewRow(home);
    const notice = row.locator("[data-device-app-follow]");
    await expect(notice).toHaveAttribute("data-device-app-follow", "cannot", { timeout: 60_000 });
    await expect(notice.locator("[data-notice-text]")).toHaveText(
      `${m.devicesAppCannot({ version })} ${m.devicesAppWhyInstallation({ version })}`,
    );
    await expect(notice).toHaveAttribute("data-tone", "warn");
    await expect(
      row.getByRole("button", { name: m.devicesUpdateAppNamed({ device: VIEW }) }),
    ).toHaveCount(0);
    const kept = evidence();
    if (kept) await regionShot(row, join(kept, "app-cannot-row.png"));

    // The first mate's computer raises the card that says it is updated there.
    await home.page.getByRole("button", { name: "Back", exact: true }).click();
    const title = m.devicesAppCardTitle({ device: VIEW });
    await showCard(home.page, title);
    const card = shownCard(home.page, title);
    await expect(card.getByRole("button", { name: m.devicesAppCardGotIt() })).toBeVisible();
    if (kept) await regionShot(card, join(kept, "app-cannot-card.png"));
  } finally {
    for (const app of opened.reverse()) await app.close().catch(() => {});
  }
});
