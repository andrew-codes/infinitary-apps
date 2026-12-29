import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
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
import { waitForFirstmateIdle } from "./crew";
import { FIRST_CONTACT_TIMEOUT_MS } from "./helperContact";
import { type HelperRun, startHelper } from "./helperRun";
import { type LaunchedApp, launchApp, SHORT_TICK } from "./launch";
import { MOCK_PROVIDER_ID, mockModelsJson } from "./mockModels";
import {
  computerReading,
  holdCpuBusy,
  homeReading,
  replayedCpu,
  replayHelperCpuAvailable,
} from "./placementCpu";
import { promptInput } from "./prompt";
import { served } from "./providerRequest";
import { seedQuotaFixture } from "./quotaFixtures";
import { starterFor } from "./starters";
import { pressWindowKey, typeInto } from "./windowKeys";

/**
 * INF-16603's plan, part 1, item 5 (the captain's words: "this machine's
 * automatic routing only takes work during those hours"), for a computer's
 * own hours: a task the app started
 * here, while the Night box's saved hours left it out, moves to the Night
 * box at its turn's end once this computer's saved hours end and the Night
 * box's allow it, and Activity says the hours ended when the move is asked
 * and when it is done. No standing direction and no decision model take part.
 *
 * Real: both computers' hours saved through the request the Devices row's
 * editor sends, the start, the turn, the hours-end sweep on its own tick,
 * the move to a computer that runs work (the helper as the work mode
 * composes it, joined as another macOS user on this Mac) and the Activity
 * lines. Stand-ins: the crew's model (`mockProvider`), which only spawns the
 * task and answers its turn, and both computers' processor readings,
 * recorded ones with room (`placementCpu.ts`).
 */

const BUILDER = { name: "builder", uid: (process.getuid?.() ?? userInfo().uid) + 1000 };
const GROK = starterFor("xai", "medium");
/** The other computer's name as it joins. */
const NIGHT_BOX = "Night box";
const TITLE = "website footer until this computer's hours end";

const runs: HelperRun[] = [];
const apps: LaunchedApp[] = [];
const restores: (() => void)[] = [];
test.afterEach(async () => {
  await Promise.all(runs.splice(0).map((run) => run.stop()));
  for (const restore of restores.splice(0)) restore();
  await catalogRefreshesSettled();
  for (const app of apps.splice(0)) await app.close();
});

function projectWithOrigin(): string {
  const root = scratchDir("infinitary-e2e-work-hours-move-");
  const origin = join(root, "origin.git");
  const git = (cwd: string, args: string[]) => execFileSync("git", args, { cwd });
  git(root, ["init", "--quiet", "--bare", "--initial-branch=main", origin]);
  const website = join(root, "website");
  git(root, ["clone", "--quiet", origin, website]);
  writeFileSync(join(website, "README.md"), "# website\n");
  git(website, ["add", "-A"]);
  git(website, ["-c", "user.name=E2E", "-c", "user.email=e2e@localhost", "commit", "-qm", "start"]);
  git(website, ["push", "--quiet", "origin", "HEAD:main"]);
  return website;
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

async function homeAndNightBox() {
  process.env.PI_OFFLINE = "1";
  const userDataDir = scratchDir("infinitary-e2e-work-hours-move-home-");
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
    modelsJson: grokModels,
    env: { ...SHORT_TICK, INFINITARY_QUOTA_FIXTURE_DIR: quota },
  });
  apps.push(app);
  const { page } = app;
  // Both users read this one physical computer, so Automatic reads
  // INF-1129's recorded available counters rather than the runner's load.
  await (await holdCpuBusy(app))();
  await expect
    .poll(() => homeReading(app), { timeout: 90_000 })
    .toMatchObject({ status: "fresh", observation: { cpu: replayedCpu("available") } });
  restores.push(replayHelperCpuAvailable());
  const invite = await page.evaluate(() => window.infinitary.devices.invite({ kind: "work" }));
  const dataDir = scratchDir("infinitary-e2e-work-hours-move-computer-");
  const port = app.mockProvider?.port;
  if (!port) throw new Error("The stand-in provider did not start.");
  seedGrokKey(dataDir);
  mkdirSync(join(dataDir, "pi-base"), { recursive: true });
  writeFileSync(join(dataDir, "pi-base", "models.json"), grokModels(port));
  const joined = await joinHome({
    text: invite.link,
    dataDir,
    io: { say: () => {}, ask: async () => "yes" },
    device: { name: NIGHT_BOX, user: BUILDER },
    timeoutMs: 5_000,
  });
  if (!joined.ok) throw new Error(joined.reason);
  const started = startHelper({
    dataDir,
    say: () => {},
    retryMs: [50],
    log: () => {},
    resourceMemory: async () => {
      const reading = await homeReading(app);
      return reading?.status === "fresh" ? reading.observation.memory : null;
    },
  });
  if (!started.ok) throw new Error(started.reason);
  runs.push(started.run);
  await expect
    .poll(() => started.run.state().contact, { timeout: FIRST_CONTACT_TIMEOUT_MS })
    .toBe("in-reach");
  await expect
    .poll(() => computerReading(app, joined.grant.deviceId), { timeout: 90_000 })
    .toMatchObject({ status: "fresh", observation: { cpu: replayedCpu("available") } });
  return { app, page, deviceId: joined.grant.deviceId };
}

async function ask(app: LaunchedApp, words: string, calls: ScriptedCall[]): Promise<void> {
  if (!app.mockProvider) throw new Error("Asking Firstmate needs the mock provider");
  await waitForFirstmateIdle(app.page);
  const answer = app.mockProvider.scriptFirstmateTurn(
    served({ kind: "user", origin: "captain", body: renderWake(captainTurn(words, false)) }),
    calls,
  );
  const input = promptInput(app.page);
  await pressWindowKey(app.app, "l", ["meta"]);
  await expect(input).toBeFocused();
  await input.press("ControlOrMeta+A");
  await typeInto(input, words);
  await input.press("Enter");
  await expect
    .poll(answer.outcome, { timeout: 30_000 })
    .toMatchObject({ state: "closed", results: calls.map(() => expect.any(String)) });
}

const view = (page: Page, id: string): Promise<TaskView | undefined> =>
  page.evaluate(
    (taskId) =>
      window.infinitary.tasks
        .board()
        .then((board) => board.tasks.find((task) => task.id === taskId)),
    id,
  );

/** One hour every day, starting two hours from now on this computer's clock: closed now. */
function closedNow(now: Date): WorkHours {
  const hour = (now.getHours() + 2) % 24;
  return {
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    windows: [{ days: [0, 1, 2, 3, 4, 5, 6], from: hour * 60, to: ((hour + 1) % 24) * 60 }],
  };
}

const setHours = (page: Page, target: string, hours: WorkHours | null) =>
  page.evaluate(([to, saved]) => window.infinitary.devices.setHours(to, saved), [
    target,
    hours,
  ] as const);

test("a task moves at its turn's end to the computer whose saved hours allow it once this computer's end, saying the hours ended", async () => {
  test.setTimeout(360_000);
  const { app, page, deviceId } = await homeAndNightBox();
  // The Night box is outside its hours, so the task starts here.
  await setHours(page, deviceId, closedNow(new Date()));
  const { repo } = await page.evaluate(
    async ([path, automatic]) => {
      const result = await window.infinitary.repos.setup({ kind: "adopt", path, name: "website" });
      await window.infinitary.devices.runsOn(result.repo.id, automatic);
      // Both computers read this one computer's memory: the smallest size fits either.
      await window.infinitary.repos.configure(result.repo.id, {
        placementRequirements: { profile: "conversation" },
      });
      return result;
    },
    [projectWithOrigin(), AUTOMATIC_COMPUTER] as const,
  );
  const words = `Fix the ${TITLE}.`;
  await ask(app, words, [
    {
      name: "spawn_crewmate",
      args: {
        title: TITLE,
        goal: words,
        user_words: words,
        repo_id: repo.id,
        shape: { kind: "fix", skipped_plan_because: "A one-line fix" },
      },
    },
  ]);
  const { tasks } = await page.evaluate(() => window.infinitary.tasks.board());
  const id = tasks.find((task) => task.title === TITLE)?.id;
  if (!id) throw new Error(`No task "${TITLE}" was started`);
  const texts = async () =>
    (await page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), id)).events.map(
      (event) => event.text,
    );
  await expect
    .poll(async () => (await view(page, id))?.startedAt ?? null, { timeout: 90_000 })
    .not.toBeNull();
  expect((await view(page, id))?.executionDeviceId ?? null).toBeNull();

  // The Night box opens first: a sweep between the two saves would find both
  // closed and pause the task rather than move it.
  await setHours(page, deviceId, null);
  await setHours(page, "this", closedNow(new Date()));
  const entry = (await page.evaluate(() => window.infinitary.devices.list())).find(
    (each) => each.id === deviceId,
  );
  if (!entry) throw new Error("The Night box is not on the list.");
  const asked = m.placeWorkHoursMoveAsked({ from: HERE.this, to: entry.name });
  const moved = m.placeWorkHoursMoved({ from: HERE.this, to: entry.name });
  await expect.poll(texts, { timeout: 180_000 }).toContainEqual(moved);
  const lines = await texts();
  expect(lines.filter((line) => line === asked)).toHaveLength(1);
  expect(lines.filter((line) => line === moved)).toHaveLength(1);
  expect(lines.indexOf(asked)).toBeLessThan(lines.indexOf(moved));
  expect(lines).not.toContain(m.placeWorkHoursPaused({ computer: HERE.this }));
  expect((await view(page, id))?.executionDeviceId).toBe(deviceId);
});
