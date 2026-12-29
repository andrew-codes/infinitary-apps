import type { Voice } from "../voice.ts";

/** `GEMINI_API_KEY=… node scripts/live-voice-replay.ts --voice gemini-3.8-live --out <folder>` */
export default {
  pick: { source: "gemini", model: "gemini-3.8-live" },
  key: "GEMINI_API_KEY",
  turnless: true,
} satisfies Voice;
