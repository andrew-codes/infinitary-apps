import { describe, expect, it } from "vitest";
import { programsFromTop } from "./largestPrograms";

// INF-17278's approved plan, piece 1: the memory record "keeps the ten largest
// programs by name, size and task, with no command lines". A real reading of
// the Mac mini on Dec 24, at 63 of 64 GB used, cut to four of its rows.
const sample = `Processes: 2453 total, 82 running, 4 stuck, 2367 sleeping, 9733 threads 
2026/12/24 00:41:41
Load Avg: 150.64, 108.60, 69.37 
CPU usage: 54.55% user, 45.38% sys, 0.6% idle 
SharedLibs: 733M resident, 112M data, 121M linkedit.
MemRegions: 668646 total, 15G resident, 1483M private, 5887M shared.
PhysMem: 63G used (5761M wired, 23G compressor), 451M unused.
VM: 1147T vsize, 57G framework vsize, 20127549(0) swapins, 49074692(0) swapouts.
Networks: packets: 3458606357/5233G in, 2079085899/3791G out.
Disks: 3252847047/56T read, 4307805076/74T written.

PID    MEM   COMMAND         
9036   16G   com.apple.Virtua
48447  4214M esbuild         
53795  2719M Infinitary Backg
50233  977M  java            
`;

describe("the largest programs in top's listing", () => {
  it("reads each program's footprint and name, spaces in it kept, and nothing of the header", () => {
    expect(programsFromTop(sample)).toEqual([
      { pid: 9036, name: "com.apple.Virtua", footprintBytes: 17_179_869_184 },
      { pid: 48447, name: "esbuild", footprintBytes: 4_418_699_264 },
      { pid: 53795, name: "Infinitary Backg", footprintBytes: 2_851_078_144 },
      { pid: 50233, name: "java", footprintBytes: 1_024_458_752 },
    ]);
  });
});
