import { memoryHeld, taskResourceWords } from "@shared/resources";
import { describe, expect, it } from "vitest";
import { machineHoldings } from "./machineTrees";
import { type ProcessReading, processesFromPs, processResources } from "./processResources";

// INF-17878: a task's record and the memory warning name what a program really holds on a Mac,
// graphics and compressed memory included. Fixture: the plan's lab reading, 1,024 MiB filled by
// the graphics chip that read 13 MiB resident and 1,030 MiB held, beside a program of another
// account, whose footprint the kernel refuses.
const MIB = 1024 ** 2;
const rows = (footprints: Record<number, number>): ProcessReading[] =>
  (
    processesFromPs(`  700     1   700 0:01.00  13312 Thu Dec 24 22:15:10 2026
  701   700   700 0:01.00   2048 Thu Dec 24 22:15:11 2026
  702     1   702 0:01.00   4096 Thu Dec 24 22:15:11 2026
`) ?? []
  ).map((row) => ({
    ...row,
    ...(footprints[row.pid] ? { footprintBytes: footprints[row.pid] } : {}),
  }));
const owners = new Map([
  [700, "INF-1"],
  [701, "INF-1"],
]);

describe("the memory a task's programs hold", () => {
  it("counts each program once, by its footprint or, where refused, its resident memory", () => {
    const table = rows({ 700: 1030 * MIB });
    const read = processResources(table, table, owners, 2_000);
    if (read.status !== "sampled") throw new Error("The table reads.");
    expect(read.tasks[0]).toMatchObject({ residentBytes: 15 * MIB, heldBytes: 1032 * MIB });
    expect(read.other).not.toHaveProperty("heldBytes");
    expect(memoryHeld(read.other)).toBe(4 * MIB);
    expect(taskResourceWords({ ...read.tasks[0], processCount: 2, residentBytes: 0 })).toBe(
      "0.00 processors · 1.01 GB memory · 2 processes",
    );
  });

  it("stays resident memory, and says so, where no footprint was read", () => {
    const table = rows({});
    const read = processResources(table, table, owners, 2_000);
    if (read.status !== "sampled" || !read.tasks[0]) throw new Error("The table reads.");
    expect(taskResourceWords(read.tasks[0])).toBe(
      "0.00 processors · 15.0 MB resident · 2 processes",
    );
  });

  it("sizes a tied machine the same way", () => {
    const { machines } = machineHoldings(rows({ 700: 1030 * MIB }), new Map(), [
      { pid: 700, kind: "ios-simulator", taskIds: ["INF-1"] },
    ]);
    expect(machines).toMatchObject([{ residentBytes: 15 * MIB, heldBytes: 1032 * MIB }]);
  });
});
