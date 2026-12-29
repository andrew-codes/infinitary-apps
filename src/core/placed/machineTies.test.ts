import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as platform from "../platform";
import { taskStopsCommand } from "../tasks/taskStops";
import { isMachineProgram, machineFilesFromLsof } from "./machinePrograms";
import {
  folderIndex,
  heldMachineNames,
  MACHINE_FOLDERS,
  machineIdentity,
  machineNames,
  machineOwners,
  type TaskTies,
  tasksHoldingFiles,
  tiedMachines,
  tieMachine,
} from "./machineTies";
import type { ProcessPass } from "./processResources";
import { ResourceSampler } from "./resourceSampler";
import { under } from "./workingFolders";

/**
 * INF-14672 (finding 2 of INF-13309, from SCR-911): a Linux container or
 * virtual machine a task started counts as that task's memory, known by its
 * registered stop, its name or its task folder. A machine several tasks tie
 * stays shared, and one no task ties stays unclaimed.
 */

const HOME = "/Users/me";
const CONTAINERS = `${HOME}/Library/Application Support/com.apple.container/containers`;

/**
 * Fixture: `lsof -a -u <uid> -c '/^com\.apple\.Virtualization\.Virtua/' -F pn`
 * on a Mac running one tart virtual machine with a shared folder, home folder renamed.
 */
const TART_LSOF = `p22042
n/
n/System/Library/Frameworks/Virtualization.framework/Versions/A/XPCServices/com.apple.Virtualization.VirtualMachine.xpc/Contents/MacOS/com.apple.Virtualization.VirtualMachine
n/private/var/db/timezone/tz/2026f.1.0/icutz/icutz44l.dat
n${HOME}/.tart/vms/runner-up-mini-vm1/nvram.bin
n${HOME}/.local/state/runner-up/agent/places/mini-vm1/share
n/private/var/folders/zz/zyxvpxvq6csfxvn_n0000000000000/T/AVPLocks/1a7213d72d7cd32e61c90d8f541eec3417d42053.AVPLock
n${HOME}/.tart/vms/runner-up-mini-vm1/disk.img
n->0x1c0cf2c1d6f6a7e3
`;

/**
 * Fixture: SCR-910's reading of INF-1361's two Apple container machines, and
 * the stop INF-1361 registered when it started the container service.
 */
const PROOF_VM = [`${CONTAINERS}/infinitary-systemd-proof/rootfs.ext4`];
const BUILDER_VM = [`${CONTAINERS}/buildkit/rootfs.ext4`];
const INF_1361: TaskTies = {
  taskId: "018aeb98",
  key: "INF-1361",
  prefixes: [`${HOME}/Library/Application Support/infinitary/worktrees/018aeb98`],
  stops: [
    "container stop infinitary-systemd-proof; container rm infinitary-systemd-proof; container system stop",
  ],
};
const INF_3844: TaskTies = {
  taskId: "4d1c2b7a",
  key: "INF-3844",
  prefixes: [`${HOME}/Library/Application Support/infinitary/worktrees/4d1c2b7a`],
  stops: [],
};

describe("a machine program's open files", () => {
  it("keeps each listed program's paths from lsof", () => {
    const files = machineFilesFromLsof(TART_LSOF).get(22042);
    expect(files).toContain(`${HOME}/.tart/vms/runner-up-mini-vm1/disk.img`);
    expect(files).toContain(`${HOME}/.local/state/runner-up/agent/places/mini-vm1/share`);
    expect(files).not.toContain("->0x1c0cf2c1d6f6a7e3");
    expect(files).toHaveLength(7);
  });

  it("names a machine by its runtime's folder of machines", () => {
    expect(machineNames(PROOF_VM[0] ?? "")).toEqual(["infinitary-systemd-proof"]);
    expect(machineNames(`${HOME}/.tart/vms/runner-up-mini-vm1/disk.img`)).toEqual([
      "runner-up-mini-vm1",
    ]);
    expect(machineNames(`${HOME}/.lima/default/diffdisk`)).toEqual(["default"]);
    expect(machineNames(`${HOME}/.colima/_lima/colima/diffdisk`)).toEqual(["colima"]);
    expect(
      machineNames(
        `${HOME}/Library/Containers/com.utmapp.UTM/Data/Documents/Debian 12.utm/Data/disk.qcow2`,
      ),
    ).toEqual(["Debian 12"]);
    expect(
      machineNames(`${HOME}/Library/Containers/com.docker.docker/Data/vms/0/data/Docker.raw`),
    ).toEqual([]);
  });

  it("knows Linux's names cut at 15 characters, and no shorter name", () => {
    expect(isMachineProgram("qemu-system-x86")).toBe(true);
    expect(isMachineProgram("cloud-hyperviso")).toBe(true);
    expect(isMachineProgram("firecracker")).toBe(true);
    expect(isMachineProgram("com.apple.Virtualization.Virtua")).toBe(true);
    expect(isMachineProgram("vf")).toBe(false);
    expect(isMachineProgram("qemu-img")).toBe(false);
  });
});

describe("the task a machine counts as", () => {
  it("counts INF-1361's proof container as its own, named by its registered stop", () => {
    expect(tieMachine(PROOF_VM, [INF_1361, INF_3844])).toEqual({
      status: "task",
      taskId: "018aeb98",
    });
  });

  it("leaves the container tool's builder, which no stop names, unclaimed", () => {
    expect(tieMachine(BUILDER_VM, [INF_1361, INF_3844])).toEqual({ status: "none" });
  });

  it("counts a machine whose name holds the task's key or code", () => {
    expect(tieMachine([`${CONTAINERS}/inf-3844-proof/rootfs.ext4`], [INF_1361, INF_3844])).toEqual({
      status: "task",
      taskId: "4d1c2b7a",
    });
    expect(tieMachine([`${HOME}/.lima/lab-4d1c2b7a/diffdisk`], [INF_1361, INF_3844])).toEqual({
      status: "task",
      taskId: "4d1c2b7a",
    });
    // INF-38440 is another task's key, not INF-3844's.
    expect(tieMachine([`${CONTAINERS}/inf-38440-proof/rootfs.ext4`], [INF_3844])).toEqual({
      status: "none",
    });
  });

  it("counts a machine whose disk or shared folder lies in the task's folder", () => {
    const shared = [`${HOME}/.tart/vms/runner/disk.img`, `${INF_3844.prefixes[0]}/fixtures/share`];
    expect(tieMachine(shared, [INF_1361, INF_3844])).toEqual({
      status: "task",
      taskId: "4d1c2b7a",
    });
  });

  it("never counts a stop that names a longer machine's name as naming this one", () => {
    const other: TaskTies = { ...INF_3844, stops: ["container stop infinitary-systemd-proof-2"] };
    expect(tieMachine(PROOF_VM, [other])).toEqual({ status: "none" });
  });

  it("keeps a machine two tasks tie shared, counted as no task's", () => {
    const both: TaskTies = { ...INF_3844, stops: ["container stop infinitary-systemd-proof"] };
    expect(tieMachine(PROOF_VM, [INF_1361, both])).toEqual({
      status: "shared",
      taskIds: ["018aeb98", "4d1c2b7a"],
    });
    expect(machineOwners(new Map([[70624, PROOF_VM]]), [INF_1361, both])).toEqual(new Map());
  });
});

/**
 * The one-owner rule, checked across every case of a bounded world: three
 * open tasks, each tying the machine by any subset of its folder, its stop
 * and its name. The machine counts as a task's exactly when one task ties it,
 * and as that task's; otherwise it counts as no task's.
 */
describe("bounded check: a machine counts as at most one task's", () => {
  it("holds for all 512 combinations of three tasks' ties", () => {
    const ids = ["0a1b2c3d", "4e5f6a7b", "8c9d0e1f"];
    const machine = "lab";
    const files = [`${CONTAINERS}/${machine}/rootfs.ext4`];
    let cases = 0;
    for (let mask = 0; mask < 512; mask++) {
      const tasks: TaskTies[] = ids.map((taskId, index) => {
        const bits = (mask >> (index * 3)) & 0b111;
        const work = `/work/${taskId}`;
        return {
          taskId,
          key: `INF-${index + 1}`,
          prefixes: [work],
          stops: bits & 0b010 ? [`container stop ${machine}`] : ["container system stop"],
        };
      });
      const tied = ids.filter((_, index) => ((mask >> (index * 3)) & 0b111) !== 0);
      const caseFiles = [
        ...files,
        ...ids.flatMap((taskId, index) =>
          (mask >> (index * 3)) & 0b001 ? [`/work/${taskId}/share`] : [],
        ),
      ];
      const caseName = ids
        .filter((_, index) => (mask >> (index * 3)) & 0b100)
        .map((_, at, all) => `inf-${ids.indexOf(all[at] ?? "") + 1}`)
        .join("-and-");
      const named = caseName
        ? [...caseFiles.slice(1), `${CONTAINERS}/${caseName}/rootfs.ext4`]
        : caseFiles;
      // A stop names `lab`, so a case that renames the machine keeps `lab` open too.
      const held = caseName ? [...named, ...files] : named;
      const expected =
        tied.length === 1
          ? { status: "task", taskId: tied[0] }
          : tied.length > 1
            ? { status: "shared", taskIds: tied }
            : { status: "none" };
      expect(tieMachine(held, tasks), `case ${mask}`).toEqual(expected);
      cases++;
    }
    expect(cases).toBe(512);
  });
});

/**
 * INF-15578's machine-ties part: a reading looks each open file's parent
 * folders up in one index of the open tasks' folders, instead of testing
 * every file against every task's folders, and must tie exactly what that
 * scan (`under`) tied, on Mac and Windows spellings alike.
 */
describe("bounded check: the folder lookup ties what testing every folder tied", () => {
  /** Every text up to `length` characters from `letters`, the empty one first. */
  function texts(letters: readonly string[], length: number): string[] {
    let level = [""];
    const all = [""];
    for (let size = 1; size <= length; size++) {
      level = level.flatMap((text) => letters.map((letter) => text + letter));
      all.push(...level);
    }
    return all;
  }

  it("agrees for every file up to 5 characters and folder up to 3, with either separator", () => {
    // Both separators and both cases of one letter, so a folder can be a file's
    // own name, the start of a longer name, or differ from it only by case.
    const letters = ["a", "A", "/", "\\"];
    const files = texts(letters, 5);
    const folders = texts(letters, 3);
    let cases = 0;
    const differ: { separator: string; folder: string; file: string; scanned: boolean }[] = [];
    for (const separator of ["/", "\\"])
      for (const folder of folders) {
        const task: TaskTies = { taskId: "t", prefixes: [folder], stops: [] };
        const index = folderIndex([task], separator);
        for (const file of files) {
          const scanned = under(file, [folder], separator);
          const looked = tasksHoldingFiles([file], index).has(task);
          if (looked !== scanned) differ.push({ separator, folder, file, scanned });
          cases++;
        }
      }
    expect(differ.slice(0, 5)).toEqual([]);
    expect(cases).toBe(2 * 85 * 1365);
  });
});

/**
 * A machine can hold 130,000 files open, so a reading passes over files that
 * hold no runtime's mark, reads a folder's files once and looks files up only
 * at the lengths task folders have. Each must name and tie exactly what running
 * every pattern over every file and testing every folder (`under`) did.
 */
describe("bounded check: the quick reading of many files ties what reading each file did", () => {
  function texts(letters: readonly string[], length: number): string[] {
    let level = [""];
    const all = [""];
    for (let size = 1; size <= length; size++) {
      level = level.flatMap((text) => letters.map((letter) => text + letter));
      all.push(...level);
    }
    return all;
  }

  it("agrees for every run of three files up to 2 characters, against every folder up to 2", () => {
    const letters = ["a", "A", "/", "\\"];
    const files = texts(letters, 2);
    const folders = texts(letters, 2);
    let cases = 0;
    const differ: { separator: string; run: string[]; folder: string }[] = [];
    for (const separator of ["/", "\\"]) {
      const tasks = folders.map(
        (folder): TaskTies => ({ taskId: folder, prefixes: [folder], stops: [] }),
      );
      const index = folderIndex(tasks, separator);
      for (const first of files)
        for (const second of files)
          for (const third of files) {
            const run = [first, second, third];
            const held = tasksHoldingFiles(run, index);
            for (const task of tasks) {
              const scanned = run.some((file) => under(file, task.prefixes, separator));
              if (held.has(task) !== scanned) differ.push({ separator, run, folder: task.taskId });
            }
            cases++;
          }
    }
    expect(differ.slice(0, 5)).toEqual([]);
    expect(cases).toBe(2 * 21 ** 3);
  });

  it("names every machine running each pattern over each file named, for every path of up to 4 parts", () => {
    const parts = [
      "a",
      ".",
      "..",
      ".lima",
      ".colima",
      "_lima",
      ".tart",
      "vms",
      "com.apple.container",
      "containers",
      "b.utm",
      "c.avd",
      "com.apple.CoreSimulator.SimDevice.0123ABCD-0123-0123-0123-0123456789AB",
    ];
    const paths = texts(
      parts.map((part) => `/${part}`),
      4,
    );
    const named = (file: string) =>
      MACHINE_FOLDERS.flatMap(({ parent }) => {
        const name = parent.exec(file)?.[1];
        return name && name !== "." && name !== ".." ? [name] : [];
      });
    const differ: { file: string; names: string[]; expected: string[] }[] = [];
    let found = 0;
    for (const file of paths) {
      const expected = named(file);
      if (expected.length) found++;
      const names = machineNames(file);
      if (names.join("\n") !== expected.join("\n")) differ.push({ file, names, expected });
      // The same folder's other file, and a file beside it, read as one run.
      const run = [file, `${file}/x`, `${file}/y`];
      const held = [...heldMachineNames(run)].sort();
      const union = [...new Set(run.flatMap(named))].sort();
      if (held.join("\n") !== union.join("\n")) differ.push({ file, names: held, expected: union });
      const identity = machineIdentity(run);
      const first = run
        .flatMap((one) =>
          MACHINE_FOLDERS.flatMap(({ kind, parent }) => {
            const name = parent.exec(one)?.[1];
            return name && name !== "." && name !== ".." ? [{ kind, name }] : [];
          }),
        )
        .at(0) ?? { kind: "machine" };
      if (JSON.stringify(identity) !== JSON.stringify(first))
        differ.push({ file, names: [JSON.stringify(identity)], expected: [JSON.stringify(first)] });
    }
    expect(differ.slice(0, 5)).toEqual([]);
    expect(paths).toHaveLength(1 + 13 + 13 ** 2 + 13 ** 3 + 13 ** 4);
    expect(found).toBeGreaterThan(5000);
  });
});

describe("a machine's files tie the tasks whose folders hold them", () => {
  const WORK = "/Users/me/Library/Application Support/infinitary/worktrees";
  const CREW = "/Users/me/Library/Application Support/infinitary/crewmates";
  const task = (taskId: string, ...prefixes: string[]): TaskTies => ({
    taskId,
    prefixes,
    stops: [],
  });
  const one = task("task-1", `${WORK}/task-1`, `${CREW}/task-1/temp`);
  const ten = task("task-10", `${WORK}/task-10`, `${CREW}/task-10/temp`);
  const nested = task("nested", `${WORK}/task-1/.lab/nested`);
  const tasks = [one, ten, nested];

  it("ties a file in task-10's folder to task-10 alone, never to task-1", () => {
    expect(tiedMachines(new Map([[7, [`${WORK}/task-10/disk.img`]]]), tasks, [], "/")).toEqual([
      { pid: 7, kind: "machine", taskIds: ["task-10"] },
    ]);
  });

  it("ties a file in a worktree nested in another task's to both, shared", () => {
    expect(
      tiedMachines(new Map([[7, [`${WORK}/task-1/.lab/nested/share/a.txt`]]]), tasks, [], "/"),
    ).toEqual([{ pid: 7, kind: "machine", taskIds: ["task-1", "nested"] }]);
  });

  it("ties a file in a folder two open tasks both list to both, shared, in task order", () => {
    const also = task("also", `${WORK}/task-10`);
    expect(
      tiedMachines(new Map([[7, [`${WORK}/task-10/disk.img`]]]), [ten, one, also], [], "/"),
    ).toEqual([{ pid: 7, kind: "machine", taskIds: ["task-10", "also"] }]);
  });

  it("ties a machine holding a task folder itself open, and none holding files outside every folder", () => {
    const machines = new Map([
      [7, [`${CREW}/task-10/temp`]],
      [8, ["/", `${WORK}/task-1x/disk.img`, `${WORK}`, `${CREW}/task-1`]],
    ]);
    expect(tiedMachines(machines, tasks, [], "/")).toEqual([
      { pid: 7, kind: "machine", taskIds: ["task-10"] },
    ]);
  });

  it("ties Windows spellings without case, by backslash only", () => {
    const pc = [
      task("task-1", "C:\\Users\\Me\\AppData\\Roaming\\infinitary\\worktrees\\task-1"),
      task("task-10", "C:\\Users\\Me\\AppData\\Roaming\\infinitary\\worktrees\\task-10"),
    ];
    const machines = new Map([
      [7, ["c:\\users\\me\\appdata\\roaming\\INFINITARY\\worktrees\\TASK-10\\disk.vhdx"]],
      [8, ["C:/Users/Me/AppData/Roaming/infinitary/worktrees/task-1/disk.vhdx"]],
    ]);
    expect(tiedMachines(machines, pc, [], "\\")).toEqual([
      { pid: 7, kind: "machine", taskIds: ["task-10"] },
    ]);
  });
});

/**
 * The memory reading: a machine program outside every task's tree, reading
 * none of its folders, counts toward the task whose registered stop names it,
 * written the way `infinitary-stops-axi add` writes it.
 */
describe("a memory reading counts a task's machine as that task's", () => {
  let dir: string | undefined;
  afterEach(() => {
    vi.restoreAllMocks();
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  async function sampling(stops: string[]) {
    vi.spyOn(platform, "hostPlatform").mockReturnValue("linux");
    dir = mkdtempSync(join(tmpdir(), "inf-machine-ties-"));
    const root = join(dir, "018aeb98");
    const command = taskStopsCommand(root, () => 1_794_457_000_000);
    for (const stop of stops) command.add({ label: "Apple container service", command: stop });
    // SCR-910's machine programs: the proof machine (pid 70624, 6.6 GB) and the
    // builder (pid 17208, 2.2 GB), both started by launchd.
    const row = (pid: number, residentBytes: number) => ({
      pid,
      parent: 1,
      group: pid,
      started: "Wed Nov 11 20:25:09 2026",
      bornMs: 1_794_457_509_000,
      cpuMs: 1000,
      residentBytes,
    });
    const rows = [row(70624, 6.6 * 1024 ** 3), row(17208, 2.2 * 1024 ** 3)];
    const pass = (began: number): ProcessPass => ({
      rows,
      began,
      ended: began + 50,
      beganWall: 1_794_458_000_000 + began,
      folders: new Map(),
      names: new Map([
        [70624, "com.apple.Virt"],
        [17208, "com.apple.Virt"],
      ]),
    });
    let clock = 0;
    let reads = 0;
    let listings = 0;
    const sampler = new ResourceSampler({
      memory: () => ({ totalBytes: 24 * 1024 ** 3, freeBytes: 1024 ** 3, availableBytes: 0 }),
      cpus: () => [
        {
          model: "Recorded CPU",
          speed: 0,
          times: { user: ++reads, nice: 0, sys: 1, idle: 1, irq: 0 },
        },
      ],
      processes: async () => {
        listings += 1;
        return pass(clock);
      },
      machines: async () =>
        new Map([
          [70624, PROOF_VM],
          [17208, BUILDER_VM],
        ]),
      disk: {
        roots: [],
        tasks: () => [
          {
            taskId: "018aeb98",
            key: "INF-1361",
            root,
            temp: join(root, "temp"),
            evidence: join(root, "evidence"),
          },
        ],
        discovery: async (paths) => new Map(paths.map((path) => [path, null])),
      },
      now: () => clock,
      wait: async (ms) => {
        clock += ms;
      },
    });
    return { sampler, listings: () => listings };
  }

  async function read(stops: string[]) {
    const { sampler } = await sampling(stops);
    const observation = await sampler.read();
    sampler.dispose();
    if (observation.status !== "sampled" || observation.processes?.status !== "sampled")
      throw new Error("Process observation unavailable");
    return observation.processes;
  }

  it("counts the proof machine as INF-1361's and leaves the builder unclaimed", async () => {
    const processes = await read([
      "container stop infinitary-systemd-proof; container rm infinitary-systemd-proof; container system stop",
    ]);
    expect(processes.tasks).toEqual([
      expect.objectContaining({
        taskId: "018aeb98",
        processCount: 1,
        residentBytes: 6.6 * 1024 ** 3,
      }),
    ]);
    expect(processes.other).toMatchObject({ processCount: 1, residentBytes: 2.2 * 1024 ** 3 });
  });

  // INF-17278's approved plan, piece 1: the memory record names each of the
  // largest programs' task, and a virtual Mac is often the largest. It is asked
  // as memory runs out, so a recent reading's owners answer it (INF-17884's review).
  it("gives the proof machine INF-1361's key and the builder none, listing no programs again after a reading", async () => {
    const { sampler, listings } = await sampling([
      "container stop infinitary-systemd-proof; container rm infinitary-systemd-proof; container system stop",
    ]);
    expect(await sampler.programTasks()).toEqual(new Map([[70624, "INF-1361"]]));
    const listed = listings();
    expect(await sampler.programTasks()).toEqual(new Map([[70624, "INF-1361"]]));
    expect(listings()).toBe(listed);
    sampler.dispose();
  });

  it("leaves both unclaimed when the task's stop names neither", async () => {
    const processes = await read(["container system stop"]);
    expect(processes.tasks).toEqual([]);
    expect(processes.other).toMatchObject({ processCount: 2 });
  });
});
