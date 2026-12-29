import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { startComputerAccounts } from "../../src/core/helper/accounts";
import { joinHome } from "../../src/core/helper/join";
import { startSignIns } from "../../src/core/helper/signIns";
import { captainTurn, renderWake } from "../../src/core/orchestrator/wakes";
import { catalogRefreshesSettled } from "../../src/core/pi/modelRuntime";
import * as m from "../../src/shared/i18n/messages.generated";
import type { QuotaSnapshotView } from "../../src/shared/quota";
import type { TaskView } from "../../src/shared/tasks";
import { scratchDir } from "../helpers/scratchDirs";
import type { ScriptedCall } from "../helpers/scriptedCalls";
import { seedAccountAuth, seedAccountRegistry, seedAccountStore } from "./accountFixtures";
import { waitForFirstmateIdle } from "./crew";
import { FIRST_CONTACT_TIMEOUT_MS } from "./helperContact";
import { type HelperRun, startHelper } from "./helperRun";
import { type LaunchedApp, launchApp } from "./launch";
import { MOCK_PROVIDER_ID, mockModelsJson } from "./mockModels";
import { promptInput } from "./prompt";
import { served } from "./providerRequest";
import { seedQuotaFixture } from "./quotaFixtures";
import { feedLine } from "./rails";
import { readSavedData } from "./savedData";
import { starterFor } from "./starters";
import { pressWindowKey, typeInto } from "./windowKeys";

/**
 * The account a task started on a computer that runs work runs on (INF-8661
 * part 3; docs/helper.md, "A task's model"): one rule chooses it on every
 * computer, so a project that runs on the Mac mini starts its task on the
 * account that rule picks among the Mac mini's own sign-ins - the one
 * preferred for crew work there - never on this Mac's, and the home's
 * record of the start names that account of that computer.
 *
 * The home is the built app; the computer is the helper as the work mode
 * composes it, in this test's own process, joined as another macOS user on
 * this Mac. Every key is a disposable one the stand-in model answers.
 */

const BUILDER = { name: "builder", uid: (process.getuid?.() ?? userInfo().uid) + 1000 };
const GROK = starterFor("xai", "medium");
/** This Mac's own Grok key. */
const HOME_KEY = "disposable-key-home";
/** The Mac mini's two Grok keys; the second is the one it prefers for crew work. */
const THERE = [
  { id: "acct_there_a", label: "Studio A", key: "disposable-key-there-a" },
  { id: "acct_there_b", label: "Studio B", key: "disposable-key-there-b" },
] as const;
const PREFERRED = THERE[1];

const runs: HelperRun[] = [];
const apps: LaunchedApp[] = [];
test.afterEach(async () => {
  await Promise.all(runs.splice(0).map((run) => run.stop()));
  await catalogRefreshesSettled();
  for (const app of apps.splice(0)) await app.close();
});

/** A project where it lives, a bare repository on this disk, and the home's clone of it. */
function projectWithOrigin(): string {
  const root = scratchDir("infinitary-e2e-placed-account-");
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

/** Grok keys in `dir`'s account store, `pinned` the one preferred for crew work. */
function seedGrokKeys(
  dir: string,
  keys: readonly { id: string; label: string; key: string }[],
  pinned?: string,
): void {
  for (const { id, key } of keys) {
    seedAccountStore(dir, "xai", id);
    seedAccountAuth(dir, "xai", id, { xai: { type: "api_key", key } });
  }
  seedAccountRegistry(
    dir,
    keys.map(({ id, label }) => ({
      id,
      providerId: "xai",
      kind: "api_key",
      label,
      enabled: true,
      createdAt: 1,
    })),
    pinned ? { xai: pinned } : {},
  );
}

/** The stand-in's models, with Grok's crew model answering there too. */
function grokModels(port: number): string {
  const config = JSON.parse(mockModelsJson(port));
  config.providers.xai = {
    ...config.providers[MOCK_PROVIDER_ID],
    models: [{ id: GROK, name: "Mock Grok", input: ["text", "image"] }],
  };
  return JSON.stringify(config);
}

/** What the Mac mini reads as left of each of its accounts' weekly allowance. */
function readThere(left: Record<string, number>): QuotaSnapshotView {
  const now = Date.now();
  return {
    generatedAt: new Date(now).toISOString(),
    fetchedAt: now,
    providers: Object.entries(left).map(([accountId, percentRemaining]) => ({
      provider: "grok",
      label: "Grok",
      accountId,
      status: "ok",
      stale: false,
      windows: [
        {
          id: "seven_day",
          label: "weekly",
          percentRemaining,
          resetsAtMs: now + 3 * 86_400_000,
          windowSeconds: 7 * 86_400,
        },
      ],
    })),
  };
}

/** The home and the Mac mini joined to it, whose accounts read as `left` when given; keys alone read nothing. */
async function homeAndComputer(left?: Record<string, number>) {
  process.env.PI_OFFLINE = "1";
  const userDataDir = scratchDir("infinitary-e2e-placed-account-home-");
  seedGrokKeys(userDataDir, [{ id: "acct_home", label: "Home", key: HOME_KEY }]);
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
    env: { INFINITARY_QUOTA_FIXTURE_DIR: quota },
  });
  apps.push(app);
  const port = app.mockProvider?.port;
  if (!port) throw new Error("The stand-in provider did not start.");

  const invite = await app.page.evaluate(() => window.infinitary.devices.invite({ kind: "work" }));
  const dataDir = scratchDir("infinitary-e2e-placed-account-computer-");
  seedGrokKeys(dataDir, THERE, PREFERRED.id);
  mkdirSync(join(dataDir, "pi-base"), { recursive: true });
  writeFileSync(join(dataDir, "pi-base", "models.json"), grokModels(port));
  const joined = await joinHome({
    text: invite.link,
    dataDir,
    io: { say: () => {}, ask: async () => "yes" },
    device: { name: "Mac mini", user: BUILDER },
    timeoutMs: 5_000,
  });
  if (!joined.ok) throw new Error(joined.reason);
  const started = startHelper({
    dataDir,
    say: () => {},
    retryMs: [50],
    log: () => {},
    ...(left
      ? {
          signIns: (start) =>
            startSignIns({
              ...start,
              accounts: async (options) => ({
                ...(await startComputerAccounts(options)),
                allowance: () => readThere(left),
              }),
            }),
        }
      : {}),
  });
  if (!started.ok) throw new Error(started.reason);
  runs.push(started.run);
  await expect
    .poll(() => started.run.state().contact, { timeout: FIRST_CONTACT_TIMEOUT_MS })
    .toBe("in-reach");
  return { app, page: app.page, deviceId: joined.grant.deviceId };
}

/** The captain's words, answered by a Firstmate turn that makes `calls`. */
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

const view = (page: Page, title: string): Promise<TaskView | undefined> =>
  page.evaluate(
    (named) =>
      window.infinitary.tasks.board().then((board) => board.tasks.find((t) => t.title === named)),
    title,
  );

/** The bearer keys the stand-in model was asked with, each once. */
function keysAsked(app: LaunchedApp): string[] {
  const keys = (app.mockProvider?.requestHeaders() ?? []).map((headers) =>
    String(headers.authorization ?? "").replace(/^Bearer /, ""),
  );
  return [...new Set(keys.filter((key) => key.startsWith("disposable-key-")))].sort();
}

/** Starts "Fix the footer" in a project that runs on the Mac mini, once its turn there is over. */
async function footerFixedThere(app: LaunchedApp, deviceId: string): Promise<TaskView> {
  const { page } = app;
  const { repo } = await page.evaluate(
    async ({ path, device }) => {
      const result = await window.infinitary.repos.setup({ kind: "adopt", path, name: "website" });
      await window.infinitary.devices.runsOn(result.repo.id, device);
      return result;
    },
    { path: projectWithOrigin(), device: deviceId },
  );

  // e2e-typed-words: the captain asks for a task in the project that runs on the Mac mini
  await ask(app, "Fix the footer in website.", [
    {
      name: "spawn_crewmate",
      args: {
        title: "Fix the footer",
        goal: "The footer is fixed.",
        user_words: "Fix the footer in website.",
        repo_id: repo.id,
        shape: { skipped_plan_because: "A one-line fix" },
      },
    },
  ]);

  await expect
    .poll(async () => (await view(page, "Fix the footer"))?.executionDeviceId, { timeout: 60_000 })
    .toBe(deviceId);
  await expect
    .poll(async () => (await view(page, "Fix the footer"))?.activity, { timeout: 60_000 })
    .toBe("idle");
  const task = await view(page, "Fix the footer");
  if (!task) throw new Error("No task was started");
  return task;
}

test("a task started on a computer that runs work runs on the account the one rule picks among that computer's own", async () => {
  test.setTimeout(180_000);
  const { app, deviceId } = await homeAndComputer();
  const task = await footerFixedThere(app, deviceId);

  // The start's binding: the account the home recorded for the task, which
  // runs on the Mac mini, is that computer's own preferred one.
  const there = `${PREFERRED.id}@${deviceId}`;
  const recorded = readSavedData(app.userDataDir, (db) => ({
    task: (
      db.prepare("SELECT account_id FROM task_records WHERE id = ?").get(task.id) as {
        account_id: string | null;
      }
    ).account_id,
    choices: (
      db
        .prepare(
          "SELECT account_id, facts_json FROM decisions WHERE kind = 'account' AND task_id = ? ORDER BY id",
        )
        .all(task.id) as { account_id: string | null; facts_json: string | null }[]
    ).map((row) => ({ accountId: row.account_id, facts: JSON.parse(row.facts_json ?? "{}") })),
  }));
  await test.info().attach("placed-account-record", {
    body: JSON.stringify({ deviceId, ...recorded, keysAsked: keysAsked(app) }, null, 2),
    contentType: "application/json",
  });
  expect(recorded.task).toBe(PREFERRED.id);

  // The ledger row: the crewmate's start compared the Mac mini's own accounts
  // once, kept by that computer's key, and picked the preferred one. Other
  // rows are this Mac's own decision models, which run here on its account.
  const crewChoices = recorded.choices.filter((row) => row.facts.computer === deviceId);
  expect(crewChoices).toHaveLength(1);
  const [choice] = crewChoices;
  expect(choice?.accountId).toBe(there);
  expect(choice?.facts).toMatchObject({ kind: "account-candidates", pinned: true });
  const compared = (choice?.facts.candidates ?? []) as { accountId: string; status: string }[];
  expect(compared.map((row) => [row.accountId, row.status]).sort()).toEqual([
    [`${THERE[0].id}@${deviceId}`, "eligible"],
    [there, "picked"],
  ]);
  expect(
    recorded.choices.filter((row) => row !== choice).map((row) => row.accountId),
  ).not.toContain(there);

  // The crewmate's turn ran there on that account's own key, never on the
  // Mac mini's other one.
  expect(keysAsked(app).filter((key) => key !== HOME_KEY)).toEqual([PREFERRED.key]);
});

// #921's approved plan: a nearly spent preferred account gives way on every
// computer, and Activity names both accounts and the computer.
test("a task started on a computer that runs work passes over its nearly spent preferred account", async () => {
  test.setTimeout(180_000);
  const { app, deviceId } = await homeAndComputer({ [THERE[0].id]: 94, [PREFERRED.id]: 5 });
  const task = await footerFixedThere(app, deviceId);

  const recorded = readSavedData(app.userDataDir, (db) =>
    db.prepare("SELECT account_id FROM task_records WHERE id = ?").get(task.id),
  ) as { account_id: string | null };
  await test.info().attach("placed-account-gives-way", {
    body: JSON.stringify({ deviceId, recorded, keysAsked: keysAsked(app) }, null, 2),
    contentType: "application/json",
  });
  expect(recorded.account_id).toBe(THERE[0].id);
  expect(keysAsked(app).filter((key) => key !== HOME_KEY)).toEqual([THERE[0].key]);
  await expect(
    feedLine(
      app.page,
      m.crewmatePreferredPassedOverThere({
        from: PREFERRED.label,
        to: THERE[0].label,
        provider: "Grok",
        floor: "10",
        computer: "Mac mini",
      }),
    ),
  ).toHaveCount(1);
});
