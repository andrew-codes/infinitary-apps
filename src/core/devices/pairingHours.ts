import type { WorkHours } from "@shared/workHours";
import { seatTool } from "../axi/appToolWords";
import { isTimeZone } from "../orchestrator/calendar";
import { OWN_COMPUTER } from "./pairingNames";
import {
  readSaved,
  WORK_HOURS_FILE,
  type WorkHoursFile,
  workHoursFileSchema,
} from "./pairingRecords";

/**
 * The hours each computer takes work the app places on its own
 * (docs/devices.md, "Work hours"), kept in `work-hours.json` beside the
 * list. `DevicePairing` owns this and is still the one writer of the
 * devices folder: it hands its own write in, as it does for `PairingNames`.
 */

const EMPTY: WorkHoursFile = { version: 1, devices: {} };

/**
 * The file a new home reads once the first mate moved (docs/devices.md,
 * "Work hours"): the hours of the new home's entry become its own, and the
 * old home's own go to the entry the old home keeps on the list, as names
 * do (`handedOver` in `./pairingNames.ts`).
 */
export function hoursHandedOver(
  file: WorkHoursFile,
  newHomeId: string,
  oldHomeId: string | undefined,
): WorkHoursFile {
  const devices = { ...file.devices };
  if (oldHomeId !== undefined) {
    delete devices[oldHomeId];
    if (file.own !== undefined) devices[oldHomeId] = file.own;
  }
  // The new home's entry stays, as names keep theirs, so a move taken back finds that computer's hours.
  const own = file.devices[newHomeId];
  return { version: 1, devices, ...(own !== undefined ? { own } : {}) };
}

export class PairingHours {
  private file: WorkHoursFile = EMPTY;
  /** It could not be read this run: it is never written over, and every computer reads any time. */
  private unreadable = false;

  constructor(
    dir: string,
    private readonly writeFile: (file: string, value: unknown) => void,
    onProblem: (text: string) => void,
  ) {
    try {
      this.file = readSaved(dir, WORK_HOURS_FILE, workHoursFileSchema) ?? EMPTY;
    } catch {
      this.unreadable = true;
      onProblem(
        // i18n-exempt: a line in the app's log, never shown
        "The work hours saved for your computers cannot be read; each takes work at any time until the file is moved away.",
      );
    }
  }

  /** A computer's hours by id, or the first mate's own computer's as null; undefined is any time. */
  of(computerId: string | null): WorkHours | undefined {
    return computerId === null ? this.file.own : this.file.devices[computerId];
  }

  /**
   * Sets or clears (null) a computer's hours: `target` is a device id on
   * the list or `"this"` for the first mate's own computer. Refused, with
   * what passes, for a zone the platform does not know.
   */
  set(target: string, hours: WorkHours | null): void {
    if (this.unreadable)
      throw new Error(
        "The work hours saved for your computers cannot be read, so none can be changed until the file is moved away.",
      );
    if (hours && !isTimeZone(hours.zone))
      throw new Error(
        `${hours.zone} is not a time zone this computer knows. Give an IANA zone such as America/Los_Angeles; ${seatTool("app_state")} shows the captain's.`,
      );
    if (target === OWN_COMPUTER) {
      const { own: _own, ...rest } = this.file;
      this.save(hours ? { ...rest, own: hours } : rest);
      return;
    }
    const devices = { ...this.file.devices };
    if (hours) devices[target] = hours;
    else delete devices[target];
    this.save({ ...this.file, devices });
  }

  /** A removed device's hours go with it. */
  forget(deviceId: string): void {
    if (this.unreadable || this.file.devices[deviceId] === undefined) return;
    const { [deviceId]: _gone, ...devices } = this.file.devices;
    this.save({ ...this.file, devices });
  }

  /** Before the record crosses in a move (`hoursHandedOver`). */
  handOver(destinationId: string, movedId: string): void {
    if (this.unreadable) return;
    this.save(hoursHandedOver(this.file, destinationId, movedId));
  }

  /** A move that did not finish: the home's own hours come back from the entry it took back. */
  takeBack(movedId: string): void {
    if (this.unreadable) return;
    const { [movedId]: own, ...devices } = this.file.devices;
    this.save({ version: 1, devices, ...(own !== undefined ? { own } : {}) });
  }

  private save(next: WorkHoursFile): void {
    this.writeFile(WORK_HOURS_FILE, next);
    this.file = next;
  }
}
