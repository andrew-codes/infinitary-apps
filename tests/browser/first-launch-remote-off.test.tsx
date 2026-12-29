import { remotePolicyLine } from "@shared/remoteAccessWords";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { gateChoiceWords } from "../../src/renderer/src/app/firstRunGateWords";
import { fakeBridge } from "./bridge";
import { gone, shown, unansweredOf } from "./devicesTab";
import { seededHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * With `disableRemoteAccess` set, the first launch offers only This computer
 * and shows the organization's line in place of Another computer, One
 * already running and the move-later line (INF-17124, found with the admin
 * guide's sample profile installed): the shell refuses every join under that
 * policy, so those choices were dead ends (docs/view.md, docs/first-launch.md).
 */

const CHOICES = "[data-gate-choices]";

test("a computer with remote access turned off offers only This computer at its first launch", async () => {
  const home = await seededHome();
  const read = home["inf:policy:get"];
  if (!read || typeof read === "function") throw new Error("The home answers no policy");
  expect(read.effective.disableRemoteAccess).toBe(true);
  const bridge = fakeBridge(home);
  await openSize();
  await openWindow(bridge);

  // Section: one choice, This computer, and the organization's line where the others and the move line were.
  const row = await shown(CHOICES);
  const gate = document.querySelector<HTMLElement>('[data-first-run-gate="open"]') as HTMLElement;
  const cards = [...row.querySelectorAll<HTMLButtonElement>("[data-gate-choice]")];
  const here = gateChoiceWords("here");
  expect(cards.map((card) => card.textContent)).toEqual([`${here.name}${here.line}`]);
  expect(gate.querySelector("[data-gate-later]")).toBeNull();
  expect(gate.querySelector("[data-gate-policy]")?.textContent).toBe(
    remotePolicyLine(read.effective),
  );
  expect(gate.querySelector("[data-join-another-mac]")).toBeNull();

  // Section: This computer still opens the provider chips, by keys, and Where I live comes back to it alone.
  cards[0]?.focus();
  await userEvent.keyboard("{Enter}");
  await expect
    .poll(() => gate.querySelectorAll("[data-connect-provider]").length)
    .toBeGreaterThan(0);
  await gone("[data-join-another-mac]");
  await userEvent.click(await shown('[data-gate-back="here"]'));
  const again = await shown(CHOICES);
  expect(again.querySelectorAll("[data-gate-choice]").length).toBe(1);
  expect(unansweredOf(bridge)).toEqual([]);
});
