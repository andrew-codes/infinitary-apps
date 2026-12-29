import type { MacMemoryPressure } from "@shared/resources";
import koffi from "koffi";

/**
 * The Mac memory facts `vm_stat` and `sysctl` print, read from the same
 * kernel interfaces without starting either program, since starting them
 * with every sample was a measured share of the background program's CPU at
 * rest (INF-16323). Every call runs on Koffi's worker threads, never the main
 * thread. A read that fails or does not pass its checks answers nothing, so
 * the caller starts that field's command.
 */
export type MacNativeMemory = {
  pages(): Promise<MacPageBytes | null>;
  pressure(): Promise<MacMemoryPressure | null>;
  swapUsedBytes(): Promise<number | undefined>;
};

export type MacPageBytes = { inactiveBytes: number; speculativeBytes: number };

/** `HOST_VM_INFO64` (mach/host_info.h). */
const HOST_VM_INFO64 = 4;
/**
 * `HOST_VM_INFO64_REV1_COUNT`: `struct vm_statistics64` through
 * `total_uncompressed_pages_in_compressor`, 152 bytes in `natural_t` units.
 * Later revisions only append fields, so asking for fewer is answered.
 */
const VM_INFO64_ASKED_COUNT = 38;
/**
 * `HOST_VM_INFO64_REV0_COUNT`, through `speculative_count`: an answer
 * shorter than this does not hold both fields read below.
 */
const VM_INFO64_REV0_COUNT = 24;
/** Byte offsets of `inactive_count` and `speculative_count`, both `natural_t`. */
const INACTIVE_OFFSET = 8;
const SPECULATIVE_OFFSET = 92;
/** `struct xsw_usage` (sys/sysctl.h): `xsu_total`, `xsu_avail`, `xsu_used` as u_int64_t, then two 32-bit fields. */
const XSW_USAGE_BYTES = 32;
const XSU_TOTAL_OFFSET = 0;
const XSU_USED_OFFSET = 16;
/** `kern.memorystatus_vm_pressure_level` is one `int`. */
const PRESSURE_BYTES = 4;
/** A native call that has not answered by then is a failed read, as the commands' own limit makes theirs. */
export const MAC_NATIVE_READ_MS = 1_000;
/** The largest page size taken as real; Macs use 4 KiB or 16 KiB pages. */
const MAX_PAGE_BYTES = 1024 * 1024;

/**
 * Inactive and speculative bytes from one `HOST_VM_INFO64` answer of `count`
 * `natural_t`s and the host's page size, the two figures `vm_stat` prints as
 * "Pages inactive" and "Pages speculative" times its "page size of" line.
 */
export function macPagesFromVmStatistics(
  stats: Buffer,
  count: number,
  pageSize: number,
): MacPageBytes | null {
  if (!Number.isInteger(count) || count < VM_INFO64_REV0_COUNT || count * 4 > stats.length) {
    return null;
  }
  if (!Number.isInteger(pageSize) || pageSize < 4096 || pageSize > MAX_PAGE_BYTES) return null;
  if ((pageSize & (pageSize - 1)) !== 0) return null;
  const inactiveBytes = stats.readUInt32LE(INACTIVE_OFFSET) * pageSize;
  const speculativeBytes = stats.readUInt32LE(SPECULATIVE_OFFSET) * pageSize;
  if (!Number.isSafeInteger(inactiveBytes) || !Number.isSafeInteger(speculativeBytes)) return null;
  return { inactiveBytes, speculativeBytes };
}

/** Swap in use in bytes from one `vm.swapusage` answer of `length` bytes, which can never exceed its total. */
export function macSwapFromXswUsage(usage: Buffer, length: number): number | undefined {
  if (length !== XSW_USAGE_BYTES || usage.length < XSW_USAGE_BYTES) return undefined;
  const total = usage.readBigUInt64LE(XSU_TOTAL_OFFSET);
  const used = usage.readBigUInt64LE(XSU_USED_OFFSET);
  if (used > total || used > BigInt(Number.MAX_SAFE_INTEGER)) return undefined;
  return Number(used);
}

/** The level `kern.memorystatus_vm_pressure_level` answered in `length` bytes, or nothing for another size. */
export function macPressureLevelFrom(level: Buffer, length: number): number | undefined {
  if (length !== PRESSURE_BYTES || level.length < PRESSURE_BYTES) return undefined;
  return level.readInt32LE(0);
}

/** A bound C function as this reader calls it: on a worker thread, answering its callback. */
type NativeCall = { async: (...args: unknown[]) => void };

/** The libSystem calls the reader makes (`bind`), with the task port `mach_port_deallocate` names. */
export type MacMemoryCalls = {
  hostSelf: NativeCall;
  pageSize: NativeCall;
  statistics: NativeCall;
  deallocate: NativeCall;
  sysctl: NativeCall;
  taskSelf: number;
};

function bind(): MacMemoryCalls {
  const system = koffi.load("/usr/lib/libSystem.B.dylib");
  // Every pointer is a Buffer the call writes into; a Buffer reaches `void *`
  // as its own bytes.
  return {
    // i18n-exempt: a C declaration koffi binds, read by no one
    hostSelf: system.func("uint32_t mach_host_self()"),
    // i18n-exempt: a C declaration koffi binds, read by no one
    pageSize: system.func("int host_page_size(uint32_t host, void *out)"),
    statistics: system.func(
      // i18n-exempt: a C declaration koffi binds, read by no one
      "int host_statistics64(uint32_t host, int flavor, void *info, void *count)",
    ),
    // i18n-exempt: a C declaration koffi binds, read by no one
    deallocate: system.func("int mach_port_deallocate(uint32_t task, uint32_t name)"),
    sysctl: system.func(
      // i18n-exempt: a C declaration koffi binds, read by no one
      "int sysctlbyname(const char *name, void *old, void *oldlen, void *new, size_t newlen)",
    ),
    // `mach_task_self()` is a macro over this global, fixed for the process's life.
    taskSelf: koffi.decode(system.symbol("mach_task_self_"), "uint32") as number,
  };
}

function onWorker<T>(fn: NativeCall, ...args: unknown[]): Promise<T> {
  return new Promise((resolve, reject) => {
    try {
      fn.async(...args, (error: unknown, value: T) => (error ? reject(error) : resolve(value)));
    } catch (error) {
      reject(error);
    }
  });
}

/** One `sysctlbyname` read into `size` bytes: the bytes and how many the kernel wrote, or null when it refused. */
async function sysctlBytes(
  native: MacMemoryCalls,
  name: string,
  size: number,
): Promise<{ bytes: Buffer; length: number } | null> {
  const bytes = Buffer.alloc(size);
  const length = Buffer.alloc(8);
  length.writeBigUInt64LE(BigInt(size));
  const result = await onWorker<number>(native.sysctl, name, bytes, length, null, 0);
  if (result !== 0) return null;
  return { bytes, length: Number(length.readBigUInt64LE()) };
}

/**
 * An Intel build translated by Rosetta is left to the commands: what
 * `host_page_size` answers it is not established to match the pages
 * `host_statistics64` counts. `sysctl.proc_translated` is missing on Intel
 * Macs, which run nothing translated.
 */
async function runsNatively(native: MacMemoryCalls, arch: string): Promise<boolean> {
  if (arch === "arm64") return true;
  if (arch !== "x64") return false;
  const translated = await sysctlBytes(native, "sysctl.proc_translated", 4);
  return translated === null || macPressureLevelFrom(translated.bytes, translated.length) === 0;
}

async function readPages(native: MacMemoryCalls): Promise<MacPageBytes | null> {
  const host = await onWorker<number>(native.hostSelf);
  if (!host) return null;
  try {
    const page = Buffer.alloc(8);
    if ((await onWorker<number>(native.pageSize, host, page)) !== 0) return null;
    const stats = Buffer.alloc(VM_INFO64_ASKED_COUNT * 4);
    const count = Buffer.alloc(4);
    count.writeUInt32LE(VM_INFO64_ASKED_COUNT);
    if ((await onWorker<number>(native.statistics, host, HOST_VM_INFO64, stats, count)) !== 0) {
      return null;
    }
    const pageSize = page.readBigUInt64LE();
    if (pageSize > BigInt(MAX_PAGE_BYTES)) return null;
    return macPagesFromVmStatistics(stats, count.readUInt32LE(), Number(pageSize));
  } finally {
    // Each mach_host_self adds a reference to this task's host send right.
    await onWorker(native.deallocate, native.taskSelf, host).catch(() => undefined);
  }
}

/**
 * At most one native read of each field at a time: a call that never answers
 * would otherwise pin another of Koffi's few worker threads every sample,
 * which the app's other native calls share. While one is out, that field
 * reads from its command.
 */
function bounded<T>(miss: T, read: () => Promise<T>): () => Promise<T> {
  let out = false;
  return () => {
    if (out) return Promise.resolve(miss);
    out = true;
    const reading = read().then(
      (value) => {
        out = false;
        return value;
      },
      () => {
        out = false;
        return miss;
      },
    );
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<T>((resolve) => {
      timer = setTimeout(() => resolve(miss), MAC_NATIVE_READ_MS);
      timer.unref();
    });
    return Promise.race([reading, limit]).finally(() => clearTimeout(timer));
  };
}

/** The reader over `native`'s calls for a process built for `arch` (`process.arch`). */
export function nativeMemoryFrom(native: MacMemoryCalls, arch: string): MacNativeMemory {
  const nativeHere = runsNatively(native, arch).catch(() => false);
  const whenNative =
    <T>(miss: T, read: () => Promise<T>) =>
    async () =>
      (await nativeHere) ? read() : miss;
  return {
    pages: bounded(
      null,
      whenNative(null, () => readPages(native)),
    ),
    pressure: bounded(
      null,
      whenNative(null, async () => {
        const read = await sysctlBytes(native, "kern.memorystatus_vm_pressure_level", 4);
        const level = read ? macPressureLevelFrom(read.bytes, read.length) : undefined;
        return level === undefined ? null : macPressureFromLevel(level);
      }),
    ),
    swapUsedBytes: bounded(
      undefined,
      whenNative(undefined, async () => {
        const read = await sysctlBytes(native, "vm.swapusage", XSW_USAGE_BYTES);
        return read ? macSwapFromXswUsage(read.bytes, read.length) : undefined;
      }),
    ),
  };
}

/**
 * `kern.memorystatus_vm_pressure_level`: 1 normal, 2 warning, 4 critical.
 * Any other positive level is not normal, so inactive memory does not count.
 */
export function macPressureFromLevel(level: number): MacMemoryPressure | null {
  if (level === 1) return "normal";
  if (level === 2) return "warning";
  if (Number.isInteger(level) && level > 0) return "critical";
  return null;
}

let shared: MacNativeMemory | null | undefined;

/** This process's native reader, bound once; null where libSystem does not bind, so every field reads its command. */
export function macNativeMemory(): MacNativeMemory | null {
  if (shared !== undefined) return shared;
  try {
    shared = nativeMemoryFrom(bind(), process.arch);
  } catch {
    shared = null;
  }
  return shared;
}
