import type { InvokeResponse } from "@shared/ipc";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { inLanguage } from "../../src/shared/i18n/current";
import * as m from "../../src/shared/i18n/messages.generated";
import { fakeBridge } from "./bridge";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

// While Settings, General waits for a new dictation key, its button and the
// sentence beside it once read "press a key…" and "right ⌥, right ⌘ or
// right ⌃" in English inside a German window.
test("Settings' dictation key, while it waits for a key, speaks German", async () => {
  await openSize();
  const home = freshHome();
  const prefs = home["inf:shell:preferences"] as InvokeResponse<"inf:shell:preferences">;
  const bridge = fakeBridge({
    ...home,
    "inf:shell:preferences": {
      ...prefs,
      appearance: { ...prefs.appearance, language: "de" },
    },
    "inf:settings:dictation:get": { enabled: true, key: "AltRight" },
  });
  await openWindow(bridge);
  const de = <T,>(words: () => T): T => inLanguage("de", words);
  await userEvent.click(page.getByRole("button", { name: de(m.shellTopBarSettings), exact: true }));
  const button = page.getByRole("button", { name: de(m.settingsGeneralDictationKey), exact: true });
  await expect.element(button).toBeEnabled();
  await userEvent.click(button);

  await expect.element(button).toHaveTextContent(de(m.settingsGeneralDictationPickingKey));
  const row = () => document.querySelector<HTMLElement>('[data-setting="dictation"]')?.innerText;
  await expect
    .poll(row)
    .toContain(
      de(() =>
        m.settingsGeneralDictationPicking({ first: "⌥", second: "⌘", third: "⌃", key: "⌥" }),
      ),
    );
  expect(row()).toContain("Drück rechte ⌥, rechte ⌘ oder rechte ⌃");
  for (const english of ["right", "press a key", "or"])
    expect(row()).not.toMatch(new RegExp(`\\b${english}\\b`));
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
