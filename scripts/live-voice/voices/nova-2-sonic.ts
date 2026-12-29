import type { Voice } from "../voice.ts";

export default {
  pick: { source: "bedrock", model: "amazon.nova-2-sonic-v1:0" },
  signIn: "bedrock",
  turnless: true,
} satisfies Voice;
