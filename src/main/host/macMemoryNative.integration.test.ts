import { execFileSync } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
import { hostEnv } from "@core/hostEnv";
import koffi from "koffi";
import { describe, expect, it } from "vitest";
import { macNativeMemory } from "./macMemoryNative";
import { macPagesFromVmStat, macPressureFromSysctl, macSwapFromSysctl } from "./resourceMemory";

const run = (file: string, args: string[]) =>
  execFileSync(file, args, { encoding: "utf8", env: hostEnv(), timeout: 5_000 });

function commands() {
  return {
    pages: macPagesFromVmStat(run("/usr/bin/vm_stat", [])),
    pressure: macPressureFromSysctl(
      run("/usr/sbin/sysctl", ["-n", "kern.memorystatus_vm_pressure_level"]),
    ),
    swap: macSwapFromSysctl(run("/usr/sbin/sysctl", ["-n", "vm.swapusage"])),
  };
}

/**
 * Pages memory may move by between reads, past the readings just before and
 * after; a wrong offset or page size is several hundred off on a Mac at rest.
 */
const SLACK_PAGES = 256;
/**
 * A burst of other programs' file activity can move memory up and back
 * between two readings, so most rounds, not every one, must land; a wrong
 * offset, page size or unit misses in every round.
 */
const ROUNDS = 7;
const MOST = 5;
/** `sysctl` prints swap in MiB to two decimals. */
const SWAP_ROUNDING_BYTES = 0.005 * 1024 ** 2;
/**
 * macOS answers a program that is not part of the system with a copy of its
 * last `host_statistics64` answer once any such program asked that question
 * more than a random 2 to 10 times within one second (XNU's
 * `rate_limit_host_statistics`), while `vm_stat`, a system program, is always
 * answered afresh. Unpaced rounds under memory churn compared one frozen copy
 * with pages that had moved on, so each round waits out that second before its
 * native read. The 100 ms past the second covers a timer that wakes early.
 */
const KERNEL_STATISTICS_WINDOW_MS = 1_100;
/** Seven waits of that window, and the commands each round starts on a busy Mac. */
const PACED_ROUNDS_MS = 20_000;

/** Whether `value` lies between the readings just before and just after, give or take `slack`. */
function between(value: number, before: number, after: number, slack: number): boolean {
  return value >= Math.min(before, after) - slack && value <= Math.max(before, after) + slack;
}

/** The task's references to its host port's send right (`mach_port_get_refs`). */
function hostSendReferences(): number {
  const system = koffi.load("/usr/lib/libSystem.B.dylib");
  const hostSelf = system.func("uint32_t mach_host_self()");
  const deallocate = system.func("int mach_port_deallocate(uint32_t task, uint32_t name)");
  const references = system.func(
    "int mach_port_get_refs(uint32_t task, uint32_t name, uint32_t right, _Out_ uint32_t *refs)",
  );
  const task = koffi.decode(system.symbol("mach_task_self_"), "uint32") as number;
  const host = hostSelf() as number;
  const out = [0];
  // MACH_PORT_RIGHT_SEND is 0; this read's own reference is let go after it.
  const result = references(task, host, 0, out) as number;
  deallocate(task, host);
  if (result !== 0) throw new Error(`mach_port_get_refs answered ${result}`);
  return (out[0] ?? 0) - 1;
}

// INF-16346: the kernel's own answers are what vm_stat and sysctl print on
// this Mac, read near-simultaneously, so the app may stop starting them.
describe.runIf(process.platform === "darwin")("the Mac's native memory reading", () => {
  it("reads the inactive and speculative pages, pressure and swap the commands print", {
    timeout: PACED_ROUNDS_MS,
  }, async () => {
    const native = macNativeMemory();
    expect(native).not.toBeNull();
    const pageBytes = Number(run("/usr/sbin/sysctl", ["-n", "vm.pagesize"]));
    const slack = SLACK_PAGES * pageBytes;
    const landed = { inactive: 0, speculative: 0, pressure: 0, swap: 0 };
    const seen: unknown[] = [];
    for (let round = 0; round < ROUNDS; round++) {
      await wait(KERNEL_STATISTICS_WINDOW_MS);
      const before = commands();
      const pages = await native?.pages();
      const pressure = await native?.pressure();
      const swap = await native?.swapUsedBytes();
      const after = commands();
      seen.push({ pages, pressure, swap, before, after });
      if (!pages || !before.pages || !after.pages) throw new Error("a page read answered nothing");
      if (swap === undefined || before.swap === undefined || after.swap === undefined) {
        throw new Error("a swap read answered nothing");
      }
      const { inactiveBytes, speculativeBytes } = pages;
      if (between(inactiveBytes, before.pages.inactiveBytes, after.pages.inactiveBytes, slack)) {
        landed.inactive++;
      }
      if (
        between(
          speculativeBytes,
          before.pages.speculativeBytes,
          after.pages.speculativeBytes,
          slack,
        )
      ) {
        landed.speculative++;
      }
      if (pressure === before.pressure || pressure === after.pressure) landed.pressure++;
      if (between(swap, before.swap, after.swap, SWAP_ROUNDING_BYTES + slack)) landed.swap++;
    }
    const missedMostRounds = Object.entries(landed)
      .filter(([, count]) => count < MOST)
      .map(([figure]) => figure);
    expect(missedMostRounds, JSON.stringify(seen)).toEqual([]);
  });

  it("lets go of every host port reference it takes", async () => {
    const native = macNativeMemory();
    await native?.pages();
    const held = hostSendReferences();
    for (let read = 0; read < 50; read++) expect(await native?.pages()).not.toBeNull();
    expect(hostSendReferences()).toBe(held);
  });
});
