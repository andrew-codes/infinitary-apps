import { join } from "node:path";
import { BROWSER_DOOR_PORT } from "@shared/browsers";
import { CONNECTION_PORT } from "@shared/connection";
import type { DeviceFirewall } from "@shared/devices";
import { afterEach, expect, it } from "vitest";
import { everyOrder, type Step } from "../../../tests/helpers/everyOrder";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { firewallKeepsOut } from "./firewall";
import { DevicePairing } from "./pairing";
import {
  type BrowserDoorPort,
  type BrowserFirewallLook,
  PairingAddresses,
} from "./pairingAddresses";

/**
 * When a Linux home looks at its firewall at the browser door's port
 * (docs/devices.md, "A home's firewall"): a paired browser's link timed out
 * with nothing said, a gap found while the browser door was built. The door
 * serves other devices only while a browser is paired or a link is open, so
 * the look follows it rather than the ten seconds one look holds.
 */

const made: DevicePairing[] = [];
afterEach(() => {
  for (const pairing of made.splice(0)) pairing.dispose();
});

/** The browser door as pairing follows it, which the test starts and stops serving other devices. */
function browserDoor() {
  const listeners = new Set<() => void>();
  let port: number | null = null;
  let rulesOff = false;
  return {
    door: {
      portElsewhere: () => port,
      tailscaleRulesOff: async () => rulesOff,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    } satisfies BrowserDoorPort,
    serves(next: number | null) {
      port = next;
      for (const listener of listeners) listener();
    },
    turnTailscaleRulesOff() {
      rulesOff = true;
    },
  };
}

/** A home's addresses on a clock that stands still, before a test gives it its looks. */
const LOOKING_NOWHERE = {
  port: CONNECTION_PORT,
  addsByAddress: true,
  interfaces: () => ({}),
  now: () => 5_000_000,
  repeat: () => () => {},
};

/** Looks here are promises alone, so every look that can end has ended by the next turn. */
const looksEnd = () => new Promise<void>((resolve) => setImmediate(resolve));

/** A home whose firewalld lets in the ports in `open`, on a clock that stands still. */
function homeLettingIn(open: readonly number[], browserPort: "looked at" | "never looked at") {
  const looked: number[] = [];
  const at = async (port: number): Promise<DeviceFirewall | null> => {
    looked.push(port);
    return open.includes(port) ? null : { name: "firewalld", port };
  };
  const pairing = new DevicePairing({
    dir: join(scratchDir("infinitary-pairing-firewall-"), "devices"),
    now: () => 5_000_000,
    schedule: () => () => {},
    interfaces: () => ({}),
    ownUid: 501,
    onProblem: () => {},
    firewall: () => at(CONNECTION_PORT),
    ...(browserPort === "looked at" ? { browserFirewall: at } : {}),
  });
  made.push(pairing);
  const { door, serves } = browserDoor();
  pairing.offerBrowserDoor(door);
  return { pairing, serves, looked };
}

it("names the door's port as the door starts serving other devices, and drops it as it stops", async () => {
  const { pairing, serves, looked } = homeLettingIn([CONNECTION_PORT], "looked at");
  expect((await pairing.addressesAfterLook()).browserFirewall).toBeUndefined();
  // A door that serves this computer alone is nothing a firewall could keep anyone out of.
  expect(looked).toEqual([47623]);

  let heard = 0;
  pairing.subscribe(() => {
    heard += 1;
  });
  serves(BROWSER_DOOR_PORT);
  await looksEnd();
  expect(pairing.addresses()).toMatchObject({
    browserFirewall: { name: "firewalld", port: 47624 },
  });
  expect(pairing.addresses().firewall).toBeUndefined();
  expect(heard).toBe(1);

  serves(null);
  await looksEnd();
  expect(pairing.addresses().browserFirewall).toBeUndefined();
  expect(heard).toBe(2);
  expect(looked).toEqual([47623, 47623, 47624, 47623]);
});

// The captain's answer to this change's code review; linuxFirewall.test.ts owns which firewalls it holds for.
it("asks the door whether Tailscale's own rules are off before ufw is said to keep browsers out", async () => {
  const { door, serves, turnTailscaleRulesOff } = browserDoor();
  const browserFirewall: BrowserFirewallLook = (port, tailscaleRulesOff) =>
    firewallKeepsOut({ port, tailscaleRulesOff, readFile: () => "ENABLED=yes" });
  const where = new PairingAddresses({
    ...LOOKING_NOWHERE,
    lookAtFirewall: async () => null,
    lookAtBrowserFirewall: browserFirewall,
    changed: () => {},
  });
  where.offerBrowserDoor(door);
  serves(BROWSER_DOOR_PORT);
  await looksEnd();
  expect(where.addresses().browserFirewall).toBeUndefined();

  serves(null);
  await looksEnd();
  turnTailscaleRulesOff();
  serves(BROWSER_DOOR_PORT);
  await looksEnd();
  expect(where.addresses().browserFirewall).toEqual({ name: "ufw", port: 47624 });
});

/**
 * A Windows home looks at the connection's port alone, through PowerShell,
 * which is slow to start (this change's code review, which found it starting
 * once more each time the door changed).
 */
it("does not look again for the door on a home that never looks at the door's port", async () => {
  const { pairing, serves, looked } = homeLettingIn([], "never looked at");
  await pairing.addressesAfterLook();
  serves(BROWSER_DOOR_PORT);
  await looksEnd();
  await pairing.addressesAfterLook();
  serves(null);
  await looksEnd();
  expect(looked).toEqual([47623]);
});

/**
 * Rule (docs/devices.md, "A home's firewall"): once every look has ended, the
 * home names the door's closed port exactly while the door serves other
 * devices, whatever order the door changed and the looks ended in, and its
 * listeners were told so. This change's code review found two orders that
 * broke it: a link stopped and another opened before the look the stop began
 * had ended, and a link closed during the look its opening began.
 */
it("follows the door in every order it changes and looks end", async () => {
  const MOST_CHANGES = 3;
  let orders = 0;
  /** The door changes `changes` times, and with `read` Devices also reads the addresses at some point. */
  const run = (changes: number, read: boolean) => async (step: Step) => {
    let looking = 0;
    const look = async (port: number): Promise<DeviceFirewall> => {
      looking += 1;
      await step(`look at ${port}`);
      looking -= 1;
      return { name: "firewalld", port };
    };
    const found = () => where.addresses().browserFirewall?.port ?? null;
    let told: number | null = null;
    const where: PairingAddresses = new PairingAddresses({
      ...LOOKING_NOWHERE,
      lookAtFirewall: () => look(CONNECTION_PORT),
      lookAtBrowserFirewall: look,
      changed: () => {
        told = found();
      },
    });
    const { door, serves } = browserDoor();
    where.offerBrowserDoor(door);
    const doorChanges = async () => {
      for (let change = 1; change <= changes; change++) {
        await step("door");
        serves(change % 2 === 1 ? BROWSER_DOOR_PORT : null);
      }
    };
    const devicesReads = async () => {
      await step("Devices");
      void where.checkFirewall();
    };
    await Promise.all([doorChanges(), ...(read ? [devicesReads()] : [])]);
    do await looksEnd();
    while (looking > 0);
    const expected = changes % 2 === 1 ? 47624 : null;
    expect({ found: found(), told }).toEqual({ found: expected, told: expected });
  };
  for (let changes = 1; changes <= MOST_CHANGES; changes++)
    for (const read of [false, true])
      orders += await everyOrder({ switches: Number.POSITIVE_INFINITY }, run(changes, read));
  expect(orders).toBeGreaterThan(100);
});
