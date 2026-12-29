import type { Voice } from "../voice.ts";

export default {
  pick: { source: "openai", model: "gpt-realtime-2.1" },
  key: "OPENAI_API_KEY",
} satisfies Voice;
