import type { ComputerResourcesView } from "@shared/resources";
import { describe, expect, it } from "vitest";
import type { CoreDispatch } from "../dispatcher";
import { runAppRead } from "./appReads";

// Intent: INF-19696's approved plan, part `short-help`: the computers read answers "one line for
// each computer and each task on it", "with the read that gives one computer's details", and
// "every option, action and figure reachable and named in the answer". The figures are a real
// reading's, its names and ids changed.

const view = {
  computers: [
    {
      computerId: null,
      label: "Studio",
      reading: {
        status: "fresh",
        observation: {
          epoch: "epoch-1",
          sequence: 13047,
          status: "sampled",
          sampleMs: 460,
          cpu: { logicalCpus: 14, idleFraction: 0.25 },
          memory: {
            totalBytes: 68_719_476_736,
            swapUsedBytes: 5_015_470_080,
            freeBytes: 2_638_331_904,
            purgeableBytes: 292_356_096,
            fileBackedBytes: 11_783_323_648,
            inactiveBytes: 24_874_483_712,
            speculativeBytes: 46_956_544,
            memoryPressure: "normal",
          },
          processes: {
            status: "sampled",
            processCount: 1377,
            tasks: [
              {
                processCount: 618,
                residentBytes: 21_794_160_640,
                cpuCores: 1.92,
                taskId: "aaaa1111",
              },
              { processCount: 11, residentBytes: 214_748_365, cpuCores: 0.02, taskId: "cccc3333" },
            ],
            other: { processCount: 654, residentBytes: 13_639_086_080, cpuCores: 3.32 },
            machines: [
              {
                kind: "android-avd",
                name: "probe",
                taskIds: ["aaaa1111"],
                processCount: 2,
                residentBytes: 3_555_065_856,
              },
            ],
          },
          someoneUsing: false,
        },
        disks: [
          {
            startup: true,
            name: "Startup disk",
            freeBytes: 95_915_495_424,
            totalBytes: 994_662_584_320,
          },
        ],
        ageMs: 1099,
        memoryUsedBytes: 41_159_704_576,
      },
      load: {
        status: "fresh",
        runs: [
          {
            id: "run-1",
            taskId: "aaaa1111",
            demand: { cpu: 2, memoryBytes: 8_589_934_592 },
            state: "running",
            ahead: 0,
            ageMs: 1_441_145,
            runningMs: 67_759,
            quietMs: 0,
          },
          {
            id: "run-2",
            taskId: "bbbb2222",
            demand: { cpu: 2, memoryBytes: 7_516_192_768 },
            state: "waiting",
            ahead: 45,
            priority: 3,
            reason: "line",
            ageMs: 104_061_430,
          },
          {
            id: "run-3",
            taskId: "cccc3333",
            demand: { cpu: 2, memoryBytes: 14_710_263_808 },
            state: "waiting",
            ahead: 87,
            reason: "line",
            ageMs: 120_000,
          },
          {
            id: "run-4",
            taskId: "cccc3333",
            demand: { cpu: 4, memoryBytes: 7_301_444_403 },
            state: "waiting",
            ahead: 0,
            reason: "capacity",
            free: { cpu: 4.3, memoryBytes: 3_972_844_749 },
            ageMs: 4_560_000,
          },
        ],
      },
    },
    {
      computerId: "device-2",
      label: "Laptop",
      reading: { status: "unavailable", reason: "out-of-reach" },
    },
  ],
} as unknown as ComputerResourcesView;

const dispatch = (async () => view) as unknown as CoreDispatch;
const read = (args?: unknown) => runAppRead(dispatch, "computers.resources", args);

describe("the first mate's computers read", () => {
  it("answers a line for each computer and each task on it, and says how to read one whole", async () => {
    const [first, ...lines] = (await read()).split("\n");
    expect(first).toMatch(
      /^Computers: 2\. .* infinitary-app-axi state --read computers\.resources --args '\{"computer": "<name or id>"\}' answers one whole/,
    );
    expect(lines).toEqual([
      "Studio (this-mac, the first mate's own): read 1s ago; processors 75% busy of 14; memory 38.3 GB used of 64.0 GB, pressure normal, 4.7 GB swapped; disk Startup disk 89.3 GB free of 926.4 GB; nobody at it; outside tasks 3.3p 12.7 GB; heavy-run line 1 let in, 3 waiting",
      "- machine android-avd probe of aaaa1111: p unknown 3.3 GB",
      "- aaaa1111: 1.9p 20.3 GB; running 1m asks 2p 8.0 GB",
      "- cccc3333: 0.2 GB; 2 wait, first 0 ahead longest 1h16m asks up to 4p 13.7 GB, capacity, the line has 4.3p 3.7 GB",
      "- bbbb2222: waits 45 ahead 28h54m asks 2p 7.0 GB, priority 3",
      "Laptop (device-2): no reading now (out-of-reach)",
    ]);
  });

  it("warns only of a disk under pressure, of waits macOS still holds, and says a processor figure is unread", async () => {
    const seen = structuredClone(view.computers[0]) as unknown as {
      reading: { observation: Record<string, unknown> & { processes: { tasks: object[] } } };
      load: Record<string, unknown>;
    };
    const { observation } = seen.reading;
    const volume = { totalBytes: 994_662_584_320, diagnosing: false, growth: [] };
    observation.disk = {
      incomplete: false,
      volumes: [
        { ...volume, id: 1, freeBytes: 148_391_636_992, state: "unknown" },
        { ...volume, id: 2, freeBytes: 95_915_495_424, state: "normal" },
        { ...volume, id: 3, freeBytes: 21_474_836_480, state: "low" },
      ],
    };
    observation.processes.tasks = [
      { taskId: "dddd4444", processCount: 3, residentBytes: 1_073_741_824 },
      { taskId: "eeee5555", processCount: 3, residentBytes: 1_073_741_824, cpuCores: 0.01 },
    ];
    const wait = { question: "files", program: "node", agoMs: 60_000 };
    seen.load.privacyWaits = [
      { ...wait, id: "wait-1", state: "waiting" },
      { ...wait, id: "wait-2", state: "allowed" },
      { ...wait, id: "wait-3", state: "stopped" },
    ];
    const lines = async () =>
      (
        await runAppRead(
          (async () => ({ computers: [seen] })) as unknown as CoreDispatch,
          "computers.resources",
          undefined,
        )
      ).split("\n");
    const [, studio, ...rest] = await lines();
    expect(studio?.match(/a disk with [^;]*/g)).toEqual(["a disk with 20.0 GB free is low"]);
    expect(studio).toContain("; 1 programs held by macOS");
    expect(rest).toContain("- dddd4444: p unknown 1.0 GB");
    expect(rest).toContain("- eeee5555: 1.0 GB");
    seen.load.privacyWaits = [{ ...wait, id: "wait-2", state: "allowed" }];
    expect((await lines())[1]).not.toContain("held by macOS");
  });

  // Sources: `runsNoCommand` and `loadRunWords` (src/shared/load.ts).
  it("says an open container holds room rather than runs, and names a rebuild in place of its task's priority", async () => {
    const seen = structuredClone(view.computers[0]) as unknown as {
      load: { runs: Record<string, unknown>[] };
    };
    const [running, waiting] = seen.load.runs;
    seen.load.runs = [
      { ...running, container: true, runningMs: 10_800_000, quietMs: 7_200_000 },
      { ...running, id: "run-5", quietMs: 120_000 },
      { ...waiting, rebuild: true },
      { ...waiting, id: "run-6", taskId: "dddd4444", container: true },
    ];
    const lines = (
      await runAppRead(
        (async () => ({ computers: [seen] })) as unknown as CoreDispatch,
        "computers.resources",
        undefined,
      )
    ).split("\n");
    expect(lines[1]).toMatch(
      /; heavy-run line 1 let in, 2 waiting, 1 open container holding room$/,
    );
    expect(lines).toContain(
      "- aaaa1111: 1.9p 20.3 GB; container open 3h0m holds 2p 8.0 GB; running 1m asks 2p 8.0 GB, quiet 2m",
    );
    expect(lines).toContain(
      "- bbbb2222: waits 45 ahead 28h54m asks 2p 7.0 GB, rebuilds an approved change, ranked after priority 0",
    );
    expect(lines).toContain("- dddd4444: waits 45 ahead 28h54m asks 2p 7.0 GB, priority 3");
  });

  it("answers one computer whole by its name in any case or its id, and names them for any other", async () => {
    for (const [computer, at] of [
      ["studio", 0],
      ["this-mac", 0],
      ["Laptop", 1],
      ["device-2", 1],
    ] as const)
      expect(JSON.parse(await read({ computer }))).toEqual({
        read: "computers.resources",
        value: { computers: [view.computers[at]] },
      });
    expect(await read({ computer: "Mini" })).toBe(
      'The read computers.resources could not answer: No computer that runs work is named "Mini". Computers: Studio (this-mac), Laptop (device-2).',
    );
  });
});
