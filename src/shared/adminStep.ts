import { z } from "zod";
import { tssUserSchema } from "./secretSeal";
import { requiredActionTerminalSchema } from "./terminalStep";

/** Only the owner of one of these offers can supply a command. */
export const adminSourceSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("terminal"),
    task: z.string(),
    card: z.string(),
    generation: z.number().int(),
  }),
  z.strictObject({
    kind: z.literal("restart"),
    card: z.string(),
    tpmUser: tssUserSchema.optional(),
  }),
  z.strictObject({ kind: z.literal("linger") }),
  z.strictObject({ kind: z.literal("updates") }),
]);
export type AdminSource = z.infer<typeof adminSourceSchema>;

// This key arrives over the paired connection, never from the address the window dials.
export const adminKeySchema = z.strictObject({
  type: z.enum(["ssh-ed25519", "ecdsa-sha2-nistp256", "ecdsa-sha2-nistp384", "ssh-rsa"]),
  publicKey: z
    .string()
    .max(4096)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/),
  line: z.string().max(160),
});
const stepSchema = z.strictObject({
  source: adminSourceSchema,
  terminal: requiredActionTerminalSchema,
  platform: z.enum(["linux", "darwin", "win32"]),
  user: z.string().max(64),
  key: adminKeySchema.nullable(),
});
export type AdminStep = z.infer<typeof stepSchema>;
export const adminRequestSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("read"), source: adminSourceSchema }),
  z.strictObject({ kind: z.literal("start"), step: stepSchema }),
  z.strictObject({
    kind: z.literal("finish"),
    runId: z.uuid(),
    exit: z.number().int().min(0).max(255).nullable(),
  }),
]);
export type AdminRequest = z.infer<typeof adminRequestSchema>;
export const adminAnswerSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("changed") }),
  z.strictObject({ kind: z.literal("read"), step: stepSchema }),
  z.strictObject({ kind: z.literal("started"), runId: z.uuid() }),
  z.strictObject({ kind: z.literal("finished") }),
]);
export type AdminAnswer = z.infer<typeof adminAnswerSchema>;

export const adminOfferSchema = z.strictObject({
  deviceId: z.string(),
  name: z.string(),
  address: z.string(),
  step: stepSchema,
});
export type AdminOffer = z.infer<typeof adminOfferSchema>;
export const adminResultSchema = z.enum([
  "done",
  "changed",
  "unreachable",
  "password",
  "failed",
  "unknown",
]);
export type AdminResult = z.infer<typeof adminResultSchema>;

/** Reject line breaks rather than letting one paste answer more than one prompt. */
export function singlePassword(bytes: Uint8Array): boolean {
  return bytes.length <= 4096 && !bytes.some((byte) => byte === 0 || byte === 10 || byte === 13);
}
