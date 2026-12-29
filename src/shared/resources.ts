import { z } from "zod";
import { awakeOrders } from "./awake";
import {
  diskNameSchema,
  diskObservationSchema,
  diskReceiptSchema,
  diskResourcesSchema,
} from "./diskResources";
import { formatNumber } from "./i18n/format.ts";
import * as m from "./i18n/messages.generated.ts";
import { keptFilesOrders } from "./keptFiles";
import { keptJobOrders } from "./keptJobs";
import { leftBehindOrders } from "./leftoverPrograms";
import { computerLoadReadingSchema, loadOrders, stopWaitingOrders } from "./load";
import type {
  PanelComputerResourceReading,
  PanelComputerResources,
} from "./personal/computerContracts";
import { containerAppOrders } from "./runsIn";
import { setAsideOrders } from "./setAside";

/** Resource facts are observations, never a promise or an enforced process limit. */
export const RESOURCE_SAMPLE_MS = 250;
export const RESOURCE_MAX_SAMPLE_MS = 5_000;
export const RESOURCE_MAX_AGE_MS = 10_000;
export { RESOURCE_READ_TIMEOUT_MS } from "./resourceReadTimeout";
export const RESOURCE_OBSERVATIONS_SINCE = "6.3.0";
export const DISK_ORDER = "inf:computer:disk";
export const RESOURCE_ORDER = "inf:computer:resources";

const bytes = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
/** macOS `kern.memorystatus_vm_pressure_level`. The one memory figure counts inactive memory only while this is normal. */
export const macMemoryPressureSchema = z.enum(["normal", "warning", "critical"]);
export type MacMemoryPressure = z.infer<typeof macMemoryPressureSchema>;
export const resourceMemorySchema = z.object({
  totalBytes: bytes.positive(),
  /** Swap occupancy, not part of installed memory or the placement allowance. */
  swapUsedBytes: bytes.optional(),
  freeBytes: bytes,
  /** Linux MemAvailable. A reading with this is Linux to the one memory figure. */
  availableBytes: bytes.optional(),
  /** macOS facts. A reading with either of these is a Mac to the one memory figure. */
  purgeableBytes: bytes.optional(),
  fileBackedBytes: bytes.optional(),
  /** macOS inactive and speculative pages. Absent on Linux, an older computer, or a failed read. */
  inactiveBytes: bytes.optional(),
  speculativeBytes: bytes.optional(),
  /** Absent when macOS did not report a pressure level with this sample. */
  memoryPressure: macMemoryPressureSchema.optional(),
  /**
   * The one WSL 2 machine on a Windows reading. Absent when the table lists
   * none or more than one, and its Linux figures are absent until this sample
   * read them. An older home drops the field.
   */
  wslMachine: z
    .object({
      /** Working set of the one `vmmemWSL` program, read in this sample. */
      residentBytes: bytes,
      /** Linux MemTotal. Present only together with `availableBytes`, and only from this sample. */
      totalBytes: bytes.positive().optional(),
      /** Linux MemAvailable. Present only together with `totalBytes`, and only from this sample. */
      availableBytes: bytes.optional(),
    })
    .optional(),
});
export type ResourceMemory = z.infer<typeof resourceMemorySchema>;

/** What a memory read may ask of this computer's heavy-run line. */
export type ResourceMemoryGate = { lineHoldsRun: () => boolean };

export const FSEVENTSD_NOTICE_BYTES = 1024 ** 3;
/** The opt-in root job's fixed limit (INF-8106's plan, part fseventsd-auto-restart). */
export const FSEVENTSD_AUTO_RESTART_BYTES = 2 * 1024 ** 3;
const pidSchema = z
  .number()
  .int()
  .min(2)
  .max(2 ** 31 - 1);
/**
 * The Mac's opt-in automatic restart as an unprivileged reader sees it: `on`
 * only while the root-owned job is installed exactly as this build writes it,
 * and the last line of its root-owned log. Absent from a computer that
 * cannot turn it on.
 */
export const fseventsdAutomaticSchema = z.object({
  on: z.boolean(),
  last: z
    .object({
      at: z.number().int().positive().max(8.64e15),
      result: z.enum(["restarted", "failed"]),
      pid: pidSchema,
      footprintBytes: bytes,
    })
    .optional(),
});
export type FseventsdAutomatic = z.infer<typeof fseventsdAutomaticSchema>;
export const fseventsdReadingSchema = z.object({
  pid: pidSchema,
  started: z.number().int().positive().max(8.64e15),
  footprintBytes: bytes,
  compressedBytes: bytes,
  cpuPercent: z.number().nonnegative(),
  automatic: fseventsdAutomaticSchema.optional(),
});
export type FseventsdReading = z.infer<typeof fseventsdReadingSchema>;
export const FSEVENTSD_RESTART_ORDER = "inf:computer:fseventsd-restart";
export const fseventsdRestartResultSchema = z.union([
  z.object({ status: z.literal("requested"), footprintBytes: bytes }),
  z.enum(["changed", "cancelled", "failed", "unknown"]),
]);
export type FseventsdRestartResult = z.infer<typeof fseventsdRestartResultSchema>;
export const FSEVENTSD_AUTO_OFF_ORDER = "inf:computer:fseventsd-auto-off";
export const fseventsdAutoOffResultSchema = z.enum(["off", "cancelled", "failed"]);
export type FseventsdAutoOffResult = z.infer<typeof fseventsdAutoOffResultSchema>;

/**
 * What the programs hold by the kernel's own count, graphics and compressed
 * memory included, which every reader takes over `residentBytes`
 * (`memoryHeld`). Only a Mac reads it; absent elsewhere and from an older
 * computer (`held-memory.md`).
 */
const heldBytesSchema = bytes.optional();
const shareSchema = z.number().min(0).max(1);
const processShareSchema = z.object({
  processCount: z.number().int().nonnegative(),
  residentBytes: bytes,
  heldBytes: heldBytesSchema,
  /** Processor equivalents from cumulative process-time deltas; omitted for new/unreadable processes. */
  cpuCores: z.number().nonnegative().optional(),
  /**
   * The share of the graphics chip its programs used. Only a Mac with an Apple
   * chip reads it: absent elsewhere, for new or unreadable processes, and from
   * an older computer (`graphics-use.md`).
   */
  graphicsFraction: shareSchema.optional(),
});
/**
 * A machine open tasks tie (docs/helper.md, "A task's machines"), such as a
 * simulator, emulator, container or virtual machine, with the programs it
 * started. One task means its size is inside that task's share; two or more
 * mean it is shared and its size is inside `other`.
 */
const machineShareSchema = z.object({
  /** Its runtime, such as `ios-simulator`, `android-avd` or `lima`; `machine` when no runtime's folder names it. */
  kind: z.string().min(1).max(64),
  /** Its name in its runtime's folder, such as a simulator's device identifier or an emulator's AVD name. */
  name: z.string().min(1).max(256).optional(),
  taskIds: z.array(z.string().min(1)).min(1).max(64),
  processCount: z.number().int().nonnegative(),
  residentBytes: bytes,
  heldBytes: heldBytesSchema,
});
export type MachineShare = z.infer<typeof machineShareSchema>;
export const processResourcesSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("sampled"),
    processCount: z.number().int().nonnegative(),
    tasks: z.array(processShareSchema.extend({ taskId: z.string().min(1) })),
    other: processShareSchema,
    /** Absent from a computer that predates `memory-warning-machines`, or with no tied machine. */
    machines: z.array(machineShareSchema).max(256).optional(),
  }),
  z.object({ status: z.literal("unknown") }),
]);
export type ProcessResources = z.infer<typeof processResourcesSchema>;

const stamp = {
  /** One sampler lifetime; no host clock or permanent hardware identifier crosses. */
  epoch: z.string().uuid(),
  sequence: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
};
const sampledResourceObservationSchema = z.object({
  ...stamp,
  status: z.literal("sampled"),
  sampleMs: z.number().min(RESOURCE_SAMPLE_MS).max(RESOURCE_MAX_SAMPLE_MS),
  cpu: z.object({
    logicalCpus: z.number().int().positive().max(65_536),
    /** Mean idle share over a CPU-time delta, not a load average. */
    idleFraction: z.number().min(0).max(1),
  }),
  memory: resourceMemorySchema,
  /**
   * The share of the graphics chip in use, by its driver. Only a Mac with an
   * Apple chip reads it: absent elsewhere, when the chip does not answer, and
   * from an older computer, never 0 (`graphics-use.md`).
   */
  graphics: z.object({ busyFraction: shareSchema }).optional(),
  /** Absent on older computers. Task process identifiers do not cross the connection. */
  processes: processResourcesSchema.optional(),
  disk: diskResourcesSchema.optional(),
  /** macOS system daemon only; absent elsewhere or when its reading is unavailable. */
  fseventsd: fseventsdReadingSchema.optional(),
  /**
   * Whether someone is using this computer now: its screen lit and unlocked,
   * no screen saver, and touched within the last five minutes. Only a Mac or
   * a Windows PC says it; absent on Linux, an isolated run and an older
   * computer, where nobody can tell (`computer-directions-hours.md`).
   */
  someoneUsing: z.boolean().optional(),
});
export const resourceObservationSchema = z.discriminatedUnion("status", [
  sampledResourceObservationSchema,
  z.object({
    ...stamp,
    status: z.literal("unknown"),
    reason: z.enum(["unavailable", "interrupted"]),
  }),
]);
export type ResourceObservation = z.infer<typeof resourceObservationSchema>;

/** Receiver-owned freshness, shared by placement, screens and personal panels. */
export const computerResourceReadingSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("fresh"),
    observation: sampledResourceObservationSchema,
    ageMs: z.number().nonnegative().max(RESOURCE_MAX_AGE_MS),
    /**
     * Installed memory the home counts as used, once, by Automatic's rule.
     * Absent when the reading has no figure. At most `totalBytes`
     * (`validMemoryUsedBytes`).
     */
    memoryUsedBytes: bytes.optional(),
    disks: z
      .array(
        z.object({
          startup: z.literal(true).optional(),
          name: diskNameSchema,
          freeBytes: bytes,
          totalBytes: bytes.positive(),
        }),
      )
      .optional(),
  }),
  z.object({
    status: z.literal("unknown"),
    reason: z.enum([
      "missing",
      "stale",
      "out-of-reach",
      "unsupported",
      "unavailable",
      "invalid",
      "timeout",
    ]),
  }),
]);
export type ComputerResourceReading = z.infer<typeof computerResourceReadingSchema>;

/** A current reading for each work computer, including this home as null. */
export const computerResourcesSchema = z.object({
  computers: z.array(
    z.object({
      computerId: z.string().min(1).max(128).nullable(),
      label: z.string().min(1).max(256),
      reading: computerResourceReadingSchema,
      load: computerLoadReadingSchema.optional(),
    }),
  ),
}) satisfies z.ZodType<PanelComputerResources>;
export type ComputerResourcesView = z.infer<typeof computerResourcesSchema>;

// Subscribers renew demand, not sampling: only the core owns the shared loop.
export const RESOURCE_REFRESH_MS = 2_000;
export const RESOURCE_DEMAND_RENEW_MS = 5_000;
export const RESOURCE_DEMAND_LEASE_MS = 15_000;
/**
 * The round's wait while a task record's Use cell is all that asks and no
 * crew work goes on: an idle Use cell's figure may be two seconds older, and
 * each round starts the process listing. Below the sampler's five-second
 * reuse window, so each round still measures on from the last.
 */
export const RESOURCE_TASK_USE_REFRESH_MS = 4_000;
/** The read a task record's Use cell makes, set apart from every full-rate reader (`task-use-readings.md`). */
export const RESOURCE_TASK_USE_DEMAND = "task-use";

/** Computer facts, declared-run admission and kept jobs' own commands; none loads accounts or opens a conversation. */
export const resourceOrders = {
  ...loadOrders,
  ...leftBehindOrders,
  ...stopWaitingOrders,
  ...keptJobOrders,
  ...keptFilesOrders,
  ...setAsideOrders,
  ...awakeOrders,
  ...containerAppOrders,
  [DISK_ORDER]: {
    effect: "read",
    request: z.union([z.tuple([]), z.tuple([diskReceiptSchema])]),
    response: diskObservationSchema.nullable(),
  },
  [FSEVENTSD_RESTART_ORDER]: {
    effect: "change",
    // The second item turns the automatic restart on in the same administrator prompt.
    request: z.union([
      z.tuple([fseventsdReadingSchema.pick({ pid: true, started: true })]),
      z.tuple([
        fseventsdReadingSchema.pick({ pid: true, started: true }),
        z.object({ automatic: z.literal(true) }),
      ]),
    ]),
    response: fseventsdRestartResultSchema,
  },
  [FSEVENTSD_AUTO_OFF_ORDER]: {
    effect: "change",
    request: z.tuple([]),
    response: fseventsdAutoOffResultSchema,
  },
  [RESOURCE_ORDER]: {
    effect: "read",
    // The second item skips the file change service reading (`resource-read-without-fseventsd.md`).
    request: z.union([
      z.tuple([]),
      z.tuple([diskReceiptSchema]),
      z.tuple([diskReceiptSchema.nullable(), z.object({ fseventsd: z.literal(false) })]),
    ]),
    response: resourceObservationSchema,
  },
} as const;

/** Cross-field bounds supplement the published shape, at both ends of the connection. */
export function validResourceMemory(memory: ResourceMemory): boolean {
  return (
    resourceMemorySchema.safeParse(memory).success &&
    [
      memory.freeBytes,
      memory.availableBytes,
      memory.purgeableBytes,
      memory.fileBackedBytes,
      memory.inactiveBytes,
      memory.speculativeBytes,
    ].every((value) => value === undefined || value <= memory.totalBytes) &&
    wslMachineInBounds(memory)
  );
}

/** Linux figures are a pair, each within the machine, and the machine is smaller than Windows. */
function wslMachineInBounds(memory: ResourceMemory): boolean {
  const machine = memory.wslMachine;
  if (!machine) return true;
  const total = machine.totalBytes;
  const available = machine.availableBytes;
  if ((total === undefined) !== (available === undefined)) return false;
  if (total === undefined || available === undefined) return true;
  return available <= total && total < memory.totalBytes;
}

export function validMemoryUsedBytes(
  totalBytes: number,
  memoryUsedBytes: number | undefined,
): boolean {
  return (
    memoryUsedBytes === undefined ||
    (Number.isSafeInteger(memoryUsedBytes) && memoryUsedBytes >= 0 && memoryUsedBytes <= totalBytes)
  );
}

/**
 * What a panel is given for `computers.resources`: installed memory, the one
 * figure, Mac pressure, known disks and graphics use. The raw counts stay on the published reading and
 * never reach a panel, so a panel cannot compute its own RAM used.
 */
export function panelComputerResources(view: ComputerResourcesView): PanelComputerResources {
  return {
    computers: view.computers.map((computer) => ({
      computerId: computer.computerId,
      label: computer.label,
      reading: panelReading(computer.reading),
    })),
  };
}

function panelReading(reading: ComputerResourceReading): PanelComputerResourceReading {
  if (reading.status !== "fresh") return reading;
  const { graphics, memory } = reading.observation;
  const { memoryPressure } = memory;
  return {
    status: "fresh",
    ageMs: reading.ageMs,
    ...(reading.disks
      ? {
          disks: reading.disks.map(({ startup, name, freeBytes, totalBytes }) => ({
            name: startup ? m.devicesStartupDisk() : name,
            freeBytes,
            totalBytes,
          })),
        }
      : {}),
    ...(reading.memoryUsedBytes === undefined ? {} : { memoryUsedBytes: reading.memoryUsedBytes }),
    observation: {
      status: "sampled",
      epoch: reading.observation.epoch,
      sequence: reading.observation.sequence,
      sampleMs: reading.observation.sampleMs,
      cpu: {
        logicalCpus: reading.observation.cpu.logicalCpus,
        idleFraction: reading.observation.cpu.idleFraction,
      },
      memory: {
        totalBytes: memory.totalBytes,
        ...(memoryPressure === undefined ? {} : { memoryPressure }),
      },
      ...(graphics ? { graphics: { busyFraction: graphics.busyFraction } } : {}),
    },
  };
}

/** The memory a share's programs hold: the kernel's count where the computer read one, else resident. */
export function memoryHeld(share: { residentBytes: number; heldBytes?: number }): number {
  return share.heldBytes ?? share.residentBytes;
}

/** A task's share on one computer, each figure worded in the language spoken. */
export function taskResourceWords(share: {
  cpuCores?: number;
  residentBytes: number;
  heldBytes?: number;
  graphicsFraction?: number;
  processCount: number;
}): string {
  return [
    share.cpuCores === undefined
      ? m.uiTaskResourceUseProcessorsUnavailable()
      : processorsWords(share.cpuCores),
    memoryWords(share),
    ...(share.graphicsFraction === undefined
      ? []
      : [m.uiTaskResourceGraphics({ percent: fixed(share.graphicsFraction * 100, 0) })]),
    m.uiTaskResourceUseProcesses({ processes: share.processCount }),
  ].join(" · ");
}

function memoryWords(share: { residentBytes: number; heldBytes?: number }): string {
  const held = memoryHeld(share);
  const counted = share.heldBytes !== undefined;
  if (held >= 1024 ** 3) {
    const size = fixed(held / 1024 ** 3, 2);
    return counted
      ? m.uiTaskResourceMemoryGb({ size })
      : m.uiTaskResourceUseGigabytes({ memory: size });
  }
  const size = fixed(held / 1024 ** 2, 1);
  return counted
    ? m.uiTaskResourceMemoryMb({ size })
    : m.uiTaskResourceUseMegabytes({ memory: size });
}

function processorsWords(cores: number): string {
  // The figure shown picks the plural form, so 0.998 reads "1.00 processor".
  const processors = Number(cores.toFixed(2));
  return m.uiTaskResourceUseProcessors({ processors, used: fixed(processors, 2) });
}

function fixed(value: number, digits: number): string {
  return formatNumber(value, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    useGrouping: false,
  });
}
