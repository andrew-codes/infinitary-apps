import { totalmem } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { captainTurn, renderWake } from "../../src/core/orchestrator/wakes";
import { openDatabase } from "../../src/core/storage/db";
import { migrateAlwaysRoute } from "../../src/core/storage/migrateAlwaysRoute";
import { MIGRATIONS } from "../../src/core/storage/migrations";
import { TaskStore } from "../../src/core/storage/taskRecords";
import { TITLE_BRANCH_PREFIX } from "../../src/core/workspace/taskBranches";
import { HERE } from "../../src/shared/deviceNames";
import * as m from "../../src/shared/i18n/messages.generated";
import {
  AUTOMATIC_COMPUTER,
  ONE_TASK_ROOM_WAIT,
  PLACEMENT_DEMANDS,
  placementNamedModelWait,
  placementWait,
  UNCOMPARED_WAIT,
} from "../../src/shared/placement";
import type { TaskDetail } from "../../src/shared/tasks";
import { scratchDir } from "../helpers/scratchDirs";
import { seedAccountAuth, seedAccountRegistry, seedAccountStore } from "./accountFixtures";
import { waitForFirstmateIdle } from "./crew";
import { seedRepo } from "./githubStub";
import { type LaunchedApp, type LaunchOptions, launchApp, SHORT_TICK } from "./launch";
import { MOCK_PROVIDER_ID, mockModelsJson } from "./mockModels";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { holdCpuBusy, homeReading, replayedCpu } from "./placementCpu";
import { replayMemoryShort } from "./placementMemory";
import { seedHostedOrigins, seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import { providerMessages, served } from "./providerRequest";
import { seedQuotaFixture } from "./quotaFixtures";
import { reportLine, taskKey } from "./rails";
import { readSavedData } from "./savedData";
import { GIT_STATUS_PROMPT_MARKER, gitStatus, MOCK_GIT_REPORT_PREFIX } from "./scenarios/gitStatus";
import { HELD_CREW_PROMPT_MARKER, heldCrewReport } from "./scenarios/heldCrewReport";
import { starterFor } from "./starters";
import { MAC_ONLY_TAG } from "./tags";
import { pressKey, pressWindowKey, typeInto } from "./windowKeys";

/**
 * A new task in a project set to Automatic, the default for every project
 * that lives on a host (docs/helper.md, "Automatic starts"), starts on this
 * computer after a controlled busy-to-ready CPU transition (INF-1129,
 * captain-approved). The real sampler consumes captured CPU counters;
 * memory, including macOS page and pressure reads, and the program,
 * project-access and identity facts still come from this computer. A Mac in
 * ordinary use keeps almost no memory page empty, so counting only empty pages left
 * every such task waiting for a computer with room (FI3-1733); a virtual
 * machine, such as the hosted Linux runner, once read no identity and waited
 * the same way (FI3-1738). This journey runs that whole path on the
 * computer the suite runs on.
 */

const PROJECT = "ledger";
const PROJECT_ID = "repo-ledger";

/**
 * The size the project declares for its tasks. The journey proves the wait
 * and the start against this computer's own memory, so the task asks only
 * for room every computer the suite runs on has spare beside the app and
 * the suite: a standard task asks 2 GiB above the margin, and GitHub's 7 GB
 * Mac read 1.98 GiB there (INF-6336). Counting only empty pages (FI3-1733)
 * still leaves no room even for this size.
 */
const PROFILE = "conversation";

/**
 * The words a task waits with while the sampler reads too little spare
 * processing capacity for it, from their owner.
 */
const BUSY_WAIT = placementWait(
  [{ name: HERE.This, rejections: ["cpu-busy"], capacity: null }],
  PLACEMENT_DEMANDS[PROFILE],
).words;

/**
 * The words a task waits with while this computer has no current reading,
 * from their owner: a read that overran its five-second deadline is unknown,
 * and one past the ten-second allowance too old (docs/helper.md). The next
 * round reads again, so neither is a comparison. INF-1899: on the release
 * run's Mac lane, whose processor another runner slot shares, a read after
 * the release overran its deadline and this journey failed on that wait.
 */
const UNREAD_WAITS = (["resources-unknown", "resources-stale"] as const).map(
  (reason) =>
    placementWait(
      [{ name: HERE.This, rejections: [reason], capacity: null }],
      PLACEMENT_DEMANDS[PROFILE],
    ).words,
);

/** No comparison yet: none has run, or this computer had no current reading for it. */
function uncompared(state: string): boolean {
  return state === UNCOMPARED_WAIT.words || UNREAD_WAITS.includes(state);
}

/** Keep both successful and failed CI runs' observed task and sampler states. */
async function recordCpuState(app: LaunchedApp, task: TaskDetail, phase: string): Promise<void> {
  const reading = await homeReading(app);
  await test.info().attach(`cpu-${phase}.json`, {
    body: JSON.stringify({ task, reading }, null, 2),
    contentType: "application/json",
  });
  console.info(
    "Automatic placement observation:",
    JSON.stringify({
      phase,
      task: task.key,
      status: task.status,
      startedAt: task.startedAt,
      wait: task.runsOn?.reason,
      reading,
    }),
  );
}

async function placementState(detail: () => Promise<TaskDetail>): Promise<string> {
  const task = await detail();
  if (task.startedAt !== null) return "started";
  const words = task.runsOn?.reason;
  return words ?? UNCOMPARED_WAIT.words;
}

/**
 * The order, not a wall-clock busy allowance: observed CPU wait, release,
 * automatic start. No other work on the shared Mac can postpone the release.
 */
async function startsAfterCpuRelease(
  app: LaunchedApp,
  detail: () => Promise<TaskDetail>,
  release: () => Promise<void>,
): Promise<void> {
  let state = "";
  await expect
    .poll(
      async () => {
        state = await placementState(detail);
        return uncompared(state) ? UNCOMPARED_WAIT.words : state;
      },
      { timeout: 90_000 },
    )
    .not.toBe(UNCOMPARED_WAIT.words);
  const waiting = await detail();
  // Kept before the wait's words are checked, so a run that also waited for
  // memory keeps the reading that made it wait (INF-4891).
  await recordCpuState(app, waiting, "busy");
  expect(state).toBe(BUSY_WAIT);
  expect(waiting).toMatchObject({ status: "open", startedAt: null, startPolicy: "when-ready" });
  expect(waiting.placement).toBeUndefined();

  await release();
  await expect
    .poll(
      async () => {
        state = await placementState(detail);
        return state === BUSY_WAIT || uncompared(state) ? "waiting" : state;
      },
      { timeout: 90_000 },
    )
    .not.toBe("waiting");
  expect(state).toBe("started");
  await expect
    .poll(() => homeReading(app), { timeout: 90_000 })
    .toMatchObject({
      status: "fresh",
      observation: { cpu: replayedCpu("available"), memory: { totalBytes: totalmem() } },
    });
  await recordCpuState(app, await detail(), "available");
}

/**
 * The crew's model is a real routing choice, as a person's is: an isolated
 * Grok key whose catalog entry the router picks, served by the mock
 * provider (retrieval-routing.spec.ts seeds its lookup model the same way).
 */
function seedGrokCrew(userDataDir: string): Pick<LaunchOptions, "env" | "modelsJson"> {
  const model = starterFor("xai", "medium");
  const quota = join(userDataDir, "quota");

  const generatedAt = new Date().toISOString();
  seedQuotaFixture(
    quota,
    { generatedAt, providers: [] },
    {
      generatedAt,
      models: [{ provider: "grok", id: model, label: "Mock Grok", effectivePercentRemaining: 80 }],
    },
  );

  seedAccountStore(userDataDir, "xai", "acct_crew", { recursive: true });
  seedAccountAuth(
    userDataDir,
    "xai",
    "acct_crew",
    { xai: { type: "api_key", key: "disposable-key" } },
    {},
  );
  seedAccountRegistry(
    userDataDir,
    [
      {
        id: "acct_crew",
        providerId: "xai",
        kind: "api_key",
        label: "Crew",
        enabled: true,
        createdAt: 1,
      },
    ],
    {},
    {},
  );
  return {
    env: { INFINITARY_QUOTA_FIXTURE_DIR: quota },
    modelsJson: (port) => {
      const config = JSON.parse(mockModelsJson(port));
      config.providers.xai = {
        ...config.providers[MOCK_PROVIDER_ID],
        models: [{ id: model, name: "Mock Grok", input: ["text", "image"] }],
      };
      return JSON.stringify(config);
    },
  };
}

/** A project that lives on a host, set to Automatic, as every such project is by default. */
function seedAutomaticProject(userDataDir: string, throughVersion?: number): void {
  const { repoDir } = seedRepo(userDataDir);
  const db = openDatabase(userDataDir, throughVersion);
  seedProject(db, {
    id: PROJECT_ID,
    path: repoDir,
    name: PROJECT,
    setupKind: "clone",
    origin: `https://github.com/o/${PROJECT}.git`,
    delivery: "direct-pr",
    rigor: "quick",
    runsOn: AUTOMATIC_COMPUTER,
  });
  seedHostedOrigins(db, userDataDir);
  db.close();
}

/** The project's tasks declare `PROFILE`, as a person's Computer requirements setting saves it. */
async function declareProfile(app: LaunchedApp): Promise<void> {
  const repo = await app.page.evaluate(
    ([id, profile]) =>
      window.infinitary.repos.configure(id, { placementRequirements: { profile } }),
    [PROJECT_ID, PROFILE] as const,
  );
  expect(repo.placementRequirements).toEqual({ profile: PROFILE });
}

async function askForTask(
  app: LaunchedApp,
  title = `${GIT_STATUS_PROMPT_MARKER} in ${PROJECT}`,
): Promise<{ key: string; id: string | undefined }> {
  const input = promptInput(app.page);
  await expect(input).toBeEnabled({ timeout: 30_000 });
  await input.fill(`${SPAWN_PROMPT_MARKER} ${title}`);
  await input.press("Enter");
  const key = await taskKey(app.page, title);
  const id = (await app.page.evaluate(() => window.infinitary.tasks.board())).tasks.find(
    (task) => task.key === key,
  )?.id;
  return { key, id };
}

/**
 * The crewmate ran in a working copy of its own branch: the first mate named
 * none, so the app named it from the task's title.
 */
function ranOnItsBranch(app: LaunchedApp, key: string) {
  return reportLine(app.page, key).filter({
    hasText: new RegExp(`${MOCK_GIT_REPORT_PREFIX} git version \\S+ on ## ${TITLE_BRANCH_PREFIX}`),
  });
}

test("a new task in an Automatic project waits for CPU room, then starts with this computer's memory and identity", async () => {
  test.setTimeout(180_000);
  const userDataDir = scratchDir("infinitary-automatic-placement-");
  seedAutomaticProject(userDataDir);
  const crew = seedGrokCrew(userDataDir);
  const app = await launchApp({
    scenarios: [gitStatus],
    userDataDir,
    withMockProvider: true,
    ...crew,
    env: { ...crew.env, ...SHORT_TICK },
  });
  let id: string | undefined;
  const detail = () =>
    app.page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), id ?? "");
  try {
    await declareProfile(app);
    const release = await holdCpuBusy(app);
    const asked = await askForTask(app);
    const { key } = asked;
    id = asked.id;

    await startsAfterCpuRelease(app, detail, release);
    // Automatic committed this computer (null names the home), not a wait.
    expect((await detail()).placement?.computerId).toBeNull();
    const here = (await detail()).placement?.candidates.find(
      (candidate) => candidate.computerId === null,
    );
    expect(here?.rejections).toEqual([]);
    // The sampler is real: only CPU counters are replayed; memory is this computer's own.
    expect(here?.reading).toMatchObject({
      status: "fresh",
      observation: { cpu: replayedCpu("available"), memory: { totalBytes: totalmem() } },
    });

    const report = ranOnItsBranch(app, key);
    await expect(report).toBeVisible({ timeout: 45_000 });
    console.info("Automatic placement execution:", await report.innerText());
  } finally {
    // The record as it stands, for a run that waited instead.
    if (id)
      await test.info().attach("task.json", {
        body: JSON.stringify(await detail(), null, 2),
        contentType: "application/json",
      });
    await app.close();
  }
});

test("a new task in an Automatic project whose routing names no model starts on this computer's own default", async () => {
  test.setTimeout(180_000);
  const userDataDir = scratchDir("infinitary-automatic-default-");
  seedAutomaticProject(userDataDir);
  // No allowance catalog: routing names no model and defers to the runtime
  // default, as it does for a person whose only model is a custom connection.
  // A project kept on This computer starts such a task on that default, and
  // Automatic waited for a computer with room instead (FI3-1739).
  const app = await launchApp({
    scenarios: [gitStatus],
    userDataDir,
    withMockProvider: true,
    env: SHORT_TICK,
  });
  let id: string | undefined;
  const detail = () =>
    app.page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), id ?? "");
  try {
    await declareProfile(app);
    const release = await holdCpuBusy(app);
    const asked = await askForTask(app);
    id = asked.id;
    await startsAfterCpuRelease(app, detail, release);
    const report = ranOnItsBranch(app, asked.key);
    await expect(report).toBeVisible({ timeout: 45_000 });
    console.info("Automatic placement execution:", await report.innerText());
    // It ran on the default: no routing decision chose a model for it.
    expect((await detail()).tier).toBeNull();
  } finally {
    if (id)
      await test.info().attach("task.json", {
        body: JSON.stringify(await detail(), null, 2),
        contentType: "application/json",
      });
    await app.close();
  }
});

/** The words a task waits with while a Mac short on memory has a task at work, from their owner. */
const ONE_TASK_WAIT = ONE_TASK_ROOM_WAIT.words;

/** The words a task waits with where no start passes a Mac's memory check, from their owner. */
const MEMORY_WAIT = placementWait(
  [{ name: HERE.This, rejections: ["memory-busy"], capacity: null }],
  PLACEMENT_DEMANDS[PROFILE],
).words;

type Asked = { key: string; detail: () => Promise<TaskDetail> };

/** Asks for a task whose crewmate's turn runs until the journey lets it end. */
async function askForHeldTask(app: LaunchedApp, name: string): Promise<Asked> {
  const { key, id } = await askForTask(app, `${name}: ${HELD_CREW_PROMPT_MARKER} in ${PROJECT}`);
  return {
    key,
    detail: () => app.page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), id ?? ""),
  };
}

async function expectState(task: Asked, state: string): Promise<void> {
  await expect.poll(() => placementState(task.detail), { timeout: 90_000 }).toBe(state);
}

/**
 * The app on a Mac short on memory: macOS's level stood in, a recorded
 * reading of a Mac macOS warned on, and idle processors.
 */
async function launchShortOnMemory(
  prefix: string,
  pressure: "warning" | "critical",
  crew: (userDataDir: string) => Pick<LaunchOptions, "env" | "modelsJson"> = () => ({}),
): Promise<LaunchedApp> {
  const userDataDir = scratchDir(prefix);
  seedAutomaticProject(userDataDir);
  const seeded = crew(userDataDir);
  const app = await launchApp({
    scenarios: [heldCrewReport],
    userDataDir,
    withMockProvider: true,
    ...seeded,
    env: { ...seeded.env, ...SHORT_TICK, INFINITARY_MEMORY_PRESSURE: pressure },
  });
  await declareProfile(app);
  const memory = await replayMemoryShort(app);
  await (await holdCpuBusy(app))();
  await expect
    .poll(() => homeReading(app), { timeout: 90_000 })
    .toMatchObject({
      status: "fresh",
      observation: {
        cpu: replayedCpu("available"),
        memory: { ...memory, memoryPressure: pressure },
      },
    });
  return app;
}

/** Lets one held crewmate turn end, once the app has asked its model. */
async function endOneTurn(app: LaunchedApp): Promise<void> {
  const mock = app.mockProvider;
  if (!mock) throw new Error("Holding a turn needs the mock provider");
  await expect.poll(() => mock.heldThreadAnswers(), { timeout: 45_000 }).toBeGreaterThan(0);
  mock.releaseThreadAnswer(1);
}

// Outside request #929: on a 16 or 24 GB Mac no task started while macOS
// warned about memory. One starts at a time there now, and the next says why
// it waits.
test("a Mac short on memory starts one Automatic task at a time and says so", {
  tag: MAC_ONLY_TAG,
}, async () => {
  test.skip(process.platform !== "darwin", "only a Mac reads a memory pressure level");
  test.setTimeout(240_000);
  const app = await launchShortOnMemory("infinitary-one-task-", "warning", seedGrokCrew);
  try {
    const first = await askForHeldTask(app, "First");
    await expectState(first, "started");
    const { placement } = await first.detail();
    expect(placement).toMatchObject({ computerId: null, oneTask: true });
    expect(placement?.candidates[0]?.rejections).toEqual(["memory-busy"]);

    const second = await askForHeldTask(app, "Second");
    await expectState(second, ONE_TASK_WAIT);
    const released = Date.now();
    expect(await second.detail()).toMatchObject({ status: "open", startedAt: null });

    await endOneTurn(app);
    await expectState(second, "started");
    expect((await second.detail()).startedAt).toBeGreaterThanOrEqual(released);
    await expect(reportLine(app.page, first.key)).toBeVisible({ timeout: 45_000 });
    await endOneTurn(app);
    await expect(reportLine(app.page, second.key)).toBeVisible({ timeout: 45_000 });
  } finally {
    await app.close();
  }
});

// The approved plan for #929 counts a task on a computer someone named too.
// With no model routed, the Automatic task starts on the runtime default,
// which sets no room aside.
test("a Mac short on memory counts a task its project names it for", {
  tag: MAC_ONLY_TAG,
}, async () => {
  test.skip(process.platform !== "darwin", "only a Mac reads a memory pressure level");
  test.setTimeout(240_000);
  const app = await launchShortOnMemory("infinitary-one-task-named-", "warning");
  const runsOn = (computer: string | null) =>
    app.page.evaluate(([id, on]) => window.infinitary.devices.runsOn(id, on), [
      PROJECT_ID,
      computer,
    ] as const);
  try {
    // The project's saved computer is this Mac, so the first task goes there by name.
    expect((await runsOn(null)).runsOn).toBeNull();
    const named = await askForHeldTask(app, "Named");
    await expect
      .poll(async () => (await named.detail()).startedAt, { timeout: 90_000 })
      .not.toBeNull();
    expect((await runsOn(AUTOMATIC_COMPUTER)).runsOn).toBe(AUTOMATIC_COMPUTER);
    const automatic = await askForHeldTask(app, "Automatic");
    await expectState(automatic, ONE_TASK_WAIT);
    const released = Date.now();
    await endOneTurn(app);
    await expectState(automatic, "started");
    expect((await automatic.detail()).startedAt).toBeGreaterThanOrEqual(released);
  } finally {
    await app.close();
  }
});

// The approved plan for #929 leaves critical as it was: nothing starts.
test("a Mac at critical memory pressure starts no Automatic task", {
  tag: MAC_ONLY_TAG,
}, async () => {
  test.skip(process.platform !== "darwin", "only a Mac reads a memory pressure level");
  test.setTimeout(180_000);
  const app = await launchShortOnMemory("infinitary-critical-", "critical");
  try {
    const task = await askForHeldTask(app, "Critical");
    await expectState(task, MEMORY_WAIT);
    // A later sweep compared again on newer readings, and still waits.
    const sequence = async () => {
      const reading = await homeReading(app);
      return reading?.status === "fresh" ? reading.observation.sequence : 0;
    };
    const seen = await sequence();
    await expect.poll(sequence, { timeout: 60_000 }).toBeGreaterThan(seen + 2);
    expect(await task.detail()).toMatchObject({ status: "open", startedAt: null });
    expect(await placementState(task.detail)).toBe(MEMORY_WAIT);
  } finally {
    await app.close();
  }
});

test("a premium ask in an Automatic project that no computer can serve waits on the premium reset, and Firstmate hears", async () => {
  test.setTimeout(180_000);
  const userDataDir = scratchDir("infinitary-automatic-premium-");
  seedAutomaticProject(userDataDir);
  // The only model is the crew's Grok, placed at medium: nothing here serves
  // premium. A project kept on This computer holds such an ask on the premium
  // reset and tells Firstmate, which may offer to start it lower; Automatic
  // waited quietly instead, and with no premium model placed nothing ended
  // that wait (FI3-1744).
  const crew = seedGrokCrew(userDataDir);
  const app = await launchApp({
    scenarios: [gitStatus],
    userDataDir,
    withMockProvider: true,
    ...crew,
    env: { ...crew.env, ...SHORT_TICK },
  });
  const mock = app.mockProvider;
  if (!mock) throw new Error("Asking Firstmate needs the mock provider");
  const title = "Fix the ledger footer";
  let id: string | undefined;
  const detail = () =>
    app.page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), id ?? "");
  try {
    // e2e-typed-words: the captain's own ask for a premium model
    const words = "Fix the ledger footer with a premium model.";
    await waitForFirstmateIdle(app.page);
    const answer = mock.scriptFirstmateTurn(
      served({ kind: "user", origin: "captain", body: renderWake(captainTurn(words, false)) }),
      [
        {
          name: "spawn_crewmate",
          args: {
            title,
            goal: "The footer is fixed.",
            user_words: words,
            repo_id: "repo-ledger",
            shape: { premium_ask: true, skipped_plan_because: "A one-line fix" },
          },
        },
      ],
    );
    const input = promptInput(app.page);
    await pressWindowKey(app.app, "l", ["meta"]);
    await expect(input).toBeFocused();
    await typeInto(input, words);
    await input.press("Enter");
    await expect.poll(answer.outcome, { timeout: 30_000 }).toMatchObject({ state: "closed" });
    id = (await app.page.evaluate(() => window.infinitary.tasks.board())).tasks.find(
      (task) => task.title === title,
    )?.id;
    if (!id) throw new Error("The premium ask filed no task");

    // Held on the premium reset, not merely queued for the next sweep. A
    // first reading that could not compare this computer asks again on the
    // next sweep, a tick on.
    await expect.poll(async () => (await detail()).flags.held, { timeout: 90_000 }).toBe(true);
    expect((await detail()).status).toBe("open");

    const told = renderWake({
      facts: {
        kind: "reasoning-wait",
        task: { id, title },
        requested: "premium",
        served: "medium",
        empty: true,
      },
    });
    const heard = () =>
      mock
        .requestBodies()
        .map(
          (body) =>
            providerMessages(body).filter(
              (message) => message.role === "user" && message.text.includes(told),
            ).length,
        )
        .filter((count) => count > 0);
    await expect.poll(heard, { timeout: 30_000 }).not.toHaveLength(0);
    expect(heard().every((count) => count === 1)).toBe(true);
  } finally {
    if (id)
      await test.info().attach("task.json", {
        body: JSON.stringify(await detail(), null, 2),
        contentType: "application/json",
      });
    await app.close();
  }
});

test("a task in an Automatic project that requires a system no computer runs waits, and Firstmate hears at once", async () => {
  test.setTimeout(180_000);
  const userDataDir = scratchDir("infinitary-automatic-system-");
  seedAutomaticProject(userDataDir);
  // INF-720, the captain's Fix 4: INF-653 and INF-665 required Linux, which
  // no computer paired with his runs, and each waited hours on "different
  // required system" until Firstmate happened to look. Nothing is paired
  // here, so this computer is the only one, and the task requires the
  // system it does not run, as its own facts read it.
  const here = process.platform === "linux" ? "linux" : "macos";
  const required = here === "macos" ? "linux" : "macos";
  const app = await launchApp({ scenarios: [gitStatus], userDataDir, withMockProvider: true });
  const mock = app.mockProvider;
  if (!mock) throw new Error("Asking Firstmate needs the mock provider");
  const title = "Compare the test failures on main";
  let id: string | undefined;
  const detail = () =>
    app.page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), id ?? "");
  try {
    // e2e-typed-words: the captain's own ask for a comparison on the other system
    const words = "Compare the two test failures on main on the other system.";
    await waitForFirstmateIdle(app.page);
    const answer = mock.scriptFirstmateTurn(
      served({ kind: "user", origin: "captain", body: renderWake(captainTurn(words, false)) }),
      [
        {
          name: "spawn_crewmate",
          args: {
            title,
            goal: "Each failure is named a baseline failure or a flake.",
            user_words: words,
            repo_id: "repo-ledger",
            shape: { skipped_plan_because: "A bounded comparison" },
            placement_requirements: { systems: [required] },
          },
        },
      ],
    );
    const input = promptInput(app.page);
    await pressWindowKey(app.app, "l", ["meta"]);
    await expect(input).toBeFocused();
    await typeInto(input, words);
    await input.press("Enter");
    await expect.poll(answer.outcome, { timeout: 30_000 }).toMatchObject({ state: "closed" });
    const filed = (await app.page.evaluate(() => window.infinitary.tasks.board())).tasks.find(
      (task) => task.title === title,
    );
    id = filed?.id;
    if (!filed || !id) throw new Error("The ask filed no task");

    const told = renderWake({
      facts: {
        kind: "system-wait",
        task: { id, key: filed.key, title },
        required: [required],
        computers: [{ name: HERE.This, system: here }],
      },
    });
    const heard = () =>
      mock
        .requestBodies()
        .map(
          (body) =>
            providerMessages(body).filter(
              (message) => message.role === "user" && message.text.includes(told),
            ).length,
        )
        .filter((count) => count > 0);
    await expect.poll(heard, { timeout: 30_000 }).not.toHaveLength(0);
    expect(heard().every((count) => count === 1)).toBe(true);
    const waiting = await detail();
    expect(waiting).toMatchObject({ status: "open", startedAt: null });
    expect(waiting.placement).toBeUndefined();
  } finally {
    if (id)
      await test.info().attach("task.json", {
        body: JSON.stringify(await detail(), null, 2),
        contentType: "application/json",
      });
    await app.close();
  }
});

// INF-1429: a task the captain asked to run on Fable started on a computer
// with no Fable sign-in, on another model. A model no computer serves now
// holds the task in a wait naming it, and Firstmate is told once to ask.
test("a task in an Automatic project naming a model no computer serves waits, and Firstmate hears once", async () => {
  test.setTimeout(180_000);
  const userDataDir = scratchDir("infinitary-automatic-named-");
  seedAutomaticProject(userDataDir);
  const app = await launchApp({ scenarios: [gitStatus], userDataDir, withMockProvider: true });
  const mock = app.mockProvider;
  if (!mock) throw new Error("Asking Firstmate needs the mock provider");
  const title = "Find why the phone hides the crew";
  // The hermetic app's models.json defines no such model, so nothing serves it.
  const named = `${MOCK_PROVIDER_ID}/mock-9`;
  let id: string | undefined;
  const detail = () =>
    app.page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), id ?? "");
  try {
    // e2e-typed-words: the captain's own ask for the work on a model they name
    const words = "Find why the phone hides the crew, on mock-9.";
    await waitForFirstmateIdle(app.page);
    const answer = mock.scriptFirstmateTurn(
      served({ kind: "user", origin: "captain", body: renderWake(captainTurn(words, false)) }),
      [
        {
          name: "spawn_crewmate",
          args: {
            title,
            goal: "The reason the phone hides the crew is found.",
            user_words: words,
            repo_id: "repo-ledger",
            shape: { skipped_plan_because: "A bounded look", override_model_id: named },
          },
        },
      ],
    );
    const input = promptInput(app.page);
    await pressWindowKey(app.app, "l", ["meta"]);
    await expect(input).toBeFocused();
    await typeInto(input, words);
    await input.press("Enter");
    await expect.poll(answer.outcome, { timeout: 30_000 }).toMatchObject({ state: "closed" });
    const filed = (await app.page.evaluate(() => window.infinitary.tasks.board())).tasks.find(
      (task) => task.title === title,
    );
    id = filed?.id;
    if (!filed || !id) throw new Error("The ask filed no task");

    const told = renderWake({
      facts: { kind: "named-model-wait", task: { id, key: filed.key, title }, model: named },
    });
    const heard = () =>
      mock
        .requestBodies()
        .map(
          (body) =>
            providerMessages(body).filter(
              (message) => message.role === "user" && message.text.includes(told),
            ).length,
        )
        .filter((count) => count > 0);
    await expect.poll(heard, { timeout: 30_000 }).not.toHaveLength(0);
    expect(heard().every((count) => count === 1)).toBe(true);
    const waiting = await detail();
    expect(waiting).toMatchObject({ status: "open", startedAt: null });
    expect(waiting.placement).toBeUndefined();
    expect(waiting.runsOn?.reason).toBe(placementNamedModelWait(named).words);
  } finally {
    if (id)
      await test.info().attach("task.json", {
        body: JSON.stringify(await detail(), null, 2),
        contentType: "application/json",
      });
    await app.close();
  }
});

// INF-1381: the captain confirmed the user's Dynamic routing switch is off.
// Real services, account vault, routing and Pi must still reach a coding turn.
// Only the provider endpoint and git-status response are disposable stand-ins.
test("upgrading Dynamic routing off keeps work at home on its signed-in account and explicit model", async () => {
  const userDataDir = scratchDir("infinitary-routing-off-");
  const beforeAlwaysRoute = MIGRATIONS.indexOf(migrateAlwaysRoute);
  seedAutomaticProject(userDataDir, beforeAlwaysRoute);
  const crew = seedGrokCrew(userDataDir);
  const modelsJson = crew.modelsJson;
  if (typeof modelsJson !== "function")
    throw new Error("The isolated crew needs its model catalog");
  const db = openDatabase(userDataDir, beforeAlwaysRoute);
  db.prepare("INSERT INTO settings (key, value) VALUES ('routing', ?)").run(
    JSON.stringify({ dynamicRouting: false, pins: [{ provider: "xai", id: "alternate" }] }),
  );
  db.close();
  const app = await launchApp({
    scenarios: [gitStatus],
    userDataDir,
    withMockProvider: true,
    ...crew,
    // No configured key on the model definition: only acct_crew can serve it.
    modelsJson: (port) => {
      const config = JSON.parse(modelsJson(port));
      delete config.providers.xai.apiKey;
      return JSON.stringify(config);
    },
    env: { ...crew.env, ...SHORT_TICK },
  });
  try {
    const { key, id } = await askForTask(app);
    const report = ranOnItsBranch(app, key);
    await expect(report).toBeVisible({ timeout: 45_000 });
    const reportText = await report.innerText();
    const detail = await app.page.evaluate(
      (taskId) => window.infinitary.tasks.detail(taskId),
      id ?? "",
    );
    expect(detail.model).toBe(`xai/${starterFor("xai", "medium")}`);
    const accountId = readSavedData(
      userDataDir,
      (saved) => new TaskStore(saved).get(id ?? "")?.accountId,
    );
    expect(accountId).toBe("acct_crew");
    await app.page.getByRole("button", { name: "Settings", exact: true }).click();
    await app.page.getByRole("tab", { name: "Intelligence", exact: true }).click();
    const savedPins = app.page.locator("[data-dormant-pins]");
    await expect(savedPins).toBeVisible();
    await expect(app.page.locator('[data-setting="dynamic-routing"]')).toHaveCount(0);
    const prior = await app.page.evaluate(() => window.infinitary.settings.getRouting());
    expect(prior.pins).toEqual([]);
    expect(prior.dormantPins).toEqual([{ provider: "xai", id: "alternate" }]);
    await pressKey(savedPins.getByRole("button", { name: m.settingsModelsRestorePins() }), "Enter");
    await expect(savedPins).toHaveCount(0);
    expect((await app.page.evaluate(() => window.infinitary.settings.getRouting())).pins).toEqual(
      prior.dormantPins,
    );
    await test.info().attach("routing-off-startup.json", {
      body: JSON.stringify({ model: detail.model, accountId, report: reportText, detail }, null, 2),
      contentType: "application/json",
    });
    console.info(
      "Routing-off execution:",
      JSON.stringify({ model: detail.model, accountId, report: reportText }),
    );
  } finally {
    await app.close();
  }
});
