import type { Voice } from "../voice.ts";

/** `OPENROUTER_API_KEY=… node scripts/live-voice-replay.ts --voice grok-openrouter --out <folder>` */
export default {
  pick: { source: "openrouter", model: "x-ai/grok-voice" },
  key: "OPENROUTER_API_KEY",
} satisfies Voice;
