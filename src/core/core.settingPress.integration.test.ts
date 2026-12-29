import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { fakeHost } from "../../tests/helpers/bootedCore";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { type Core, startCore } from "./index";
import { keptRoot } from "./tasks/taskStops";

/**
 * The approved plan's "Make each a card the first mate puts up when the captain
 * asks, whose press runs the change under the captain's own consent", through
 * the home's own card stack and dispatcher.
 */

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("./utilityQos", async (importOriginal) =>
  (await import("../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

let core: Core;
beforeAll(async () => {
  core = await startCore(fakeHost(scratchDir("setting-press-")).host);
  core.services.ticker.stop();
}, 60_000);
afterAll(() => core.dispose());

const isOn = () => core.services.loadScheduler.isOn(null);
function offerScheduler(on: boolean) {
  const { cardId } = core.services.settingPress.propose("device-scheduler", { deviceId: null, on });
  const card = core.services.supervisor.cards.snapshot().find((each) => each.id === cardId);
  const button = card?.actions.find((action) => action.default);
  if (!card || !button) throw new Error("The scheduler's card has no button.");
  return { card, button };
}

it("turns the scheduler on by the captain's press, and by neither a card's script nor a call", async () => {
  const { card, button } = offerScheduler(true);
  const { cardActions } = core.services.supervisor;
  for (const source of ["frame", "voice"] as const)
    expect(() => cardActions.act(card.id, button.id, source)).toThrow();
  expect(isOn()).toBe(false);

  cardActions.act(card.id, button.id);
  const lines = async () =>
    (await core.dispatch("inf:feed:recent", [])).filter((line) =>
      line.text.includes("System resource scheduler"),
    );
  // The switch reads on before its file is saved, and the line comes only after that.
  await expect.poll(async () => (await lines()).length).toBe(1);
  expect(isOn()).toBe(true);
});

it("changes nothing when an earlier change in line made the press's facts untrue", async () => {
  await core.dispatch("inf:devices:set-scheduler", [null, true, true]);
  const { card, button } = offerScheduler(false);
  // In line first, and not yet run as the captain presses.
  const first = core.dispatch("inf:devices:set-scheduler", [null, false, true]);
  core.services.supervisor.cardActions.act(card.id, button.id);
  await first;
  const now = () => core.services.supervisor.cards.snapshot().find((each) => each.id === card.id);
  await expect.poll(() => now()?.actions.length).toBe(0);
  expect(isOn()).toBe(false);
});

// INF-19703's review: a change made while the disk confirms no save read as failed, so the press's
// card came back saying that nothing changed; and what a press starts saves after the press
// answered, so nobody heard that a power cut could undo it.
it("changes the setting by a press the disk did not confirm, says so, and brings no card back", async () => {
  const wanted = !isOn();
  const { card, button } = offerScheduler(wanted);
  const start = vi.spyOn(core.services.settingPress, "start");
  let said = 0;
  const off = core.events.subscribe((channel) => {
    if (channel === "inf:save:unconfirmed") said += 1;
  });
  const log = join(core.services.paths.userData, "firstmate.db-wal");
  chmodSync(log, 0o000);
  try {
    // The press's own answer goes nowhere here; what it asked for in turn is under test.
    core.services.supervisor.cardActions.act(card.id, button.id);
    await expect.poll(() => start.mock.results.length).toBe(1);
    await start.mock.results[0]?.value;
  } finally {
    chmodSync(log, 0o600);
    start.mockRestore();
    off();
  }
  expect(isOn()).toBe(wanted);
  expect(said).toBe(1);
  expect(core.services.supervisor.cards.snapshot().map((each) => each.id)).not.toContain(card.id);
});

it("forgets a kept job by the captain's press", async () => {
  const jobs = core.services.leftovers.keptJobs;
  const folder = join(keptRoot(core.services.paths.crewmatesDir), "task-8-s1");
  mkdirSync(folder, { recursive: true });
  jobs.record(
    [
      {
        id: "s1",
        label: "Weekly photo sync",
        check: "true",
        remove: "exit 3",
        folder,
        account: "captain",
      },
    ],
    { computer: null, task: "task-8", key: "INF-8" },
  );
  const forget = () => core.services.settingPress.propose("kept-job-forget", { id: "task-8-s1" });
  // Its remove was never tried, so Settings offers no Forget either.
  expect(forget).toThrow();
  await core.dispatch("inf:automation:kept-remove", ["task-8-s1"]);
  const { cardId } = forget();
  const card = core.services.supervisor.cards.snapshot().find((each) => each.id === cardId);
  const button = card?.actions.find((action) => action.default);
  core.services.supervisor.cardActions.act(cardId, button?.id ?? "");
  await expect.poll(() => jobs.list()).toEqual([]);
});
