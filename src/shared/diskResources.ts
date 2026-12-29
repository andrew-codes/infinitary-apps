import { z } from "zod";

const bytes = z.number().int().nonnegative();
const growth = z.number().int().positive();
const taskId = z.string().min(1).max(128);
const program = z.string().min(1).max(256);
const root = z.enum(["working-copy", "temp", "evidence", "task"]);

export const diskGrowthSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("task-file"),
    taskId,
    root,
    program,
    sizeBytes: bytes,
    path: z
      .string()
      .min(1)
      .max(4096)
      .refine((path) => !/^[\\/]|^[A-Za-z]:|\0/.test(path) && !path.split(/[\\/]/).includes("..")),
    growthBytesPerMinute: growth,
    readsItToo: z.boolean(),
  }),
  z.object({ kind: z.literal("other-program"), program, growthBytesPerMinute: growth }),
  z.object({
    kind: z.literal("task-folder"),
    basis: z.enum(["allocated", "logical"]),
    taskId,
    root,
    sizeBytes: bytes,
    growthBytesPerMinute: growth,
  }),
]);
export type DiskGrowth = z.infer<typeof diskGrowthSchema>;
export type DiskRoot = z.infer<typeof root>;

export const diskPauseSchema = z.object({
  id: z.uuid(),
  taskId,
  program,
  at: z.number().int().nonnegative(),
  file: diskGrowthSchema.options[0].pick({ path: true, root: true }).optional(),
});
export type DiskPause = z.infer<typeof diskPauseSchema>;

const location = z.discriminatedUnion("kind", [
  z.object({ kind: z.enum(["app-data", "helper-data", "work-area", "task-area"]) }),
  z.object({ kind: z.literal("task-root"), taskId, root }),
]);
export type DiskLocation = z.infer<typeof location>;

export const diskReceiptSchema = z.object({
  epoch: z.uuid(),
  through: z.number().int().positive(),
  volumes: z.array(z.number().int().positive()),
  pauses: z.array(z.uuid()).max(32).optional(),
});
export type DiskReceipt = z.infer<typeof diskReceiptSchema>;

/** A disk label is one component, never a mount path or drive designator. */
export const diskNameSchema = z
  .string()
  .min(1)
  .max(255)
  .regex(/^(?![A-Za-z]:|\.{1,2}$)[^\\/\0]+$/);

const volume = z
  .object({
    id: z.number().int().positive(),
    location: location.optional(),
    /** Only for a current startup or working-copy volume, never retained warning evidence. */
    panelDisk: z
      .discriminatedUnion("kind", [
        z.object({ kind: z.literal("startup") }),
        z.object({ kind: z.literal("named"), name: diskNameSchema }),
      ])
      .optional(),
    volumeIdentity: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    freeBytes: bytes,
    totalBytes: bytes.positive(),
    state: z.enum(["unknown", "normal", "low", "filling"]),
    qualifying: z.object({ state: z.enum(["low", "filling"]), freeBytes: bytes }).optional(),
    diagnosing: z.boolean(),
    growth: z.array(diskGrowthSchema).max(8),
  })
  .refine((reading) => reading.freeBytes <= reading.totalBytes);
export const diskResourcesSchema = z.object({
  /** The platform could not read one or more of the known work locations. */
  incomplete: z.boolean(),
  volumes: z.array(volume),
  paused: z.array(diskPauseSchema).max(32).optional(),
});
export type DiskResources = z.infer<typeof diskResourcesSchema>;

export const diskObservationSchema = z.object({
  epoch: z.uuid(),
  sequence: z.number().int().positive(),
  disk: diskResourcesSchema,
});
export type DiskObservation = z.infer<typeof diskObservationSchema>;
