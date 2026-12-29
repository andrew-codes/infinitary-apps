import * as m from "@shared/i18n/messages.generated";
import type { SetAsideView } from "@shared/setAside";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * Old copies from a move (docs/devices.md, "What a move set aside"), from
 * the review's finding question-lost-locks-removes on INF-17241: the row
 * reads its list again while a size is still being measured, and a computer
 * that answers too late leaves that list. A copy that goes while it is being
 * asked about takes its question along, and the other copies can still be
 * removed, with the keyboard where the question was.
 */

const COPIES: SetAsideView = [
  {
    move: "joined-1797280290473",
    at: 1_797_280_290_473,
    bytes: 5_242_880,
    record: false,
    needed: false,
    deviceId: "studio",
    computer: "Studio Mac",
  },
  {
    move: "0f0c5a52-6a55-4d6c-9d4a-5a2f6a0c1d11",
    at: 1_797_193_890_000,
    bytes: null,
    record: true,
    needed: false,
    deviceId: "office",
    computer: "Office PC",
  },
];

test("a copy that leaves the list while it is asked about leaves the other copies removable", async () => {
  const [studio, office] = COPIES;
  if (!studio || !office) throw new Error("Two copies are listed");
  let answerLate = () => {};
  const late = new Promise<void>((resolve) => {
    answerLate = resolve;
  });
  const line = (move: string) => document.querySelector<HTMLElement>(`[data-set-aside="${move}"]`);
  const bridge = fakeBridge(freshHome());
  bridge.answer("inf:retention:set-aside:get", async () => {
    // Told by what the window shows, never by a count: under StrictMode the row reads twice as it
    // mounts, and only the newer read's answer is drawn.
    if (!line(studio.move)) return COPIES;
    // Office is measured by now, and Studio did not answer in time.
    await late;
    return [{ ...office, bytes: 3_145_728 }];
  });
  await openSize();
  await openWindow(bridge);
  await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
  const removeOf = (move: string) =>
    line(move)?.querySelector<HTMLButtonElement>("[data-set-aside-remove]") ?? null;
  const question = () => document.querySelector<HTMLElement>("[data-set-aside-question]");
  await expect.poll(() => removeOf(studio.move)).not.toBeNull();

  removeOf(studio.move)?.focus();
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => line(studio.move)?.contains(question())).toBe(true);
  expect(removeOf(office.move)?.disabled).toBe(true);
  answerLate();

  await expect.poll(() => line(office.move)?.textContent).toContain("3.0 MB");
  expect(line(studio.move)).toBeNull();
  await expect.poll(() => document.activeElement === removeOf(office.move)).toBe(true);
  await userEvent.keyboard("{Enter}");
  await expect
    .poll(() => line(office.move)?.textContent)
    .toContain(m.settingsGeneralSetAsideConfirm());
  expect(bridge.requests("inf:retention:set-aside:remove")).toEqual([]);
});
