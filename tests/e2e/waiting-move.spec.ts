import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { joinHome } from "../../src/core/helper/join";
import { captainTurn, renderWake } from "../../src/core/orchestrator/wakes";
import { catalogRefreshesSettled } from "../../src/core/pi/modelRuntime";
import { HERE } from "../../src/shared/deviceNames";
import * as m from "../../src/shared/i18n/messages.generated";
import { AUTOMATIC_COMPUTER } from "../../src/shared/placement";
import type { TaskView } from "../../src/shared/tasks";
import type { WorkHours } from "../../src/shared/workHours";
import { scratchDir } from "../helpers/scratchDirs";
import type { ScriptedCall } from "../helpers/scriptedCalls";
import { seedAccountAuth, seedAccountRegistry, seedAccountStore } from "./accountFixtures";
import { computerMemory, computerTaskChannel } from "./computerTaskChannel";
import { waitForFirstmateIdle } from "./crew";
import { FIRST_CONTACT_TIMEOUT_MS } from "./helperContact";
import { type HelperRun, startHelper } from "./helperRun";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { MOCK_PROVIDER_ID, mockModelsJson } from "./mockModels";
import { heroShot, regionShot } from "./pictures";
import {
  computerReading,
  holdCpuBusy,
  homeReading,
  replayedCpu,
  replayHelperCpuAvailable,
} from "./placementCpu";
import { failHomeReading } from "./placementMemory";
import { promptInput } from "./prompt";
import { served } from "./providerRequest";
import { seedQuotaFixture } from "./quotaFixtures";
import { openRecord, recordCard, recordFrame, showRecordTab } from "./rails";
import { LOAD_RUN_READY, LOAD_RUN_RELEASE } from "./scenarios/loadRun";
import { MOVED_RUN_MARKER, movedLoadRun } from "./scenarios/movedLoadRun";
import { WAITING_RUN_GOES_ON, WAITING_RUN_MARKER, waitingRun } from "./scenarios/waitingRun";
import { starterFor } from "./starters";
import { pressWindowKey, typeInto } from "./windowKeys";

/**
 * INF-16603's plan, part 3, on which the captain chose "Yes, at its next safe
 * pause, unless you named or kept its computer": a task whose heavy run has
 * waited 30 minutes in a full line moves by itself to the computer with room,
 * runs there, and Activity names the wait and both computers. A task whose
 * project names this computer waits longer in the same line and stays.
 *
 * Real: both starts, the heavy-run line and its command, the sweep on the
 * app's own readings, the move to a computer that runs work (the helper as
 * the work mode composes it, joined as another macOS user on this Mac) and
 * the Activity lines. Stand-ins: the crew's model (`mockProvider`), both
 * computers' processor readings (`placementCpu.ts`), this computer's memory
 * reading, which fails so its line starts nothing, and the half hour, which
 * the app's own clock is moved past.
 */

const BUILDER = { name: "builder", uid: (process.getuid?.() ?? userInfo().uid) + 1000 };
const MINI = "Mac mini";
const GROK = starterFor("xai", "medium");
const MINUTE = 60_000;

const runs: HelperRun[] = [];
const apps: LaunchedApp[] = [];
const restores: (() => void)[] = [];
test.afterEach(async () => {
  await Promise.all(runs.splice(0).map((run) => run.stop()));
  for (const restore of restores.splice(0)) restore();
  await catalogRefreshesSettled();
  for (const app of apps.splice(0)) await app.close();
});

function projectWithOrigin(name: string): string {
  const root = scratchDir("infinitary-e2e-waiting-move-");
  const origin = join(root, "origin.git");
  const git = (cwd: string, args: string[]) => execFileSync("git", args, { cwd });
  git(root, ["init", "--quiet", "--bare", "--initial-branch=main", origin]);
  const copy = join(root, name);
  git(root, ["clone", "--quiet", origin, copy]);
  writeFileSync(join(copy, "README.md"), `# ${name}\n`);
  git(copy, ["add", "-A"]);
  git(copy, ["-c", "user.name=E2E", "-c", "user.email=e2e@localhost", "commit", "-qm", "start"]);
  git(copy, ["push", "--quiet", "origin", "HEAD:main"]);
  return copy;
}

/** A Grok key, the crew's one account, which both computers hold, so either may run the task. */
function seedGrokKey(dir: string): void {
  seedAccountStore(dir, "xai", "acct_crew");
  seedAccountAuth(dir, "xai", "acct_crew", { xai: { type: "api_key", key: "disposable-key" } });
  seedAccountRegistry(dir, [
    {
      id: "acct_crew",
      providerId: "xai",
      kind: "api_key",
      label: "Crew",
      enabled: true,
      createdAt: 1,
    },
  ]);
}

function grokModels(port: number): string {
  const config = JSON.parse(mockModelsJson(port));
  config.providers.xai = {
    ...config.providers[MOCK_PROVIDER_ID],
    models: [{ id: GROK, name: "Mock Grok", input: ["text", "image"] }],
  };
  return JSON.stringify(config);
}

async function homeAndMini() {
  process.env.PI_OFFLINE = "1";
  const userDataDir = scratchDir("infinitary-e2e-waiting-move-home-");
  seedGrokKey(userDataDir);
  const quota = join(userDataDir, "quota");
  const generatedAt = new Date().toISOString();
  seedQuotaFixture(
    quota,
    { generatedAt, providers: [] },
    {
      generatedAt,
      models: [{ provider: "grok", id: GROK, label: "Mock Grok", effectivePercentRemaining: 80 }],
    },
  );
  const app = await launchApp({
    userDataDir,
    withMockProvider: true,
    scenarios: [waitingRun, movedLoadRun],
    modelsJson: grokModels,
    env: { INFINITARY_QUOTA_FIXTURE_DIR: quota },
  });
  apps.push(app);
  const { page } = app;
  await (await holdCpuBusy(app))();
  await expect
    .poll(() => homeReading(app), { timeout: 90_000 })
    .toMatchObject({ status: "fresh", observation: { cpu: replayedCpu("available") } });
  restores.push(replayHelperCpuAvailable());
  const invite = await page.evaluate(() => window.infinitary.devices.invite({ kind: "work" }));
  const dataDir = scratchDir("infinitary-e2e-waiting-move-computer-");
  const port = app.mockProvider?.port;
  if (!port) throw new Error("The stand-in provider did not start.");
  seedGrokKey(dataDir);
  mkdirSync(join(dataDir, "pi-base"), { recursive: true });
  writeFileSync(join(dataDir, "pi-base", "models.json"), grokModels(port));
  const joined = await joinHome({
    text: invite.link,
    dataDir,
    io: { say: () => {}, ask: async () => "yes" },
    device: { name: MINI, user: BUILDER },
    timeoutMs: 5_000,
  });
  if (!joined.ok) throw new Error(joined.reason);
  const started = startHelper({
    dataDir,
    say: () => {},
    retryMs: [50],
    log: () => {},
    browser: await computerTaskChannel(),
    resourceMemory: computerMemory,
  });
  if (!started.ok) throw new Error(started.reason);
  runs.push(started.run);
  const deviceId = joined.grant.deviceId;
  await expect
    .poll(() => started.run.state().contact, { timeout: FIRST_CONTACT_TIMEOUT_MS })
    .toBe("in-reach");
  await expect
    .poll(() => computerReading(app, deviceId), { timeout: 90_000 })
    .toMatchObject({ status: "fresh", observation: { cpu: replayedCpu("available") } });
  return { app, page, deviceId, dataDir };
}

/** One task of a project of its own, started by the first mate as the captain asks for it. */
async function start(
  app: LaunchedApp,
  options: { project: string; runsOn: string | null; title: string; words: string },
): Promise<{ id: string; key: string }> {
  const { page, mockProvider } = app;
  if (!mockProvider) throw new Error("Asking Firstmate needs the mock provider");
  const repo = await page.evaluate(
    async ([path, name, runsOn]) => {
      const result = await window.infinitary.repos.setup({ kind: "adopt", path, name });
      await window.infinitary.devices.runsOn(result.repo.id, runsOn);
      // Both computers read this one computer's memory: the smallest size fits either.
      await window.infinitary.repos.configure(result.repo.id, {
        placementRequirements: { profile: "conversation" },
      });
      return result.repo;
    },
    [projectWithOrigin(options.project), options.project, options.runsOn] as const,
  );
  const calls: ScriptedCall[] = [
    {
      name: "spawn_crewmate",
      args: {
        title: options.title,
        goal: options.words,
        user_words: options.words,
        repo_id: repo.id,
        shape: { kind: "chore", skipped_plan_because: "One build" },
      },
    },
  ];
  await waitForFirstmateIdle(page);
  const answer = mockProvider.scriptFirstmateTurn(
    served({
      kind: "user",
      origin: "captain",
      body: renderWake(captainTurn(options.words, false)),
    }),
    calls,
  );
  const input = promptInput(page);
  await pressWindowKey(app.app, "l", ["meta"]);
  await expect(input).toBeFocused();
  await input.press("ControlOrMeta+A");
  await typeInto(input, options.words);
  await input.press("Enter");
  await expect
    .poll(answer.outcome, { timeout: 30_000 })
    .toMatchObject({ state: "closed", results: calls.map(() => expect.any(String)) });
  const { tasks } = await page.evaluate(() => window.infinitary.tasks.board());
  const task = tasks.find((each) => each.title === options.title);
  if (!task) throw new Error(`No task "${options.title}" was started`);
  return { id: task.id, key: task.key };
}

const view = (page: Page, id: string): Promise<TaskView | undefined> =>
  page.evaluate(
    (taskId) =>
      window.infinitary.tasks
        .board()
        .then((board) => board.tasks.find((task) => task.id === taskId)),
    id,
  );

const activity = async (page: Page, id: string): Promise<string[]> =>
  (await page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), id)).events.map(
    (event) => event.text,
  );

/** The states of a task's runs in this computer's own line, as Settings reads them. */
const lineHere = (page: Page, taskId: string): Promise<string[]> =>
  page.evaluate(
    async (id) =>
      (await window.infinitary.plugins.read("computers.resources", {})).computers
        .find((computer) => computer.computerId === null)
        ?.load?.runs.filter((run) => run.taskId === id)
        .map((run) => run.state) ?? [],
    taskId,
  );

/** One hour every day, starting two hours from now on this computer's clock: closed now. */
function closedNow(now: Date): WorkHours {
  const hour = (now.getHours() + 2) % 24;
  return {
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    windows: [{ days: [0, 1, 2, 3, 4, 5, 6], from: hour * 60, to: ((hour + 1) % 24) * 60 }],
  };
}

/** The app's wall clock, which waits are counted on, runs `ms` ahead of the computer's from now on. */
const clockAhead = (app: LaunchedApp, ms: number): Promise<void> =>
  app.app.evaluate((_, ahead) => {
    const scope = globalThis as typeof globalThis & { realNow?: () => number };
    scope.realNow ??= Date.now;
    const real = scope.realNow;
    Date.now = () => real() + ahead;
  }, ms);

test("a heavy run that waited half an hour in a full line moves its task to the computer with room, and one whose project names this computer stays", async () => {
  test.setTimeout(420_000);
  const evidence = process.env.INFINITARY_WAITING_MOVE_EVIDENCE;
  const { app, page, deviceId, dataDir } = await homeAndMini();
  const mock = app.mockProvider;
  if (!mock) throw new Error("The stand-in provider did not start.");

  // Outside its hours the Mac mini takes nothing, so the task starts here.
  await page.evaluate(([id, hours]) => window.infinitary.devices.setHours(id, hours), [
    deviceId,
    closedNow(new Date()),
  ] as const);
  const task = await start(app, {
    project: "website",
    runsOn: AUTOMATIC_COMPUTER,
    title: "Build the site for the holiday page",
    words: `Holiday page: ${WAITING_RUN_MARKER}.`,
  });
  await expect.poll(() => mock.heldRequests(), { timeout: 90_000 }).toBe(1);
  expect((await view(page, task.id))?.executionDeviceId ?? null).toBeNull();

  const restore = await failHomeReading(app);
  const named = await start(app, {
    project: "newsletter",
    runsOn: null,
    title: "Build the newsletter",
    words: `Newsletter: ${MOVED_RUN_MARKER}.`,
  });
  const namedCopy = join(app.userDataDir, "worktrees", named.id);
  const there = join(dataDir, "worktrees", task.id);
  try {
    await test.step("both runs wait in this computer's line, the named one longer", async () => {
      await expect.poll(() => lineHere(page, named.id), { timeout: 60_000 }).toEqual(["waiting"]);
      mock.releaseHeldCrew();
      await expect.poll(() => lineHere(page, task.id), { timeout: 60_000 }).toEqual(["waiting"]);
      await page.evaluate((id) => window.infinitary.devices.setHours(id, null), deviceId);
    });

    await test.step("nothing moves before half an hour", async () => {
      await clockAhead(app, 25 * MINUTE);
      // The lines are looked over every 15 seconds.
      await page.waitForTimeout(20_000);
      expect(await lineHere(page, task.id)).toEqual(["waiting"]);
      expect((await view(page, task.id))?.computerMove).toBeUndefined();
    });

    await test.step("past it the task moves to the Mac mini and its run starts there", async () => {
      await clockAhead(app, 31 * MINUTE);
      await expect
        .poll(async () => (await view(page, task.id))?.executionDeviceId, { timeout: 120_000 })
        .toBe(deviceId);
      expect(await lineHere(page, task.id)).toEqual([]);
      await expect
        .poll(() => existsSync(join(there, LOAD_RUN_READY)), { timeout: 90_000 })
        .toBe(true);
    });

    await test.step("Activity names the wait and both computers, once asked and once moved", async () => {
      const entry = (await page.evaluate(() => window.infinitary.devices.list())).find(
        (each) => each.id === deviceId,
      );
      if (!entry) throw new Error("The Mac mini is not on the list.");
      const lines = await activity(page, task.id);
      const fills = { from: HERE.this, to: entry.name };
      // The run waited 31 to 34 minutes by the app's clock, as long as the steps above took.
      const at = (word: (minutes: string) => string) =>
        ["31", "32", "33", "34"].flatMap((minutes) =>
          lines.flatMap((line, index) => (line === word(minutes) ? [index] : [])),
        );
      const asked = at((minutes) => m.placeWaitMoveAsked({ ...fills, minutes }));
      const moved = at((minutes) => m.placeWaitMoved({ ...fills, minutes }));
      expect(asked).toHaveLength(1);
      expect(moved).toHaveLength(1);
      expect(asked[0]).toBeLessThan(moved[0] ?? -1);
    });

    await test.step("the task whose project names this computer still waits here", async () => {
      expect(await lineHere(page, named.id)).toEqual(["waiting"]);
      const stayed = await view(page, named.id);
      expect(stayed?.executionDeviceId ?? null).toBeNull();
      expect(stayed?.computerMove).toBeUndefined();
    });

    if (evidence) {
      await resizeWindow(app.app, page, { width: 1280, height: 860 });
      await openRecord(page, task.key, task.id);
      await showRecordTab(page, "activity");
      await expect(
        recordFrame(page)
          .getByText(/waited 3\d minutes/)
          .first(),
      ).toBeVisible();
      await regionShot(recordCard(page), join(evidence, "activity.png"));
      await heroShot(app.app, page, {
        name: "waiting-work-moves",
        region: recordCard(page),
        dir: evidence,
      });
    }
  } finally {
    await restore();
    if (existsSync(there)) writeFileSync(join(there, LOAD_RUN_RELEASE), "done");
    if (existsSync(namedCopy)) writeFileSync(join(namedCopy, LOAD_RUN_RELEASE), "done");
  }
  await expect.poll(() => lineHere(page, named.id), { timeout: 60_000 }).toEqual([]);
});

test("a move asked for a wait ends where its task is when the other computer's hours close before the turn does", async () => {
  test.setTimeout(420_000);
  const { app, page, deviceId } = await homeAndMini();
  const mock = app.mockProvider;
  if (!mock) throw new Error("The stand-in provider did not start.");
  const closed = closedNow(new Date());
  const hours = (at: WorkHours | null) =>
    page.evaluate(([id, value]) => window.infinitary.devices.setHours(id, value), [
      deviceId,
      at,
    ] as const);
  await hours(closed);
  const task = await start(app, {
    project: "website",
    runsOn: AUTOMATIC_COMPUTER,
    title: "Build the site for the spring page",
    words: `Spring page: ${WAITING_RUN_MARKER} ${WAITING_RUN_GOES_ON}.`,
  });
  await expect.poll(() => mock.heldRequests(), { timeout: 90_000 }).toBe(1);
  const restore = await failHomeReading(app);
  const here = join(app.userDataDir, "worktrees", task.id);
  try {
    mock.releaseHeldCrew();
    await expect.poll(() => lineHere(page, task.id), { timeout: 60_000 }).toEqual(["waiting"]);
    await expect.poll(() => mock.heldRequests(), { timeout: 60_000 }).toBe(1);
    await hours(null);
    await clockAhead(app, 31 * MINUTE);
    await expect
      .poll(async () => (await view(page, task.id))?.computerMove, { timeout: 60_000 })
      .toBeDefined();

    await hours(closed);
    mock.releaseHeldCrew();
    await expect
      .poll(async () => (await view(page, task.id))?.computerMove, { timeout: 90_000 })
      .toBeUndefined();
    expect((await view(page, task.id))?.executionDeviceId ?? null).toBeNull();
    const entry = (await page.evaluate(() => window.infinitary.devices.list())).find(
      (each) => each.id === deviceId,
    );
    const reason = m.crewmateMoveRefusedNoLonger({ computer: entry?.name ?? "" });
    expect((await activity(page, task.id)).some((line) => line.includes(reason))).toBe(true);
    // Its run has its place back in this computer's line.
    await expect.poll(() => lineHere(page, task.id), { timeout: 60_000 }).toEqual(["waiting"]);
  } finally {
    await restore();
    if (existsSync(here)) writeFileSync(join(here, LOAD_RUN_RELEASE), "done");
  }
  await expect.poll(() => lineHere(page, task.id), { timeout: 60_000 }).toEqual([]);
});
