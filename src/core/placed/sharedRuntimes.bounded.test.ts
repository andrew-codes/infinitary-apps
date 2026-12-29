/**
 * INF-19949's goal: closing or moving a task never ends a virtual machine or
 * container runtime other work shares, while every other holder is still
 * ended whoever started it (the captain's answer on the review of INF-3447's
 * piece 1). The rule: a runtime counts as the task's own, and may be ended,
 * only when it writes under the task's folders and nowhere else; a program
 * that is no runtime is never spared (docs/leftover-programs.md, "A shared
 * machine"). Every case below runs through the reader of a Mac's listing.
 */
import { describe, expect, it } from "vitest";
import { holdersFromLsof } from "./folderHolders";

const TASK = "/Users/ada/infinitary/crewmates/1f2e3d4c/temp";
const HOME = "/Users/ada";

// Names as lsof gives them: a Mac cuts one to 31 characters.
const RUNTIMES = [
  "com.apple.Virtualization.Virtua",
  "com.docker.backend",
  "com.docker.sailor",
  "Docker Desktop",
  "limactl",
  "colima",
  "OrbStack Helper",
  "qemu-system-aarch64",
  "krunkit",
  "dockerd",
  "containerd-shim-runc-v2",
];
const PROGRAMS = ["node", "sleep", "zsh", "tart", "docker", "com.docker.cli", "Code Helper"];

// Each file as lsof lists it, in the fields a real machine's listing had.
const held = (access: string, type: string, name: string) => [
  "f6",
  `a${access}`,
  `t${type}`,
  `n${name}`,
];
const MOUNT = held("r", "DIR", TASK);
const FILES = [
  { lines: held("r", "REG", `${TASK}/file.txt`) },
  { lines: held("u", "REG", `${TASK}/disk.img`), inside: true },
  { lines: held("w", "REG", `${TASK}/serial.log`), inside: true },
  { lines: held("r", "REG", `${HOME}/firmware.fd`) },
  { lines: held("u", "CHR", "/dev/null") },
  { lines: held("u", "unix", "->0xc7fdd656920c620b") },
  { lines: held("u", "REG", `${HOME}/vms/0/data/Docker.raw`), outside: true },
  { lines: held("w", "REG", `${HOME}/.lima/default/ha.stderr.log`), outside: true },
  { lines: held("u", "BLK", "/dev/disk9"), outside: true },
  // A folder whose name only begins as the task's does is not the task's.
  { lines: held("u", "REG", `${TASK}-other/disk.img`), outside: true },
];

/** Every set of the files, each beside the folder a machine mounts. */
const SETS = Array.from({ length: 2 ** FILES.length }, (_, bits) =>
  FILES.filter((_file, at) => bits & (1 << at)),
);

const listing = (name: string, files: (typeof FILES)[number][]) =>
  ["p4242", `c${name}`, "fcwd", "a ", "tDIR", "n/", ...MOUNT]
    .concat(files.flatMap(({ lines }) => lines))
    .join("\n");

/** Another machine listed before the one read, so one program's files never decide the next's. */
const BEFORE = listing("limactl", [
  { lines: held("u", "REG", `${HOME}/.lima/default/diffdisk`) },
]).replace("p4242", "p4241");

const sharedIn = (text: string) => holdersFromLsof(`${BEFORE}\n${text}`, [TASK]).get(4242)?.shared;

describe("whether a holder may be shared", () => {
  it("spares each runtime unless it writes under the task's folders and nowhere else", () => {
    const wrong: string[] = [];
    for (const name of RUNTIMES)
      for (const files of SETS) {
        const own = files.some(({ inside }) => inside) && !files.some(({ outside }) => outside);
        const text = listing(name, files);
        if (sharedIn(text) !== !own) wrong.push(text);
      }
    expect(wrong).toEqual([]);
  });

  it("never spares a program that is no runtime", () => {
    const wrong: string[] = [];
    for (const name of PROGRAMS)
      for (const files of SETS) {
        const text = listing(name, files);
        if (sharedIn(text) !== false) wrong.push(text);
      }
    expect(wrong).toEqual([]);
  });

  it("spares the server of a machine's mounted folders whatever it writes", () => {
    for (const files of SETS) expect(sharedIn(listing("virtiofsd", files))).toBe(true);
  });
});
