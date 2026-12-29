import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { claimLink } from "@core/devices/dial";
import { expect, type Page, test } from "@playwright/test";
import { joinHome } from "../../src/core/helper/join";
import type { ActionName } from "../../src/shared/actions";
import type { Card } from "../../src/shared/cards";
import * as m from "../../src/shared/i18n/messages.generated";
import { englishOf, said } from "../../src/shared/i18n/said";
import { connectClient } from "../helpers/connectionClient";
import { scratchDir } from "../helpers/scratchDirs";
import { BUILDER } from "./deviceFixtures";
import { askFirstmate } from "./lastTurn";
import { type LaunchedApp, launchApp } from "./launch";
import { APP_CATALOG_PROMPT_MARKER, SPAWN_PROMPT_MARKER } from "./mockProvider";
import { failHomeReading } from "./placementMemory";
import { taskKey } from "./rails";
import { readSavedData } from "./savedData";
import { LOAD_RUN_MARKER, LOAD_RUN_RELEASE, loadRun } from "./scenarios/loadRun";
import { showCard, shownCard, shownCardFrame } from "./stack";
import { pressKey } from "./windowKeys";

/**
 * The captain's words "the user should only need to grant permissions, never
 * doing manual mechanical steps themselves", and the approved plan: the first
 * mate's card for each of four settings changes it on the captain's press,
 * with what Settings asks first on the card, from every window and phone, and
 * a window that cannot press says where to.
 * Fixture: the hermetic launcher, a computer joined over the real wire and a
 * crewmate's real declared run held in the line. Signal: each setting as the
 * home reads it after the press. Forgetting a kept job is
 * `settings-handover-cards.spec.ts`'s.
 */

const NOT_NOW = englishOf(said("devicesAppCardNotNow"));

async function ask(page: Page, action: ActionName, value: unknown, title: string) {
  await askFirstmate(page, APP_CATALOG_PROMPT_MARKER + JSON.stringify({ action, value }));
  await showCard(page, title);
  return shownCard(page, title);
}
const press = (card: ReturnType<typeof shownCard>, name: string) =>
  pressKey(card.getByRole("button", { name, exact: true }), "Enter");
const feed = async (page: Page) =>
  (await page.evaluate(() => window.infinitary.feed.recent())).map((line) => line.text);

test("the scheduler's card says a run waits, and the press turns it off and starts the run", async () => {
  test.setTimeout(120_000);
  const run = await launchApp({
    scenarios: [loadRun],
    withMockProvider: true,
    env: { INFINITARY_DEVICE_NAME: "MacBook Pro" },
  });
  let work: string | undefined;
  try {
    const { page } = run;
    await failHomeReading(run);
    await askFirstmate(page, `${SPAWN_PROMPT_MARKER} ${LOAD_RUN_MARKER}`);
    const key = await taskKey(page, LOAD_RUN_MARKER);
    const home = async () =>
      (
        await page.evaluate(() => window.infinitary.plugins.read("computers.resources", {}))
      ).computers.find((computer) => computer.computerId === null)?.load;
    await expect.poll(async () => (await home())?.runs[0]?.state).toBe("waiting");
    const { tasks } = await page.evaluate(() => window.infinitary.tasks.board());
    const task = tasks.find((each) => each.key === key);
    work = readSavedData(
      run.userDataDir,
      (db) =>
        (
          db.prepare("SELECT worktree_dir AS dir FROM tasks WHERE id = ?").get(task?.id) as {
            dir: string;
          }
        ).dir,
    );

    const off = await ask(
      page,
      "device-scheduler",
      { deviceId: null, on: false },
      m.settingsDevicesSchedulerOffAsk({ device: "MacBook Pro" }),
    );
    await expect(shownCardFrame(page).locator("body")).toContainText(
      m.settingsDevicesSchedulerOffWaiting({ count: 1 }),
    );
    await press(off, m.settingsDevicesAbilityTurnOff());
    await expect.poll(async () => (await home())?.runs[0]?.state).toBe("running");
    const line = englishOf(said("feedComputerSchedulerOff", { name: "MacBook Pro", where: "" }));
    await expect
      .poll(async () => (await feed(page)).filter((text) => text === line))
      .toEqual([line]);
  } finally {
    if (work) writeFileSync(join(work, LOAD_RUN_RELEASE), "done");
    await run.close();
  }
});

test("a computer's switch and its copy change on the press, from this window, another and a phone", async () => {
  test.setTimeout(150_000);
  let run: LaunchedApp | undefined;
  try {
    run = await launchApp({
      withMockProvider: true,
      env: { INFINITARY_DEVICE_NAME: "MacBook Pro", INFINITARY_JOINS_FROM_ANOTHER_MAC: "1" },
    });
    const { page } = run;
    const addComputer = async (kind: "work" | "mac", name: string) => {
      const link = await page.evaluate(
        (as) => window.infinitary.devices.invite({ kind: as }),
        kind,
      );
      const joined = await joinHome({
        text: link.link,
        dataDir: scratchDir("infinitary-setting-press-joined-"),
        io: { say: () => {}, ask: async () => "yes" },
        device: { name, user: BUILDER },
        timeoutMs: 5_000,
      });
      if (!joined.ok) throw new Error(joined.reason);
      return joined.grant;
    };
    const { deviceId } = await addComputer("work", "Mac mini");
    const device = "Mac mini";
    const mini = async () =>
      (await page.evaluate(() => window.infinitary.devices.list())).find(
        (each) => each.id === deviceId,
      );
    const copies = async () =>
      (await page.evaluate(() => window.infinitary.devices.standby.list())).standbys.map(
        (copy) => copy.deviceId,
      );

    await test.step("Not now changes nothing, and Keep a copy starts the copy", async () => {
      const title = m.devicesPressCopyTitle({ device });
      const first = await ask(page, "standby-keep", { deviceId }, title);
      await press(first, NOT_NOW);
      await expect(first).toHaveCount(0);
      expect(await copies()).toEqual([]);
      const card = await ask(page, "standby-keep", { deviceId }, title);
      await press(card, m.devicesPressCopyKeep());
      await expect.poll(copies).toEqual([deviceId]);
    });

    await test.step("Turn off stops new work there", async () => {
      const value = { deviceId, ability: "work", on: false };
      const card = await ask(
        page,
        "device-ability",
        value,
        m.devicesAbilityCardWorkOffTitle({ device }),
      );
      await press(card, m.settingsDevicesAbilityTurnOff());
      await expect.poll(async () => (await mini())?.abilities?.work.on).toBe(false);
    });

    await test.step("another computer's window and a phone press it, and an older window is told where to", async () => {
      const grant = await addComputer("mac", "MacBook Air");
      const link = await page.evaluate(() => window.infinitary.devices.invite({ kind: "mac" }));
      const phoneGrant = await claimLink(link.link, {
        kind: "mac",
        name: "Test iPhone",
        system: "ios",
      });
      const older = await connectClient(grant, { as: "view", changes: [] });
      const view = await connectClient(grant, { as: "view", changes: ["setting-press"] });
      const phone = await connectClient(phoneGrant, { changes: [], system: { system: "ios" } });
      try {
        const cardOf = async (client: typeof view, title: string) => {
          const card = ((await client.invoke("inf:cards:list", [])) as Card[]).find(
            (each) => each.title === title,
          );
          if (!card) throw new Error(`No card ${title}`);
          return card;
        };
        for (const [client, on] of [
          [view, true],
          [phone, false],
        ] as const) {
          const title = on
            ? m.devicesPressSchedulerOnTitle({ device })
            : m.settingsDevicesSchedulerOffAsk({ device });
          await ask(page, "device-scheduler", { deviceId, on }, title);
          const old = await cardOf(older, title);
          expect(old.actions.map((action) => action.label)).toEqual([NOT_NOW]);
          expect(old.body).toContain(m.devicesPressElsewhere());
          const card = await cardOf(client, title);
          const button = card.actions.find((action) => action.default);
          await client.invoke("inf:cards:act", [card.id, button?.id ?? "", "chrome"]);
          await expect.poll(async () => (await mini())?.scheduler).toBe(on);
        }
      } finally {
        for (const client of [older, view, phone]) await client.close();
      }
    });
  } finally {
    await run?.close();
  }
});
