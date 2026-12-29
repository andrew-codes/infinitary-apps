import type { DeviceView } from "@shared/devices";
import { describe, expect, it } from "vitest";
import { reachedByCaptainKey, runningComputerVersions } from "./computerFacts";

// Intent: INF-7554, piece 1 of the approved plan. The first mate said it could
// not restart Infinitary on a computer its own computer reached over SSH,
// because its per-turn facts said nothing of SSH. A computer added by its
// address now carries that address and this computer's connection to it; one
// joined by a command carries none, and no address is guessed.
describe("runningComputerVersions", () => {
  const home = { name: "Kun's MacBook Pro", version: "0.8.14", update: null };
  const mini: DeviceView = {
    id: "dev-mini",
    kind: "work",
    name: "Kun's Mac mini",
    pairedAt: 1_795_000_000_000,
    user: "kun",
    remoteLogin: "kun@mini.local",
    system: "macos",
    inReach: true,
    ssh: { state: "connected" },
  };
  const studio: DeviceView = {
    id: "dev-studio",
    kind: "work",
    name: "Studio",
    pairedAt: 1_795_100_000_000,
    user: "sam",
    system: "macos",
    inReach: false,
  };

  it("gives a computer added by its address its SSH address and state, and one joined by a command none", () => {
    const facts = runningComputerVersions({
      home,
      devices: [mini, studio],
      running: [{ deviceId: "dev-mini", role: "work", version: "0.8.14" }],
      ownKeyAt: () => false,
    });
    expect(facts).toEqual([
      {
        id: "this-mac",
        name: "Kun's MacBook Pro",
        role: "home",
        connected: true,
        version: "0.8.14",
      },
      {
        id: "dev-mini",
        name: "Kun's Mac mini",
        role: "work",
        connected: true,
        version: "0.8.14",
        ssh: { address: "kun@mini.local", state: "connected" },
      },
      { id: "dev-studio", name: "Studio", role: "work", connected: false, version: null },
    ]);
  });

  it("keeps the address of one whose SSH stopped, with why, and of one this computer keeps no connection to yet", () => {
    const stopped = runningComputerVersions({
      home,
      devices: [{ ...mini, inReach: false, ssh: { state: "stopped", reason: "key-refused" } }],
      running: [],
      ownKeyAt: () => false,
    });
    expect(stopped[1]).toEqual({
      id: "dev-mini",
      name: "Kun's Mac mini",
      role: "work",
      connected: false,
      version: null,
      ssh: { address: "kun@mini.local", state: "stopped", reason: "key-refused" },
    });
    const { ssh: _none, ...unread } = mini;
    const before = runningComputerVersions({
      home,
      devices: [unread],
      running: [],
      ownKeyAt: () => false,
    });
    expect(before[1]?.ssh).toEqual({ address: "kun@mini.local" });
  });

  // Intent: the approved plan for outside request #679, "the first mate can say
  // a newer version may have it": its own line names the channel the copy
  // follows and the newer version offered there, and no other line does.
  it("adds the home's update channel, and the newer version only while one is offered", () => {
    const factsWith = (update: Parameters<typeof runningComputerVersions>[0]["home"]["update"]) =>
      runningComputerVersions({
        home: { ...home, update },
        devices: [studio],
        running: [{ deviceId: "dev-studio", role: "work", version: "0.8.14" }],
        ownKeyAt: () => false,
      });
    const line = {
      id: "this-mac",
      name: "Kun's MacBook Pro",
      role: "home",
      connected: true,
      version: "0.8.14",
    };
    const other = {
      id: "dev-studio",
      name: "Studio",
      role: "work",
      connected: true,
      version: "0.8.14",
    };
    expect(factsWith({ channel: "stable", offered: "0.8.15" })).toEqual([
      { ...line, channel: "stable", offered: "0.8.15" },
      other,
    ]);
    expect(factsWith({ channel: "alpha", offered: null })).toEqual([
      { ...line, channel: "alpha" },
      other,
    ]);
    // A copy run from source follows no channel, so its line names none.
    expect(factsWith(null)).toEqual([line, other]);
  });

  // The captain's pick on the review (mark-own-key): where the captain's key
  // was refused at setup and Infinitary let only its own key in, the fact says
  // so, since a task's SSH with the captain's key cannot reach it.
  it("marks a computer only Infinitary's own key reaches", () => {
    const facts = runningComputerVersions({
      home,
      devices: [mini],
      running: [],
      ownKeyAt: (address) => address === "kun@mini.local",
    });
    expect(facts[1]?.ssh).toEqual({
      address: "kun@mini.local",
      state: "connected",
      key: "infinitary",
    });
  });

  // The same pick keeps a crewmate from being told its own SSH reaches such a
  // computer: PlacedSessions reads this to set the computers note's flag.
  it("says the captain's key reaches only a computer added by its address where Infinitary let no key of its own in", () => {
    const ownKeyAtMini = (address: string) => address === "kun@mini.local";
    expect(reachedByCaptainKey(mini, () => false)).toBe(true);
    expect(reachedByCaptainKey(mini, ownKeyAtMini)).toBe(false);
    expect(reachedByCaptainKey(studio, () => false)).toBe(false);
  });
});
