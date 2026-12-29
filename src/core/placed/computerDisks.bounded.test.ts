import { inLanguage } from "@shared/i18n/current";
import { loadLanguage } from "@shared/i18n/load";
import { computerResourcesSchema, panelComputerResources } from "@shared/resources";
import { expect, it } from "vitest";
import { ComputerResources } from "./computerResources";
import { DISK_NAME_FOR_MOUNT } from "./diskVolumeProbe";
import type { VolumeRead, VolumeSpace } from "./diskVolumes";
import { DiskWatch } from "./diskWatch";
import { WorkDevices } from "./workDevices";

// Panels receive only this round’s known disks, never a path or a zero for missing space.
const gib = (value: number) => Math.round(value * 1024 ** 3);
const startup = { name: "Startup disk", freeBytes: gib(67), totalBytes: gib(926.4) };
const storage = { name: "Storage", freeBytes: gib(1555.5), totalBytes: gib(1862) };
const system: VolumeSpace = {
  device: 1n,
  mountIdentity: "a".repeat(64),
  volumeIdentity: "b".repeat(64),
  location: { kind: "app-data" },
  diskName: { kind: "startup" },
  freeBytes: startup.freeBytes,
  totalBytes: startup.totalBytes,
};
const external: VolumeSpace = {
  device: 2n,
  mountIdentity: "c".repeat(64),
  volumeIdentity: "d".repeat(64),
  location: { kind: "work-area" },
  diskName: { kind: "named", name: storage.name },
  freeBytes: storage.freeBytes,
  totalBytes: storage.totalBytes,
};

it("projects just the current startup and working-copy disks through the resource and panel contracts", async () => {
  await loadLanguage("de");
  const watch = new DiskWatch({ roots: [], tasks: () => [] });
  let sequence = 0;
  let space: VolumeRead | undefined;
  const receiver = new ComputerResources({
    work: new WorkDevices(),
    local: {
      read: async () => ({
        status: "sampled",
        epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
        sequence: ++sequence,
        sampleMs: 250,
        cpu: { logicalCpus: 14, idleFraction: 0.59 },
        memory: { totalBytes: gib(64), freeBytes: gib(20) },
        ...(space
          ? {
              disk: watch.observe(space, [], sequence * 2000, sequence, {
                processes: [],
                owners: new Map(),
              }),
            }
          : {}),
      }),
    },
  });
  async function check(expected: (typeof startup)[]) {
    const reading = await receiver.refresh(null);
    const view = computerResourcesSchema.parse({
      computers: [{ computerId: null, label: "Home", reading }],
    });
    const raw = view.computers[0]?.reading;
    expect(raw?.status).toBe("fresh");
    if (raw?.status === "fresh")
      expect(raw.disks).toStrictEqual(
        expected.length
          ? expected.map((disk) => (disk === startup ? { ...disk, startup: true } : disk))
          : undefined,
      );
    for (const [tag, name] of [
      ["en", "Startup disk"],
      ["de", "Startvolume"],
    ] as const) {
      const row = inLanguage(tag, () => panelComputerResources(view)).computers[0]?.reading;
      expect(row?.status).toBe("fresh");
      if (row?.status === "fresh")
        expect(row.disks).toStrictEqual(
          expected.length
            ? expected.map((disk) => (disk === startup ? { ...disk, name } : disk))
            : undefined,
        );
    }
  }
  try {
    // An older sampler has no disk field at all.
    await check([]);
    const namesake = { ...external, diskName: { kind: "named", name: "Startup disk" } } as const;
    for (const boot of [true, false]) {
      for (const other of [
        external,
        namesake,
        { ...external, diskName: { kind: "named", name: "/Volumes/Storage" } } as const,
        undefined,
      ]) {
        for (const copies of [0, 1, 2]) {
          space = {
            incomplete: !boot || !other,
            volumes: [...(boot ? [system] : []), ...(other ? [other] : [])],
            placed: Array.from({ length: other ? copies : 0 }, (_, index) => ({
              location: { kind: "task-root", root: "working-copy", taskId: `work-${index}` },
              mountIdentity: external.mountIdentity,
            })),
          };
          await check([
            ...(boot ? [startup] : []),
            ...(other === external && copies ? [storage] : []),
            ...(other === namesake && copies ? [{ ...storage, name: "Startup disk" }] : []),
          ]);
        }
      }
    }
  } finally {
    receiver.dispose();
  }
});

// The watch can identify system roots and conventional volume labels without another read.
it("does not turn arbitrary mount folders or other drive letters into names", () => {
  const diskNameForMount = new Function(`return ${DISK_NAME_FOR_MOUNT}`)();
  const boot = { kind: "startup" };
  const named = { kind: "named", name: "Storage" };
  for (const [platform, drive, mount, expected] of [
    ["darwin", undefined, "/", boot],
    ["darwin", undefined, "/Users", boot],
    ["darwin", undefined, "/private", boot],
    ["darwin", undefined, "/System/Volumes/Data", boot],
    ["darwin", undefined, "/Volumes/Storage", named],
    ["darwin", undefined, "/Volumes/Storage/work", undefined],
    ["darwin", undefined, "/media/user/Storage", undefined],
    ["linux", undefined, "/", boot],
    ["linux", undefined, "/media/user/Storage", named],
    ["linux", undefined, "/run/media/user/Storage", named],
    ["linux", undefined, "/media/user", undefined],
    ["linux", undefined, "/mnt/private", undefined],
    ["linux", undefined, "/Volumes/Storage", undefined],
    ["win32", "C:", "c:\\", boot],
    ["win32", "C:", "D:\\", undefined],
    ["win32", undefined, "C:\\", undefined],
    ["win32", "C:", "C:\\work", undefined],
  ] as const)
    expect(diskNameForMount(platform, drive, mount), mount).toStrictEqual(expected);
});
