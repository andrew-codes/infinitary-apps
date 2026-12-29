import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { antigravityAvailableModels } from "../../src/core/antigravity/antigravityModels";
import { ANTIGRAVITY_CONTROL_PROFILE } from "../../src/core/antigravity/antigravitySession";
import { readUsageReport } from "../../src/core/antigravity/antigravityUsage";
import { DevicePairing } from "../../src/core/devices/pairing";
import { startComputerAccounts } from "../../src/core/helper/accounts";
import { joinHome } from "../../src/core/helper/join";
import { startSignIns } from "../../src/core/helper/signIns";
import { hostEnv } from "../../src/core/hostEnv";
import { appPathsFor, crewmateSessionsDir } from "../../src/core/paths";
import { PI_CONTROL_PROFILE } from "../../src/core/pi/controlProfile";
import { seedTask } from "../../src/core/tasks/seedTask";
import { ANTIGRAVITY_PROVIDER_ID } from "../../src/shared/antigravity";
import { deviceSetupTitle } from "../../src/shared/deviceSetup";
import * as m from "../../src/shared/i18n/messages.generated";
import { GOOGLE_DATA_KEPT } from "../../src/shared/integrations";
import { fencedAnswer, GOOGLE_DATA_FENCE } from "../../src/shared/outsideData";
import { runAntigravityMultiAccount, runComingSoonProviders } from "../../src/shared/providers";
import { outsideDataDeletedNote } from "../../src/shared/savedOutsideData";
import { signInPlace } from "../../src/shared/signIns";
import type { AgyStep } from "../helpers/agyStandIn";
import { claimedPort } from "../helpers/claimedPort";
import { startPlacedHome } from "../helpers/placedHome";
import { scratchDir } from "../helpers/scratchDirs";
import { ANTIGRAVITY_ON, agyHome, standInAgy } from "./agyStandIn";
import { showComputerAccounts } from "./deviceFixtures";
import { startHelper } from "./helperRun";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { heroShot, regionShot } from "./pictures";
import { endRunWork, homes, ME, pairings, RUN_START_TIMEOUT_MS, user, work } from "./runWork";
import { shownCard } from "./stack";
import { focusOn, pressKey } from "./windowKeys";

const COMPUTER = "Mac mini";
const LINK = "https://accounts.google.com/o/oauth2/auth?access_type=offline&client_id=agy";
const CODE = "4/0Abc-stand-in-code";

test.afterEach(endRunWork);

// The computer and the home this journey runs in its own process run
// Antigravity, which is off for now for everyone, as the launched app and the
// `work` processes do through ANTIGRAVITY_ON.
runComingSoonProviders(true);
runAntigravityMultiAccount(true);

// Approved Antigravity work-computer plan + INF-9071 part 2 (per-account folders):
// a new Antigravity account on a paired computer signs into its own folder by
// passing Google's link and code through Settings, and shows the work computer's meter.
test("a paired computer receives Google's code from home for its Antigravity folder", async () => {
  test.setTimeout(120_000);
  const worker = user();
  const agy = standInAgy({
    acp: { auth: "required", turns: [] },
    login: {
      stdout: `Open this link in a browser to log in with Google:\n\n  ${LINK}\n\nThen paste the authorization code, or the full URL of the page you land on, and press Enter:\n`,
      readCode: true,
    },
    print: { stdout: readFileSync("tests/fixtures/antigravity/usage-report.json", "utf8") },
  });
  agyHome(agy)(worker.homeDir);
  const launched = await launchApp({ withMockProvider: true, env: ANTIGRAVITY_ON });
  try {
    const { app, page } = launched;
    await app.evaluate(({ shell }) => {
      const state = globalThis as unknown as { opened: string[] };
      state.opened = [];
      shell.openExternal = async (url) => {
        state.opened.push(url);
      };
    });
    const opened = () => app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened);
    const invite = await page.evaluate(() => window.infinitary.devices.invite({ kind: "work" }));
    const joined = await joinHome({
      text: invite.link,
      dataDir: worker.dataDir,
      io: { say: () => {}, ask: async () => "yes" },
      device: { name: COMPUTER, user: { name: "builder", uid: ME.uid + 1 } },
      timeoutMs: 5_000,
    });
    if (!joined.ok) throw new Error(joined.reason);
    const program = () => ({ command: join(worker.homeDir, ".local", "bin", "agy"), args: [] });
    const started = startHelper({
      dataDir: worker.dataDir,
      say: () => {},
      signIns: (options) =>
        startSignIns({
          ...options,
          accounts: (accountOptions) =>
            startComputerAccounts({
              ...accountOptions,
              claude: { available: () => false },
              clock: false,
              antigravity: {
                program,
                readUsage: (account) =>
                  readUsageReport({
                    env: hostEnv({ HOME: worker.homeDir }),
                    launch: program,
                    ...(account?.geminiDir ? { geminiDir: account.geminiDir } : {}),
                    ...(account?.readHome ? { readHome: account.readHome } : {}),
                  }),
              },
            }),
        }),
    });
    if (!started.ok) throw new Error(started.reason);
    try {
      const setup = deviceSetupTitle(
        signInPlace({ name: COMPUTER, user: "builder", onThisMac: true }),
      );
      await expect(shownCard(page, setup)).toBeVisible({ timeout: 25_000 });
      await page.getByRole("button", { name: "Not now", exact: true }).click();
      await resizeWindow(app, page, { width: 1280, height: 1000 });
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      await page.getByRole("tab", { name: "Intelligence", exact: true }).click();
      const group = await showComputerAccounts(page, joined.grant.deviceId);
      const chip = group.locator(`[data-connect-provider="${ANTIGRAVITY_PROVIDER_ID}"]`);
      await expect(chip).toBeVisible({ timeout: 25_000 });
      await pressKey(chip, "Enter");
      const warning = group.locator(`[data-sign-in-warning="${ANTIGRAVITY_PROVIDER_ID}"]`);
      await expect(warning).toContainText(m.accountsAntigravityWarningRuns({ here: "Builder" }));
      await regionShot(group, test.info().outputPath("antigravity-terms.png"));
      await pressKey(
        warning.getByRole("button", { name: m.accountsAntigravitySignInGo() }),
        "Enter",
      );
      const code = group.getByPlaceholder(m.settingsDevicesSignInsPasteCode());
      await expect(code).toBeVisible();
      await regionShot(group, test.info().outputPath("antigravity-code.png"));
      await group.getByRole("button", { name: m.settingsDevicesSignInsOpenLink() }).click();
      await expect.poll(opened).toEqual([LINK]);
      await code.fill(CODE);
      await pressKey(code, "Enter");
      await expect.poll(() => agy.log().flatMap((entry) => entry.code ?? [])).toEqual([CODE]);
      const signIns = () => page.evaluate(() => window.infinitary.devices.signIns());
      await expect
        .poll(async () => {
          const rows = await signIns();
          const device = rows.find((row) => row.deviceId === joined.grant.deviceId);
          const account = device?.signIns?.accounts.find(
            (row) => row.providerId === ANTIGRAVITY_PROVIDER_ID,
          );
          const meter = device?.signIns?.quota?.providers.find(
            (row) => row.accountId === account?.id,
          );
          return meter?.windows.map((window) => [
            window.id,
            Math.round(window.percentRemaining ?? -1),
          ]);
        })
        .toEqual([
          ["model:claude+gpt:7d", 100],
          ["model:gemini:7d", 98],
        ]);
      const dir = process.env.INFINITARY_ANTIGRAVITY_EVIDENCE;
      if (dir) await heroShot(app, page, { region: group, name: "antigravity-on-computers", dir });
      // Approved work-computer plan, part 2: the row's menu signs in with another
      // Google account there. The program now answers as signed in, so the folder's
      // check would end the sign-in; only a press that skips it runs Google's sign-in.
      writeFileSync(
        agy.scenarioPath,
        JSON.stringify({
          ...JSON.parse(readFileSync(agy.scenarioPath, "utf8")),
          acp: { turns: [] },
        }),
      );
      const kebab = group.locator("[data-account-row]").getByRole("button", {
        name: m.settingsSubscriptionsRowActions({ account: "Personal" }),
      });
      await focusOn(kebab);
      await pressKey(kebab, "Enter");
      const another = page.getByRole("menuitem", {
        name: new RegExp(m.settingsSubscriptionsMenuSignInAnother()),
      });
      await expect(another).toContainText(
        m.settingsSubscriptionsMenuSignInAnotherDetailThere({ here: "Builder" }),
      );
      await regionShot(page.getByRole("menu"), test.info().outputPath("antigravity-menu.png"));
      await focusOn(another);
      await pressKey(another, "Enter");
      const again = group.getByPlaceholder(m.settingsDevicesSignInsPasteCode());
      await expect(again).toBeVisible();
      await group.getByRole("button", { name: m.settingsDevicesSignInsOpenLink() }).click();
      await expect.poll(opened).toEqual([LINK, LINK]);
      await again.fill(CODE);
      await pressKey(again, "Enter");
      await expect.poll(() => agy.log().flatMap((entry) => entry.code ?? [])).toEqual([CODE, CODE]);
      expect(agy.log().filter((entry) => entry.args?.includes("--login"))).toHaveLength(2);
      await regionShot(group, test.info().outputPath("antigravity-account.png"));
    } finally {
      await started.run.stop();
    }
  } finally {
    await launched.close();
  }
});

/**
 * A Gemini crewmate's task on a paired computer that runs work, signed in
 * there and not started yet, the stand-in program playing `turns`.
 */
async function geminiThere(turns: AgyStep[][], options: { keepsStore?: true } = {}) {
  const worker = user();
  const [model] = antigravityAvailableModels();
  if (!model) throw new Error("No shipped Antigravity model.");
  const agy = standInAgy({
    acp: { models: [model], currentModel: model.id, resume: true, turns, ...options },
    login: { exit: 0 },
    print: { stdout: readFileSync("tests/fixtures/antigravity/usage-report.json", "utf8") },
  });
  agyHome(agy)(worker.homeDir);
  const env = { ...worker.env, ...ANTIGRAVITY_ON };
  const userData = scratchDir("infinitary-paired-antigravity-home-");
  const port = await claimedPort();
  const pairing = new DevicePairing({
    dir: join(userData, "devices"),
    onProblem: () => {},
    ownUid: ME.uid + 1,
  });
  pairings.push(pairing);
  const home = startPlacedHome({
    userData,
    port,
    pairing: () => pairing,
    now: Date.now,
    binding: { backend: "antigravity", accountId: "home-google-ai" },
    profiles: { pi: PI_CONTROL_PROFILE, antigravity: ANTIGRAVITY_CONTROL_PROFILE },
  });
  homes.push(home);
  await home.listen();
  const { link } = pairing.invite({ kind: "work", at: `127.0.0.1:${port}` });
  await home.settled();
  expect(await work(["join", link], env, "yes\n").exited).toBe(0);
  const deviceId = pairing.list()[0]?.id ?? "";
  const running = work(["run"], env);
  const owner = "task-print-alignment";
  seedTask(home.tasks, {
    id: owner,
    title: "Check print alignment",
    prompt: "Check the alignment of the print proof.",
    status: "queued",
    deviceId,
  });
  const ready = () =>
    expect
      .poll(() => home.placed.ready(deviceId, owner), { timeout: RUN_START_TIMEOUT_MS })
      .toBe(true);
  await ready();
  await home.signIns.start(deviceId, ANTIGRAVITY_PROVIDER_ID, "oauth");
  await expect
    .poll(async () => (await home.placed.served(deviceId)).accounts.has(model.provider))
    .toBe(true);
  return { model, agy, env, home, userData, deviceId, running, owner, ready };
}

// Approved Antigravity work-computer plan: the session belongs to the work
// computer and reopens from its own provider token, not a home sign-in.
test("a Gemini crewmate resumes on the work computer and its signed-out account stops serving", async () => {
  test.setTimeout(120_000);
  const { model, agy, env, home, deviceId, running, owner, ready } = await geminiThere([
    [{ say: "The print alignment is correct." }],
    [{ signedOut: true }],
  ]);
  const binding = await home.supervisor.placement.placedBinding(deviceId, model.provider);
  expect(binding).toMatchObject({ backend: "antigravity" });
  expect(binding.accountId).not.toBe("home-google-ai");
  await home.supervisor.starts.dispatchQueuedTask(owner);
  await expect.poll(() => home.tasks.get(owner)?.activity).toBe("idle");
  const resume = home.tasks.get(owner)?.sessionFile;
  expect(resume).toEqual(expect.stringMatching(/^antigravity:/));
  running.child.kill("SIGTERM");
  expect(await running.exited).toBe(0);
  await expect.poll(() => home.devices.inReach(deviceId)).toBe(false);
  work(["run"], env);
  await ready();
  await home.supervisor.steer.steerCrewmate(owner, "Check the next page.", "captain");
  await expect.poll(() => agy.log().some((entry) => entry.method === "session/resume")).toBe(true);
  expect(home.tasks.get(owner)?.sessionFile).toBe(resume);
  await expect
    .poll(() => home.placed.cutOffOf(`${binding.accountId}@${deviceId}`)?.class)
    .toBe("signed_out");
  await expect(home.supervisor.placement.placedBinding(deviceId, model.provider)).rejects.toThrow();
});

// INF-17920: Google or X content past its days "no longer stays in the Antigravity
// program's own conversation store ... on every computer that runs work". The store there
// goes whole with the words, and a task still open goes on in a new conversation that is
// told what it was doing.
test("Google's words go with a Gemini crewmate's own store on the work computer, and its next turn hears its brief again", async () => {
  test.setTimeout(120_000);
  const words = "Payment for invoice 2214 is due by Nov 4.";
  const readAt = Date.now() - 31 * 24 * 60 * 60 * 1000;
  const output = fencedAnswer(words, {
    label: GOOGLE_DATA_FENCE,
    value: "00aa11bb22cc33dd",
    at: readAt,
  });
  const { agy, home, userData, owner, deviceId } = await geminiThere(
    [
      [
        { shell: { command: "infinitary-integrations-axi call Google read_message", output } },
        { say: "Lena's invoice is noted." },
      ],
      [{ say: "The next page is aligned." }],
    ],
    { keepsStore: true },
  );
  await home.supervisor.starts.dispatchQueuedTask(owner);
  await expect.poll(() => home.tasks.get(owner)?.activity).toBe("idle");
  const there = home.placed.folders(deviceId, owner)?.sessions ?? "";
  const here = crewmateSessionsDir(appPathsFor(userData), owner);
  const holding = (dir: string) =>
    readdirSync(dir, { recursive: true, withFileTypes: true }).flatMap((entry) =>
      entry.isFile() && readFileSync(join(entry.parentPath, entry.name), "utf8").includes(words)
        ? [entry.name.replace(/^standin-\w+/, "conversation")]
        : [],
    );
  await expect.poll(() => holding(there).sort()).toEqual(["conversation.db", "conversation.jsonl"]);
  // The program's store stays on that computer; only the app's own record comes home.
  await expect.poll(() => holding(here)).toEqual(["conversation.jsonl"]);
  const first = home.tasks.get(owner)?.sessionFile;
  const record = home.tasks.get(owner);
  if (!record) throw new Error("no task record");

  const note = outsideDataDeletedNote(GOOGLE_DATA_KEPT.what);
  const kinds = [{ label: GOOGLE_DATA_FENCE, until: readAt + 1, note }];
  expect(await home.placed.deleteOutside(record, { kinds, legacy: [], store: true })).toMatchObject(
    { visit: "changed", storeWent: true },
  );
  expect(existsSync(join(there, "antigravity"))).toBe(false);
  expect([...holding(there), ...holding(here)]).toEqual([]);

  await home.supervisor.steer.steerCrewmate(owner, "Check the next page.", "captain");
  await expect.poll(() => home.tasks.get(owner)?.outcome).toBe("The next page is aligned.");
  expect(home.tasks.get(owner)?.sessionFile).not.toBe(first);
  const prompts = readFileSync(agy.logPath, "utf8")
    .split("\n")
    .filter((line) => line.includes('"session/prompt"'));
  expect(prompts.at(-1)).toContain("your earlier conversation could not be reopened");
  expect(prompts.at(-1)).toContain("Check the alignment of the print proof.");
  expect(prompts.at(-1)).toContain("Check the next page.");

  // The new conversation's store goes with the close, whatever it read.
  expect(existsSync(join(there, "antigravity"))).toBe(true);
  home.tasks.close(owner, { status: "done", reason: "answered", actor: "captain" });
  const closed = home.tasks.get(owner);
  if (!closed) throw new Error("no task record");
  await expect
    .poll(() => home.placed.removeClosedTaskTemp(closed).then(({ status }) => status))
    .not.toBe("pending");
  expect(existsSync(join(there, "antigravity"))).toBe(false);
  expect(readdirSync(there).some((name) => name.endsWith(".jsonl"))).toBe(true);
});
