import { z } from "zod";

export const sealStateSchema = z.enum([
  "user",
  "device",
  "recover",
  "no-copy",
  "unavailable",
  "libraries",
  "access",
]);

export type SealState = z.infer<typeof sealStateSchema>;

// The same unquoted word is a login name over SSH and an operand of usermod in a copied line.
export const tssUserSchema = z.string().regex(/^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/);
export const sealSetupSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("tss"), user: tssUserSchema }),
  z.object({ kind: z.literal("restart") }),
  z.object({
    kind: z.literal("libraries"),
    packages: z.enum([
      "libtss2-esys-3.0.2-0t64 libtss2-rc0t64",
      "libtss2-esys-3.0.2-0 libtss2-rc0",
      "tpm2-tss",
    ]),
  }),
]);
export type SealSetup = z.infer<typeof sealSetupSchema>;

export function tssCommand(user: string): string {
  // i18n-exempt: the copied shell command must match the command reviewed and granted over SSH.
  return `sudo usermod -aG tss ${tssUserSchema.parse(user)}`;
}

/** Only failures with a replacement TPM and a witnessed credential permit a fresh start. */
export function canReplaceSeal(state: SealState | undefined): boolean {
  return state === "recover" || state === "no-copy";
}
