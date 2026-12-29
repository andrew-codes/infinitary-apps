import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { feedLineFrom } from "@shared/feed";
import { joinHome } from "../../src/core/helper/join";
import { SILENCE_RECORD_FILE } from "../../src/core/silence/record";
import { silenceTimesAt } from "../../src/core/silence/rule";
import { RUN_MARKER, RunMarkerSchema } from "../../src/main/runCommand";
import { runLabelOf } from "../../src/shared/codeNames";
import { canPause, pausesOf } from "../helpers/pausedProcess";
import { scratchDir } from "../helpers/scratchDirs";
import { seedMockModelCatalog } from "./accountFixtures";
import { endCommands, run, runEnv } from "./commandRun";
import { launchApp } from "./launch";
import { mockModelsJson } from "./mockModels";
import { SPAWN_PROMPT_MARKER, startMockProvider } from "./mockProvider";
import { promptInput } from "./prompt";
import { activityFrame, expandDock } from "./rails";
import { endRunWork, ME, user, work } from "./runWork";
import {
  HELD_MOVE_TURN_MARKER,
  HELD_MOVE_TURN_REPORT,
  heldMoveTurn,
} from "./scenarios/heldMoveTurn";
import {
  afterStandIn,
  type ServiceManagerStandIn,
  serviceManagerStandIn,
} from "./serviceManagerStandIn";
import { MAC_ONLY_TAG } from "./tags";

/**
 * The guard outside a server (docs/run.md, "When the system pauses it";
 * INF-17278's approved plan, part "Wake or restart a first mate that goes
 * silent"): a server a Mac pauses whole is woken with its work going on,
 * one that stays paused is ended once and started again by its service
 * manager, and "a stuck main thread and a busy one must never be
 * restarted". The server is the built app's own run, the pause is a Mac's
 * own, or on Linux a frozen control group standing in for a server in which
 * nothing runs (tests/helpers/pausedProcess.ts), the service manager a
 * stand-in, and the guard counts ten times as fast.
 */

const SPEED = Number(process.env.INFINITARY_JOURNEY_GUARD_SPEED ?? 10);
const TIMES = silenceTimesAt(SPEED);
/** Past the end of a paused server by half as long again. */
const PAST_THE_END = 1.5 * TIMES.endAfter;
const GUARD = { INFINITARY_SILENCE_GUARD: String(SPEED) };
const LABEL = runLabelOf("dev");
const COMPUTER = "Studio Mac";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let standIn: ServiceManagerStandIn | null = null;
/** Each guarded server's data folder, whose guard's notes say why it did or did not act. */
const guardedFolders: string[] = [];
test.afterEach(async () => {
  const testInfo = test.info();
  for (const folder of guardedFolders.splice(0))
    await testInfo.attach("guard.log", { body: guardLog(folder), contentType: "text/plain" });
  const kept = standIn;
  standIn = null;
  try {
    afterStandIn(kept, testInfo.status !== testInfo.expectedStatus, () =>
      testInfo.outputPath("service-manager"),
    );
  } finally {
    endCommands();
    await endRunWork();
  }
});

/**
 * Runs `source` in the main process of a run started with `--inspect=0`; what it answers, once it
 * does. `said` holds the output of every run so far, of which this is the `nth`.
 */
async function insideOf(said: () => string, nth = 1) {
  const addresses = () => [...said().matchAll(/Debugger listening on (ws:\S+)/g)];
  await expect.poll(() => addresses().length, { timeout: 60_000 }).toBeGreaterThanOrEqual(nth);
  const socket = new WebSocket(addresses()[nth - 1]?.[1] ?? "");
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  let asked = 0;
  return (source: string) => {
    asked += 1;
    const id = asked;
    const answer = new Promise<unknown>((resolve) => {
      socket.addEventListener("message", (event) => {
        const said = JSON.parse(String(event.data));
        if (said.id === id) resolve(said.result?.result?.value);
      });
    });
    socket.send(
      JSON.stringify({
        id,
        method: "Runtime.evaluate",
        params: { expression: source, returnByValue: true },
      }),
    );
    return answer;
  };
}

const guardLog = (dataDir: string) => {
  const path = join(dataDir, "guard.log");
  return existsSync(path) ? readFileSync(path, "utf8") : "";
};

const silentLines = async (page: Page) =>
  (await page.evaluate(() => window.infinitary.feed.recent()))
    .map((line) => line.text)
    .filter((text) => text.includes("woken") || text.includes("so it was restarted"));

/** Activity's words, whose minutes a sped-up guard rounds up to one. */
const lineOf = (outcome: "woken" | "restarted", name?: string) =>
  feedLineFrom({
    type: "server_silent",
    outcome,
    silentMs: SPEED === 1 && outcome === "restarted" ? 5 * 60_000 : 60_000,
    ...(name ? { name } : {}),
  })?.text ?? "";

async function picture(page: Page, name: string) {
  await expandDock(page, "activity");
  await expect(activityFrame(page).locator("[data-feed-row]").last()).toBeVisible();
  const path = test.info().outputPath(`${name}.png`);
  await page.screenshot({ path });
  await test.info().attach(name, { path, contentType: "image/png" });
}

test("a first mate that stays paused is restarted once, and not again within the hour", async () => {
  test.skip(!canPause(), "freezing a control group takes an administrator, which this one lacks");
  test.setTimeout(180_000 + 12 * TIMES.endAfter);
  const provider = await startMockProvider({ scenarios: [heldMoveTurn] });
  try {
    const userDataDir = scratchDir("infinitary-silence-guard-");
    guardedFolders.push(userDataDir);
    seedMockModelCatalog(userDataDir, mockModelsJson(provider.port));
    const homeDir = scratchDir("infinitary-silence-guard-home-");
    standIn = serviceManagerStandIn(homeDir);
    standIn.switches(LABEL, ["--inspect=0"]);
    const opened = await launchApp({
      userDataDir,
      homeDir,
      env: { ...standIn.env, ...GUARD, INFINITARY_WINDOW_STARTS_RUN: "1" },
    });
    const { page } = opened;
    const manager = standIn;
    const holder = () =>
      RunMarkerSchema.parse(JSON.parse(readFileSync(join(userDataDir, RUN_MARKER), "utf8"))).pid;
    const pausesOfRun = async (nth: number) =>
      pausesOf(holder(), await insideOf(() => manager.said(LABEL), nth));
    let pauses: ReturnType<typeof pausesOf> | undefined;
    try {
      await test.step("a crewmate's turn is going as the first mate is paused", async () => {
        const input = promptInput(page);
        await expect(input).toBeEnabled({ timeout: 60_000 });
        await input.fill(`${SPAWN_PROMPT_MARKER} ${HELD_MOVE_TURN_MARKER} on the checklist`);
        await input.press("Enter");
        await expect.poll(() => provider.heldRequests(), { timeout: 60_000 }).toBe(1);
      });

      await test.step("paused past every wake, it is ended once and started again", async () => {
        pauses = await pausesOfRun(1);
        pauses.held();
        await expect
          .poll(() => manager.runs(LABEL).length, { timeout: 60_000 + 2 * TIMES.endAfter })
          .toBe(2);
        pauses = undefined;
        expect(manager.exits(LABEL)).toEqual([null]);
        expect(guardLog(userDataDir).match(/is woken/g)?.length).toBeGreaterThanOrEqual(3);
        await expect.poll(holder, { timeout: 60_000 }).toBe(manager.runs(LABEL)[1]);
        await expect
          .poll(() => silentLines(page).catch(() => []), { timeout: 60_000 })
          .toHaveLength(1);
        expect((await silentLines(page))[0]).toContain("so it was restarted");
        await picture(page, "restarted-in-activity");
      });

      await test.step("paused again within the hour, it is not restarted", async () => {
        pauses = await pausesOfRun(2);
        pauses.held();
        await sleep(PAST_THE_END);
        expect(manager.runs(LABEL)).toHaveLength(2);
        expect(guardLog(userDataDir).match(/is ended/g), guardLog(userDataDir)).toHaveLength(1);
        const goesOn = pauses.letGo();
        pauses = undefined;
        if (!goesOn) return;
        await expect
          .poll(() => silentLines(page).catch(() => []), { timeout: 60_000 })
          .toHaveLength(2);
        expect((await silentLines(page))[1]).toContain("woken");
      });
    } finally {
      pauses?.letGo();
      await opened.close();
    }
  } finally {
    await provider.close();
  }
});

test("a first mate the system pauses once goes on in the same process with the turn it was in", {
  tag: MAC_ONLY_TAG,
}, async () => {
  test.skip(
    process.platform !== "darwin",
    "Linux pauses no single program, so no wake there lifts a pause",
  );
  test.setTimeout(240_000 + 4 * TIMES.wakeAfter);
  const provider = await startMockProvider({ scenarios: [heldMoveTurn] });
  try {
    const userDataDir = scratchDir("infinitary-silence-woken-");
    seedMockModelCatalog(userDataDir, mockModelsJson(provider.port));
    const ran = run(await runEnv(userDataDir, GUARD), [], ["--inspect=0"]);
    await ran.started();
    const inside = await insideOf(ran.error);
    const opened = await launchApp({ userDataDir });
    try {
      const { page } = opened;
      const title = `${HELD_MOVE_TURN_MARKER} on the checklist`;
      const input = promptInput(page);
      await expect(input).toBeEnabled({ timeout: 60_000 });
      await input.fill(`${SPAWN_PROMPT_MARKER} ${title}`);
      await input.press("Enter");
      await expect.poll(() => provider.heldRequests(), { timeout: 60_000 }).toBe(1);

      const pausedAt = Date.now();
      pausesOf(ran.child.pid ?? -1, inside).once();
      expect(await inside("6 * 7")).toBe(42);
      expect(Date.now() - pausedAt).toBeGreaterThanOrEqual(TIMES.wakeAfter - TIMES.beat);

      // The model's stream the turn waits on stayed open through the pause: a turn begun again would ask anew.
      expect(provider.heldRequests()).toBe(1);

      provider.releaseHeldCrew();
      // The window drops a first mate it heard nothing from for 10 seconds, and its reads are
      // refused until it has reached it again.
      await expect(async () => {
        const outcome = await page.evaluate(async (wanted) => {
          const { tasks } = await window.infinitary.tasks.board();
          const id = tasks.find((task) => task.title === wanted)?.id;
          return id ? (await window.infinitary.tasks.detail(id))?.outcome : null;
        }, title);
        expect(outcome).toContain(HELD_MOVE_TURN_REPORT);
      }).toPass({ timeout: 60_000 });
      expect(ran.child.exitCode).toBeNull();
      expect(await silentLines(page)).toEqual([lineOf("woken")]);
      await picture(page, "woken-in-activity");
    } finally {
      await opened.close();
    }
  } finally {
    await provider.close();
  }
});

/** What a first mate that runs but does not answer is doing, longer than a paused one would last. */
const NOT_ANSWERING = {
  stuck: `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${PAST_THE_END})`,
  busy: `{ const until = Date.now() + ${PAST_THE_END}; while (Date.now() < until); }`,
};
test("a first mate whose main thread is stuck or busy is never restarted, and one stopped with a signal is not even woken", async () => {
  test.setTimeout(180_000 + 2 * PAST_THE_END);
  const start = async () => {
    const userDataDir = scratchDir("infinitary-silence-runs-");
    // Marked as its service manager's own, so nothing but what the guard reads keeps it from an end.
    const manager = serviceManagerStandIn(userDataDir);
    const env = await runEnv(userDataDir, {
      ...manager.env,
      ...GUARD,
      INFINITARY_RUN_AGENT: LABEL,
    });
    const ran = run(env, [], ["--inspect=0"]);
    await ran.started();
    const inside = await insideOf(ran.error);
    return { ran, inside, userDataDir };
  };
  // One after another: on Linux, runs started together can claim one display between them.
  const notAnswering = [];
  for (const source of Object.values(NOT_ANSWERING))
    notAnswering.push({ source, ...(await start()) });
  const stopped = await start();
  // Each guard sees its server run before anything goes wrong.
  await sleep(6 * TIMES.beat);
  await Promise.all([
    ...notAnswering.map(async ({ source, ran, inside, userDataDir }) => {
      void inside(source);
      await sleep(PAST_THE_END);
      expect(await inside("6 * 7")).toBe(42);
      expect(ran.child.exitCode).toBeNull();
      expect(guardLog(userDataDir)).not.toContain("is ended");
      expect(existsSync(join(userDataDir, SILENCE_RECORD_FILE))).toBe(false);
    }),
    (async () => {
      const { ran, inside, userDataDir } = stopped;
      ran.child.kill("SIGSTOP");
      await sleep(PAST_THE_END);
      const state = execFileSync("ps", ["-o", "stat=", "-p", String(ran.child.pid)]);
      expect(String(state).trim()).toMatch(/^T/);
      expect(guardLog(userDataDir)).toBe("");
      ran.child.kill("SIGCONT");
      expect(await inside("6 * 7")).toBe(42);
    })(),
  ]);
});

test("a computer that runs work is restarted once by its background when it stays paused, left running when started by hand, and the home's Activity names it", async () => {
  test.skip(!canPause(), "freezing a control group takes an administrator, which this one lacks");
  test.setTimeout(240_000 + 6 * TIMES.endAfter);
  const launched = await launchApp({ withMockProvider: true });
  try {
    const { page } = launched;
    const me = user();
    guardedFolders.push(me.dataDir);
    const { link } = await page.evaluate(() => window.infinitary.devices.invite({ kind: "work" }));
    const joined = await joinHome({
      text: link,
      dataDir: me.dataDir,
      io: { say: () => {}, ask: async () => "yes" },
      // Another user of this computer, as the home asks of work beside it.
      device: { name: COMPUTER, user: { name: "builder", uid: ME.uid + 1 } },
      timeoutMs: 20_000,
    });
    if (!joined.ok) throw new Error(joined.reason);
    const inReach = () =>
      expect
        .poll(
          async () =>
            (await page.evaluate(() => window.infinitary.devices.list())).find(
              (device) => device.name === COMPUTER,
            )?.inReach,
          { timeout: 60_000 },
        )
        .toBe(true);
    const begin = async (args: string[]) => {
      const running = work(["run", ...args], { ...me.env, ...GUARD }, "", false, ["--inspect=0"]);
      const inside = await insideOf(running.error);
      await inReach();
      // Only now that its guard runs: on Linux a program started later would join the server's
      // control group, and be frozen with it.
      const pauses = pausesOf(running.child.pid ?? -1, inside);
      await sleep(6 * TIMES.beat);
      return { ...running, pauses };
    };

    const first = await begin(["--background"]);
    first.pauses.held();
    await Promise.race([first.exited, sleep(60_000 + 2 * TIMES.endAfter)]);
    expect(first.child.signalCode, guardLog(me.dataDir)).toBe("SIGKILL");
    // The background starts it again, as launchd and systemd do.
    const next = await begin(["--background"]);
    await expect.poll(() => silentLines(page), { timeout: 60_000 }).toHaveLength(1);
    expect((await silentLines(page))[0]).toContain(COMPUTER);
    await picture(page, "work-restarted-in-activity");
    next.child.kill("SIGTERM");
    await next.exited;

    await test.step("one started by hand is left running", async () => {
      const byHand = await begin([]);
      byHand.pauses.held();
      let goesOn = false;
      try {
        await sleep(PAST_THE_END);
        expect(byHand.child.exitCode).toBeNull();
        expect(byHand.child.signalCode).toBeNull();
      } finally {
        goesOn = byHand.pauses.letGo();
      }
      if (!goesOn) return;
      await expect.poll(() => silentLines(page), { timeout: 60_000 }).toHaveLength(2);
      expect((await silentLines(page))[1]).toBe(lineOf("woken", COMPUTER));
    });
  } finally {
    await launched.close();
  }
});
