import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { shown } from "./devicesTab";
import { freshHome, subscribed } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * Command search opens on what works now (INF-17677): on an empty stage, where
 * every card command is refused, it lists only the commands that can run, and
 * typing still finds each of the others, with why it cannot run. The command
 * that does Escape's work is listed by what it does, and Cancel finds it.
 */

const rows = () => [...document.querySelectorAll<HTMLElement>('[role="option"][data-command]')];
const row = (id: string) => document.querySelector<HTMLElement>(`[data-command="${id}"]`);

test("command search opens on the commands that can run, and words find the rest with their reasons", async () => {
  const bridge = fakeBridge(subscribed(freshHome()));
  await openSize();
  await openWindow(bridge);
  await shown("[data-prompt-dock] textarea");
  bridge.push("inf:keyboard:command", { command: "commands.search" });
  const field = (await shown("[data-command-search] input")) as HTMLInputElement;

  // Section: untyped, every row can run, and a card command, with no card up, is not there.
  await expect.poll(() => rows().length).toBeGreaterThan(20);
  expect(document.querySelectorAll("[data-command-refusal]")).toHaveLength(0);
  expect(rows().filter((each) => each.ariaDisabled === "true")).toEqual([]);
  expect(row("cards.next")).toBeNull();
  expect(row("focus.main-message")).not.toBeNull();

  // Section: its words find the card command, with its reason.
  await userEvent.fill(field, m.commandCardsNext());
  await expect.poll(() => row("cards.next")?.ariaDisabled).toBe("true");
  expect(row("cards.next")?.querySelector("[data-command-refusal]")?.textContent).not.toBe("");

  // Section: Escape's command says what it does, and its old name still finds it.
  await userEvent.fill(field, "cancel");
  await expect.poll(() => row("cancel")?.textContent).toBe("Close or go back");

  // Section: with the words gone, it lists what can run again.
  await userEvent.fill(field, "");
  await expect.poll(() => row("cards.next")).toBeNull();
  expect(document.querySelectorAll("[data-command-refusal]")).toHaveLength(0);
});
