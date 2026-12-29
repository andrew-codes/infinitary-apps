import type { PersonalSnapshot } from "@shared/personal/manifest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { disposeRuntimes, harness, PANEL } from "../../../tests/helpers/personalExtensionsHarness";
import { ShellPreferencesService } from "../preferences/shellPreferences";
import { SettingsStore } from "../storage/settingsStore";
import { PanelPresses } from "./panelPresses";
import { panelRemovalDeps, removePanel } from "./panelRemoval";
import { PersonalExtensions } from "./personalExtensions";

// Removal chains real git, and this file is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * The captain's ask that a panel pressed in even once may start sound
 * afterwards with no new press, after the app restarts too
 * (docs/live-prototype-security.md, "Sound"): the real service keeps the
 * press in the home's record, a service started again over that record
 * still serves it, and the panel's removal forgets it, so a new panel under
 * the same name waits for a press of its own.
 */
afterEach(disposeRuntimes);

function pressedPanels(snapshot: PersonalSnapshot): Record<string, boolean> {
  return Object.fromEntries(snapshot.extensions.map((panel) => [panel.id, panel.pressed === true]));
}

describe("a panel the captain pressed in", () => {
  it("stays pressed across a restart, alone, until it is removed", async () => {
    const h = await harness();
    for (const [id, title] of [
      ["timer", "Timer"],
      ["notes", "Notes"],
    ]) {
      h.write(`${id}/manifest.json`, JSON.stringify({ title }));
      h.write(`${id}/panel.tsx`, PANEL);
    }
    const settings = new SettingsStore(h.db);
    const start = () =>
      PersonalExtensions.start({ ...h, watch: false, presses: new PanelPresses(settings) });

    const first = await start();
    try {
      expect(pressedPanels(first.snapshot())).toEqual({ notes: false, timer: false });
      expect(first.notePressed("timer")).toBe(true);
      expect(first.notePressed("timer")).toBe(false);
      expect(first.notePressed("no-such-panel")).toBe(false);
      expect(pressedPanels(first.snapshot())).toEqual({ notes: false, timer: true });
      // The window hears it at once, so the panel's next page takes the policy.
      const pushed = h.pushes.filter((push) => push.channel === "inf:plugins:personal").at(-1);
      expect(pressedPanels(pushed?.payload as PersonalSnapshot)).toEqual({
        notes: false,
        timer: true,
      });
    } finally {
      first.dispose();
    }

    const second = await start();
    try {
      expect(pressedPanels(second.snapshot())).toEqual({ notes: false, timer: true });
      const removal = panelRemovalDeps({
        personal: second,
        pluginInstaller: { uninstallPanel: async () => ({ removed: false }) },
        preferences: new ShellPreferencesService(settings, () => {}),
        tasks: { get: () => undefined },
        broadcastEvent: () => {},
      });
      expect(await removePanel(removal, "timer")).toMatchObject({ removed: true });
    } finally {
      second.dispose();
    }

    h.write("timer/manifest.json", JSON.stringify({ title: "Timer" }));
    h.write("timer/panel.tsx", PANEL);
    const third = await start();
    try {
      expect(pressedPanels(third.snapshot())).toEqual({ notes: false, timer: false });
    } finally {
      third.dispose();
    }
  });
});
