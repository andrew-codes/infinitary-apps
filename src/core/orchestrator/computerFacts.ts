import type { DeviceSsh, DeviceView } from "@shared/devices";
import type { UpdateChannel } from "@shared/update";
import type { RunningDeviceVersion } from "../connection/connectionTypes";
import type { KnownUpdate } from "../update/updateChecker";

/**
 * How the first mate's own computer reaches a computer over the captain's
 * own SSH (docs/devices.md, "What the first mate knows of SSH"): the address
 * the captain added it at, and this computer's SSH connection to it now.
 * `state` is absent while this computer keeps no such connection, such as
 * before its connections start. `key: "infinitary"` marks a computer that
 * refused the captain's key at setup, where Infinitary let its own key in
 * with the password (docs/devices.md, "The password, once"): only that key
 * reaches it, and no task's shell ever holds it.
 */
export type ComputerSshFact = {
  address: string;
  state?: DeviceSsh["state"];
  reason?: DeviceSsh["reason"];
  key?: "infinitary";
};

export type RunningComputerVersion = {
  id: string;
  name: string;
  /** Its own name while the person chose another (`name`); either selects it. */
  ownName?: string;
  role: string;
  connected: boolean;
  version: string | null;
  /** The update channel the home's copy follows; absent on every other line, and on a copy that follows none. */
  channel?: UpdateChannel;
  /** The newer version offered on that channel, only while one is known. */
  offered?: string;
  /** Only on a computer added by its address; never guessed for one joined another way. */
  ssh?: ComputerSshFact;
};

function sshFact(
  device: DeviceView,
  ownKeyAt: (address: string) => boolean,
): ComputerSshFact | undefined {
  if (!device.remoteLogin) return undefined;
  return {
    address: device.remoteLogin,
    ...(device.ssh ? { state: device.ssh.state } : {}),
    ...(device.ssh?.reason ? { reason: device.ssh.reason } : {}),
    ...(reachedByCaptainKey(device, ownKeyAt) ? {} : { key: "infinitary" as const }),
  };
}

/**
 * Whether a task's own SSH, with the captain's key, reaches this computer:
 * it was added by its address and Infinitary did not have to let its own key
 * in there. The fact's `key` mark and the crewmate computers note both read
 * this, so the two never disagree.
 */
export function reachedByCaptainKey(
  device: DeviceView,
  ownKeyAt: (address: string) => boolean,
): boolean {
  return device.remoteLogin !== undefined && !ownKeyAt(device.remoteLogin);
}

/**
 * The first mate's per-turn `computer_versions` facts: this computer, then
 * each device on the list with every live hello it said, or one line
 * reading not connected with its version unknown (INF-1607).
 */
export function runningComputerVersions(input: {
  home: { name: string; ownName?: string; version: string; update: KnownUpdate | null };
  devices: readonly DeviceView[];
  running: readonly RunningDeviceVersion[];
  /** Whether Infinitary let its own key in at that address (`DevicePairing.ownKeyPlacedIn`). */
  ownKeyAt: (address: string) => boolean;
}): RunningComputerVersion[] {
  return [
    {
      id: "this-mac",
      name: input.home.name,
      ...(input.home.ownName && input.home.ownName !== input.home.name
        ? { ownName: input.home.ownName }
        : {}),
      role: "home",
      connected: true,
      version: input.home.version,
      ...(input.home.update ? { channel: input.home.update.channel } : {}),
      ...(input.home.update?.offered ? { offered: input.home.update.offered } : {}),
    },
    ...input.devices.flatMap((device): RunningComputerVersion[] => {
      const ssh = sshFact(device, input.ownKeyAt);
      const named = device.ownName ? { ownName: device.ownName } : {};
      const live = input.running.filter((row) => row.deviceId === device.id);
      const lines =
        live.length > 0
          ? live.map((row) => ({
              id: device.id,
              name: device.name,
              ...named,
              role: row.role,
              connected: true,
              version: row.version,
            }))
          : [
              {
                id: device.id,
                name: device.name,
                ...named,
                role: device.kind,
                connected: false,
                version: null,
              },
            ];
      return ssh ? lines.map((line) => ({ ...line, ssh })) : lines;
    }),
  ];
}
