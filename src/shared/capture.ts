import { z } from "zod";

/**
 * What a window and its main process say about a card's capture
 * (docs/live-prototype-security.md, "Camera and microphone"): the window asks
 * to open the devices once the person pressed Allow, and the main process lets
 * them open only until it, or the window, ends that capture.
 */
export const captureKindsSchema = z.object({ camera: z.boolean(), microphone: z.boolean() });
export type CaptureKinds = z.infer<typeof captureKindsSchema>;

/**
 * Why no device opens: the system keeps the camera or microphone from the app,
 * or a person just answered so (`off`), the computer's administrator does
 * (`managed`), or the computer locked or slept or the capture ended before it
 * began (`locked`).
 */
export const captureRefusedWhySchema = z.enum(["off", "managed", "locked"]);
export type CaptureRefusedWhy = z.infer<typeof captureRefusedWhySchema>;

export const captureStartedSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), id: z.number().int().positive() }),
  z.object({ ok: z.literal(false), why: captureRefusedWhySchema }),
]);
export const captureEndedSchema = z.object({ id: z.number().int().positive() });
export type CaptureStarted = z.infer<typeof captureStartedSchema>;
