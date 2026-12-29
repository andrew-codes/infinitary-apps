import type { Voice } from "../voice.ts";

/** `node scripts/live-voice-replay.ts --voice grok --grok-account <id> --out <folder>` */
export default {
  pick: { source: "xai", model: "grok-voice-latest" },
  signIn: "grok",
} satisfies Voice;
