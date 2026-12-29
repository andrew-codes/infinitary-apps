import { X509Certificate } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import { parsePairingLink } from "@shared/devices";
import type { WorkHours } from "@shared/workHours";
import { afterEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { createKeyIdentity } from "./identity";
import { DevicePairing } from "./pairing";
import { hoursHandedOver } from "./pairingHours";

/**
 * INF-16603's plan, part 1, item 1: each computer that runs work, the first
 * mate's own included, holds optional hours for work the app places on its
 * own, saved with their time zone in a file of their own under devices/.
 */

const NIGHTS: WorkHours = {
  zone: "America/Los_Angeles",
  windows: [{ days: [1, 2, 3, 4, 5], from: 22 * 60, to: 6 * 60 }],
};
const MORNINGS: WorkHours = {
  zone: "Asia/Tokyo",
  windows: [{ days: [0, 6], from: 2 * 60, to: 8 * 60 }],
};

const made: DevicePairing[] = [];
afterEach(() => {
  for (const pairing of made.splice(0)) pairing.dispose();
});

function pairingIn(dir: string) {
  const problems: string[] = [];
  const pairing = new DevicePairing({
    dir,
    onProblem: (text) => problems.push(text),
    interfaces: () => ({}),
    ownUid: 501,
  });
  made.push(pairing);
  return { pairing, problems };
}

/** Joins a computer under `name` with `kind`, as Settings → Devices' invite does. */
function joinDevice(pairing: DevicePairing, name: string, kind: "work" | "view" = "work"): string {
  const key = createKeyIdentity("Firstmate device");
  const outcome = pairing.claim(
    {
      code: parsePairingLink(pairing.invite({ kind }).link).code,
      kind,
      name,
      user: { name: "builder", uid: 502 },
    },
    {
      headers: {},
      socket: {
        remoteAddress: "192.168.1.30",
        getPeerX509Certificate: () => new X509Certificate(key.cert),
      },
    } as unknown as IncomingMessage,
  );
  if (!outcome.ok) throw new Error(outcome.reason);
  const id = pairing.list().find((device) => device.name === name)?.id;
  if (!id) throw new Error(`${name} did not join`);
  return id;
}

describe("a computer's work hours", () => {
  it("keeps a computer's and the first mate's own hours in work-hours.json across a restart", () => {
    const dir = join(scratchDir("pairing-hours-"), "devices");
    const { pairing } = pairingIn(dir);
    const id = joinDevice(pairing, "Mac mini");
    let heard = 0;
    pairing.subscribe(() => {
      heard += 1;
    });

    expect(pairing.setHours(id, NIGHTS)).toEqual({ ok: true });
    expect(pairing.setHours("this", MORNINGS)).toEqual({ ok: true });

    expect(heard).toBe(2);
    expect(pairing.list().find((device) => device.id === id)?.workHours).toEqual(NIGHTS);
    expect(JSON.parse(readFileSync(join(dir, "work-hours.json"), "utf8"))).toEqual({
      version: 1,
      devices: { [id]: NIGHTS },
      own: MORNINGS,
    });
    const again = pairingIn(dir).pairing;
    expect(again.hours.of(id)).toEqual(NIGHTS);
    expect(again.hours.of(null)).toEqual(MORNINGS);
  });

  it("goes back to any time once cleared", () => {
    const { pairing } = pairingIn(join(scratchDir("pairing-hours-"), "devices"));
    const id = joinDevice(pairing, "Mac mini");
    pairing.setHours(id, NIGHTS);
    pairing.setHours(id, null);
    expect(pairing.hours.of(id)).toBeUndefined();
    expect(pairing.list().find((device) => device.id === id)).not.toHaveProperty("workHours");
  });

  it("refuses a device that runs no work, an id not on the list and a zone no computer knows", () => {
    const { pairing } = pairingIn(join(scratchDir("pairing-hours-"), "devices"));
    const viewer = joinDevice(pairing, "MacBook Air", "view");
    expect(() => pairing.setHours(viewer, NIGHTS)).toThrow(
      /No computer that runs work has that id/,
    );
    expect(() => pairing.setHours("gone", NIGHTS)).toThrow(
      /No computer that runs work has that id/,
    );
    expect(() => pairing.setHours("this", { ...NIGHTS, zone: "Pacific/Atlantis" })).toThrow(
      /Pacific\/Atlantis is not a time zone/,
    );
    expect(pairing.hours.of(null)).toBeUndefined();
  });

  it("never writes over a file it cannot read, and reads every computer as any time", () => {
    const dir = join(scratchDir("pairing-hours-"), "devices");
    const { pairing } = pairingIn(dir);
    const id = joinDevice(pairing, "Mac mini");
    writeFileSync(join(dir, "work-hours.json"), "{ not json");
    const { pairing: reopened, problems } = pairingIn(dir);
    expect(reopened.hours.of(id)).toBeUndefined();
    expect(problems.some((text) => text.includes("work hours"))).toBe(true);
    expect(() => reopened.setHours(id, NIGHTS)).toThrow(/cannot be read/);
    expect(readFileSync(join(dir, "work-hours.json"), "utf8")).toBe("{ not json");
  });

  it("gives the new home its entry's hours and the old home's own to the entry it keeps, in a move", () => {
    expect(
      hoursHandedOver(
        { version: 1, devices: { mini: NIGHTS, other: MORNINGS }, own: MORNINGS },
        "mini",
        "old-home",
      ),
    ).toEqual({
      version: 1,
      devices: { mini: NIGHTS, other: MORNINGS, "old-home": MORNINGS },
      own: NIGHTS,
    });
  });
});
