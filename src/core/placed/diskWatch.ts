import { type DiskReceipt, type DiskResources, diskNameSchema } from "@shared/diskResources";
import { DiskDiagnosis, type DiskProcessSource } from "./diskDiagnosis";
import type { DiskTaskFolders } from "./diskFolders";
import type { DiskPauses } from "./diskPauses";
import { DiskRates } from "./diskRates";
import {
  type DiskDiscovery,
  type DiskPath,
  DiskVolumeReader,
  type VolumeRead,
  type VolumeSpace,
} from "./diskVolumes";

export type DiskWatchOptions = {
  roots: readonly DiskPath[];
  discovery?: DiskDiscovery | undefined;
  tasks: () => readonly DiskTaskFolders[];
  pauses?: DiskPauses;
  /** A development run's stand-in free space for every volume (`StandIns.diskFreeBytes`). */
  freeBytes?: number | undefined;
};

/** One computer's disk history; volume identities are scoped to this sampler lifetime. */
export class DiskWatch {
  private nextId = 0;
  private readonly volumes = new Map<string, { id: number; rates: DiskRates }>();
  private mountedByDevice = new Map<bigint, string>();
  private readonly diagnosis = new DiskDiagnosis();
  private readonly reader: DiskVolumeReader;
  private readonly qualifying = new Map<
    string,
    {
      start: VolumeSpace;
      state: "low" | "filling";
      rate: number;
      sentAt?: number;
      delivered?: boolean;
    }
  >();

  constructor(private readonly options: DiskWatchOptions) {
    this.reader = new DiskVolumeReader(options.discovery);
  }

  async space(tasks: readonly DiskTaskFolders[]): Promise<VolumeRead> {
    const read = await this.reader.read(diskPaths(this.options.roots, tasks));
    const freeBytes = this.options.freeBytes;
    if (freeBytes === undefined) return read;
    // A reading never has more free than total space, as the probe refuses one that does.
    return {
      ...read,
      volumes: read.volumes.map((volume) => ({
        ...volume,
        freeBytes,
        totalBytes: Math.max(volume.totalBytes, freeBytes),
      })),
    };
  }

  acknowledge({ through, volumes, pauses }: DiskReceipt): void {
    if (pauses) this.options.pauses?.acknowledge(pauses);
    const received = new Set(volumes);
    for (const [identity, episode] of this.qualifying) {
      const volume = this.volumes.get(identity);
      if (
        volume &&
        received.has(volume.id) &&
        episode.sentAt !== undefined &&
        episode.sentAt <= through
      )
        episode.delivered = true;
    }
  }

  observe(
    space: VolumeRead,
    tasks: readonly DiskTaskFolders[],
    at: number,
    sequence: number,
    processes: DiskProcessSource,
  ): DiskResources {
    const falling = new Map<bigint, number>();
    const deviceMounts = new Map<bigint, string>();
    const conflicting = new Set<bigint>();
    for (const { device, mountIdentity } of space.volumes) {
      const previous = deviceMounts.get(device);
      if (previous !== undefined && previous !== mountIdentity) conflicting.add(device);
      deviceMounts.set(device, mountIdentity);
    }
    // A probe round can straddle a remount, but writer facts have only a device number.
    for (const device of conflicting) this.diagnosis.forget(device);
    const fresh = space.volumes.filter(({ device }) => !conflicting.has(device));
    const incomplete = space.incomplete || conflicting.size > 0;
    const present = new Set(fresh.map(({ mountIdentity }) => mountIdentity));
    for (const identity of this.volumes.keys()) {
      const episode = this.qualifying.get(identity);
      if (!present.has(identity) && !incomplete && (!episode || episode.delivered)) {
        this.volumes.delete(identity);
        this.qualifying.delete(identity);
      }
    }
    const mounted = incomplete ? new Map(this.mountedByDevice) : new Map<bigint, string>();
    // The first folder on a volume may be app data even when a working copy shares it.
    const work = new Set(
      space.placed?.flatMap(({ location, mountIdentity }) =>
        location.kind === "task-root" && location.root === "working-copy" ? [mountIdentity] : [],
      ),
    );
    const reading = fresh.map((space) => {
      const label = space.diskName;
      const panelDisk =
        label?.kind === "startup" ||
        (label && work.has(space.mountIdentity) && diskNameSchema.safeParse(label.name).success)
          ? label
          : undefined;
      const { device, freeBytes, totalBytes, location, mountIdentity, volumeIdentity } = space;
      if (this.mountedByDevice.get(device) !== mountIdentity) this.diagnosis.forget(device);
      mounted.set(device, mountIdentity);
      let volume = this.volumes.get(mountIdentity);
      if (!volume) {
        volume = { id: ++this.nextId, rates: new DiskRates() };
        this.volumes.set(mountIdentity, volume);
      }
      const { state, fallBytesPerMinute, needsBaseline } = volume.rates.observe({
        at,
        freeBytes,
      });
      let episode = this.qualifying.get(mountIdentity);
      if (episode?.delivered && state === "normal") {
        this.qualifying.delete(mountIdentity);
        episode = undefined;
      }
      if (!episode && (state === "filling" || state === "low")) {
        episode = { start: space, state, rate: fallBytesPerMinute };
        this.qualifying.set(mountIdentity, episode);
      }
      if (episode && (fallBytesPerMinute > 0 || (!episode.delivered && episode.rate > 0)))
        falling.set(device, fallBytesPerMinute || episode.rate);
      return {
        device,
        id: volume.id,
        state,
        freeBytes,
        totalBytes,
        location,
        volumeIdentity,
        needsBaseline,
        ...(panelDisk ? { panelDisk } : {}),
        present: true,
        episode,
      };
    });
    for (const [identity, episode] of this.qualifying) {
      const volume = this.volumes.get(identity);
      if (!volume || present.has(identity) || episode.delivered) continue;
      const { device, freeBytes, totalBytes, location, volumeIdentity } = episode.start;
      reading.push({
        device,
        id: volume.id,
        state: "unknown" as const,
        freeBytes,
        totalBytes,
        location,
        volumeIdentity,
        needsBaseline: false,
        present: false,
        episode,
      });
    }
    this.mountedByDevice = mounted;
    this.diagnosis.sample(at, falling, tasks, processes);
    const paused = this.options.pauses?.observed();
    return {
      incomplete,
      ...(paused?.length ? { paused } : {}),
      volumes: reading.map(({ device, needsBaseline, present, episode, ...volume }) => {
        const { ready, growth } = present
          ? this.diagnosis.read(device, at)
          : { ready: true, growth: [] };
        const diagnosing = needsBaseline || !ready;
        if (episode && !diagnosing) episode.sentAt ??= sequence;
        return {
          ...volume,
          ...(episode && !episode.delivered
            ? {
                location: episode.start.location,
                volumeIdentity: episode.start.volumeIdentity,
                qualifying: { state: episode.state, freeBytes: episode.start.freeBytes },
              }
            : {}),
          diagnosing,
          growth,
        };
      }),
    };
  }
}

export function diskPaths(
  roots: readonly DiskPath[],
  tasks: readonly DiskTaskFolders[],
): DiskPath[] {
  return [
    ...roots,
    ...tasks.flatMap(({ taskId, root, temp, evidence, work }) => {
      const path = (
        path: string,
        root: "task" | "temp" | "evidence" | "working-copy",
      ): DiskPath => ({ path, location: { kind: "task-root", taskId, root } });
      return [
        path(root, "task"),
        path(temp, "temp"),
        path(evidence, "evidence"),
        ...(work ? [path(work, "working-copy")] : []),
      ];
    }),
  ];
}
