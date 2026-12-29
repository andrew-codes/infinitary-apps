import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { KnowledgeStore } from "../../src/core/storage/knowledgeStore";
import { DECISION_APPROVAL_VERSION } from "../../src/shared/decisionUses";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { launchClaudeCrew } from "./claudeCrew";
import { CLAUDE_CREW_PROMPT_MARKER } from "./crewScripts";
import { openDevices } from "./deviceFixtures";
import { type LaunchedApp, launchApp } from "./launch";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { promptInput } from "./prompt";
import { taskKey } from "./rails";
import { readSavedData } from "./savedData";
import {
  RESOURCE_USE_MARKER,
  RESOURCE_USE_READY,
  RESOURCE_USE_RELEASE,
  resourceUse,
} from "./scenarios/resourceUse";
import { MAC_ONLY_TAG } from "./tags";

/**
 * INF-14680, from INF-14670's approved plan: while crew work runs on a
 * computer the app keeps it from idle sleep, by default only plugged in, and
 * lets it go when the last work ends and at quit; Settings -> Devices says so
 * on the computer's row. macOS's own record of sleep holds (`pmset -g
 * assertions`) is what the system obeys, so this journey reads it.
 */

/**
 * The app's idle sleep holds as macOS lists them for its main process: each is
 * a NoIdleSleepAssertion, which the system-wide count adds to
 * PreventUserIdleSystemSleep.
 */
function sleepHolds(pid: number): string[] {
  return execFileSync("pmset", ["-g", "assertions"], { encoding: "utf8" })
    .split("\n")
    .filter((line) => line.includes(`pid ${pid}(`) && line.includes("NoIdleSleepAssertion"));
}

async function startHeldTurn(launched: LaunchedApp, title: string): Promise<string> {
  const { page, mockProvider } = launched;
  const input = page.getByRole("textbox", { name: "Task prompt" });
  await expect(input).toBeEnabled({ timeout: 30_000 });
  await input.click();
  await input.fill(`${SPAWN_PROMPT_MARKER} ${title}`);
  await input.press("Enter");
  // The crewmate's step waits on the model, so its turn runs until stopped.
  await expect.poll(() => mockProvider?.heldRequests(), { timeout: 30_000 }).toBe(1);
  const key = await taskKey(page, title);
  const id = await page.evaluate(
    async (wanted) =>
      (await window.infinitary.tasks.board()).tasks.find((t) => t.key === wanted)?.id,
    key,
  );
  if (!id) throw new Error(`No task ${key} on the board.`);
  return id;
}

const ownAwakeLine = (page: Page) => page.locator('[data-device-while="this"] [data-device-awake]');

test.describe("staying awake while the crew works", { tag: MAC_ONLY_TAG }, () => {
  test.skip(
    process.platform !== "darwin",
    "pmset, which lists the holds macOS obeys, is the Mac's own.",
  );
  test("holds idle sleep plugged in from a turn's start to its stop, again for the next, and lets go at quit", async () => {
    test.setTimeout(180_000);
    const launched = await launchClaudeCrew({ env: { INFINITARY_STAND_IN_POWER: "plugged" } });
    const pid = launched.app.process().pid ?? 0;
    let closed = false;
    try {
      const { page, mockProvider } = launched;
      expect(sleepHolds(pid)).toEqual([]);

      const first = await startHeldTurn(launched, `count the rivets ${CLAUDE_CREW_PROMPT_MARKER}`);
      await expect.poll(() => sleepHolds(pid).length, { timeout: 15_000 }).toBe(1);
      await openDevices(page);
      await expect(ownAwakeLine(page)).toHaveText(m.settingsDevicesAwakeKeeps());

      await page.evaluate((id) => window.infinitary.task.interrupt(id), first);
      await expect.poll(() => mockProvider?.heldRequests(), { timeout: 30_000 }).toBe(0);
      await expect.poll(() => sleepHolds(pid).length, { timeout: 15_000 }).toBe(0);

      await page.keyboard.press("Escape");
      await startHeldTurn(launched, `count the hatches ${CLAUDE_CREW_PROMPT_MARKER}`);
      await expect.poll(() => sleepHolds(pid).length, { timeout: 15_000 }).toBe(1);
      await launched.close();
      closed = true;
      expect(sleepHolds(pid)).toEqual([]);
    } finally {
      if (!closed) await launched.close();
    }
  });

  // INF-14680, the captain's answer: "Also hold while background runs continue".
  test("keeps holding while a command the crewmate left running outlives its turn, and lets go when the command ends", async () => {
    test.setTimeout(180_000);
    const launched = await launchApp({
      scenarios: [resourceUse],
      withMockProvider: true,
      env: { INFINITARY_STAND_IN_POWER: "plugged" },
    });
    const pid = launched.app.process().pid ?? 0;
    let release: string | undefined;
    try {
      const { page } = launched;
      expect(sleepHolds(pid)).toEqual([]);
      const input = promptInput(page);
      await input.fill(`${SPAWN_PROMPT_MARKER} ${RESOURCE_USE_MARKER}`);
      await input.press("Enter");
      const key = await taskKey(page, RESOURCE_USE_MARKER);
      const task = () =>
        page.evaluate(
          async (wanted) =>
            (await window.infinitary.tasks.board()).tasks.find((each) => each.key === wanted),
          key,
        );
      // The turn is over and its command alone goes on.
      await expect
        .poll(
          async () => {
            const now = await task();
            return { activity: now?.activity, work: now?.workPosture };
          },
          { timeout: 30_000 },
        )
        .toEqual({ activity: "idle", work: { state: "active", reason: "job" } });
      const id = (await task())?.id ?? "";
      const folder = readSavedData(
        launched.userDataDir,
        (db) =>
          (
            db.prepare("SELECT worktree_dir AS dir FROM tasks WHERE id = ?").get(id) as {
              dir: string;
            }
          ).dir,
      );
      release = join(folder, RESOURCE_USE_RELEASE);
      await expect.poll(() => existsSync(join(folder, RESOURCE_USE_READY))).toBe(true);
      expect(sleepHolds(pid)).toHaveLength(1);

      writeFileSync(release, "done");
      release = undefined;
      await expect.poll(() => sleepHolds(pid).length, { timeout: 15_000 }).toBe(0);
    } finally {
      if (release) writeFileSync(release, "done");
      await launched.close();
    }
  });

  test("sleeps as usual on battery, holding nothing while the crew works, and says so on the row", async () => {
    test.setTimeout(180_000);
    const launched = await launchClaudeCrew({ env: { INFINITARY_STAND_IN_POWER: "battery" } });
    const pid = launched.app.process().pid ?? 0;
    try {
      const { page } = launched;
      await startHeldTurn(launched, `count the rivets ${CLAUDE_CREW_PROMPT_MARKER}`);
      await openDevices(page);
      await expect(ownAwakeLine(page)).toHaveText(m.settingsDevicesAwakeBattery());
      expect(sleepHolds(pid)).toEqual([]);
    } finally {
      await launched.close();
    }
  });

  test("follows a standing direction to let it sleep, holding nothing plugged in, and quotes it on the row", async () => {
    test.setTimeout(180_000);
    const userDataDir = scratchDir("infinitary-stay-awake-");
    const now = Date.now();
    const knowledge = KnowledgeStore.open(join(userDataDir, "knowledge"));
    knowledge.saveDirection(
      {
        id: "d:let-it-sleep",
        scope: "all",
        text: NEVER_AWAKE,
        origin: "captain-turn",
        revision: 1,
        retired: false,
        createdAt: now,
        updatedAt: now,
      },
      "publish",
      "The captain's words.",
    );
    knowledge.close();
    const jev = await startAwakeJev();
    const launched = await launchClaudeCrew({
      userDataDir,
      env: { INFINITARY_STAND_IN_POWER: "plugged", INFINITARY_JEV_URL: jev.url },
    });
    const pid = launched.app.process().pid ?? 0;
    try {
      const { page } = launched;
      // Jev answers decisions, through the channels the Decisions form drives.
      await page.evaluate((key) => window.infinitary.models.setDecisionKey("jev", key), JEV_KEY);
      await page.evaluate(
        (version) =>
          window.infinitary.models.setDecisions({
            version: 1,
            answerer: { kind: "native", id: "jev" },
            egress: { jev: { enabled: true, consentedVersion: version } },
          }),
        DECISION_APPROVAL_VERSION,
      );
      await startHeldTurn(launched, `count the rivets ${CLAUDE_CREW_PROMPT_MARKER}`);
      await expect.poll(() => jev.asked.length, { timeout: 30_000 }).toBeGreaterThan(0);
      expect(jev.asked[0]?.standing_directions).toBe(`da: ${NEVER_AWAKE}`);
      await openDevices(page);
      await expect(ownAwakeLine(page)).toHaveText(
        m.settingsDevicesAwakeSleepsDirection({ direction: NEVER_AWAKE }),
      );
      await expect.poll(() => sleepHolds(pid).length, { timeout: 15_000 }).toBe(0);
    } finally {
      await launched.close();
      jev.server.close();
    }
  });
});

const NEVER_AWAKE = "Never keep my computers awake for the crew; let them sleep as usual.";
const JEV_KEY = "ts-live-e2e-0000000000";

/**
 * Jev's stand-in: it answers the awake question as a direction to let the
 * computer sleep would be read, and abstains on every other question, so the
 * app's own fallback decides those. A scripted answer proves the host
 * follows it; the real reading is scored by `pnpm score:awake`.
 */
async function startAwakeJev(): Promise<{
  server: Server;
  url: string;
  asked: Record<string, string>[];
}> {
  const stub = { server: createServer(), url: "", asked: [] as Record<string, string>[] };
  const AWAKE: Record<string, string> = {
    plugged: "sleep",
    battery: "sleep",
    clock: "no",
    which: "da",
  };
  stub.server.on("request", (request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        state: Record<string, string>;
        questions: Record<string, { criteria: Record<string, string> }>;
      };
      const awake = "power_now" in body.state;
      if (awake) stub.asked.push(body.state);
      const answers = Object.fromEntries(
        Object.entries(body.questions).map(([id, question]) => {
          const options = Object.keys(question.criteria);
          const named = awake ? AWAKE[id] : undefined;
          const choice = named && options.includes(named) ? named : (options[0] ?? "");
          const confidence = named ? 0.95 : 0;
          return [
            id,
            { type: "choice", choice, confidence, probabilities: { [choice]: confidence } },
          ];
        }),
      );
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          model: "jev-1.13.0",
          answers,
          usage: { input_tokens: 300, output_tokens: 0 },
        }),
      );
    });
  });
  await new Promise<void>((resolve) => stub.server.listen(0, "127.0.0.1", resolve));
  const { port } = stub.server.address() as AddressInfo;
  stub.url = `http://127.0.0.1:${port}/v1/systemone`;
  return stub;
}
