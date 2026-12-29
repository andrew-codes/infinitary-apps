import type { Voice } from "../voice.ts";

/** `OPENAI_API_KEY=… node scripts/live-voice-replay.ts --voice gpt-live,gpt-realtime --calls 1 --out <folder>` */
export default {
  pick: { source: "openai", model: "gpt-live-1.2" },
  key: "OPENAI_API_KEY",
  marks: true,
} satisfies Voice;
