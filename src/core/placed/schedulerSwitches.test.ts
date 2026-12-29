import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { SCHEDULER_FILE, SchedulerSwitches } from "./schedulerSwitches";

// The captain's ask (INF-16387's approved plan): "make that off by default, and give a
// per-machine setting to turn it on". Their update answer, off-unless-busy: "Off at the update,
// except a computer whose line holds runs then".

const open = (
  folder: string,
  given: { homeBusy?: boolean; computers?: string[] } = {},
): Promise<SchedulerSwitches> =>
  SchedulerSwitches.open({
    path: join(folder, "load", SCHEDULER_FILE),
    homeBusy: () => given.homeBusy ?? false,
    computers: () => given.computers ?? [],
  });

describe("the System resource scheduler switches", () => {
  it("reads off everywhere on a fresh install, where no line holds a run", async () => {
    const switches = await open(scratchDir("scheduler-fresh-"));
    expect(switches.isOn(null)).toBe(false);
    expect(switches.isOn("mini")).toBe(false);
  });

  it("keeps the home's own line on at the update when it holds a run, recorded as set", async () => {
    const folder = scratchDir("scheduler-busy-");
    expect((await open(folder, { homeBusy: true })).isOn(null)).toBe(true);
    // Recorded: a later open with nothing in the line keeps it on.
    expect((await open(folder, { homeBusy: false })).isOn(null)).toBe(true);
  });

  it("decides an existing work computer by its first line answer, and only that one", async () => {
    const folder = scratchDir("scheduler-computers-");
    const switches = await open(folder, { computers: ["busy", "idle"] });
    // Until it answers, its line stays as it was.
    expect(switches.isOn("busy")).toBe(true);
    expect(switches.isOn("idle")).toBe(true);
    expect(switches.heard("busy", true)).toBe(true);
    expect(switches.heard("idle", false)).toBe(true);
    expect(switches.heard("idle", true)).toBe(false);
    expect([switches.isOn("busy"), switches.isOn("idle")]).toEqual([true, false]);
    await switches.written();
    const again = await open(folder);
    expect([again.isOn("busy"), again.isOn("idle"), again.undecided("busy")]).toEqual([
      true,
      false,
      false,
    ]);
  });

  it("keeps the captain's click across a restart, and a click decides an undecided computer", async () => {
    const folder = scratchDir("scheduler-set-");
    const switches = await open(folder, { computers: ["mini"] });
    expect(await switches.set("mini", false)).toBe(true);
    expect(await switches.set(null, true)).toBe(true);
    expect(switches.heard("mini", true)).toBe(false);
    await switches.written();
    const again = await open(folder);
    expect([again.isOn(null), again.isOn("mini")]).toEqual([true, false]);
  });

  it("grants the load command on an older computer only while its switch is on", async () => {
    const switches = await open(scratchDir("scheduler-grant-"));
    // An older computer never hears the switch, so its line stays on there: off, its tasks get no load command.
    expect(switches.grantsLoad("old", false)).toBe(false);
    await switches.set("old", true);
    expect(switches.grantsLoad("old", false)).toBe(true);
    // One that hears the switch keeps the command for cancel, on or off.
    expect(switches.grantsLoad("new", true)).toBe(true);
  });

  it("keeps every line on and turns nothing while its file cannot be read, leaving the file as it is", async () => {
    const folder = scratchDir("scheduler-unreadable-");
    await open(folder);
    const path = join(folder, "load", SCHEDULER_FILE);
    writeFileSync(path, "{ not json");
    const switches = await open(folder);
    expect([switches.isOn(null), switches.isOn("mini"), switches.canTurn()]).toEqual([
      true,
      true,
      false,
    ]);
    expect(await switches.set(null, false)).toBe(false);
    await switches.written();
    expect(readFileSync(path, "utf8")).toBe("{ not json");
  });

  // A disk or permission fault on the first mate's computer: its `load` folder refuses writes.
  const refusingWrites = (folder: string) => {
    const load = join(folder, "load");
    mkdirSync(load, { recursive: true });
    chmodSync(load, 0o500);
    return () => chmodSync(load, 0o700);
  };

  it("opens with the switches in memory when its first write fails, so the first mate's computer still starts", async () => {
    const folder = scratchDir("scheduler-first-write-");
    const allow = refusingWrites(folder);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const switches = await open(folder, { homeBusy: true });
      expect(switches.isOn(null)).toBe(true);
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
      allow();
    }
  });

  it("puts a click back as it was when its write fails, and says so", async () => {
    const folder = scratchDir("scheduler-set-fails-");
    const switches = await open(folder);
    const allow = refusingWrites(folder);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await expect(switches.set(null, true)).rejects.toThrow();
      expect(switches.isOn(null)).toBe(false);
    } finally {
      warn.mockRestore();
      allow();
    }
    expect(await switches.set(null, true)).toBe(true);
    expect((await open(folder)).isOn(null)).toBe(true);
  });
});
