import { speaksResources } from "@shared/contractFeatures";
import {
  type DiskObservation,
  type DiskReceipt,
  diskObservationSchema,
} from "@shared/diskResources";
import * as m from "@shared/i18n/messages.generated.ts";
import {
  type ComputerResourceReading,
  DISK_ORDER,
  RESOURCE_MAX_AGE_MS,
  RESOURCE_ORDER,
  RESOURCE_READ_TIMEOUT_MS,
  type ResourceObservation,
  resourceObservationSchema,
  validResourceMemory,
} from "@shared/resources";
import { contractChange, listsChange } from "../connection/contractChanges";
import { memoryUsedBytes } from "./memoryUsed";
import type { ResourceSampler } from "./resourceSampler";
import type { WorkDevices } from "./workDevices";

export type { ComputerResourceReading } from "@shared/resources";

const IDLE_DISK = contractChange("idle-disk-observation");
/** A computer that lists this skips its file change service reading when asked to. */
const UNWATCHED_FSEVENTSD = contractChange("resource-read-without-fseventsd");

type UnknownReading = Extract<ComputerResourceReading, { status: "unknown" }>;

type Held = { observation: ResourceObservation; started: number };
type Pending = { result: Promise<ComputerResourceReading>; invalidate: () => void };

/**
 * The home's receiver of resource facts. Null identifies the home, on the same
 * path and freshness rules as every other computer. No placement happens here.
 */
export class ComputerResources {
  private readonly held = new Map<string | null, Held>();
  private readonly failures = new Map<
    string | null,
    { reading: UnknownReading; started: number }
  >();
  private readonly last = new Map<string | null, { epoch: string; sequence: number }>();
  private readonly pauseReceipts = new Map<string | null, DiskReceipt>();
  private readonly diskReceipts = new Map<string | null, DiskReceipt>();
  private readonly idle = new Map<string | null, object>();
  private readonly pending = new Map<string | null, Pending>();
  private readonly unsubscribe: () => void;
  private stopped = false;

  constructor(
    private readonly options: {
      local: Pick<ResourceSampler, "read"> & Partial<Pick<ResourceSampler, "readDisk" | "dispose">>;
      work: Pick<WorkDevices, "ask" | "inReach" | "version" | "onWorkDevice">;
      now?: () => number;
      /**
       * Whether any computer's file change service is read; absent reads it.
       * While false, no reading carries it, so nothing raises its card or note.
       */
      fseventsd?: () => boolean;
    },
  ) {
    // Every connection transition invalidates both the answer and an old ask.
    // A late result from before reconnect can never populate the new epoch.
    this.unsubscribe = options.work.onWorkDevice(({ deviceId }) => {
      this.idle.delete(deviceId);
      this.diskReceipts.delete(deviceId);
      this.pauseReceipts.delete(deviceId);
      this.held.delete(deviceId);
      this.failures.delete(deviceId);
      this.last.delete(deviceId);
      this.pending.get(deviceId)?.invalidate();
      this.pending.delete(deviceId);
    });
  }

  read(deviceId: string | null): ComputerResourceReading {
    const unavailable = this.unavailable(deviceId);
    if (unavailable) return unavailable;
    const held = this.held.get(deviceId);
    if (!held) {
      const failed = this.failures.get(deviceId);
      if (!failed) return { status: "unknown", reason: "missing" };
      const ageMs = this.now() - failed.started;
      return ageMs < 0 || ageMs > RESOURCE_MAX_AGE_MS
        ? { status: "unknown", reason: "stale" }
        : failed.reading;
    }
    const ageMs = this.now() - held.started;
    // Age starts before the ask, conservatively including network travel and sampling.
    if (ageMs < 0 || ageMs > RESOURCE_MAX_AGE_MS) return { status: "unknown", reason: "stale" };
    if (held.observation.status === "unknown") return { status: "unknown", reason: "unavailable" };
    const used = memoryUsedBytes(held.observation.memory);
    const disks = held.observation.disk?.volumes.flatMap(({ panelDisk, freeBytes, totalBytes }) => {
      if (!panelDisk) return [];
      const label =
        panelDisk.kind === "startup"
          ? { startup: true as const, name: m.devicesStartupDisk() }
          : { name: panelDisk.name };
      return [{ ...label, freeBytes, totalBytes }];
    });
    return {
      status: "fresh",
      observation: held.observation,
      ...(disks?.length ? { disks } : {}),
      ageMs,
      ...(used === undefined ? {} : { memoryUsedBytes: used }),
    };
  }

  /**
   * When the fresh reading this receiver holds for a computer was asked for,
   * on its own clock - the moment its age counts from; undefined unless fresh.
   */
  sampledAt(deviceId: string | null): number | undefined {
    return this.read(deviceId).status === "fresh" ? this.held.get(deviceId)?.started : undefined;
  }

  refresh(deviceId: string | null): Promise<ComputerResourceReading> {
    const unavailable = this.unavailable(deviceId);
    if (unavailable) return Promise.resolve(unavailable);
    const existing = this.pending.get(deviceId);
    if (existing) return existing.result;
    const started = this.now();
    let resolve!: (reading: ComputerResourceReading) => void;
    const result = new Promise<ComputerResourceReading>((done) => {
      resolve = done;
    });
    let expired = false;
    let watched = true;
    const deadline = setTimeout(() => {
      expired = true;
      resolve(this.failed(deviceId, "timeout", started));
    }, RESOURCE_READ_TIMEOUT_MS);
    deadline.unref();
    const pending: Pending = {
      result,
      invalidate: () => {
        expired = true;
        clearTimeout(deadline);
        resolve({ status: "unknown", reason: "out-of-reach" });
      },
    };
    this.pending.set(deviceId, pending);
    const finish = (reading: ComputerResourceReading) => {
      clearTimeout(deadline);
      if (this.pending.get(deviceId) === pending) this.pending.delete(deviceId);
      resolve(reading);
    };
    // Keep a timed-out ask single-flight until it ends or the connection changes,
    // so a silent peer cannot accumulate outstanding requests on every refresh.
    void Promise.resolve()
      .then(() => {
        if (expired || this.pending.get(deviceId) !== pending) return undefined;
        const receipt = this.diskReceipt(deviceId);
        watched = this.options.fseventsd?.() ?? true;
        if (deviceId === null)
          return this.options.local.read(receipt, watched ? undefined : { fseventsd: false });
        return this.options.work.ask(
          deviceId,
          RESOURCE_ORDER,
          !watched && listsChange(this.options.work.version(deviceId)?.changes, UNWATCHED_FSEVENTSD)
            ? [receipt ?? null, { fseventsd: false }]
            : receipt
              ? [receipt]
              : [],
        );
      })
      .then((raw) => {
        if (expired || this.pending.get(deviceId) !== pending) return;
        const elapsed = this.now() - started;
        // The event loop may deliver an answer before an overdue timer callback.
        if (elapsed < 0 || elapsed > RESOURCE_READ_TIMEOUT_MS) {
          finish(this.failed(deviceId, "timeout", started));
          return;
        }
        const parsed = resourceObservationSchema.safeParse(raw);
        const previous = this.last.get(deviceId);
        if (
          !parsed.success ||
          (parsed.data.status === "sampled" && !validResourceMemory(parsed.data.memory)) ||
          (previous &&
            (previous.epoch !== parsed.data.epoch || previous.sequence >= parsed.data.sequence))
        ) {
          finish(this.failed(deviceId, "invalid", started));
          return;
        }
        this.last.set(deviceId, { epoch: parsed.data.epoch, sequence: parsed.data.sequence });
        this.failures.delete(deviceId);
        // A computer built before the skip still reads it; the home drops it.
        const observation = watched ? parsed.data : withoutFseventsd(parsed.data);
        this.held.set(deviceId, { observation, started });
        finish(this.read(deviceId));
      })
      .catch(() => {
        if (expired || this.pending.get(deviceId) !== pending) return;
        finish(this.failed(deviceId, "unavailable", started));
      })
      .finally(() => {
        clearTimeout(deadline);
        if (this.pending.get(deviceId) === pending) this.pending.delete(deviceId);
      });
    return result;
  }

  pollDisk(deviceId: string | null, accept: (sample?: DiskObservation) => void): void {
    if (this.idle.has(deviceId) || this.pending.has(deviceId)) return;
    if (
      this.unavailable(deviceId) ||
      (deviceId !== null && !listsChange(this.options.work.version(deviceId)?.changes, IDLE_DISK))
    ) {
      accept();
      return;
    }
    const request = {};
    this.idle.set(deviceId, request);
    const receipt = this.diskReceipt(deviceId);
    const started = this.now();
    let expired = false;
    const deadline = setTimeout(() => {
      expired = true;
      if (this.idle.get(deviceId) === request) accept();
    }, RESOURCE_READ_TIMEOUT_MS);
    deadline.unref();
    void Promise.resolve()
      .then(() =>
        deviceId === null
          ? this.options.local.readDisk?.(receipt)
          : this.options.work.ask(deviceId, DISK_ORDER, receipt ? [receipt] : []),
      )
      .then(
        (raw) => {
          if (expired || this.idle.get(deviceId) !== request) return;
          const elapsed = this.now() - started;
          const parsed = diskObservationSchema.safeParse(raw);
          accept(
            elapsed >= 0 && elapsed <= RESOURCE_READ_TIMEOUT_MS && parsed.success
              ? parsed.data
              : undefined,
          );
        },
        () => {
          if (!expired && this.idle.get(deviceId) === request) accept();
        },
      )
      .finally(() => {
        clearTimeout(deadline);
        if (this.idle.get(deviceId) === request) this.idle.delete(deviceId);
      });
  }

  acknowledgeDisk(computerId: string | null, receipt: DiskReceipt): void {
    const target = receipt.pauses ? this.pauseReceipts : this.diskReceipts;
    const other = receipt.pauses ? this.diskReceipts : this.pauseReceipts;
    if (other.get(computerId)?.epoch !== receipt.epoch) other.delete(computerId);
    const previous = target.get(computerId);
    if (previous?.epoch !== receipt.epoch || previous.through <= receipt.through)
      target.set(computerId, receipt);
  }

  private diskReceipt(computerId: string | null): DiskReceipt | undefined {
    const disk = this.diskReceipts.get(computerId);
    const pause = this.pauseReceipts.get(computerId);
    if (!disk || !pause) return disk ?? pause;
    if (disk.epoch !== pause.epoch) return disk;
    return { ...disk, pauses: pause.pauses };
  }

  dispose(): void {
    this.stopped = true;
    this.options.local.dispose?.();
    this.unsubscribe();
    for (const pending of this.pending.values()) pending.invalidate();
    this.pending.clear();
    this.idle.clear();
    this.held.clear();
    this.failures.clear();
    this.last.clear();
    this.diskReceipts.clear();
    this.pauseReceipts.clear();
  }

  /** Cached readers see the same refusal as the reader whose refresh failed. */
  private failed(
    deviceId: string | null,
    reason: UnknownReading["reason"],
    started: number,
  ): UnknownReading {
    const reading: UnknownReading = { status: "unknown", reason };
    this.held.delete(deviceId);
    this.failures.set(deviceId, { reading, started });
    return reading;
  }

  private now(): number {
    return (this.options.now ?? (() => performance.now()))();
  }

  private unavailable(deviceId: string | null): ComputerResourceReading | null {
    if (this.stopped || (deviceId !== null && !this.options.work.inReach(deviceId)))
      return { status: "unknown", reason: "out-of-reach" };
    if (deviceId !== null && !speaksResources(this.options.work.version(deviceId)?.contract ?? ""))
      return { status: "unknown", reason: "unsupported" };
    return null;
  }
}

function withoutFseventsd(observation: ResourceObservation): ResourceObservation {
  if (observation.status !== "sampled" || !observation.fseventsd) return observation;
  const { fseventsd: _unread, ...rest } = observation;
  return rest;
}
