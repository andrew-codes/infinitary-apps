import { z } from "zod";
import { FILE_PIECE_BYTES } from "./files";

/** A window names its pick, never a local path. Subsequent reads are sequential. */
export const browserFileRequest = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("choose"), multiple: z.boolean() }),
  z.strictObject({ kind: z.literal("next"), id: z.string().uuid() }),
  z.strictObject({ kind: z.literal("release"), id: z.string().uuid() }),
]);
export const browserFileAnswer = z
  .strictObject({
    id: z.string().uuid(),
    name: z
      .string()
      .min(1)
      .max(255)
      .refine((name) => name !== "." && name !== ".." && !/[\\/:\0]/.test(name)),
    size: z.number().int().nonnegative(),
    offset: z.number().int().nonnegative(),
    data: z.string().max(4 * Math.ceil(FILE_PIECE_BYTES / 3)),
    last: z.boolean(),
  })
  .nullable();
export type BrowserFileRequest = z.infer<typeof browserFileRequest>;
export type BrowserFileAnswer = z.infer<typeof browserFileAnswer>;
