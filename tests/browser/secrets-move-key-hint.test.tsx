import * as m from "@shared/i18n/messages.generated";
import { presetKeymap, type SavedKeymap } from "@shared/keymap";
import type { SecretsView } from "@shared/secrets";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { InstalledKeymap } from "../../src/main/keyboard";
import { fakeBridge } from "./bridge";
import { freshHome, subscribed } from "./freshHome";
import { openSize, openWindow } from "./window";

// Intent: docs/keyboard.md, "Key hints": every control that does what a
// command does names that command's current key. Settings → Secrets' Move
// from another tool does what Move secrets from another tool (`secrets.move`)
// does, a command with no key of its own, so the key a person gave it shows
// inside the button and in aria-keyshortcuts, and the button's name stays its
// words. Data: a Legacy keymap with F9 recorded for that command, read
// through the shell's own InstalledKeymap, and a home whose Secrets can add.
test("Move from another tool names the key a person gave Move secrets from another tool", async () => {
  const saved: SavedKeymap = {
    ...presetKeymap("legacy"),
    keys: { "secrets.move": [{ key: "F9" }] },
  };
  const keymap = new InstalledKeymap({
    keymap: () => ({ saved, unreadable: false }),
    setKeymap: () => {},
    subscribe: () => () => {},
  });
  const home = subscribed(freshHome());
  const bridge = fakeBridge({
    ...home,
    "inf:secrets:shown": { shown: true },
    "inf:secrets:view": {
      ...(home["inf:secrets:view"] as SecretsView),
      availability: "available",
      allows: "here",
      install: "other",
    },
  });
  bridge.answer("inf:keyboard:keymap", () => keymap.current());
  bridge.answer("inf:keyboard:panels", (panels) => keymap.setPanels(panels));
  await openSize();
  await openWindow(bridge);
  await userEvent.click(page.getByRole("button", { name: m.shellTopBarSettings(), exact: true }));
  await userEvent.click(page.getByRole("tab", { name: m.panelSettingsSecrets(), exact: true }));

  const move = page.getByRole("button", { name: m.settingsSecretsMove(), exact: true });
  await expect.element(move).toHaveAttribute("aria-keyshortcuts", "F9");
  expect(move.element().querySelector("[data-button-key]")?.textContent).toBe("F9");
});
