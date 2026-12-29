import { type DeviceView, deviceLabel } from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { ADDRESSES, LISTED_AT, openDevices, selectDevice, shown } from "./devicesTab";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * The System resource scheduler switch on a computer's row in Settings ->
 * Devices, from INF-16387's approved plan: off by default, in a "While it
 * works" group under What it can do, reached from the keyboard; turning it off
 * while runs wait asks in place naming how many, with Keep it on focused, and
 * Escape gives focus back to the switch (docs/devices.md, "While it works").
 */

/** A computer that runs work, in reach, with its scheduler off and its awake line. */
const BOX: DeviceView = {
  id: "box",
  kind: "work",
  name: "Build box",
  pairedAt: LISTED_AT - 7_200_000,
  inReach: true,
  seenAt: LISTED_AT,
  connectedAt: LISTED_AT - 600_000,
  tasks: 1,
  runs: [],
  abilities: { control: { on: false, fixed: "joined-before" }, work: { on: true } },
  awake: { keeps: true, power: "plugged", can: true },
  scheduler: false,
};

const switchOf = () =>
  document.querySelector<HTMLElement>(
    '[data-device-while="box"] [data-device-scheduler] [role="switch"]',
  );

test("the scheduler switch turns on at once, and turning it off while runs wait asks first", async () => {
  const bridge = fakeBridge(freshHome());
  bridge.answer("inf:devices:list", [BOX]);
  bridge.answer("inf:devices:addresses", ADDRESSES);
  bridge.answer("inf:devices:sign-ins", []);
  bridge.answer("inf:devices:nearby", { state: "off", user: null, macs: [] });
  bridge.answer("inf:standby:list", { standbys: [] });
  bridge.answer("inf:devices:set-scheduler", (_id: string | null, on: boolean, start?: boolean) =>
    on || start ? { ok: true } : { ok: false, refused: "waiting", waiting: 3 },
  );
  await openSize();
  await openWindow(bridge);
  await openDevices();
  await selectDevice("box");
  const group = await shown('[data-device-while="box"]');
  const label = deviceLabel(BOX);

  // Section: the group holds the awake line and the switch, off, with its line.
  expect(group.querySelector("legend")?.textContent).toBe(m.settingsDevicesWhileItWorks());
  expect(group.querySelector("[data-device-awake]")?.textContent).toBe(
    m.settingsDevicesAwakeKeeps(),
  );
  expect(group.textContent).toContain(m.settingsDevicesSchedulerLine({ device: label }));
  expect(switchOf()?.getAttribute("aria-label")).toBe(
    m.settingsDevicesSchedulerNamed({ device: label }),
  );
  expect(switchOf()?.getAttribute("aria-checked")).toBe("false");

  // Section: Space turns it on at once.
  switchOf()?.focus();
  await userEvent.keyboard(" ");
  await expect.poll(() => switchOf()?.getAttribute("aria-checked")).toBe("true");
  expect(bridge.requests("inf:devices:set-scheduler")).toEqual([["box", true, false]]);

  // Section: turning it off while 3 runs wait asks in place; Escape keeps it on and refocuses it.
  await userEvent.keyboard(" ");
  const asked = await shown("[data-scheduler-question]");
  expect(asked.textContent).toContain(m.settingsDevicesSchedulerOffAsk({ device: label }));
  expect(asked.textContent).toContain(m.settingsDevicesSchedulerOffWaiting({ count: 3 }));
  expect(asked.textContent).toContain(m.settingsDevicesSchedulerOffGoing());
  expect(document.activeElement?.textContent).toBe(m.settingsDevicesAbilityKeepOn());
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => document.activeElement).toBe(switchOf());
  expect(document.querySelector("[data-scheduler-question]")).toBeNull();
  expect(switchOf()?.getAttribute("aria-checked")).toBe("true");

  // Section: Turn off starts the waiting runs and turns it off.
  await userEvent.keyboard(" ");
  await shown("[data-scheduler-question]");
  await userEvent.keyboard("{Tab}{Enter}");
  await expect.poll(() => switchOf()?.getAttribute("aria-checked")).toBe("false");
  expect(bridge.requests("inf:devices:set-scheduler")).toEqual([
    ["box", true, false],
    ["box", false, false],
    ["box", false, false],
    ["box", false, true],
  ]);
});
