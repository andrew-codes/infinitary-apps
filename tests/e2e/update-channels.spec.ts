import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { thisDeviceSystem } from "../../src/core/platform";
import {
  buildDownloadUrl,
  buildUpdateTarget,
  UPDATE_CHANNEL_MARKER,
  type UpdateTarget,
  upgradeCommandFor,
} from "../../src/core/update/updateChannels";
import { pillWords } from "../../src/renderer/src/devices/viewWords";
import * as m from "../../src/shared/i18n/messages.generated";
import { PROTOCOL_MAJORS_BEHIND, PROTOCOL_VERSION } from "../../src/shared/ipc";
import type { UpdateChannel, UpdateStatus } from "../../src/shared/update";
import {
  UPDATE_NOTICES,
  UPDATE_PROBLEMS,
  UPDATE_STEP_WORDS,
  UPDATE_WORDS,
} from "../../src/shared/updateWords";
import { scratchDir } from "../helpers/scratchDirs";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow, within } from "./layout";
import { heroShot, regionShot } from "./pictures";
import { promptInput } from "./prompt";
import { joinByLink } from "./replacedPage";
import { writeInstallerMarker } from "./savedDataFixtures";
import { pressKey, runFromSearch } from "./windowKeys";

/**
 * Channel-aware update notices (docs/alpha.md "Update channels"): the
 * installer's remembered subscription in the data root chooses which
 * published target an installation is offered, and with it the cask the
 * upgrade command names. Each journey runs the real app against a stand-in
 * of the public tap whose targets come from the producer the release
 * writer uses (`buildUpdateTarget`). An app controlling Firstmate on
 * another Mac follows that Mac's version and chooses its channel (docs/view.md).
 */

const artifacts = () => test.info().outputPath("update-channels");

type Reply = { status: number; body?: unknown };

/** The public tap as the update reader sees it: the targets file and the legacy release list. */
type Tap = {
  reply: { targets: Reply; releases: Reply; builds: Reply };
  env: Record<string, string>;
  close: () => Promise<void>;
};

async function startTap(): Promise<Tap> {
  const reply: Tap["reply"] = {
    targets: { status: 404 },
    releases: { status: 200, body: [] },
    builds: { status: 404 },
  };
  const server = createServer((request, response) => {
    const path = request.url ?? "";
    const answer =
      path === "/targets"
        ? reply.targets
        : path === "/releases"
          ? reply.releases
          : path === "/builds"
            ? reply.builds
            : { status: 404 };
    response.writeHead(answer.status, { "content-type": "application/json" });
    response.end(
      typeof answer.body === "string" ? answer.body : JSON.stringify(answer.body ?? null),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    reply,
    env: {
      INFINITARY_SIMULATE_UPDATE: "0",
      INFINITARY_UPDATE_TARGETS_URL: `${base}/targets`,
      INFINITARY_UPDATE_RELEASES_URL: `${base}/releases`,
      INFINITARY_UPDATE_BUILDS_URL: `${base}/builds`,
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function target(version: string): UpdateTarget {
  return buildUpdateTarget({
    version,
    assetName: `Infinitary-${version}-universal.zip`,
    sha256: "5".repeat(64),
    sourceCommit: "7".repeat(40),
  });
}

function published(entries: Partial<Record<UpdateChannel, UpdateTarget>>): Reply {
  return { status: 200, body: { schemaVersion: 1, targets: entries } };
}

let tap: Tap | undefined;
let running: LaunchedApp | undefined;

test.afterEach(async () => {
  await running?.close();
  running = undefined;
  await tap?.close();
  tap = undefined;
});

/** The installed app at `version`, on a throwaway data root and HOME. */
async function launchInstalled(
  userDataDir: string,
  version: string,
  env: Record<string, string> = {},
): Promise<LaunchedApp> {
  if (!tap) throw new Error("start the tap first");
  await running?.close();
  const homeDir = scratchDir("fm-update-home-");
  running = await launchApp({
    userDataDir,
    homeDir,
    env: {
      ...tap.env,
      INFINITARY_UPDATE_CURRENT_VERSION: version,
      CFFIXED_USER_HOME: homeDir,
      ...env,
    },
  });
  await recordOpenedPages(running);
  return running;
}

/** The system browser, replaced by a recorder: nothing here opens a page. */
function recordOpenedPages(launched: LaunchedApp): Promise<void> {
  return launched.app.evaluate(({ shell }) => {
    const opened: string[] = [];
    (globalThis as { __fmOpened?: string[] }).__fmOpened = opened;
    shell.openExternal = async (url: string) => {
      opened.push(url);
    };
  });
}

function updateStatus(page: Page): Promise<UpdateStatus> {
  return page.evaluate(() => window.infinitary.update.status());
}

/**
 * The indicator offers `version` on `channel` to an app running `installed`:
 * the panel names the channel, the offered and the installed versions, shows
 * that channel's cask command and opens the target's release page.
 */
async function expectOffer(
  launched: LaunchedApp,
  offer: { version: string; installed: string; channel: UpdateChannel; picture: string },
): Promise<void> {
  const { page, app } = launched;
  expect(await updateStatus(page)).toMatchObject({
    currentVersion: offer.installed,
    channel: offer.channel,
    latestVersion: offer.version,
    updateAvailable: true,
    releaseUrl: target(offer.version).releaseUrl,
    upgradeCommand: upgradeCommandFor(offer.channel),
  });
  const indicator = page.getByRole("button", { name: `Update available: ${offer.version}` });
  await expect(indicator).toBeVisible();
  await indicator.click();
  const panel = page.locator("[data-update-channel]");
  await expect(panel).toHaveAttribute("data-update-channel", offer.channel);
  await expect(panel.locator("[data-update-line]")).toContainText(offer.version);
  await expect(panel.locator("[data-update-installed]")).toContainText(offer.installed);
  await expect(panel.getByText(upgradeCommandFor(offer.channel), { exact: true })).toBeVisible();
  // The top bar's right end, with the indicator and the open panel.
  const box = await panel.boundingBox();
  const pageWidth = await page.evaluate(() => window.innerWidth);
  if (box) {
    mkdirSync(artifacts(), { recursive: true });
    const left = Math.max(0, box.x - 120);
    await page.screenshot({
      path: `${artifacts()}/${offer.picture}.png`,
      clip: { x: left, y: 0, width: pageWidth - left, height: box.y + box.height + 16 },
    });
  }
  // INF-3405, the captain's direction B: the offered version is the link to its release page.
  await panel.getByRole("button", { name: offer.version, exact: true }).click();
  await expect
    .poll(() => app.evaluate(() => (globalThis as { __fmOpened?: string[] }).__fmOpened ?? []))
    .toEqual([target(offer.version).releaseUrl]);
}

async function expectNoOffer(page: Page, expected: Partial<UpdateStatus>): Promise<void> {
  expect(await updateStatus(page)).toMatchObject({ ...expected, updateAvailable: false });
  await expect(page.getByRole("button", { name: /Update available/ })).toHaveCount(0);
}

test("an alpha installation is offered alpha.10 over alpha.2 with the alpha cask", async () => {
  tap = await startTap();
  tap.reply.targets = published({ stable: target("0.1.24"), alpha: target("0.1.25-alpha.10") });
  const userDataDir = scratchDir("fm-update-alpha-");
  writeInstallerMarker(userDataDir, "alpha");
  const launched = await launchInstalled(userDataDir, "0.1.25-alpha.2");
  await expectOffer(launched, {
    version: "0.1.25-alpha.10",
    installed: "0.1.25-alpha.2",
    channel: "alpha",
    picture: "alpha-next",
  });
});

// INF-14651's plan, the captain's "updating the first mate instance is the happy path": this
// computer follows the first mate's computer and offers no update of its own, so one that cannot
// catch up by itself says why in the notice, across the version split that leaves it reading only.
test("a Mac controlling a newer Firstmate on another Mac says it cannot catch up by itself", async () => {
  tap = await startTap();
  // The Mac where Firstmate lives runs this build's own version, the newest published: its device
  // list keeps what an app says of catching up with that version alone, and takes no stand-in.
  const { version } = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
  tap.reply.targets = published({ stable: target(version) });
  // It speaks a contract major that broke views, beyond the window this Mac's own contract is
  // answered in (docs/contract.md).
  const newerMajor = Number(PROTOCOL_VERSION.split(".")[0]) + PROTOCOL_MAJORS_BEHIND + 1;
  const pro = await launchApp({
    withMockProvider: true,
    env: {
      ...tap.env,
      INFINITARY_DEVICE_NAME: "MacBook Pro",
      INFINITARY_CONTRACT_VERSION: `${newerMajor}.0.0`,
      // A major that broke views moves the floor to itself (docs/contract.md).
      INFINITARY_VIEW_FLOOR: `${newerMajor}`,
      // A major folds the names before it in, so its home lists none of them.
      INFINITARY_CONTRACT_CHANGES_WITHOUT: "home-update,home-update-check,app-follows-home",
    },
  });
  let air: LaunchedApp | undefined;
  try {
    const invite = await pro.page.evaluate(() => window.infinitary.devices.invite({ kind: "mac" }));
    air = await launchApp({
      env: {
        ...tap.env,
        INFINITARY_DEVICE_NAME: "MacBook Air",
        INFINITARY_UPDATE_CURRENT_VERSION: "0.0.1",
      },
    });
    await recordOpenedPages(air);
    await joinByLink(air.page, invite.link);
    // It reads, and names this Mac as the one to update before buttons come back; a home on a
    // newer major still hears this Mac's plain words (INF-4012 piece 2, docs/contract.md).
    const pill = pillWords({
      role: "view",
      name: "MacBook Pro",
      address: "127.0.0.1",
      joinedAt: 0,
      contact: "in-reach",
      readOnly: "newer-there",
      messagesWhileReading: true,
      heardAt: null,
      caughtUp: 0,
    });
    await expect(air.page.locator('[data-view-pill="newer-there"]')).toContainText(pill ?? "");
    // INF-4012 piece 2: the message box stays on, and plain words reach the first mate there. A home
    // from major 16 on says it hears them by its version; an older one does not, so this pair owns the proof.
    const words = "Merge the harbour fix";
    await promptInput(air.page).fill(words);
    await air.page.keyboard.press("Enter");
    await expect
      .poll(
        async () => (await pro.page.evaluate(() => window.infinitary.conversation.lastTurn()))?.you,
      )
      .toBe(words);
    await expect(promptInput(air.page)).toHaveValue("");
    await air.page.getByRole("button", { name: m.shellUpdateAvailable({ version }) }).click();
    const notice = air.page.locator("[data-home-update-notice]");
    await expect(notice).toContainText("MacBook Air");
    await expect(notice).toContainText(
      `${m.settingsHomeFollowerCannot()} ${m.devicesAppWhyInstallation({ version })}`,
    );
    await regionShot(notice, `${artifacts()}/view-newer-there.png`);
    await expectNoOffer(pro.page, { currentVersion: version });
  } finally {
    await air?.close();
    await pro.close();
  }
});

// INF-2073, the captain's direction A: Check for updates on a copy that reads the targets file
// (Homebrew, Linux and runs from source), past the 4-hour saved answer.
// INF-2670, the captain's answers: the up-to-date line says when it checked, and the command
// shows in the Version row with Copy command, as in the notice.
// INF-3405, the captain's direction B: Check for updates stays beside Copy command.
test("Check for updates reads the targets file again within four hours, and says when it cannot", async () => {
  tap = await startTap();
  tap.reply.targets = published({ stable: target("0.1.30") });
  const userDataDir = scratchDir("fm-update-check-");
  writeInstallerMarker(userDataDir, "stable");
  const { app, page } = await launchInstalled(userDataDir, "0.1.30");
  await runFromSearch(app, page, "updates.check");
  const version = page.locator('[data-setting="version"]');
  const button = version.getByRole("button", { name: UPDATE_WORDS.check, exact: true });
  const line = version.locator("[data-update-line]");
  await expect(line).toHaveText(`${UPDATE_NOTICES.latest("stable")} ${m.updateCheckedNow()}`);
  await expect(button).toBeFocused();
  // INF-2917, the captain: the button "being vertically centered looks really odd", so it sits
  // at the section's top right, above the update line, which runs to the same right edge.
  const [buttonBox, lineBox] = await Promise.all([button.boundingBox(), line.boundingBox()]);
  if (!buttonBox || !lineBox) throw new Error("the Version row is not drawn");
  expect(buttonBox.y + buttonBox.height).toBeLessThanOrEqual(lineBox.y);
  // The line spans the button's columns too: the text runs the row's full width.
  expect(within({ ...lineBox, x: buttonBox.x, width: buttonBox.width }, lineBox)).toEqual([]);
  // Published since: the saved answer holds, and a press reads the file now.
  tap.reply.targets = published({ stable: target("0.1.31") });
  expect(await updateStatus(page)).toMatchObject({ updateAvailable: false });
  await pressKey(button, "Enter");
  await expect(line).toHaveText(new RegExp(UPDATE_NOTICES.available("0.1.31")));
  await expect(page.getByRole("button", { name: "Update available: 0.1.31" })).toBeVisible();
  await expect(version.getByText(upgradeCommandFor("stable"), { exact: true })).toBeVisible();
  await expect(version.getByRole("button", { name: UPDATE_WORDS.copy })).toBeVisible();
  await expect(button).toBeVisible();
  await pressKey(page.getByRole("button", { name: "Update available: 0.1.31" }), "Enter");
  await expect(
    page.locator("[data-update-channel]").getByText(upgradeCommandFor("stable"), { exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  // INF-3405, the captain's direction B: a refused read says so and keeps the version it found,
  // beside Check for updates and Copy command; it never says the copy is up to date.
  tap.reply.targets = { status: 500 };
  await runFromSearch(app, page, "updates.check");
  await expect(line).toHaveText(
    `${UPDATE_PROBLEMS.checkFailed} ${UPDATE_NOTICES.stillAvailable("0.1.31")} ${UPDATE_STEP_WORDS.command}`,
  );
  await expect(button).toBeFocused();
  await expect(version.getByRole("button", { name: UPDATE_WORDS.copy })).toBeVisible();
  await expect(page.getByRole("button", { name: "Update available: 0.1.31" })).toBeVisible();
});

/** The builds file's entry for a version with a deb for this computer's chip. */
function debBuild(version: string) {
  const release = target(version);
  const chip = thisDeviceSystem("linux").chip ?? process.arch;
  return {
    version,
    releaseUrl: release.releaseUrl,
    sourceCommit: release.sourceCommit,
    systems: {
      linux: {
        [chip]: {
          deb: {
            url: buildDownloadUrl(version, `infinitary-${version}-linux-amd64.deb`),
            sha256: "b".repeat(64),
          },
        },
      },
    },
  };
}

// INF-8407: a copy installed from the old alpha downloads page reads as Alpha,
// and outside a Mac it had no way to choose Stable. A deb copy stands in for
// Windows and Linux copies here: both take the same Update channel row.
test("a deb copy on an old alpha chooses Stable in Settings and is offered the stable release", async () => {
  test.skip(process.platform !== "linux", "a deb copy is a Linux installation");
  tap = await startTap();
  tap.reply.builds = {
    status: 200,
    body: {
      schemaVersion: 1,
      channels: { stable: debBuild("0.8.13"), alpha: debBuild("0.8.14-alpha.106") },
    },
  };
  const userDataDir = scratchDir("fm-update-deb-");
  const { app, page } = await launchInstalled(userDataDir, "0.8.9-alpha.42", {
    INFINITARY_UPDATE_LINUX_PACKAGE: "deb",
  });
  await resizeWindow(app, page, { width: 1280, height: 800 });
  await runFromSearch(app, page, "updates.check");
  const version = page.locator('[data-setting="version"]');
  await expect(version.locator("[data-update-line]")).toContainText(
    UPDATE_NOTICES.available("0.8.14-alpha.106"),
  );
  const choice = page.getByRole("radiogroup", { name: UPDATE_WORDS.channel });
  await expect(choice.getByRole("radio", { name: "Alpha", exact: true })).toBeChecked();
  await pressKey(choice.getByRole("radio", { name: "Alpha", exact: true }), "ArrowLeft");
  await expect(choice.getByRole("radio", { name: "Stable", exact: true })).toBeChecked();
  await expect(version.locator("[data-update-line]")).toContainText(
    UPDATE_NOTICES.available("0.8.13"),
  );
  expect(await updateStatus(page)).toMatchObject({
    channel: "stable",
    channelChoice: true,
    latestVersion: "0.8.13",
    updateAvailable: true,
  });
  if (test.info().repeatEachIndex === 0 && test.info().retry === 0) {
    const evidence = test.info().outputPath("evidence");
    const row = page.locator('[data-setting="update-channel"]');
    await regionShot(row, `${evidence}/deb-update-channel.png`);
    // A run from source shows the dev-only local model section above Version, which a
    // packaged copy never draws; the release note's picture shows what a person sees.
    await page.locator("[data-local-seat]").evaluateAll((sections) => {
      for (const section of sections) (section as HTMLElement).style.display = "none";
    });
    await heroShot(app, page, {
      region: row,
      anchors: [version],
      name: "update-channel-on-windows-and-linux",
      dir: evidence,
    });
  }
  // The choice is saved: the copy started again follows Stable.
  const again = await launchInstalled(userDataDir, "0.8.9-alpha.42", {
    INFINITARY_UPDATE_LINUX_PACKAGE: "deb",
  });
  await expect
    .poll(() => updateStatus(again.page))
    .toMatchObject({ channel: "stable", latestVersion: "0.8.13" });
});

// INF-8407: the reported PC was a window controlling Infinitary on another computer, and could
// not choose Stable there. INF-14651's plan, which the captain approved: every computer follows
// the first mate's computer, so that window's Update channel row sets that computer's channel.
test("a window controlling another computer chooses that computer's channel", async () => {
  test.skip(process.platform !== "linux", "a deb copy is a Linux installation");
  tap = await startTap();
  tap.reply.builds = {
    status: 200,
    body: {
      schemaVersion: 1,
      channels: { stable: debBuild("0.8.13"), alpha: debBuild("0.8.14-alpha.106") },
    },
  };
  const installed = {
    ...tap.env,
    INFINITARY_UPDATE_CURRENT_VERSION: "0.8.9-alpha.42",
    INFINITARY_UPDATE_LINUX_PACKAGE: "deb",
  };
  const homeData = scratchDir("fm-update-view-home-");
  const home = await launchApp({
    userDataDir: homeData,
    env: { ...installed, INFINITARY_DEVICE_NAME: "Home computer" },
  });
  let view: LaunchedApp | undefined;
  try {
    const invite = await home.page.evaluate(() =>
      window.infinitary.devices.invite({ kind: "mac" }),
    );
    const viewData = scratchDir("fm-update-view-");
    view = await launchApp({
      userDataDir: viewData,
      env: { ...installed, INFINITARY_DEVICE_NAME: "Linux PC" },
    });
    await joinByLink(view.page, invite.link);
    await expect(view.page.locator("[data-remote-control]")).toHaveAttribute(
      "data-remote-control",
      "in-reach",
    );
    const { app, page } = view;
    await runFromSearch(app, page, "updates.check");
    const row = page.locator('[data-setting="update-channel"]');
    await expect(row).toContainText(m.settingsUpdateChannelFollowsHome({ name: "Home computer" }));
    const choice = page.getByRole("radiogroup", { name: UPDATE_WORDS.channel });
    await pressKey(choice.getByRole("radio", { name: "Alpha", exact: true }), "ArrowLeft");
    await expect(choice.getByRole("radio", { name: "Stable", exact: true })).toBeChecked();
    await expect
      .poll(() => updateStatus(home.page))
      .toMatchObject({ channel: "stable", latestVersion: "0.8.13" });
    expect(JSON.parse(readFileSync(join(homeData, UPDATE_CHANNEL_MARKER), "utf8"))).toEqual({
      schemaVersion: 1,
      channel: "stable",
    });
    // This computer's own copy keeps the channel it had.
    expect(existsSync(join(viewData, UPDATE_CHANNEL_MARKER))).toBe(false);
    expect(await updateStatus(page)).toMatchObject({ channel: "alpha" });
    if (test.info().repeatEachIndex === 0 && test.info().retry === 0)
      await regionShot(row, `${test.info().outputPath("evidence")}/view-update-channel.png`);
  } finally {
    await view?.close();
    await home.close();
  }
});
