import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { SSH_FILE } from "../../src/core/devices/pairingRecords";
import { appPathsFor } from "../../src/core/paths";

/**
 * The address a computer was added at over Remote Login, for one that dials
 * the home's network address itself. Written while the app is closed.
 * @journey-area src/core/devices/pairingRecords.ts
 */
export function seedSshAddress(userDataDir: string, deviceId: string, address: string): void {
  writeFileSync(
    join(appPathsFor(userDataDir).devicesDir, SSH_FILE),
    JSON.stringify({ version: 1, devices: { [deviceId]: { address, connection: "network" } } }),
    { mode: 0o600 },
  );
}
