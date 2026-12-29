import type { Voice } from "../voice.ts";

/** `node scripts/live-voice-replay.ts --voice nova-2.5-sonic,nova-2-sonic --bedrock-account <id> --out <folder>` */
export default {
  pick: { source: "bedrock", model: "amazon.nova-2-5-sonic" },
  signIn: "bedrock",
  turnless: true,
} satisfies Voice;
