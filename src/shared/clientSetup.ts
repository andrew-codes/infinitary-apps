import { z } from "zod";

export const setupClient = z.enum(["claude", "codex"]);
export type SetupClient = z.infer<typeof setupClient>;
export const missingClientsSchema = z.array(setupClient).max(2);
