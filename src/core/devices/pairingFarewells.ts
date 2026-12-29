import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { FAREWELL_FILE, farewellFileSchema } from "./pairingRecords";

const FAREWELL_TELLS = 3;
const FAREWELL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * The removed computers that have yet to hear it (docs/devices.md,
 * "Remove"), by key pin: when, and how often refused since, kept in
 * `removed.json` beside the list. `DevicePairing` builds it
 * and is still the one writer of the devices folder: it hands its own write
 * in, as it does for `PairingHostTrust`.
 */
export class PairingFarewells {
  private farewells = new Map<string, { at: number; told: number }>();
  /**
   * The pin of each computer removed in this run, by its id: once removed it
   * has no entry left to name its pin, and only a removal in reach is heard
   * on a connection that names it by id (`heardOn`). Never saved, since that
   * connection ends with the run.
   */
  private pinsById = new Map<string, string>();

  constructor(
    private readonly dir: string,
    private readonly now: () => number,
    private readonly writeFile: (file: string, value: unknown) => void,
    private readonly onProblem: (text: string) => void,
  ) {}

  load(): void {
    try {
      const path = join(this.dir, FAREWELL_FILE);
      if (existsSync(path))
        this.farewells = new Map(
          farewellFileSchema
            .parse(JSON.parse(readFileSync(path, "utf8")))
            .removed.map(({ keyPin, at, told }) => [keyPin, { at, told }]),
        );
    } catch {
      this.onProblem("Which removed computers have yet to hear it cannot be read.");
    }
  }

  /** A removed computer hears it the next time it dials, unless its connection then tells it. */
  keep(keyPin: string, deviceId: string): void {
    this.farewells.set(keyPin, { at: this.now(), told: 0 });
    this.pinsById.set(deviceId, keyPin);
    this.save();
  }

  /** It heard it was removed on the connection it had; true when one waited to hear it. */
  heardOn(deviceId: string): boolean {
    const pin = this.pinsById.get(deviceId);
    if (pin === undefined) return false;
    this.pinsById.delete(deviceId);
    return this.heard(pin);
  }

  /** It heard it was removed in its answer to a link; true when one waited to hear it. */
  heard(keyPin: string): boolean {
    if (!this.farewells.delete(keyPin)) return false;
    this.save();
    return true;
  }

  /** Refused, it hears it was removed; told enough, it is forgotten, and then this is true. */
  refused(keyPin: string): boolean {
    const farewell = this.farewells.get(keyPin);
    if (!farewell) return false;
    farewell.told += 1;
    if (farewell.told >= FAREWELL_TELLS) this.farewells.delete(keyPin);
    this.save();
    return !this.farewells.has(keyPin);
  }

  /** Whether a removed computer has yet to hear it, within its time. */
  awaiting(): boolean {
    const now = this.now();
    for (const [pin, farewell] of this.farewells)
      if (farewell.at + FAREWELL_MS <= now) this.farewells.delete(pin);
    return this.farewells.size > 0;
  }

  private save(): void {
    this.writeFile(FAREWELL_FILE, {
      version: 1,
      removed: [...this.farewells].map(([keyPin, farewell]) => ({ keyPin, ...farewell })),
    });
  }
}
