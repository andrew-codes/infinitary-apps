import { expect, test } from "vitest";
import { fakeBridge } from "./bridge";
import { ADDRESSES, openDevices, shown } from "./devicesTab";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * This computer's box in Settings -> Devices: its switches under What it can
 * do, Change hours and the System resource scheduler switch end where the
 * rows under them end, the row's own padding inside the box's right border,
 * never against that border (docs/devices.md, "What a computer can do").
 */

/** Where a row's content ends: its right edge less its own padding. */
function contentEnd(row: Element): number {
  return row.getBoundingClientRect().right - Number.parseFloat(getComputedStyle(row).paddingRight);
}

test("this computer's switches and Change hours end in line with the rows under them", async () => {
  const bridge = fakeBridge(freshHome());
  bridge.answer("inf:devices:list", []);
  bridge.answer("inf:devices:own-name", { name: "Studio", scheduler: false });
  bridge.answer("inf:devices:addresses", ADDRESSES);
  bridge.answer("inf:devices:sign-ins", []);
  bridge.answer("inf:devices:nearby", { state: "off", user: null, macs: [] });
  bridge.answer("inf:standby:list", { standbys: [] });
  await openSize();
  await openWindow(bridge);
  await openDevices();
  const way = await shown("[data-device-ways] .fm-devices-row");
  await shown('[data-device-while="this"] [role="switch"]');
  const box = way.closest(".fm-devices-box") as HTMLElement;
  const end = contentEnd(way);
  // The rows end inside the box, so lining up with them is not lining up with the border.
  expect(box.getBoundingClientRect().right - end).toBeGreaterThan(8);

  const abilities = [
    ...document.querySelectorAll('[data-device-abilities="this"] [role="switch"]'),
  ];
  expect(abilities.length).toBeGreaterThan(0);
  const controls = [
    ...abilities,
    document.querySelector('[data-device-work-hours="this"] [data-device-work-hours-change]'),
    document.querySelector('[data-device-while="this"] [role="switch"]'),
  ];
  for (const control of controls) {
    expect(control).not.toBeNull();
    expect(Math.round((control as Element).getBoundingClientRect().right)).toBe(Math.round(end));
  }
});
