import type { ProcessReading } from "./processResources";

/**
 * A group's memory: its programs' summed resident memory, which the line's
 * room arithmetic needs, and, once any of them has a footprint, what they hold.
 */
export type MemorySize = { residentBytes: number; heldBytes?: number };

/**
 * Adds one program to its group. It holds its footprint where the computer
 * reads one, else its resident memory, so a group that mixes both still counts
 * each program once.
 */
export function addProgram(size: MemorySize, row: ProcessReading): void {
  if (row.footprintBytes !== undefined || size.heldBytes !== undefined)
    size.heldBytes =
      (size.heldBytes ?? size.residentBytes) + (row.footprintBytes ?? row.residentBytes);
  size.residentBytes += row.residentBytes;
}

/** What the programs of one group hold together. */
export function groupSize(rows: readonly ProcessReading[]): MemorySize {
  const size: MemorySize = { residentBytes: 0 };
  for (const row of rows) addProgram(size, row);
  return size;
}
