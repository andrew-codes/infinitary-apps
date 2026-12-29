import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { startConnection } from "../../src/core/connection/connection";
import { claimLink } from "../../src/core/devices/dial";
import { JoinedHome } from "../../src/core/devices/joinedHome";
import { DevicePairing } from "../../src/core/devices/pairing";
import { CoreEventBus } from "../../src/core/events";
import { JOINING_STEPS_FILE, JoinHeldError } from "../../src/core/homeMove/joinHere";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { RUN_WORDS } from "../../src/main/runCommand";
import { fileSizeWords } from "../../src/shared/attachments";
import * as m from "../../src/shared/i18n/messages.generated";
import { CODEX_PROVIDER_ID } from "../../src/shared/providers";
import { placedTaskFolders } from "../../src/shared/work";
import { claimedPort } from "../helpers/claimedPort";
import { scratchDir } from "../helpers/scratchDirs";
import { forwardSocket } from "../helpers/socketForward";
import { seedAccountRegistry, seedAccountRoot, seedAccountStore } from "./accountFixtures";
import { endCommands, run, runEnv } from "./commandRun";
import { BUILDER, openDevices, selectDevice } from "./deviceFixtures";
import { leaveSettings } from "./handoverCards";
import { appVersion, MACBOOK } from "./homeMoveFixtures";
import { seedKeptFiles } from "./keptFilesFixtures";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { regionShot } from "./pictures";
import { feedLineOf } from "./rails";
import { launchSecrets, type SecretsJourneyGlobal } from "./secretsHarness";
import { settingRow } from "./settings";
import { seedJoinFailed, seedJoinHeld } from "./workFixtures";

// INF-13043 (INF-13035's approved plan, part 2): a first mate a move put beside its own computer's
// work service, before moves took that work over, is two devices with two sets of sign-ins. The
// captain's ruling is that it is one computer, running the first mate and its crewmates with one set
// of sign-ins, so the first start on a version that takes work over joins that work into the first
// mate (docs/devices.md, "Work a move left beside the first mate"). The service's run has already
// ended here, as its paused background start leaves it; the socket forward stands in for SSH.
const CODEX_ACCOUNT = "acct-codex-service";
const TASK = "4e05f6a2";
const DAY = 24 * 60 * 60 * 1000;
/** What each closed task whose working files the person chose to keep left on this computer. */
const KEPT_BYTES = 6_000;
/** An earlier join's folder of what it set aside. */
const JOINED_BEFORE = "joined-1797280290473";

/** A first mate's data folder whose own `work/` folder holds a service paired to that first mate, with a task placed on it. */
async function movedOnto(): Promise<{ home: string; deviceId: string; worktree: string }> {
  const home = scratchDir("inf-moved-onto-");
  const workDir = join(home, "work");
  const port = await claimedPort();
  const tunnel = await forwardSocket(port);
  const paired = new DevicePairing({ dir: join(home, "devices"), port, interfaces: () => ({}) });
  const conn = startConnection({
    devices: paired,
    port,
    dispatch: async () => {
      throw new Error("No service during pairing");
    },
    events: new CoreEventBus(),
  });
  try {
    const { link } = paired.invite(
      { kind: "mac", at: `127.0.0.1:${port}` },
      { via: "ssh", locality: "elsewhere", remoteLogin: "builder@mini.local" },
    );
    await conn.settled();
    const grant = await claimLink(
      link,
      { kind: "mac", name: "Mac mini", user: BUILDER },
      { target: { socket: tunnel.socket } },
    );
    new JoinedHome(workDir).join(grant, Date.now());
    const folders = placedTaskFolders(join(workDir, "tasks"), TASK, join(workDir, "worktrees"));
    mkdirSync(folders.work, { recursive: true });
    mkdirSync(folders.evidence, { recursive: true });
    writeFileSync(join(folders.evidence, "notes.txt"), "Focus rings checked on every row.\n");
    seedAccountRoot(workDir);
    seedAccountStore(workDir, CODEX_PROVIDER_ID, CODEX_ACCOUNT);
    seedAccountRegistry(workDir, [
      {
        id: CODEX_ACCOUNT,
        providerId: CODEX_PROVIDER_ID,
        kind: "subscription_oauth",
        label: "Codex",
        enabled: true,
        createdAt: Date.now(),
      },
    ]);
    const db = openDatabase(home);
    try {
      seedTask(new TaskService({ db }), {
        id: TASK,
        title: "Review keyboard focus in Settings",
        deviceId: grant.deviceId,
        worktreeDir: folders.work,
        sessionFile: "placed-focus-review.jsonl",
        status: "idle",
      });
    } finally {
      db.close();
    }
    return { home, deviceId: grant.deviceId, worktree: folders.work };
  } finally {
    await conn.close();
    paired.dispose();
    await tunnel.close();
  }
}

function start(home: string): Promise<LaunchedApp> {
  return launchSecrets({
    userDataDir: home,
    env: { ...MACBOOK, INFINITARY_SSH: "/usr/bin/false" },
  });
}

/** Closed tasks' working files kept in `dir`, the first mate's data folder or a work folder. */
function keep(dir: string, ...keys: string[]): void {
  const now = Date.now();
  seedKeptFiles(
    dir,
    keys.map((key) => ({ key, closedAt: now - 2 * DAY, evidenceBytes: KEPT_BYTES, keptAt: now })),
  );
}

/** Settings -> General's row of the kept working files, once it lists this many tasks' files. */
async function keptRow(page: Page, tasks: number) {
  await page.getByRole("tab", { name: m.settingsGeneralHeading(), exact: true }).click();
  const row = settingRow(page, "kept-working-files");
  await expect(row.locator("[data-kept-files-held]")).toHaveText(
    m.settingsGeneralKeptFilesHeld({ count: tasks, size: fileSizeWords(tasks * KEPT_BYTES) }),
  );
  return row;
}

const joinedLine = (page: Page) =>
  feedLineOf(page, { type: "firstmate_note", text: m.devicesWorkJoined() });

test("the work service beside the first mate joins it at its start", async () => {
  test.setTimeout(180_000);
  const { home, deviceId, worktree } = await movedOnto();
  keep(join(home, "work"), "SITE-4", "SITE-5");
  let app: LaunchedApp | undefined;
  try {
    app = await start(home);
    await resizeWindow(app.app, app.page, { width: 1200, height: 800 });
    await expect(joinedLine(app.page)).toHaveCount(1, { timeout: 30_000 });
    await regionShot(
      app.page.locator('[data-side-panel="activity"]'),
      test.info().outputPath("activity.png"),
    );
    // One computer: the service's device is gone, its task runs here, and its subscription is the first mate's.
    expect(
      (await app.page.evaluate(() => window.infinitary.devices.list())).map((device) => device.id),
    ).not.toContain(deviceId);
    const placed = await app.app.evaluate(
      async (_, id) =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async ({ services }) => {
          const record = services.tasks.get(id);
          return { deviceId: record?.deviceId ?? null, worktreeDir: record?.worktreeDir };
        }),
      TASK,
    );
    expect(placed).toEqual({ deviceId: null, worktreeDir: worktree });
    expect(
      (await app.page.evaluate(() => window.infinitary.accounts.list())).map(
        (account) => account.id,
      ),
    ).toContain(CODEX_ACCOUNT);
    await openDevices(app.page);
    const map = app.page.locator("[data-device-topology]");
    await expect(map.locator('[data-device-select="this-mac"]')).toBeVisible();
    await expect(map.locator(`[data-device-select="${deviceId}"]`)).toHaveCount(0);
    await regionShot(map, test.info().outputPath("devices.png"));
    // INF-17255: the working files kept there are this computer's own now, listed in Settings.
    await regionShot(
      await keptRow(app.page, 2),
      test.info().outputPath("evidence", "kept-files.png"),
    );
    await leaveSettings(app.page);
    await app.close();
    app = undefined;

    // A second start says nothing again, and brings in what a join by an earlier version set aside.
    keep(join(home, "moved-away", JOINED_BEFORE, "work"), "SITE-1");
    app = await start(home);
    const { page } = app;
    await expect(joinedLine(page)).toHaveCount(1, { timeout: 30_000 });
    // The start brings them in the background, and the row reads what is kept as it opens.
    await expect
      .poll(() => page.evaluate(() => window.infinitary.retention.keptFiles()))
      .toMatchObject({ tasks: 3 });
    await openDevices(page);
    const kept = await keptRow(page, 3);
    await kept.getByRole("button", { name: m.settingsGeneralKeptFilesRemove() }).click();
    await kept.getByRole("button", { name: m.settingsGeneralKeptFilesRemoveConfirm() }).click();
    await expect(kept.locator("[data-kept-files-held]")).toHaveCount(0);
    expect(readdirSync(join(home, "kept-files"))).toEqual(["index.json"]);
  } finally {
    await app?.close().catch(() => {});
    endCommands();
  }
});

test("a service whose work could not join says so on its row", async () => {
  test.setTimeout(120_000);
  const { home, deviceId } = await movedOnto();
  // The failure the start-up repair keeps for this version, which holds the next start until a later
  // one; the failure itself and its undo are src/core/homeMove/joinHere.test.ts.
  seedJoinFailed(home, { version: appVersion(), deviceId, at: Date.now() });
  let app: LaunchedApp | undefined;
  try {
    // As an installed build, which reports the app's version rather than Electron's.
    app = await launchApp({
      userDataDir: home,
      env: { ...MACBOOK, INFINITARY_SSH: "/usr/bin/false" },
      packaged: true,
      version: appVersion(),
    });
    await resizeWindow(app.app, app.page, { width: 1200, height: 800 });
    await openDevices(app.page);
    await regionShot(
      app.page.locator("[data-device-topology]"),
      test.info().outputPath("join-failed-map.png"),
    );
    const row = await selectDevice(app.page, deviceId);
    const notice = row.locator('[data-notice="join-failed"]');
    await expect(notice).toHaveText(m.settingsDevicesWorkJoinFailed());
    // The first mate already runs on that computer: its row offers no switch to run it there.
    await expect(row.locator('[data-ability="work"]')).toBeVisible();
    await expect(row.locator('[data-ability="run"], [data-ability="runs"]')).toHaveCount(0);
    await regionShot(row, test.info().outputPath("join-failed.png"));
  } finally {
    await app?.close().catch(() => {});
    endCommands();
  }
});

test("a join held part way keeps the record shut and says why, in its window and its run", async () => {
  test.setTimeout(120_000);
  const { home, deviceId } = await movedOnto();
  const journal = seedJoinHeld(home, deviceId);
  const { refusal } = new JoinHeldError();
  let app: LaunchedApp | undefined;
  try {
    app = await launchApp({
      userDataDir: home,
      env: { ...MACBOOK, INFINITARY_SSH: "/usr/bin/false" },
      shell: false,
    });
    await expect(app.page.getByRole("heading", { name: refusal.title })).toBeVisible();
    await expect(app.page.getByRole("main")).toContainText(refusal.message);
    await expect(app.page.getByRole("main")).toContainText(refusal.next);
    expect(await app.page.evaluate(() => typeof window.infinitary)).toBe("undefined");
    await app.page.screenshot({ path: test.info().outputPath("join-held.png") });
    await app.close();
    app = undefined;

    // Started by a command, the run ends with the same words and the code its starter tries again.
    const ran = run(await runEnv(home));
    expect(await ran.exited, ran.error()).toBe(1);
    for (const line of RUN_WORDS.refusal(refusal)) expect(ran.error()).toContain(line);
    // The step stays noted for the next start, which tries it again.
    expect(readFileSync(join(home, JOINING_STEPS_FILE), "utf8")).toBe(journal);
  } finally {
    await app?.close().catch(() => {});
    endCommands();
  }
});
