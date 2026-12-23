import { createRequire } from "node:module";

const GENERIC_READ = 0x8000_0000;
/** `FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE`: the lock, not the open, refuses the reads. */
const SHARE_ALL = 0x7;
const OPEN_EXISTING = 3;
/** `INVALID_HANDLE_VALUE`, which `intptr_t` reads as -1. */
const INVALID_HANDLE = -1;

/**
 * A file on a Windows PC whose bytes another holder has locked, as a program
 * holding a lock on a file's whole length does: until the returned release
 * runs, every ordinary read of it through another handle fails with
 * `ERROR_LOCK_VIOLATION`, which Node names EBUSY, this process's own handles
 * included. A mapped view of the file reads past the lock, and Node's file
 * reads use none.
 *
 * A Windows test makes a file unreadable this way, never with an access list
 * or an open that shares nothing: libuv opens every file with backup intent,
 * so a process whose backup privilege is enabled, as a crewmate's shell on a
 * Windows PC can be, opens past both. The lock refuses ordinary reads with
 * backup privilege or without it.
 *
 * koffi is required here rather than imported, so a test file that imports
 * this helper loads no native code on a Mac or Linux.
 */
export function lockedOnWindows(path: string): () => void {
  const koffi = createRequire(import.meta.url)("koffi") as typeof import("koffi");
  const kernel32 = koffi.load("kernel32.dll");
  const createFile = kernel32.func(
    "intptr_t __stdcall CreateFileW(const char16_t *name, uint32_t access, uint32_t share, void *security, uint32_t disposition, uint32_t flags, void *template)",
  ) as (...args: unknown[]) => number;
  const lockFile = kernel32.func(
    "int32_t __stdcall LockFile(intptr_t file, uint32_t offsetLow, uint32_t offsetHigh, uint32_t lengthLow, uint32_t lengthHigh)",
  ) as (...args: number[]) => number;
  const unlockFile = kernel32.func(
    "int32_t __stdcall UnlockFile(intptr_t file, uint32_t offsetLow, uint32_t offsetHigh, uint32_t lengthLow, uint32_t lengthHigh)",
  ) as (...args: number[]) => number;
  const closeHandle = kernel32.func("int32_t __stdcall CloseHandle(intptr_t handle)") as (
    handle: number,
  ) => number;
  const handle = createFile(path, GENERIC_READ, SHARE_ALL, null, OPEN_EXISTING, 0, null);
  if (handle === INVALID_HANDLE) throw new Error(`Could not open ${path} to lock it.`);
  // The largest length there is, so the lock covers whatever the file holds.
  if (lockFile(handle, 0, 0, 0xffff_ffff, 0xffff_ffff) === 0) {
    closeHandle(handle);
    throw new Error(`Could not lock ${path}.`);
  }
  return () => {
    unlockFile(handle, 0, 0, 0xffff_ffff, 0xffff_ffff);
    closeHandle(handle);
  };
}
