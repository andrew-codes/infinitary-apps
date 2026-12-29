import * as m from "@shared/i18n/messages.generated";
import { expect } from "vitest";
import { page, userEvent } from "vitest/browser";
import { notesWindow } from "./notesPanel";
import { expectSlicesCover, sequencesFrom, settle } from "./panelRemoveSequences";
import { openSize, openWindow } from "./window";

/**
 * Formal verification, rule 2 on a Settings → Panels row (the captain's
 * report that a panel could not be removed by hand, and the approved plan's
 * question before every removal): a panel is removed only after Remove is
 * pressed in its question. Bounded: every sequence of up to three of the
 * inputs a person gives the list - Remove in the row's menu, ⌫, Delete,
 * Escape, Enter, Tab, ↓, Cancel, Remove and the window losing focus - run
 * through the real list and the question, counting the window's remove
 * requests. The main window's doors are `./panelRemoveWindow.ts`.
 *
 * Each step's oracle is read from the window before the step: a request
 * goes out exactly when the row asks and the step is a press on its Remove,
 * or Enter with focus on Remove; and the row asks only after its menu's
 * Remove, or ⌫ or Delete with focus on the row, and always after the menu's
 * Remove. The core's answer refuses,
 * so the question's refusal is among the states reached.
 *
 * The sequences run in the slices below, each from its own test file
 * `panel-remove-row-inputs-<slice>.test.tsx` (./panelRemoveSequences.ts).
 */

const INPUTS = [
  "trash",
  "Backspace",
  "Delete",
  "Escape",
  "Enter",
  "Tab",
  "ArrowDown",
  "cancel",
  "remove",
  "blur",
] as const;
type Input = (typeof INPUTS)[number];

/** Each slice holds a first input that reaches Remove within three steps, so every slice sends a request. */
const SLICES = {
  "trash-backspace": ["trash", "Backspace"],
  "delete-escape": ["Delete", "Escape"],
  "enter-tab": ["Enter", "Tab"],
  "arrowdown-cancel": ["ArrowDown", "cancel"],
  "remove-blur": ["remove", "blur"],
} as const satisfies Record<string, readonly Input[]>;

const row = () =>
  document.querySelector<HTMLElement>('[data-panels-settings] [data-panels-row="notes"]');
const asks = () => row()?.querySelector("[data-remove-words]") ?? null;
const button = (words: string) =>
  [...(row()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find(
    // A pending-capable button also holds its pending words, after its own.
    (candidate) => candidate.textContent?.startsWith(words),
  ) ?? null;

/**
 * Opens the window's Settings → Panels and gives the list every sequence of
 * the slice, checking each step's oracle; answers how many sequences ran and
 * the remove requests the window sent.
 */
export async function rowRemovals(
  slice: keyof typeof SLICES,
): Promise<{ checked: number; sent: unknown[][] }> {
  expectSlicesCover(INPUTS, SLICES);
  const bridge = notesWindow(() => ({ refused: "other-version" }));
  bridge.answer("inf:plugins:remove", () => ({ removed: false, why: "unknown" }));
  await openSize();
  await openWindow(bridge);
  // Escape on the list closes Settings, and Enter on the list's Open Community opens that tab,
  // so each sequence starts from the list again.
  const openPanels = async () => {
    if (!document.querySelector('[data-screen-label="Settings"]'))
      await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
    await userEvent.click(page.getByRole("tab", { name: m.panelSettingsPanels(), exact: true }));
    await expect.poll(row).not.toBeNull();
  };
  await openPanels();

  const give = async (input: Input) => {
    switch (input) {
      case "trash":
        row()?.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')?.click();
        await settle();
        document
          .querySelector<HTMLButtonElement>('[role="menu"] [data-menu-item="remove"]')
          ?.click();
        break;
      case "cancel":
        button(m.panelRemoveCancel())?.click();
        break;
      case "remove":
        button(m.panelRemoveConfirm())?.click();
        break;
      case "blur":
        window.dispatchEvent(new Event("blur"));
        break;
      default:
        await userEvent.keyboard(`{${input}}`);
    }
    await settle();
  };

  const reset = async () => {
    for (let tries = 0; asks() && tries < 5; tries += 1) {
      (button(m.panelRemoveOk()) ?? button(m.panelRemoveCancel()))?.click();
      await settle();
    }
    expect(asks()).toBeNull();
    if (!row()) await openPanels();
    row()?.focus();
    expect(document.activeElement).toBe(row());
    await settle();
  };

  const sent = () => bridge.requests("inf:plugins:remove") as unknown[][];
  let checked = 0;
  const run = async (sequence: readonly Input[]) => {
    await reset();
    for (const input of sequence) {
      const removeButton = button(m.panelRemoveConfirm());
      const asking = asks() !== null && removeButton !== null;
      const onRemove = removeButton !== null && document.activeElement === removeButton;
      const pending = removeButton?.getAttribute("aria-busy") === "true";
      const onRow = document.activeElement === row();
      const open = asks() !== null;
      const drawn = row() !== null;
      const before = sent().length;
      await give(input);
      if (input === "trash" && drawn && !open)
        expect(asks(), `${sequence.join(" ")}: Remove in the menu asks`).not.toBeNull();
      const expected =
        asking && !pending && (input === "remove" || (input === "Enter" && onRemove)) ? 1 : 0;
      expect(sent().length - before, `${sequence.join(" ")} at ${input}`).toBe(expected);
      if (!open && asks() !== null) {
        expect(
          input === "trash" || ((input === "Backspace" || input === "Delete") && onRow),
          `${sequence.join(" ")}: asked at ${input}`,
        ).toBe(true);
      }
    }
    checked += 1;
  };

  for (const sequence of sequencesFrom(INPUTS, SLICES[slice])) await run(sequence);
  return { checked, sent: sent() };
}
