import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MAC_NATIVE_READ_MS,
  type MacMemoryCalls,
  macPagesFromVmStatistics,
  macPressureFromLevel,
  macPressureLevelFrom,
  macSwapFromXswUsage,
  nativeMemoryFrom,
} from "./macMemoryNative";

/**
 * INF-16346: one HOST_VM_INFO64 answer (38 `natural_t`s, page size 16384)
 * and one vm.swapusage answer on the Mac mini, read just before `vm_stat`
 * printed "Pages inactive: 1052990." and "Pages speculative: 786." and
 * `sysctl -n vm.swapusage` printed "total = 7168.00M  used = 5589.50M".
 */
const STATISTICS = Buffer.from(
  "cf6201000b1b1000161110008a010700341316541a0000006054fa1501000000ccfc038a0000000088b70000000000005c425ad033000000291b7bf10300000000000000000000003c3d824400000000d3a70b0500000000af00000012030000d4d02c7b0000000001d04cee000000002bb59b0000000000f1d7f8010000000053b9160000000000879a0800ac94170003c8280000000000",
  "hex",
);
const SWAP_USAGE = Buffer.from(
  "000000c0010000000000a862000000000000585d010000000040000001000000",
  "hex",
);

describe("the Mac's memory facts from the kernel's own answers (INF-16346)", () => {
  it("reads the inactive and speculative pages vm_stat prints, in bytes", () => {
    expect(macPagesFromVmStatistics(STATISTICS, 38, 16_384)).toEqual({
      inactiveBytes: 1_052_950 * 16_384,
      speculativeBytes: 786 * 16_384,
    });
  });

  it("reads swap in use in bytes, the 5589.50M sysctl rounds", () => {
    expect(macSwapFromXswUsage(SWAP_USAGE, 32)).toBe(5_861_015_552);
  });

  it("reads the pressure levels sysctl prints, any other positive level as critical", () => {
    const level = Buffer.alloc(4);
    level.writeInt32LE(1);
    expect(macPressureLevelFrom(level, 4)).toBe(1);
    expect(macPressureFromLevel(1)).toBe("normal");
    expect(macPressureFromLevel(2)).toBe("warning");
    expect(macPressureFromLevel(4)).toBe("critical");
    expect(macPressureFromLevel(8)).toBe("critical");
    expect(macPressureFromLevel(0)).toBeNull();
    expect(macPressureFromLevel(-1)).toBeNull();
  });

  it("answers nothing for an answer too short to hold both page counts", () => {
    expect(macPagesFromVmStatistics(STATISTICS, 23, 16_384)).toBeNull();
    expect(macPagesFromVmStatistics(STATISTICS.subarray(0, 88), 24, 16_384)).toBeNull();
  });

  it("answers nothing for a page size no Mac has", () => {
    for (const pageSize of [0, 3_000, 2_048, 24_576, 2 * 1024 * 1024, Number.NaN]) {
      expect(macPagesFromVmStatistics(STATISTICS, 38, pageSize)).toBeNull();
    }
    expect(macPagesFromVmStatistics(STATISTICS, 38, 4_096)).toEqual({
      inactiveBytes: 1_052_950 * 4_096,
      speculativeBytes: 786 * 4_096,
    });
  });

  it("answers nothing for a swap answer of another size or using more than its total", () => {
    expect(macSwapFromXswUsage(SWAP_USAGE, 24)).toBeUndefined();
    expect(macSwapFromXswUsage(SWAP_USAGE.subarray(0, 24), 32)).toBeUndefined();
    const overfull = Buffer.from(SWAP_USAGE);
    overfull.writeBigUInt64LE(5_861_015_551n, 0);
    expect(macSwapFromXswUsage(overfull, 32)).toBeUndefined();
  });

  it("answers no pressure level for an answer of another size", () => {
    expect(macPressureLevelFrom(Buffer.alloc(8), 8)).toBeUndefined();
    expect(macPressureLevelFrom(Buffer.alloc(2), 4)).toBeUndefined();
  });
});

type Answer = number | "throws" | "never";

/**
 * libSystem as the reader calls it, answering with the Mac mini's buffers
 * above unless `answers` names a call's return code, a thrown call or one
 * that never answers. It counts each host port handed out and released.
 */
function kernel(answers: Partial<Record<string, Answer>> = {}, translated?: number) {
  const HOST = 4099;
  const TASK = 515;
  const handedOut: number[] = [];
  const released: [number, number][] = [];
  const called: string[] = [];
  const call = (name: string, write: (args: unknown[]) => number) =>
    ({
      async: (...args: unknown[]) => {
        const done = args.pop() as (error: unknown, value: unknown) => void;
        const key = name === "sysctl" ? `sysctl ${args[0]}` : name;
        called.push(key);
        const answer = answers[key];
        if (answer === "never") return;
        if (answer === "throws") return queueMicrotask(() => done(new Error("refused"), undefined));
        const value = write(args);
        queueMicrotask(() => done(null, answer ?? value));
      },
    }) as MacMemoryCalls["hostSelf"];
  const sysctlAnswer = (name: string): Buffer | null => {
    if (name === "kern.memorystatus_vm_pressure_level") return Buffer.from([1, 0, 0, 0]);
    if (name === "vm.swapusage") return SWAP_USAGE;
    if (name === "sysctl.proc_translated" && translated !== undefined) {
      const level = Buffer.alloc(4);
      level.writeInt32LE(translated);
      return level;
    }
    return null;
  };
  const calls: MacMemoryCalls = {
    taskSelf: TASK,
    hostSelf: call("hostSelf", () => {
      handedOut.push(HOST);
      return HOST;
    }),
    pageSize: call("pageSize", ([, out]) => {
      (out as Buffer).writeBigUInt64LE(16_384n);
      return 0;
    }),
    statistics: call("statistics", ([, , info, count]) => {
      STATISTICS.copy(info as Buffer);
      (count as Buffer).writeUInt32LE(38);
      return 0;
    }),
    sysctl: call("sysctl", ([name, old, length]) => {
      const bytes = sysctlAnswer(name as string);
      if (!bytes) return -1;
      bytes.copy(old as Buffer);
      (length as Buffer).writeBigUInt64LE(BigInt(bytes.length));
      return 0;
    }),
    deallocate: call("deallocate", ([task, name]) => {
      released.push([task as number, name as number]);
      return 0;
    }),
  };
  return { calls, handedOut, released, called, HOST, TASK };
}

const READ = {
  pages: { inactiveBytes: 1_052_950 * 16_384, speculativeBytes: 786 * 16_384 },
  pressure: "normal",
  swap: 5_861_015_552,
};

// INF-16346: the native layer's own rules, the goal's "validate return codes
// ... and architecture, release Mach rights", over libSystem's calls.
describe("the native reader's calls into libSystem (INF-16346)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads all three fields from the kernel's answers on an Apple silicon build", async () => {
    const mac = kernel();
    const reader = nativeMemoryFrom(mac.calls, "arm64");
    expect(await reader.pages()).toEqual(READ.pages);
    expect(await reader.pressure()).toBe(READ.pressure);
    expect(await reader.swapUsedBytes()).toBe(READ.swap);
  });

  it("answers nothing for a field whose call returns an error or throws", async () => {
    for (const key of ["hostSelf", "pageSize", "statistics"]) {
      for (const answer of [key === "hostSelf" ? 0 : 5, "throws"] as const) {
        const reader = nativeMemoryFrom(kernel({ [key]: answer }).calls, "arm64");
        expect(await reader.pages(), `${key} ${answer}`).toBeNull();
        expect(await reader.pressure(), `${key} ${answer}`).toBe(READ.pressure);
      }
    }
    for (const answer of [-1, "throws"] as const) {
      const reader = nativeMemoryFrom(
        kernel({
          "sysctl kern.memorystatus_vm_pressure_level": answer,
          "sysctl vm.swapusage": answer,
        }).calls,
        "arm64",
      );
      expect(await reader.pressure()).toBeNull();
      expect(await reader.swapUsedBytes()).toBeUndefined();
      expect(await reader.pages()).toEqual(READ.pages);
    }
  });

  it("releases every host port it takes, whether the read passed, failed or threw", async () => {
    for (const answers of [
      {},
      { pageSize: 5 },
      { statistics: 5 },
      { statistics: "throws" },
    ] as const) {
      const mac = kernel(answers);
      const reader = nativeMemoryFrom(mac.calls, "arm64");
      await reader.pages();
      await reader.pages();
      expect(mac.handedOut, JSON.stringify(answers)).toEqual([mac.HOST, mac.HOST]);
      expect(mac.released, JSON.stringify(answers)).toEqual([
        [mac.TASK, mac.HOST],
        [mac.TASK, mac.HOST],
      ]);
    }
  });

  it("leaves an Intel build under Rosetta, or another architecture, to the commands", async () => {
    for (const [arch, translated] of [
      ["x64", 1],
      ["ia32", undefined],
    ] as const) {
      const mac = kernel({}, translated);
      const reader = nativeMemoryFrom(mac.calls, arch);
      expect(await reader.pages(), arch).toBeNull();
      expect(await reader.pressure(), arch).toBeNull();
      expect(await reader.swapUsedBytes(), arch).toBeUndefined();
      expect(
        mac.called.filter((key) => key !== "sysctl sysctl.proc_translated"),
        arch,
      ).toEqual([]);
    }
    for (const translated of [0, undefined]) {
      const reader = nativeMemoryFrom(kernel({}, translated).calls, "x64");
      expect(await reader.pages(), String(translated)).toEqual(READ.pages);
    }
  });

  it("gives up on a call that does not answer within its limit, and starts no second one meanwhile", async () => {
    vi.useFakeTimers();
    const mac = kernel({ statistics: "never" });
    const reader = nativeMemoryFrom(mac.calls, "arm64");
    const first = reader.pages();
    await vi.advanceTimersByTimeAsync(MAC_NATIVE_READ_MS - 1);
    let settled = false;
    void first.then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await first).toBeNull();
    expect(await reader.pages()).toBeNull();
    expect(mac.called.filter((key) => key === "statistics")).toHaveLength(1);
    expect(await reader.swapUsedBytes()).toBe(READ.swap);
  });
});
