import { z } from "zod";
import { CARD_FILE_PIECE_BYTES } from "./cardFiles";
import { remoteProofSchema } from "./secrets";

const operation = z.enum(["backup-recovery", "restore-recovery", "start-over"]);
export type RecoveryOperation = z.infer<typeof operation>;
export function recoveryOperation(kind: string): kind is RecoveryOperation {
  return operation.safeParse(kind).success;
}
const id = z.uuid();
const offset = z.number().int().nonnegative();
const piece = z.strictObject({
  offset,
  data: z
    .string()
    .min(1)
    .max(4 * Math.ceil(CARD_FILE_PIECE_BYTES / 3)),
  // The key travels only with the last piece, never with a partial transfer.
  key: z.string().length(44).optional(),
});
export const recoveryAskSchema = z.discriminatedUnion("step", [
  z.strictObject({ step: z.literal("identify"), id }),
  z.strictObject({
    step: z.literal("confirm"),
    id,
    operation,
    home: z.string(),
    revision: z.number().int().nonnegative(),
    nonce: z.string(),
    expires: z.number(),
  }),
  z.strictObject({ step: z.literal("read"), id, offset }),
  z.strictObject({ step: z.literal("write"), id, piece }),
]);
export const recoveryAnswerSchema = z.discriminatedUnion("step", [
  z.strictObject({ step: z.literal("identified"), files: z.string().regex(/^[a-f0-9]{64}$/) }),
  z.strictObject({ step: z.literal("confirmed"), proof: remoteProofSchema }),
  z.strictObject({ step: z.literal("read"), piece }),
  z.strictObject({ step: z.literal("more") }),
  z.strictObject({
    step: z.literal("saved"),
    result: z.enum(["saved", "partial", "cancelled", "unavailable"]),
  }),
  z.strictObject({ step: z.literal("refused") }),
]);
export type RecoveryAsk = z.infer<typeof recoveryAskSchema>;
export type RecoveryAnswer = z.infer<typeof recoveryAnswerSchema>;
export type RecoveryPiece = z.infer<typeof piece>;
