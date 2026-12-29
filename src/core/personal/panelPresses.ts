import type { SettingsStore } from "../storage/settingsStore";

/**
 * The panels the captain has pressed in (docs/live-prototype-security.md,
 * "Sound"). A panel's page starts no sound until the captain presses
 * something in it; once the captain has pressed in a panel, its pages may
 * start sound on every later load, after a reload or a restart, so a panel that
 * plays on its own, such as a timer's alarm, is not left silent. A press
 * is kept by the panel's key (`source:id`, or `source:slice` for a
 * runbook's or a project's panel, as its integration asks are), and only
 * the panel's removal forgets it.
 */
export class PanelPresses {
  constructor(
    private readonly settings: Pick<SettingsStore, "getPressedPanels" | "setPressedPanels">,
  ) {}

  has(key: string): boolean {
    return this.settings.getPressedPanels().includes(key);
  }

  /** Keeps the press; false when that panel was pressed in before. */
  note(key: string): boolean {
    const panels = this.settings.getPressedPanels();
    if (panels.includes(key)) return false;
    this.settings.setPressedPanels([...panels, key]);
    return true;
  }

  forget(which: (key: string) => boolean): void {
    const panels = this.settings.getPressedPanels();
    const kept = panels.filter((key) => !which(key));
    if (kept.length !== panels.length) this.settings.setPressedPanels(kept);
  }
}
