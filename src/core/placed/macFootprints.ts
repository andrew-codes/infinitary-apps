import koffi from "koffi";
import type { ProcessReading } from "./processResources";

/** `RUSAGE_INFO_V2` and the byte offset of its `ri_phys_footprint` (sys/resource.h). */
const RUSAGE_INFO_V2 = 2;
const PHYS_FOOTPRINT = 72;
/** Longer than any `rusage_info` a later kernel writes for this flavor. */
const RUSAGE_BYTES = 512;

type Rusage = (pid: number, flavor: number, buffer: Buffer) => number;
let bound: Rusage | null | undefined;

function rusage(): Rusage | null {
  if (bound !== undefined) return bound;
  try {
    bound = koffi
      .load("/usr/lib/libSystem.B.dylib")
      // i18n-exempt: a C declaration koffi binds, read by no one
      .func("int proc_pid_rusage(int pid, int flavor, void *buffer)") as Rusage;
  } catch {
    bound = null;
  }
  return bound;
}

/**
 * Adds each Mac program's physical footprint to its row, the kernel's figure
 * Activity Monitor shows as Memory: graphics and compressed memory count, which
 * resident memory leaves out. It starts no program; one pass over 977 programs
 * took 2.7 ms on a Mac mini. The kernel refuses another account's programs and
 * ones that ended since the listing, whose rows keep resident memory alone.
 */
export function addMacFootprints(rows: readonly ProcessReading[], read = rusage()): void {
  if (!read) return;
  const info = Buffer.alloc(RUSAGE_BYTES);
  for (const row of rows) {
    if (row.exited || read(row.pid, RUSAGE_INFO_V2, info) !== 0) continue;
    const bytes = Number(info.readBigUInt64LE(PHYS_FOOTPRINT));
    if (Number.isSafeInteger(bytes)) row.footprintBytes = bytes;
  }
}
