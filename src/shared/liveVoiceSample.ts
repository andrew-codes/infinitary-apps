import { z } from "zod";

/**
 * Hear it (docs/live-voice/hear-it.md): a live voice reading the app's own
 * line at the voice and pace a person chose, so they hear it before a call.
 */

/** The most of a sample a window is sent. */
export const LIVE_VOICE_SAMPLE_MS = 6_000;

/** `LIVE_VOICE_SAMPLE_MS` of the speech a voice sends: 24 kHz 16-bit mono. */
export const LIVE_VOICE_SAMPLE_BYTES = (LIVE_VOICE_SAMPLE_MS / 1_000) * 24_000 * 2;

/**
 * What a press of Hear it came to: `heard` with the whole sample as base64
 * PCM; `approve` when the voice's source has no current approval, so no
 * session opened; `busy` while another sample is being read; `refused` and
 * `unreachable` as a pick's test call says them (`liveVoiceCheckSchema`).
 */
export const liveVoiceSampleSchema = z.discriminatedUnion("outcome", [
  z.strictObject({
    outcome: z.literal("heard"),
    audio: z
      .base64()
      .min(1)
      .max(Math.ceil(LIVE_VOICE_SAMPLE_BYTES / 3) * 4),
  }),
  z.strictObject({ outcome: z.literal("approve") }),
  z.strictObject({ outcome: z.literal("busy") }),
  z.strictObject({ outcome: z.literal("refused") }),
  z.strictObject({
    outcome: z.literal("unreachable"),
    reason: z.enum(["timeout", "sign-in", "limited", "network", "no-account"]),
  }),
]);
export type LiveVoiceSample = z.infer<typeof liveVoiceSampleSchema>;
