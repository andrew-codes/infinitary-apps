import koffi from "koffi";

/**
 * What macOS may do to program `pid` when memory runs out, as the kernel
 * lists it (`PROC_FLAG_PC_MASK` of `proc_bsdinfo.pbi_flags`,
 * sys/proc_info.h): 0 for nothing, 0x400 to suspend it whole. Read from
 * outside the program, so it holds whatever the program says of itself.
 */
export function pauseMark(pid: number): number {
  const info = koffi
    .load("/usr/lib/libSystem.B.dylib")
    .func("int proc_pidinfo(int pid, int flavor, uint64_t arg, void *buffer, int size)");
  const answer = Buffer.alloc(136);
  const length = info(pid, 3, 0, answer, answer.length) as number;
  if (length !== answer.length) throw new Error(`proc_pidinfo answered ${length} for ${pid}.`);
  return answer.readUInt32LE(0) & 0x600;
}
